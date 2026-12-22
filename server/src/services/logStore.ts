import { COMPONENTS, config, type LogSourceConfig } from '../config/env';
import { correlate, linkAttachments } from '../parser/correlate';
import { parseLogText } from '../parser/lineParser';
import { buildExecution } from '../parser/workflow';
import type {
  ExecutionRecord,
  ExecutionSummary,
  LogComponent,
  LogRecord,
  SourceFileStatus,
  SourceStatus,
} from '../types';
import { RemoteReadError } from './sshClient';
import { mockSource, transport, type FileInfo } from './transport';

/**
 * One tracked log file.
 *
 * Rotated (archive) files never change, so they are read once and kept.
 * The live file is read incrementally: only the bytes appended since the last
 * refresh are fetched. The last record is always re-read on the next pass so a
 * stack trace that was still being written is not cut in half.
 */
interface FileState {
  info: FileInfo;
  role: 'current' | 'archive';
  /** Byte offset where the last (possibly unfinished) record starts. */
  resumeOffset: number;
  /** Line number of that record. */
  resumeLine: number;
  /** Records that start before `resumeOffset` — final. */
  settled: LogRecord[];
  /** Records from `resumeOffset` onwards — re-parsed next time. */
  tail: LogRecord[];
  error?: string;
}

interface ComponentState {
  files: Map<string, FileState>;
  ok: boolean;
  error?: string;
}

interface FetchResult {
  executions: ExecutionRecord[];
  status: SourceStatus;
}

const state = new Map<LogComponent, ComponentState>();
let cache: { at: number; result: FetchResult } | null = null;
let inFlight: Promise<FetchResult> | null = null;
let lastFingerprint = '';
const searchIndex = new Map<string, string>();

const sourceFor = (component: LogComponent): LogSourceConfig =>
  config.logSource === 'ssh' ? config.sources[component] : mockSource(component);

const describeError = (err: unknown): string =>
  err instanceof RemoteReadError ? err.message : err instanceof Error ? err.message : String(err);

/** `cas-2026-12-21-0.log` -> epoch of that day, for HISTORY_DAYS. */
const dayOf = (name: string): number | undefined => {
  const m = name.match(/(\d{4}-\d{2}-\d{2})/);
  if (!m) return undefined;
  const t = new Date(`${m[1]}T00:00:00`).getTime();
  return Number.isNaN(t) ? undefined : t;
};

const historyCutoff = (): number =>
  config.historyDays > 0 ? Date.now() - config.historyDays * 86_400_000 : 0;

/**
 * Parses bytes read from `startOffset` and splits the result into settled
 * records and the unfinished tail.
 */
const ingest = (
  component: LogComponent,
  file: FileState,
  buffer: Buffer,
  startOffset: number,
  startLine: number,
) => {
  // Only consume complete lines; a half-written last line waits for next time.
  const lastNewline = buffer.lastIndexOf(0x0a);
  const complete = lastNewline >= 0 ? buffer.subarray(0, lastNewline + 1) : Buffer.alloc(0);
  if (!complete.length) return;

  const text = complete.toString('utf8');
  const records = parseLogText(text, {
    component,
    source: file.info.name,
    startLine,
    tzOffset: config.logTzOffset || undefined,
  });

  // Byte offset of every line, so the last record's start can be resumed.
  const lineOffsets: number[] = [];
  let offset = startOffset;
  for (const line of text.split('\n')) {
    lineOffsets.push(offset);
    offset += Buffer.byteLength(line, 'utf8') + 1;
  }

  const last = records[records.length - 1];
  if (!last) {
    file.resumeOffset = startOffset + complete.length;
    file.resumeLine = startLine + text.split('\n').length - 1;
    return;
  }
  file.settled.push(...records.slice(0, -1));
  file.tail = [last];
  file.resumeOffset = lineOffsets[last.lineNumber - startLine] ?? startOffset;
  file.resumeLine = last.lineNumber;
};

const readWhole = async (component: LogComponent, file: FileState) => {
  file.settled = [];
  file.tail = [];
  const buffer = await transport.readFrom(component, file.info.path, 0);
  ingest(component, file, buffer, 0, 1);
  // An archive is complete — its last record is final too.
  if (file.role === 'archive') {
    file.settled.push(...file.tail);
    file.tail = [];
  }
};

const readAppended = async (component: LogComponent, file: FileState) => {
  const from = file.resumeOffset;
  const buffer = await transport.readFrom(component, file.info.path, from);
  const previousTail = file.tail;
  file.tail = [];
  ingest(component, file, buffer, from, file.resumeLine);
  // Nothing complete arrived — keep the old tail.
  if (!file.tail.length && !buffer.includes(0x0a)) file.tail = previousTail;
};

/** Brings one component's files up to date. Returns true when anything changed. */
const syncComponent = async (component: LogComponent): Promise<boolean> => {
  const source = sourceFor(component);
  const current: ComponentState = state.get(component) ?? { files: new Map(), ok: true };
  state.set(component, current);
  let changed = false;
  const cutoff = historyCutoff();

  try {
    const [archives, live] = await Promise.all([
      source.archiveDir ? transport.list(component, source.archiveDir) : Promise.resolve([]),
      transport.stat(component, source.current),
    ]);

    const wanted = new Map<string, { info: FileInfo; role: 'current' | 'archive' }>();
    for (const info of archives) {
      if (!source.archivePattern.test(info.name)) continue;
      const day = dayOf(info.name);
      if (cutoff && day !== undefined && day + 86_400_000 < cutoff) continue;
      wanted.set(info.path, { info, role: 'archive' });
    }
    if (live) wanted.set(live.path, { info: live, role: 'current' });

    // Forget files that rotated away or fell out of the history window.
    for (const key of [...current.files.keys()]) {
      if (!wanted.has(key)) {
        current.files.delete(key);
        changed = true;
      }
    }

    // Read new/changed files. Archives are independent, so read a few at once.
    const jobs = [...wanted.values()].map(({ info, role }) => async () => {
      const existing = current.files.get(info.path);
      if (role === 'archive') {
        if (existing && existing.info.size === info.size && existing.info.mtime === info.mtime) return;
        const file: FileState = existing ?? {
          info,
          role,
          resumeOffset: 0,
          resumeLine: 1,
          settled: [],
          tail: [],
        };
        file.info = info;
        file.role = role;
        try {
          await readWhole(component, file);
          file.error = undefined;
        } catch (err) {
          file.error = describeError(err);
        }
        current.files.set(info.path, file);
        changed = true;
        return;
      }

      // Live file.
      const rotated =
        !existing ||
        existing.info.inode !== info.inode ||
        info.size < existing.resumeOffset;
      if (rotated) {
        const file: FileState = {
          info,
          role,
          resumeOffset: 0,
          resumeLine: 1,
          settled: [],
          tail: [],
        };
        try {
          await readWhole(component, file);
        } catch (err) {
          file.error = describeError(err);
        }
        current.files.set(info.path, file);
        changed = true;
        return;
      }
      if (info.size === existing.info.size && info.mtime === existing.info.mtime) return;
      existing.info = info;
      try {
        await readAppended(component, existing);
        existing.error = undefined;
      } catch (err) {
        existing.error = describeError(err);
      }
      changed = true;
    });

    const queue = [...jobs];
    const workers = Array.from({ length: config.logSource === 'ssh' ? 4 : 8 }, async () => {
      while (queue.length) await queue.shift()!();
    });
    await Promise.all(workers);

    current.ok = !live ? current.files.size > 0 : true;
    current.error = live ? undefined : `Live log file not found: ${source.current}`;
  } catch (err) {
    current.ok = false;
    current.error = describeError(err);
  }
  return changed;
};

/**
 * All records of one component, oldest file first. A line that also appears
 * in an earlier file (seen during a rotation) is skipped.
 */
const recordsOf = (component: LogComponent): LogRecord[] => {
  const component_ = state.get(component);
  if (!component_) return [];
  const files = [...component_.files.values()].sort((a, b) =>
    a.role !== b.role ? (a.role === 'archive' ? -1 : 1) : a.info.name.localeCompare(b.info.name),
  );
  const seen = new Set<string>();
  const out: LogRecord[] = [];
  const cutoff = historyCutoff();
  for (const file of files) {
    const local: string[] = [];
    for (const record of [...file.settled, ...file.tail]) {
      if (cutoff && record.epoch && record.epoch < cutoff) continue;
      if (file.role === 'current' && seen.has(record.rawLog)) continue;
      local.push(record.rawLog);
      out.push(record);
    }
    if (file.role === 'archive') for (const raw of local) seen.add(raw);
  }
  return out;
};

const buildStatus = (startedAt: number): SourceStatus => {
  const files: SourceFileStatus[] = [];
  const components: SourceStatus['components'] = [];
  for (const component of COMPONENTS) {
    const s = state.get(component);
    const list = s ? [...s.files.values()] : [];
    let lines = 0;
    let bytes = 0;
    for (const file of list) {
      const count = file.settled.length + file.tail.length;
      lines += count;
      bytes += file.info.size;
      files.push({
        component,
        path: file.info.path,
        role: file.role,
        bytes: file.info.size,
        lines: count,
        ok: !file.error,
        error: file.error,
      });
    }
    components.push({
      component,
      ok: Boolean(s?.ok),
      files: list.length,
      lines,
      bytes,
      error: s?.error,
    });
  }
  const failed = components.filter((c) => !c.ok);
  return {
    source: config.logSource,
    host: config.logSource === 'ssh' ? `${config.ssh.host}:${config.ssh.port}` : undefined,
    lastRefresh: new Date().toISOString(),
    refreshMs: Date.now() - startedAt,
    reachable: components.some((c) => c.ok),
    message: failed.length ? failed.map((c) => `${c.component}: ${c.error}`).join(' · ') : undefined,
    components,
    files,
  };
};

const buildSearchText = (execution: ExecutionRecord): string =>
  [
    execution.id,
    execution.title,
    execution.kind,
    execution.conversationId,
    execution.tid,
    execution.cid,
    execution.userId,
    execution.endpoint,
    execution.status,
    execution.outcome.title,
    execution.outcome.reason,
    ...execution.toolsUsed,
    ...execution.errors.map((e) => e.message),
    ...execution.logs.map((l) => l.message.slice(0, 600)),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

/** Reads all four services, then correlates and builds execution records. */
const fetchFresh = async (previous: FetchResult | null): Promise<FetchResult> => {
  const startedAt = Date.now();
  const changes = await Promise.all(COMPONENTS.map((component) => syncComponent(component)));
  const status = buildStatus(startedAt);

  const fingerprint = status.files.map((f) => `${f.path}:${f.bytes}:${f.lines}`).join('|');
  const anyLive = previous?.executions.some((e) => e.status === 'IN_PROGRESS') ?? false;
  if (previous && !changes.some(Boolean) && fingerprint === lastFingerprint && !anyLive) {
    return { executions: previous.executions, status };
  }
  lastFingerprint = fingerprint;

  const records = COMPONENTS.flatMap((component) => recordsOf(component));
  const grouped = correlate(records, {
    orphanWindowMs: config.orphanWindowMs,
    groupGapMs: config.groupGapMs,
  });
  const { groups, attachments } = linkAttachments(grouped);

  const now = Date.now();
  const executions = groups
    .map((group) =>
      buildExecution(group, {
        extraErrorPatterns: [...config.extraErrorPatterns],
        benignPatterns: [...config.extraBenignPatterns],
        attachments,
        stallAfterMs: config.stallAfterMs,
        now,
      }),
    )
    .sort((a, b) => b.startTime.localeCompare(a.startTime));

  searchIndex.clear();
  for (const execution of executions) searchIndex.set(execution.id, buildSearchText(execution));

  status.refreshMs = Date.now() - startedAt;
  return { executions, status };
};

/** Cached read. `force` bypasses the TTL (used by POST /api/logs/refresh). */
export const getExecutions = async (force = false): Promise<FetchResult> => {
  const age = cache ? Date.now() - cache.at : Number.POSITIVE_INFINITY;
  if (cache && age < (force ? config.minRefreshGapMs : config.cacheTtlMs)) return cache.result;
  if (inFlight) return inFlight;

  inFlight = fetchFresh(cache?.result ?? null)
    .then((result) => {
      cache = { at: Date.now(), result };
      return result;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
};

export const findExecution = async (id: string): Promise<ExecutionRecord | undefined> => {
  const { executions } = await getExecutions();
  return executions.find((execution) => execution.id === id);
};

export const searchTextOf = (id: string): string => searchIndex.get(id) ?? '';

export const toSummary = (execution: ExecutionRecord): ExecutionSummary => {
  const { steps, logs, errors, ...rest } = execution;
  return { ...rest, errorCount: errors.length, stepCount: steps.length };
};
