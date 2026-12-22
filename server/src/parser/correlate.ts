import type { EventKind, LogComponent, LogRecord } from '../types';

export interface LogGroup {
  key: string;
  records: LogRecord[];
  tid?: string;
  cid?: string;
  conversationId?: string;
  components: LogComponent[];
  startEpoch: number;
  endEpoch: number;
  /** Lines with no request id at all — service start-up, background jobs. */
  system?: boolean;
}

export interface CorrelateOptions {
  /** Orphan workflow lines attach to an AOS group seen within this window. */
  orphanWindowMs: number;
  /** An internal gap longer than this splits one group into two executions. */
  groupGapMs: number;
}

/** Minimal union-find over identifier tokens ("cid:abc", "tid:xyz"). */
class UnionFind {
  private parent = new Map<string, string>();

  find(x: string): string {
    const p = this.parent.get(x);
    if (p === undefined) {
      this.parent.set(x, x);
      return x;
    }
    if (p === x) return x;
    const root = this.find(p);
    this.parent.set(x, root);
    return root;
  }

  union(a: string, b: string): string {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return ra;
    this.parent.set(rb, ra);
    return ra;
  }
}

const newGroup = (key: string): LogGroup => ({
  key,
  records: [],
  components: [],
  startEpoch: Number.POSITIVE_INFINITY,
  endEpoch: 0,
});

const addRecord = (group: LogGroup, record: LogRecord) => {
  group.records.push(record);
  if (!group.components.includes(record.component)) group.components.push(record.component);
  if (record.epoch) {
    group.startEpoch = Math.min(group.startEpoch, record.epoch);
    group.endEpoch = Math.max(group.endEpoch, record.epoch);
  }
  group.cid ??= record.cid;
  group.tid ??= record.tid;
  group.conversationId ??= record.conversationId;
};

/** Events that only make sense inside an orchestrated run. */
const WORKFLOW_EVENTS = new Set<EventKind>([
  'MCP_DISCOVERY',
  'MCP_CALL',
  'MCP_RESULT',
  'LLM_REQUEST',
  'LLM_RESPONSE',
  'RUN_STARTED',
  'RUN_FINISHED',
]);

/**
 * Groups AGW + AGS + AOS + CAS log records into one bucket per request.
 *
 * Strategy
 * --------
 * 1. Every service writes the same correlation id for one request (AGW
 *    `TID[x]`, AGS `CID[x]`, AOS `CID=x`, CAS `TID[x]`). AOS also writes its
 *    own trace id, which is union-ed with the correlation id so either one
 *    finds the group.
 * 2. conversationId is deliberately NOT a merge key — it survives across many
 *    turns of the same chat and would fuse unrelated requests.
 * 3. Lines with no id at all are service-level events (start-up, registry
 *    reloads, scanners). They are grouped per service into "system" records
 *    instead of being glued onto whatever request happened to be nearby.
 *    Only id-less LLM/MCP lines (older AOS builds) still attach to the AOS run
 *    active at that moment.
 * 4. Each group is split wherever an internal gap exceeds `groupGapMs`, so a
 *    recycled id cannot glue two runs together.
 */
export const correlate = (records: LogRecord[], options: CorrelateOptions): LogGroup[] => {
  const ordered = [...records].sort((a, b) => a.epoch - b.epoch || a.lineNumber - b.lineNumber);

  const uf = new UnionFind();
  for (const record of ordered) {
    const cidToken = record.cid ? `cid:${record.cid}` : undefined;
    const tidToken = record.tid ? `tid:${record.tid}` : undefined;
    if (cidToken && tidToken) uf.union(cidToken, tidToken);
    else if (cidToken) uf.find(cidToken);
    else if (tidToken) uf.find(tidToken);
  }

  const groups = new Map<string, LogGroup>();
  const groupFor = (key: string): LogGroup => {
    let group = groups.get(key);
    if (!group) {
      group = newGroup(key);
      groups.set(key, group);
    }
    return group;
  };

  let lastAosGroup: LogGroup | undefined;
  const systemByComponent = new Map<LogComponent, LogGroup>();

  for (const record of ordered) {
    const token = record.cid ? `cid:${record.cid}` : record.tid ? `tid:${record.tid}` : undefined;

    if (token) {
      const group = groupFor(uf.find(token));
      addRecord(group, record);
      if (record.component === 'AOS') lastAosGroup = group;
      continue;
    }

    if (
      record.component === 'AOS' &&
      WORKFLOW_EVENTS.has(record.event.kind) &&
      lastAosGroup &&
      record.epoch - lastAosGroup.endEpoch <= options.orphanWindowMs
    ) {
      addRecord(lastAosGroup, record);
      continue;
    }

    // System line: extend this service's current system bucket, or start one.
    let bucket = systemByComponent.get(record.component);
    if (!bucket || (record.epoch && bucket.endEpoch && record.epoch - bucket.endEpoch > options.orphanWindowMs)) {
      bucket = groupFor(`sys:${record.component}:${record.epoch || record.lineNumber}:${record.source}`);
      bucket.system = true;
      systemByComponent.set(record.component, bucket);
    }
    addRecord(bucket, record);
  }

  const result: LogGroup[] = [];
  for (const group of groups.values()) {
    for (const piece of splitOnGaps(group, options.groupGapMs)) {
      if (piece.records.length) result.push(piece);
    }
  }
  return result.sort((a, b) => b.startEpoch - a.startEpoch);
};

const splitOnGaps = (group: LogGroup, gapMs: number): LogGroup[] => {
  const ordered = [...group.records].sort((a, b) => a.epoch - b.epoch || a.lineNumber - b.lineNumber);
  const pieces: LogGroup[] = [];
  let currentPiece: LogGroup | null = null;
  let previousEpoch = 0;

  for (const record of ordered) {
    const gapTooLarge =
      currentPiece !== null && record.epoch > 0 && previousEpoch > 0 && record.epoch - previousEpoch > gapMs;

    if (!currentPiece || gapTooLarge) {
      currentPiece = newGroup(pieces.length === 0 ? group.key : `${group.key}#${pieces.length}`);
      currentPiece.system = group.system;
      pieces.push(currentPiece);
    }
    addRecord(currentPiece, record);
    if (record.epoch > 0) previousEpoch = record.epoch;
  }

  for (const piece of pieces) {
    if (!Number.isFinite(piece.startEpoch)) piece.startEpoch = 0;
  }
  return pieces;
};

// ── Attachments ─────────────────────────────────────────────────────────────

export interface AttachmentInfo {
  fileId: string;
  name?: string;
  fileType?: string;
  status?: string;
  validation?: string;
  guardVerdict?: string;
  uploadedAt?: string;
  uploadGroupKey?: string;
  sizeBytes?: number;
  message?: string;
}

const fileIdsOf = (group: LogGroup): string[] => {
  const ids = new Set<string>();
  for (const record of group.records) {
    const id = record.event.data.fileId;
    if (typeof id === 'string') ids.add(id);
  }
  return [...ids];
};

const isContentFetch = (record: LogRecord) =>
  record.component === 'CAS' &&
  record.event.kind === 'HTTP_REQUEST' &&
  typeof record.event.data.endpoint === 'string' &&
  /\/chat-attachments\/[^/]+\/content/.test(record.event.data.endpoint);

/**
 * CAS creates its own correlation ids, so its lines cannot join a chat turn by
 * id. Two links recover the story:
 *  - an upload (POST /chat-attachments) is described per fileId, so a turn
 *    that later reads that file can show what was uploaded;
 *  - a content fetch (GET /chat-attachments/{id}/content) happens exactly when
 *    AOS runs the `get_attachment_content` MCP tool, so the fetch is folded
 *    into the chat turn whose tool call it answers (closest in time, ±5 s).
 */
export const linkAttachments = (
  groups: LogGroup[],
): { groups: LogGroup[]; attachments: Map<string, AttachmentInfo> } => {
  const attachments = new Map<string, AttachmentInfo>();

  for (const group of groups) {
    if (!group.components.includes('CAS')) continue;
    for (const record of group.records) {
      if (record.component !== 'CAS') continue;
      const data = record.event.data;
      const fileId = typeof data.fileId === 'string' ? data.fileId : undefined;
      if (!fileId) continue;
      const info = attachments.get(fileId) ?? { fileId };
      const isUpload =
        record.event.kind === 'HTTP_REQUEST' &&
        record.event.data.method === 'POST' &&
        /\/chat-attachments\/?$/.test(String(record.event.data.endpoint ?? ''));
      if (record.event.kind === 'ATTACHMENT' || isUpload) {
        info.uploadGroupKey ??= group.key;
        info.uploadedAt ??= record.timestamp;
      }
      if (data.fileType && record.event.kind === 'ATTACHMENT') info.fileType = String(data.fileType);
      if (data.status && record.event.kind === 'ATTACHMENT') info.status = String(data.status);
      if (data.validation) info.validation = String(data.validation);
      const body = data.body as Record<string, unknown> | undefined;
      if (body && typeof body.name === 'string') info.name = body.name;
      if (body && typeof body.message === 'string') info.message = body.message;
      if (body && body.status === 'REJECTED') info.status = 'REJECTED';
      if (typeof data.sizeBytes === 'number') info.sizeBytes = data.sizeBytes;
      attachments.set(fileId, info);
    }
    // The guard verdict line carries no fileId — take it from the same upload.
    const verdict = group.records.find((r) => r.component === 'CAS' && r.event.kind === 'GUARD_VERDICT');
    if (verdict) {
      for (const fileId of fileIdsOf(group)) {
        const info = attachments.get(fileId);
        if (info && info.uploadGroupKey === group.key) info.guardVerdict = String(verdict.event.data.verdict);
      }
    }
  }

  // Index the AOS get_attachment_content calls.
  const toolCalls: Array<{ group: LogGroup; epoch: number }> = [];
  for (const group of groups) {
    for (const record of group.records) {
      if (
        record.component === 'AOS' &&
        (record.event.kind === 'MCP_CALL' || record.event.kind === 'MCP_RESULT') &&
        record.event.data.tool === 'get_attachment_content'
      ) {
        toolCalls.push({ group, epoch: record.epoch });
      }
    }
  }

  const merged = new Set<LogGroup>();
  for (const group of groups) {
    if (group.components.length !== 1 || group.components[0] !== 'CAS') continue;
    const fetch = group.records.find(isContentFetch);
    if (!fetch) continue;
    let best: { group: LogGroup; delta: number } | undefined;
    for (const call of toolCalls) {
      // AOS logs whole seconds, so its call can read up to 1 s "late".
      const delta = Math.abs(fetch.epoch - (call.epoch + 500));
      if (delta <= 5_000 && (!best || delta < best.delta)) best = { group: call.group, delta };
    }
    if (!best) continue;
    for (const record of group.records) addRecord(best.group, record);
    merged.add(group);
  }

  return { groups: groups.filter((g) => !merged.has(g)), attachments };
};
