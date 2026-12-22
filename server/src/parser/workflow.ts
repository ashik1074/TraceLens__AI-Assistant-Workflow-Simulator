import type {
  AttachmentSummary,
  ErrorRecord,
  ExecutionKind,
  ExecutionRecord,
  ExecutionStatus,
  Lane,
  LogComponent,
  LogRecord,
  Outcome,
  Severity,
  StepStatus,
  StepType,
  TokenSummary,
  WorkflowStep,
} from '../types';
import type { AttachmentInfo, LogGroup } from './correlate';
import { detectErrors, isBenign, type DetectedError } from './errors';
import { describeRejection } from './patterns';
import { attachIo } from './io';

export interface BuildOptions {
  extraErrorPatterns?: RegExp[];
  benignPatterns?: RegExp[];
  attachments?: Map<string, AttachmentInfo>;
  /** A turn idle for longer than this is reported as "stopped responding". */
  stallAfterMs?: number;
  /** Injected clock, for tests. */
  now?: number;
}

const severityRank: Record<Severity, number> = { INFO: 0, WARNING: 1, ERROR: 2, CRITICAL: 3 };
const COMPONENT_ORDER: Record<LogComponent, number> = { AGW: 0, AGS: 1, AOS: 2, CAS: 3 };
const LANE_OF: Record<LogComponent, Lane> = { AGW: 'AGW', AGS: 'AGS', AOS: 'AOS', CAS: 'CAS' };

// ── small helpers ───────────────────────────────────────────────────────────

const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const strArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const cats = (list: string[]): string => (list.length ? list.join(', ') : 'none');

const seconds = (ms?: number): string =>
  ms === undefined ? 'n/a' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;

const shortConv = (id?: string) => (id ? `${id.slice(0, 8)}…` : undefined);

const clockTime = (epoch: number): string => {
  const d = new Date(epoch);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

const kb = (bytes: number): string => `${(bytes / 1024).toLocaleString('en-US', { maximumFractionDigits: 1 })} KB`;

/**
 * Everything known about the files a record touched: from its own CAS lines
 * (an upload, an oversized rejection) and from the per-fileId index built
 * across all records (so a chat turn knows what the file it read was).
 */
const attachmentSummaries = (
  records: LogRecord[],
  attachments: Map<string, AttachmentInfo>,
): AttachmentSummary[] => {
  const cas = records.filter((r) => r.component === 'CAS');
  if (!cas.length) return [];
  const byKey = new Map<string, AttachmentSummary>();
  const keyOf = (fileId?: string) => fileId ?? 'local';
  const get = (fileId?: string): AttachmentSummary => {
    const key = keyOf(fileId);
    let summary = byKey.get(key);
    if (!summary) {
      const info = fileId ? attachments.get(fileId) : undefined;
      summary = {
        fileId,
        name: info?.name,
        fileType: info?.fileType,
        sizeBytes: info?.sizeBytes,
        status: info?.status,
        validation: info?.validation,
        guardVerdict: info?.guardVerdict,
        uploadedAt: info?.uploadedAt,
        message: info?.message,
        rejected: info?.status === 'REJECTED',
      };
      byKey.set(key, summary);
    }
    return summary;
  };

  let localGuard: string | undefined;
  for (const r of cas) {
    const d = r.event.data;
    const fileId = str(d.fileId);
    if (r.event.kind === 'GUARD_VERDICT') localGuard = str(d.verdict);
    if (r.event.kind === 'HTTP_REQUEST' && d.phase === 'request' && !fileId) continue;
    if (r.event.kind !== 'ATTACHMENT' && r.event.kind !== 'HTTP_REQUEST') continue;
    const summary = get(fileId ?? (byKey.size === 1 ? [...byKey.values()][0].fileId : undefined));
    const body = d.body as Record<string, unknown> | undefined;
    if (str(body?.name)) summary.name = str(body?.name);
    if (str(body?.message)) summary.message = str(body?.message);
    if (str(body?.fileType) && !summary.fileType) summary.fileType = str(body?.fileType);
    if (body?.status === 'REJECTED' || d.status === 'REJECTED' || d.action === 'REJECTED') summary.rejected = true;
    if (str(d.fileType)) summary.fileType = str(d.fileType);
    if (str(d.name)) summary.name = str(d.name);
    if (num(d.sizeBytes) !== undefined) summary.sizeBytes = num(d.sizeBytes);
    if (d.action === 'PROCESSED') {
      summary.status = str(d.status);
      summary.validation = str(d.validation);
    }
    if (d.action === 'REJECTED') summary.status = 'REJECTED';
    if (d.action === 'GUARD_SKIPPED' && !summary.message) summary.message = 'Text too large for the guard';
    if (r.event.kind === 'HTTP_REQUEST' && d.phase === 'request' && !summary.uploadedAt && /chat-attachments\/?$/.test(str(d.endpoint) ?? '')) {
      summary.uploadedAt = r.timestamp;
    }
  }

  // Merge a fileId-less entry (oversized rejection) into the only real one.
  const list = [...byKey.values()];
  for (const summary of list) {
    if (localGuard && !summary.guardVerdict) summary.guardVerdict = localGuard;
    summary.extension = summary.name?.includes('.') ? summary.name.split('.').pop()!.toLowerCase() : undefined;
    if (!summary.fileType && summary.extension) summary.fileType = `.${summary.extension}`;
    if (summary.sizeBytes !== undefined) summary.sizeKb = Math.round((summary.sizeBytes / 1024) * 10) / 10;
    if (summary.rejected || summary.validation === 'UNSAFE' || summary.validation === 'NOT_VALIDATED') {
      summary.rejected = summary.rejected || summary.status === 'REJECTED';
      const rejectKind = summary.sizeBytes !== undefined && !summary.fileId ? 'oversized' : summary.validation === 'UNSAFE' ? 'unsafe' : undefined;
      const described = describeRejection(summary.message, rejectKind);
      if (summary.rejected) {
        summary.rejectCategory = described.category;
        summary.rejectReason = described.reason;
      }
    }
  }
  return list.filter((s) => s.name || s.fileId);
};

/** "cms" -> "CMS MCP", "portal-guide" -> "Portal Guide MCP". */
const prettyMcpName = (raw: string): string => {
  const cleaned = raw.trim();
  if (!cleaned) return 'MCP Server';
  if (/mcp$/i.test(cleaned)) return cleaned;
  const words = cleaned.split(/[\s._-]+/).filter(Boolean);
  const titled = words
    .map((w) => (w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
  return `${titled} MCP`;
};

/** "BLOCK" / "timeout" / 'unreadable answer: "I can\'t do that"' -> label. */
const judgeDecision = (raw?: string): { code: string; label: string } => {
  const value = (raw ?? '').trim();
  if (/^allow$/i.test(value)) return { code: 'ALLOW', label: 'ALLOW' };
  if (/^block$/i.test(value)) return { code: 'BLOCK', label: 'BLOCK' };
  if (/timeout/i.test(value)) return { code: 'TIMEOUT', label: 'no answer in time' };
  if (/unreadable/i.test(value)) {
    const quoted = value.match(/answer:\s*(.*)$/i)?.[1];
    return { code: 'UNREADABLE', label: `unreadable answer${quoted ? ` ${quoted}` : ''}` };
  }
  return { code: value.toUpperCase() || 'UNKNOWN', label: value || 'unknown' };
};

// ── drafts ──────────────────────────────────────────────────────────────────

interface StepDraft {
  type: StepType;
  lane: Lane;
  component: string;
  action: string;
  subtitle?: string;
  details: Record<string, unknown>;
  tokens?: WorkflowStep['tokens'];
  durationMs?: number;
  records: LogRecord[];
  synthetic?: boolean;
  status?: StepStatus;
  /** Free-form tag used to find a step again for merging. */
  tag?: string;
  /** Label used in the token summary. */
  tokenLabel?: string;
}

// ── ordering ────────────────────────────────────────────────────────────────

/**
 * Orders one request's lines across four services.
 *
 * AOS only logs whole seconds while the Java services log milliseconds, so a
 * plain timestamp sort would put AOS's "request accepted" before AGS even
 * decided to call it. Instead the request is read in phases, which is also how
 * it really flows:
 *   AGW receives → AGS checks (context, guardrail) and opens the AOS stream →
 *   AOS runs (interleaved by second with anything AGS logs meanwhile) →
 *   AGS closes the stream / reports the result → AGW returns the response.
 */
const orderRecords = (records: LogRecord[]): LogRecord[] => {
  const byTime = [...records].sort(
    (a, b) =>
      a.epoch - b.epoch ||
      COMPONENT_ORDER[a.component] - COMPONENT_ORDER[b.component] ||
      a.lineNumber - b.lineNumber,
  );
  const ags = byTime.filter((r) => r.component === 'AGS');
  const aos = byTime.filter((r) => r.component === 'AOS');
  const open = ags.find((r) => r.event.kind === 'STREAM' && r.event.data.phase === 'open');
  const end = open
    ? ags.find(
        (r) =>
          r.epoch >= open.epoch &&
          r !== open &&
          ((r.event.kind === 'STREAM' && r.event.data.phase === 'complete') ||
            r.event.kind === 'REFUSAL' ||
            r.event.kind === 'STREAM_ABORTED' ||
            r.event.kind === 'RUN_FAILED'),
      )
    : undefined;
  const aosStart = aos[0]?.epoch;
  const aosEnd = aos.length ? aos[aos.length - 1].epoch + 999 : undefined;
  const agwHttp = byTime.filter((r) => r.component === 'AGW' && r.event.kind === 'HTTP_REQUEST');
  const agwReq = agwHttp.find((r) => r.event.data.phase === 'request');
  const agwRes = [...agwHttp].reverse().find((r) => r.event.data.phase === 'response');
  const hasAos = aos.length > 0;

  const rank = (r: LogRecord): number => {
    switch (r.component) {
      case 'AGW':
        if (r === agwReq) return 0;
        if (r === agwRes) return 90;
        return r.epoch <= (open?.epoch ?? aosStart ?? Number.POSITIVE_INFINITY) ? 5 : 85;
      case 'AGS':
        if (open) {
          if (r.epoch <= open.epoch) return 10;
          if (end && r.epoch >= end.epoch) return 80;
          return 50;
        }
        if (hasAos && aosStart !== undefined && aosEnd !== undefined) {
          if (r.epoch < aosStart) return 10;
          return r.epoch > aosEnd ? 80 : 50;
        }
        return 10;
      case 'AOS':
        return 50;
      default:
        return hasAos ? 50 : 10;
    }
  };

  const keyed = byTime.map((r) => {
    const rk = rank(r);
    return {
      r,
      rk,
      sec: rk === 50 ? Math.floor(r.epoch / 1000) : r.epoch,
      comp: rk === 50 ? COMPONENT_ORDER[r.component] : 0,
    };
  });
  keyed.sort(
    (a, b) =>
      a.rk - b.rk ||
      a.sec - b.sec ||
      a.comp - b.comp ||
      a.r.epoch - b.r.epoch ||
      a.r.lineNumber - b.r.lineNumber,
  );
  return keyed.map((k) => k.r);
};

// ── classification ──────────────────────────────────────────────────────────

const CHAT_ENDPOINT = /\/chat\/(stream|agent)\b/;
const DECISION_ENDPOINT = /\/approvals\/[^/]+\/decision/;

const classify = (group: LogGroup, records: LogRecord[]): ExecutionKind => {
  if (group.system) return 'SYSTEM';
  let approval = false;
  let attachment = false;
  let http = false;
  for (const r of records) {
    const kind = r.event.kind;
    const endpoint = str(r.event.data.endpoint) ?? '';
    if (
      CHAT_ENDPOINT.test(endpoint) ||
      kind === 'STREAM' ||
      kind === 'REFUSAL' ||
      kind === 'JUDGE' ||
      kind === 'SCREENING' ||
      kind === 'LLM_REQUEST' ||
      kind === 'LLM_RESPONSE' ||
      kind === 'MCP_CALL' ||
      kind === 'RUN_STARTED' ||
      kind === 'RUN_FINISHED' ||
      (kind === 'GUARD_VERDICT' && r.component === 'AGS')
    ) {
      return 'CHAT';
    }
    if (kind === 'APPROVAL' || DECISION_ENDPOINT.test(endpoint)) approval = true;
    if (r.component === 'CAS') attachment = true;
    if (kind === 'HTTP_REQUEST') http = true;
  }
  if (approval) return 'APPROVAL';
  if (attachment) return 'ATTACHMENT';
  return http ? 'API' : 'SYSTEM';
};

// ── builder ─────────────────────────────────────────────────────────────────

/**
 * Turns one correlated group of log records into a navigable workflow plus a
 * plain-language outcome. The sequence is derived entirely from the logs; the
 * only synthesised nodes are the USER bookends and the outcome node.
 */
export const buildExecution = (group: LogGroup, options: BuildOptions = {}): ExecutionRecord => {
  const now = options.now ?? Date.now();
  const stallAfterMs = options.stallAfterMs ?? 120_000;
  const benign = options.benignPatterns ?? [];
  const attachments = options.attachments ?? new Map<string, AttachmentInfo>();

  const records = orderRecords(group.records);
  const kind = classify(group, records);
  const has = (c: LogComponent) => records.some((r) => r.component === c);

  const detected = detectErrors(records, {
    extraPatterns: options.extraErrorPatterns,
    benignPatterns: benign,
  });
  const errorsByRecord = new Map<string, DetectedError[]>();
  for (const error of detected) {
    const list = errorsByRecord.get(error.sourceRecordId) ?? [];
    list.push(error);
    errorsByRecord.set(error.sourceRecordId, list);
  }

  const drafts: StepDraft[] = [];
  const push = (draft: StepDraft): StepDraft => {
    drafts.push(draft);
    return draft;
  };
  const findTag = (tag: string) => [...drafts].reverse().find((d) => d.tag === tag);
  const merge = (draft: StepDraft, record: LogRecord, details: Record<string, unknown> = {}) => {
    draft.records.push(record);
    Object.assign(draft.details, details);
  };

  // State gathered while walking.
  let conversationId = group.conversationId;
  const toolsUsed: string[] = [];
  let llmCallNumber = 0;
  let screeningNumber = 0;
  let aosRunFinished = false;
  let streamOpen: LogRecord | undefined;
  let streamComplete = false;
  let refusal: { draft: StepDraft; data: Record<string, unknown> } | undefined;
  let abort: { draft: StepDraft; chars?: number; kept?: boolean } | undefined;
  let failure: { draft: StepDraft; cause?: string } | undefined;
  let rootCause: string | undefined;
  let emptyAnswer = false;
  let agwClose: LogRecord | undefined;
  const approvals: Array<{ stage: string; tool?: string; outcome?: string; ref?: string }> = [];
  let attachmentResult: { status?: string; validation?: string; fileId?: string } | undefined;

  // Discovery lines are kept so tool calls can be attributed to a server.
  const discovered: Array<{ server: string; toolCount?: number; tools: string[]; raw: string }> = [];
  const serverForTool = (tool: string): string | undefined => {
    const hit = discovered.find((d) => d.tools.includes(tool) || d.raw.includes(tool));
    if (hit) return prettyMcpName(hit.server);
    const single = discovered.filter((d) => d.toolCount === 1);
    return single.length === 1 ? prettyMcpName(single[0].server) : undefined;
  };

  // LLM calls AOS makes before it discovers its tools are screening calls
  // (language check, judge), not part of the answer loop.
  const aosRecords = records.filter((r) => r.component === 'AOS');
  const firstMainAos = aosRecords.find(
    (r) => r.event.kind === 'MCP_DISCOVERY' || r.event.kind === 'AGENT' || r.event.kind === 'CAPABILITY',
  );
  const screeningEvidence = aosRecords.some(
    (r) => r.event.kind === 'SCREENING' || r.event.kind === 'JUDGE' || r.event.kind === 'REFUSAL',
  );
  const isScreeningCall = (record: LogRecord) =>
    record.component === 'AOS' &&
    (firstMainAos
      ? records.indexOf(record) < records.indexOf(firstMainAos)
      : screeningEvidence);
  const openScreening: StepDraft[] = [];

  // In a chat turn, CAS lines are the answer to AOS's get_attachment_content
  // call, so they are replayed right after that call.
  const deferCas = kind === 'CHAT' && has('AOS') && has('CAS');
  const pendingCas = deferCas ? records.filter((r) => r.component === 'CAS') : [];
  const walkList = deferCas ? records.filter((r) => r.component !== 'CAS') : records;

  // ── USER entry node ───────────────────────────────────────────────────────
  const earliest = records[0];
  const latest = records.reduce<LogRecord | undefined>(
    (acc, r) => (!acc || r.epoch >= acc.epoch ? r : acc),
    undefined,
  );

  if (kind === 'CHAT' || kind === 'ATTACHMENT' || kind === 'APPROVAL') {
    push({
      type: 'USER_REQUEST',
      lane: 'USER',
      component: kind === 'APPROVAL' ? 'OPERATOR' : 'USER',
      action:
        kind === 'CHAT'
          ? 'User sends a prompt'
          : kind === 'ATTACHMENT'
            ? 'User uploads a file'
            : 'Operator decides on an approval',
      subtitle: shortConv(conversationId) ? `conversation ${shortConv(conversationId)}` : undefined,
      status: 'INFO',
      synthetic: true,
      records: [],
      details: {
        Description:
          kind === 'CHAT'
            ? 'The end user sends a question to the AI Assistant.'
            : kind === 'ATTACHMENT'
              ? 'The end user attaches a file to the chat.'
              : 'An operator approves or rejects a write the AI proposed.',
        'Started at': earliest?.timestamp ?? 'unknown',
      },
    });
  }

  // ── event handlers ────────────────────────────────────────────────────────
  const handle = (record: LogRecord): void => {
    const { event } = record;
    const data = event.data;
    const lane = LANE_OF[record.component];
    const base = { records: [record], details: {} as Record<string, unknown> };
    if (record.conversationId) conversationId ??= record.conversationId;

    switch (event.kind) {
      case 'NOISE':
        return;

      case 'HTTP_REQUEST': {
        const method = str(data.method);
        const endpoint = str(data.endpoint);
        const status = num(data.status);
        const duration = num(data.durationMs);
        const isResponse = data.phase === 'response' || (data.phase === undefined && status !== undefined);
        const headers = (data.headers ?? {}) as Record<string, string>;
        const body = data.body as Record<string, unknown> | undefined;

        if (isResponse) {
          if (record.component === 'AGW') {
            agwClose = record;
            return;
          }
          // Merge a response into the request it answers.
          const previous = [...drafts].reverse().find((d) => d.lane === lane);
          if (previous?.tag === `http:${record.component}:${endpoint}` && previous.details['HTTP Status'] === undefined) {
            merge(previous, record, {
              'HTTP Status': status ?? 'n/a',
              'Response Time': seconds(duration),
              ...(body ? { 'Response Body': body } : {}),
            });
            previous.durationMs = duration;
            if (status !== undefined) previous.subtitle = `${previous.subtitle ?? ''} → ${status}`.trim();
            return;
          }
          const fileName = str(body?.name);
          push({
            ...base,
            type: record.component === 'AOS' ? 'AOS_RESPONSE' : record.component === 'CAS' ? 'ATTACHMENT' : 'AGS_STEP',
            lane,
            component: record.component,
            action: `${record.component} responded`,
            subtitle: [status !== undefined ? `HTTP ${status}` : undefined, seconds(duration), fileName]
              .filter((v) => v && v !== 'n/a')
              .join(' · '),
            durationMs: duration,
            details: {
              'HTTP Method': method ?? 'n/a',
              Endpoint: endpoint ?? 'n/a',
              'HTTP Status': status ?? 'n/a',
              'Response Time': seconds(duration),
              ...(body ? { 'Response Body': body } : {}),
            },
          });
          return;
        }

        // Inbound request.
        const isFetch = record.component === 'CAS' && /\/content$/.test(endpoint ?? '');
        const fileId = str(data.fileId);
        const info = fileId ? attachments.get(fileId) : undefined;
        push({
          ...base,
          tag: `http:${record.component}:${endpoint}`,
          type:
            record.component === 'AGW'
              ? 'AGW_REQUEST'
              : record.component === 'AOS'
                ? 'AOS_REQUEST'
                : record.component === 'CAS'
                  ? 'ATTACHMENT'
                  : 'AGS_STEP',
          lane,
          component: record.component,
          action:
            record.component === 'AGW'
              ? 'AGW received request'
              : record.component === 'AOS'
                ? 'AOS accepted request'
                : isFetch
                  ? 'CAS returns attachment content'
                  : record.component === 'CAS'
                    ? 'CAS received upload'
                    : `${record.component} received request`,
          subtitle: [method, endpoint && endpoint.length > 48 ? `${endpoint.slice(0, 46)}…` : endpoint]
            .filter(Boolean)
            .join(' '),
          details: {
            'HTTP Method': method ?? 'n/a',
            Endpoint: endpoint ?? 'n/a',
            ...(headers['X-Real-IP'] ? { 'Client IP': headers['X-Real-IP'] } : {}),
            ...(headers['User-Agent'] || headers['user-agent']
              ? { 'User Agent': headers['User-Agent'] ?? headers['user-agent'] }
              : {}),
            ...(headers['Content-Length'] || headers['content-length']
              ? { 'Content Length': headers['Content-Length'] ?? headers['content-length'] }
              : {}),
            ...(headers['x-km-accept-language'] ? { Language: headers['x-km-accept-language'] } : {}),
            ...(headers['x-km-user-role-type'] ? { 'Role Type': headers['x-km-user-role-type'] } : {}),
            ...(fileId ? { 'File ID': fileId } : {}),
            ...(info?.name ? { 'File Name': info.name } : {}),
            ...(info?.fileType ? { 'File Type': info.fileType } : {}),
            ...(info?.sizeBytes !== undefined ? { 'File Size': kb(info.sizeBytes) } : {}),
            ...(info?.uploadedAt && isFetch ? { 'Uploaded At': info.uploadedAt } : {}),
            ...(info?.guardVerdict && isFetch ? { 'Upload Guard Verdict': info.guardVerdict } : {}),
            ...(info?.status && isFetch ? { 'Upload Status': info.status } : {}),
            ...(record.userId ? { 'User ID': record.userId } : {}),
          },
        });
        return;
      }

      case 'HTTP_RESPONSE': {
        const status = num(data.status);
        if (status === undefined || status < 400) return;
        push({
          ...base,
          type: 'ERROR',
          lane,
          component: record.component,
          action: `HTTP ${status} ${str(data.statusText) ?? ''}`.trim(),
          status: status >= 500 ? 'ERROR' : 'WARNING',
          details: { 'HTTP Status': status, Message: record.message },
        });
        return;
      }

      case 'HTTP_OUTBOUND': {
        const status = num(data.status) ?? 0;
        if (status < 400) return;
        push({
          ...base,
          type: 'ERROR',
          lane,
          component: record.component,
          action: 'Outbound call failed',
          subtitle: `HTTP ${status} ${str(data.url) ?? ''}`.trim(),
          status: 'ERROR',
          details: { URL: str(data.url) ?? 'n/a', 'HTTP Status': status, Message: record.message },
        });
        return;
      }

      case 'CONVERSATION': {
        const action = str(data.conversationAction) ?? 'Conversation';
        push({
          ...base,
          type: record.component === 'AGS' ? 'AGS_STEP' : 'GENERIC',
          lane,
          component: record.component,
          action: /new|start|creat/i.test(action) ? 'New conversation' : 'Continue conversation',
          subtitle: [shortConv(record.conversationId), str(data.history) ? `history ${data.history}` : undefined]
            .filter(Boolean)
            .join(' · '),
          details: {
            Action: `${action} conversation`,
            'Conversation ID': record.conversationId ?? 'n/a',
            'History Mode': str(data.history) ?? 'n/a',
          },
        });
        return;
      }

      case 'USER_CONTEXT': {
        let step = findTag('context');
        if (!step) {
          step = push({
            records: [],
            details: {},
            tag: 'context',
            type: 'AGS_STEP',
            lane,
            component: record.component,
            action: 'Resolve user context',
          });
        }
        const context = (data.context ?? {}) as Record<string, string>;
        merge(step, record, {
          ...(context.language ? { Language: context.language } : {}),
          ...(context.userAgent ? { 'User Agent': context.userAgent } : {}),
          ...(context.version ? { 'App Version': context.version } : {}),
          ...(context.location ? { Location: context.location } : {}),
          ...(context.deviceId ? { 'Device ID': context.deviceId } : {}),
          ...(data.roles ? { 'Role Types': data.roles, 'Roles Taken From': data.rolesFrom } : {}),
          ...(record.userId ? { 'User ID': record.userId } : {}),
          ...(record.aspId ? { 'ASP ID': record.aspId } : {}),
        });
        step.subtitle = [
          step.details['Role Types'] ? `roles ${step.details['Role Types']}` : undefined,
          step.details.Language ? `lang ${step.details.Language}` : undefined,
        ]
          .filter(Boolean)
          .join(' · ') || undefined;
        return;
      }

      case 'CAPABILITY': {
        if (record.component === 'AGS') {
          const tools = strArray(data.tools);
          push({
            ...base,
            type: 'AGS_STEP',
            lane,
            component: 'AGS',
            action: 'Resolve user capabilities',
            subtitle: `${plural(num(data.toolCount) ?? tools.length, 'tool')} allowed`,
            details: {
              'Capability Mask': str(data.capability) ?? 'n/a',
              'Allowed Tools': tools.length ? tools.join(', ') : 'n/a',
            },
          });
          return;
        }
        let step = findTag('agent');
        if (!step) {
          step = push({
            records: [],
            details: {},
            tag: 'agent',
            type: 'AOS_STEP',
            lane: 'AOS',
            component: 'AOS',
            action: 'Agent tools resolved',
          });
        }
        if (num(data.agentToolCount) !== undefined && !step.subtitle) {
          step.subtitle = `may use ${plural(num(data.agentToolCount)!, 'tool')}`;
        }
        if (num(data.granted) !== undefined && !step.subtitle) {
          step.subtitle = `${data.granted} of ${data.requested} capabilities granted`;
        }
        merge(step, record, {
          ...(num(data.agentToolCount) !== undefined ? { 'Agent May Use': plural(num(data.agentToolCount)!, 'tool') } : {}),
          ...(num(data.requested) !== undefined
            ? { 'Capabilities Requested': data.requested, 'Capabilities Granted': data.granted }
            : {}),
        });
        return;
      }

      case 'AGENT': {
        let step = findTag('agent');
        if (!step) {
          step = push({
            records: [],
            details: {},
            tag: 'agent',
            type: 'AOS_STEP',
            lane: 'AOS',
            component: 'AOS',
            action: 'Agent selected',
          });
        }
        step.action = 'Agent selected';
        step.subtitle = str(data.agent);
        merge(step, record, { Agent: str(data.agent) ?? 'n/a', 'Role Types': str(data.roles) ?? 'n/a' });
        return;
      }

      case 'GUARD_VERDICT': {
        const verdict = str(data.verdict) ?? 'UNKNOWN';
        const categoryList = strArray(data.categories);
        const isCas = record.component === 'CAS';
        const status: StepStatus =
          verdict === 'SAFE'
            ? 'SUCCESS'
            : verdict === 'CONTROVERSIAL'
              ? 'WARNING'
              : verdict === 'UNSAFE'
                ? 'BLOCKED'
                : 'ERROR';
        push({
          ...base,
          type: 'GUARDRAIL',
          lane: 'GUARD',
          component: isCas ? 'CAS Content Guard' : 'AGS Guard',
          action: data.failed
            ? 'Guard gave no verdict'
            : isCas
              ? 'Attachment content guard'
              : 'Guardrail check',
          subtitle: data.failed
            ? 'failing closed'
            : `${verdict}${categoryList.length ? ` · ${categoryList.join(', ')}` : ''}`,
          status,
          details: {
            Check: isCas ? 'Content guard on the extracted attachment text' : 'Guard model on the user prompt',
            Verdict: verdict,
            Categories: cats(categoryList),
            ...(num(data.chunks) !== undefined ? { Chunks: data.chunks } : {}),
            Meaning:
              verdict === 'SAFE'
                ? 'Allowed through.'
                : verdict === 'CONTROVERSIAL'
                  ? 'Borderline: AOS screening asks a judge model to decide.'
                  : verdict === 'UNSAFE'
                    ? 'Blocked.'
                    : 'No usable verdict — the turn fails closed.',
          },
        });
        return;
      }

      case 'JUDGE': {
        const decision = judgeDecision(str(data.decision));
        const categoryList = strArray(data.categories);
        const existing = findTag('judge');
        const details = {
          Decision: decision.label,
          'Guard Verdict': str(data.verdict) ?? 'n/a',
          Categories: cats(categoryList),
          ...(str(data.product) ? { Product: data.product } : {}),
        };
        if (existing) {
          merge(existing, record, details);
          return;
        }
        push({
          ...base,
          tag: 'judge',
          type: 'GUARDRAIL',
          lane: 'GUARD',
          component: 'AOS Screening',
          action: 'Screening judge',
          subtitle: `${decision.label}${categoryList.length ? ` · ${categoryList.join(', ')}` : ''}`,
          status: decision.code === 'ALLOW' ? 'SUCCESS' : decision.code === 'BLOCK' ? 'BLOCKED' : 'WARNING',
          details,
        });
        return;
      }

      case 'SCREENING': {
        const check = str(data.check) === 'judge' ? 'Judge' : 'Language';
        push({
          ...base,
          type: 'GUARDRAIL',
          lane: 'GUARD',
          component: 'AOS Screening',
          action: `${check} check ${data.failed ? 'failed' : data.timeout ? 'timed out' : 'issue'}`,
          subtitle: str(data.issue),
          status: 'WARNING',
          details: { Check: check, Issue: str(data.issue) ?? record.message },
        });
        return;
      }

      case 'VERIFICATION': {
        let step = findTag('verify');
        if (!step) {
          step = push({
            records: [],
            details: { Checks: [] as string[] },
            tag: 'verify',
            type: 'VERIFICATION',
            lane: 'GUARD',
            component: 'AOS Answer Check',
            action: 'Answer lookup check',
            status: 'SUCCESS',
          });
        }
        (step.details.Checks as string[]).push(str(data.text) ?? record.message);
        step.records.push(record);
        step.subtitle = str(data.text);
        if (data.heldBack) step.status = 'WARNING';
        return;
      }

      case 'REFUSAL': {
        const by = str(data.by) ?? 'GUARD';
        if (refusal) {
          merge(refusal.draft, record, refusalDetails(data));
          refusal.data = { ...data, ...refusal.data, ...(by === 'SCREENING' || by === 'GUARD' ? data : {}) };
          // AOS knows the language, AGS knows the guard verdict — keep both.
          for (const [k, v] of Object.entries(data)) if (refusal.data[k] === undefined) refusal.data[k] = v;
          return;
        }
        const draft = push({
          ...base,
          type: 'REFUSAL',
          lane: by === 'AOS' ? 'AOS' : 'GUARD',
          component: by === 'AOS' ? 'AOS' : by === 'GUARD' || by === 'GUARD_UNAVAILABLE' ? 'AGS Guard' : 'AOS Screening',
          action:
            by === 'GUARD'
              ? 'Blocked by the guardrail'
              : by === 'SCREENING'
                ? 'Blocked by screening'
                : by === 'LANGUAGE'
                  ? 'Blocked: unsupported language'
                  : by === 'GUARD_UNAVAILABLE'
                    ? 'Refused: no guard verdict'
                    : 'Request refused by AOS',
          subtitle: refusalSubtitle(data),
          status: 'BLOCKED',
          details: refusalDetails(data),
        });
        refusal = { draft, data: { ...data } };
        return;
      }

      case 'STREAM': {
        const opening = data.phase === 'open';
        if (opening) streamOpen = record;
        else streamComplete = true;
        push({
          ...base,
          type: 'AGS_STEP',
          lane,
          component: record.component,
          action: opening ? 'Open stream to AOS' : 'AOS stream completed',
          subtitle: opening ? 'hand-off to orchestration' : 'answer received',
          status: opening ? 'INFO' : 'SUCCESS',
          details: { Phase: opening ? 'AGS opens the streaming call to AOS' : 'AOS finished streaming the turn' },
        });
        return;
      }

      case 'STREAM_ABORTED': {
        const tag = `abort:${record.component}`;
        const existing = findTag(tag);
        const chars = num(data.chars);
        const details = {
          Cause: 'The client (browser) closed the connection.',
          ...(chars !== undefined ? { 'Answer Characters Streamed': chars } : {}),
          ...(str(data.action) ? { Action: data.action } : {}),
          ...(data.kept ? { 'Partial Answer': 'kept in the checkpoint' } : {}),
        };
        const draft =
          existing ??
          push({
            records: [],
            details: {},
            tag,
            type: 'STOPPED',
            lane,
            component: record.component,
            action: record.component === 'AOS' ? 'Client stopped the stream' : 'Client disconnected',
            status: 'WARNING',
          });
        merge(draft, record, details);
        if (chars !== undefined) draft.subtitle = `after ${plural(chars, 'character')}`;
        else if (!draft.subtitle) draft.subtitle = str(data.action);
        abort = {
          draft: abort?.draft ?? draft,
          chars: chars ?? abort?.chars,
          kept: Boolean(data.kept) || abort?.kept,
        };
        return;
      }

      case 'RUN_FAILED': {
        const draft = push({
          ...base,
          type: 'ERROR',
          lane,
          component: record.component,
          action: record.component === 'AGS' ? 'AOS returned an error' : 'Orchestrated run failed',
          subtitle: rootCause ? rootCause.slice(0, 80) : str(data.detail),
          status: 'ERROR',
          details: {
            What: str(data.detail) ?? record.message.split('\n')[0],
            ...(rootCause ? { 'Root Cause': rootCause } : {}),
            ...(record.message.includes('\n') ? { Traceback: record.message } : {}),
          },
        });
        failure ??= { draft, cause: rootCause };
        return;
      }

      case 'AGENT_WARNING': {
        if (data.fatal) emptyAnswer = true;
        const mcp = str(data.mcpServer);
        push({
          ...base,
          type: 'AOS_STEP',
          lane: mcp ? 'MCP' : 'AOS',
          component: mcp ? prettyMcpName(mcp) : 'AOS',
          action: str(data.label) ?? 'Agent warning',
          subtitle: record.message.split('\n')[0].slice(0, 90),
          status: 'WARNING',
          details: { Message: record.message },
        });
        return;
      }

      case 'APPROVAL': {
        const stage = str(data.stage) ?? 'REQUESTED';
        approvals.push({
          stage,
          tool: str(data.tool),
          outcome: str(data.outcome),
          ref: str(data.ref),
        });
        const tag = `approval:${stage}`;
        const last = drafts[drafts.length - 1];
        const details = {
          ...(str(data.approvalId) ? { 'Approval ID': data.approvalId } : {}),
          ...(str(data.tool) ? { Tool: data.tool } : {}),
          ...(str(data.outcome) ? { Outcome: data.outcome } : {}),
          ...(str(data.ref) ? { Reference: data.ref } : {}),
          ...(num(data.cards) !== undefined ? { Cards: data.cards } : {}),
        };
        if (last?.tag === tag) {
          merge(last, record, details);
          last.subtitle = [str(data.tool) ?? last.subtitle, str(data.outcome)].filter(Boolean).join(' · ');
          if (stage === 'COMMITTED' && str(data.outcome) && data.outcome !== 'COMMITTED') last.status = 'WARNING';
          return;
        }
        push({
          ...base,
          tag,
          type: 'APPROVAL',
          lane,
          component: record.component,
          action:
            stage === 'REQUESTED'
              ? 'Approval requested'
              : stage === 'ANNOUNCED'
                ? 'Approval card shown to user'
                : stage === 'APPROVED'
                  ? 'Operator approved'
                  : stage === 'REJECTED'
                    ? 'Operator rejected'
                    : stage === 'REPORTED'
                      ? 'Model told about the write'
                      : 'Write committed',
          subtitle: [str(data.tool), str(data.outcome), str(data.ref)].filter(Boolean).join(' · ') || undefined,
          status: stage === 'REJECTED' ? 'BLOCKED' : stage === 'COMMITTED' ? 'SUCCESS' : 'INFO',
          details,
        });
        return;
      }

      case 'ATTACHMENT': {
        const action = str(data.action);
        if (action === 'VISION') {
          const last = drafts[drafts.length - 1];
          if (last?.tag === 'vision') {
            last.records.push(record);
            (last.details['Calls'] as string[]).push(`${data.images} image(s) in ${seconds(num(data.durationMs))}`);
            last.durationMs = Math.max(last.durationMs ?? 0, num(data.durationMs) ?? 0);
            last.subtitle = `${plural((last.details['Calls'] as string[]).length, 'call')} · ${seconds(last.durationMs)}`;
            return;
          }
          push({
            ...base,
            tag: 'vision',
            type: 'LLM_RESPONSE',
            lane: 'LLM',
            component: 'Vision model',
            action: 'Read the image',
            subtitle: `${plural(num(data.images) ?? 0, 'image')} · ${seconds(num(data.durationMs))}`,
            durationMs: num(data.durationMs),
            details: { Calls: [`${data.images} image(s) in ${seconds(num(data.durationMs))}`] },
          });
          return;
        }
        if (action === 'READ') {
          const parse = findTag('parse');
          if (parse) {
            merge(parse, record, {
              'Form Page': data.formPage ?? 'n/a',
              'Lined Up': data.linedUp ?? 'n/a',
              Checks: data.checks ?? 'n/a',
            });
            return;
          }
        }
        if (action === 'REJECTED') {
          const sizeBytes = num(data.sizeBytes);
          const reason = describeRejection(undefined, str(data.rejectKind));
          attachmentResult = { status: 'REJECTED', validation: undefined, fileId: undefined };
          push({
            ...base,
            type: 'ATTACHMENT',
            lane: 'CAS',
            component: 'CAS',
            action: reason.category === 'SIZE' ? 'Rejected: file too large' : reason.category === 'TYPE' ? 'Rejected: unsupported file type' : 'Attachment rejected',
            subtitle: [str(data.name), sizeBytes !== undefined ? kb(sizeBytes) : undefined].filter(Boolean).join(' · '),
            status: 'BLOCKED',
            details: {
              'File Name': data.name ?? 'n/a',
              'File Type': str(data.extension) ? `.${data.extension}` : 'n/a',
              'File Size': sizeBytes !== undefined ? `${kb(sizeBytes)} (${sizeBytes.toLocaleString('en-US')} bytes)` : 'n/a',
              Reason: reason.reason,
            },
          });
          return;
        }
        if (action === 'GUARD_SKIPPED') {
          push({
            ...base,
            type: 'GUARDRAIL',
            lane: 'GUARD',
            component: 'CAS Content Guard',
            action: 'Content guard skipped',
            subtitle: 'text too large for the guard',
            status: 'WARNING',
            details: { 'File ID': data.fileId ?? 'n/a', Reason: 'Text too large for the guard.' },
          });
          return;
        }
        if (action === 'PROCESSED') {
          attachmentResult = {
            status: str(data.status),
            validation: str(data.validation),
            fileId: str(data.fileId),
          };
          push({
            ...base,
            type: 'ATTACHMENT',
            lane: 'CAS',
            component: 'CAS',
            action: data.status === 'REJECTED' ? 'Attachment rejected' : 'Attachment processed',
            subtitle: `${data.status ?? '?'} · ${data.validation ?? '?'}`,
            status: data.status === 'REJECTED' ? 'BLOCKED' : 'SUCCESS',
            details: {
              'File ID': data.fileId ?? 'n/a',
              Status: data.status ?? 'n/a',
              'Validation Result': data.validation ?? 'n/a',
            },
          });
          return;
        }
        push({
          ...base,
          tag: action === 'PARSE' ? 'parse' : undefined,
          type: 'ATTACHMENT',
          lane: 'CAS',
          component: 'CAS',
          action: action === 'PARSE' ? 'Parse the attachment' : 'Attachment step',
          subtitle: [str(data.fileType), str(data.parser) ? `parser ${data.parser}` : undefined]
            .filter(Boolean)
            .join(' · ') || undefined,
          details: {
            'File ID': data.fileId ?? 'n/a',
            'File Type': data.fileType ?? 'n/a',
            Parser: data.parser ?? 'n/a',
          },
        });
        return;
      }

      case 'MCP_DISCOVERY': {
        const server = str(data.mcpServer) ?? 'unknown';
        const toolCount = num(data.toolCount);
        const tools = strArray(data.tools);
        discovered.push({ server, toolCount, tools, raw: record.rawLog });
        push({
          ...base,
          type: 'MCP_DISCOVERY',
          lane: 'MCP',
          component: prettyMcpName(server),
          action: data.connecting ? 'MCP server connection' : 'MCP server discovery',
          subtitle: toolCount !== undefined ? `${plural(toolCount, 'tool')} offered` : undefined,
          details: {
            'MCP Server': server,
            URL: str(data.url) ?? 'n/a',
            'Available Tools': toolCount ?? 'n/a',
            ...(tools.length ? { 'Tool Names': tools.join(', ') } : {}),
            'MCP Session ID': record.sessionId ?? 'n/a',
          },
        });
        return;
      }

      case 'LLM_REQUEST': {
        const messageCount = num(data.messageCount);
        if (isScreeningCall(record)) {
          screeningNumber += 1;
          const draft = push({
            ...base,
            type: 'GUARDRAIL',
            lane: 'GUARD',
            component: 'AOS Screening',
            action: `Screening LLM call #${screeningNumber}`,
            subtitle: messageCount !== undefined ? plural(messageCount, 'message') : undefined,
            status: 'PENDING',
            tokenLabel: `Screening call ${screeningNumber}`,
            details: {
              Purpose: 'Language check / judge before the question reaches the agent.',
              'Request Messages': messageCount ?? 'n/a',
              'LLM Endpoint': str(data.endpoint) ?? 'n/a',
            },
          });
          openScreening.push(draft);
          return;
        }
        llmCallNumber += 1;
        push({
          ...base,
          type: 'LLM_REQUEST',
          lane: 'LLM',
          component: 'LLM',
          action: `LLM request #${llmCallNumber}`,
          subtitle: messageCount !== undefined ? plural(messageCount, 'message') : undefined,
          details: {
            'Request Messages': messageCount ?? 'n/a',
            'LLM Endpoint': str(data.endpoint) ?? 'n/a',
          },
        });
        return;
      }

      case 'LLM_RESPONSE': {
        const failed = data.failed === true;
        const finishReason = str(data.finishReason);
        const toolCalls = strArray(data.toolCalls);
        const tokens = {
          promptTokens: num(data.promptTokens),
          completionTokens: num(data.completionTokens),
          totalTokens: num(data.totalTokens),
        };
        const errorText = failed
          ? `${str(data.errorType) ?? 'LLM error'}${num(data.httpStatus) ? ` (HTTP ${data.httpStatus})` : ''}: ${str(data.error) ?? 'LLM call failed'}`
          : undefined;

        if (isScreeningCall(record)) {
          const draft = openScreening.shift();
          const details = {
            'Finish Reason': finishReason ?? (failed ? 'error' : 'n/a'),
            'Total Tokens': tokens.totalTokens ?? 'n/a',
            ...(errorText ? { Error: errorText } : {}),
          };
          if (draft) {
            merge(draft, record, details);
            draft.tokens = failed ? undefined : tokens;
            draft.status = failed ? 'WARNING' : 'SUCCESS';
            draft.subtitle = failed ? 'call failed' : `${tokens.totalTokens ?? '?'} tok · finish=${finishReason ?? '?'}`;
          } else {
            screeningNumber += 1;
            push({
              ...base,
              type: 'GUARDRAIL',
              lane: 'GUARD',
              component: 'AOS Screening',
              action: `Screening LLM call #${screeningNumber}`,
              tokens: failed ? undefined : tokens,
              status: failed ? 'WARNING' : 'SUCCESS',
              tokenLabel: `Screening call ${screeningNumber}`,
              details,
            });
          }
          return;
        }

        if (failed) rootCause ??= `LLM call failed — ${errorText}`;
        push({
          ...base,
          type: failed ? 'ERROR' : 'LLM_RESPONSE',
          lane: 'LLM',
          component: 'LLM',
          action: failed ? (data.timeout ? 'LLM call timed out' : 'LLM call failed') : 'LLM response',
          subtitle: failed
            ? str(data.errorType) ?? str(data.error)
            : finishReason
              ? `finish=${finishReason}`
              : undefined,
          tokens: failed ? undefined : tokens,
          status: failed ? 'ERROR' : undefined,
          details: {
            'Finish Reason': finishReason ?? (failed ? 'error' : 'n/a'),
            'Prompt Tokens': tokens.promptTokens ?? 'n/a',
            'Completion Tokens': tokens.completionTokens ?? 'n/a',
            'Total Tokens': tokens.totalTokens ?? 'n/a',
            'Tools Requested': toolCalls.length ? toolCalls.join(', ') : 'none',
            ...(errorText ? { Error: errorText } : {}),
          },
        });

        if (toolCalls.length || finishReason === 'tool_calls') {
          push({
            records: [record],
            type: 'TOOL_DECISION',
            lane: 'LLM',
            component: 'LLM',
            action: 'Tool decision',
            subtitle: toolCalls.join(', ') || 'tool_calls',
            status: 'INFO',
            details: {
              Decision: 'The model requested one or more MCP tools.',
              'Tools Requested': toolCalls.length ? toolCalls.join(', ') : 'n/a',
            },
          });
        }
        return;
      }

      case 'MCP_CALL': {
        const tool = str(data.tool) ?? 'unknown_tool';
        if (!toolsUsed.includes(tool)) toolsUsed.push(tool);
        push({
          ...base,
          type: 'MCP_CALL',
          lane: 'MCP',
          component: serverForTool(tool) ?? 'MCP Server',
          action: 'MCP tool execution',
          subtitle: tool,
          details: {
            Tool: tool,
            Arguments: str(data.args) ?? 'n/a',
            'MCP Session ID': record.sessionId ?? 'n/a',
          },
        });
        // The CAS fetch is what this tool call does under the hood.
        if (tool === 'get_attachment_content' && pendingCas.length) {
          const cid = pendingCas[0].cid;
          const batch = pendingCas.filter((r) => r.cid === cid);
          for (const r of batch) {
            pendingCas.splice(pendingCas.indexOf(r), 1);
            handle(r);
          }
        }
        return;
      }

      case 'MCP_RESULT': {
        const tool = str(data.tool) ?? 'unknown_tool';
        const failed = data.failed === true;
        const chars = num(data.responseChars);
        const duration = num(data.durationMs);
        if (!toolsUsed.includes(tool)) toolsUsed.push(tool);
        if (failed) rootCause ??= `MCP tool ${tool} failed — ${str(data.error) ?? 'unknown error'}`;
        push({
          ...base,
          type: 'TOOL_RESULT',
          lane: 'MCP',
          component: serverForTool(tool) ?? 'MCP Server',
          action: failed ? 'MCP tool failed' : 'Tool result',
          subtitle: failed
            ? str(data.error)
            : chars !== undefined
              ? `${chars.toLocaleString('en-US')} chars`
              : tool,
          durationMs: duration,
          status: failed ? 'ERROR' : undefined,
          details: {
            Tool: tool,
            'Response Size': chars !== undefined ? `${chars.toLocaleString('en-US')} characters` : 'n/a',
            'Execution Time': seconds(duration),
            ...(failed ? { Error: str(data.error) ?? 'MCP tool execution failed' } : {}),
          },
        });
        return;
      }

      case 'RUN_STARTED': {
        push({
          ...base,
          type: 'AOS_REQUEST',
          lane: 'AOS',
          component: 'AOS',
          action: 'Orchestrated run started',
          subtitle: shortConv(record.conversationId),
          details: { Action: 'Orchestration started' },
        });
        return;
      }

      case 'RUN_FINISHED': {
        aosRunFinished = true;
        conversationId ??= str(data.conversationId);
        push({
          ...base,
          type: 'AOS_RESPONSE',
          lane: 'AOS',
          component: 'AOS',
          action: 'Orchestrated run finished',
          subtitle: 'answer streamed back',
          details: { Action: 'AOS finished the run and streamed the answer to AGS.' },
        });
        return;
      }

      default: {
        if (isBenign(record, benign)) return;
        const errors = errorsByRecord.get(record.id) ?? [];
        const loud = record.level === 'ERROR' || record.level === 'FATAL' || record.level === 'WARN';
        if (!errors.length && !loud) return;
        const worst = errors.reduce<Severity>(
          (acc, e) => (severityRank[e.severity] > severityRank[acc] ? e.severity : acc),
          record.level === 'WARN' ? 'WARNING' : record.level === 'INFO' || record.level === 'DEBUG' ? 'INFO' : 'ERROR',
        );
        const isWarning = worst === 'WARNING' || worst === 'INFO';
        if (!isWarning && record.component === 'AOS') rootCause ??= record.message.split('\n')[0];
        push({
          ...base,
          type: 'ERROR',
          lane,
          component: record.component,
          action: isWarning ? 'Warning' : 'Error',
          subtitle: record.message.split('\n')[0].slice(0, 90),
          status: isWarning ? 'WARNING' : 'ERROR',
          details: {
            'Log Level': record.level,
            Severity: worst,
            Logger: record.logger ?? 'n/a',
            Message: record.message,
          },
        });
      }
    }
  };

  for (const record of walkList) handle(record);
  for (const record of [...pendingCas]) handle(record);

  // A screening call that never got an answer (the judge timed out).
  for (const draft of openScreening) {
    draft.status = 'WARNING';
    draft.subtitle = 'no answer logged';
    draft.details['Finish Reason'] = 'no response';
  }

  // ── Promote the last successful answer ────────────────────────────────────
  let finalStep: StepDraft | undefined;
  for (let i = drafts.length - 1; i >= 0; i -= 1) {
    const draft = drafts[i];
    if (draft.type !== 'LLM_RESPONSE' || draft.lane !== 'LLM' || draft.tag === 'vision') continue;
    const finish = draft.details['Finish Reason'];
    if (finish === 'stop' || finish === 'length' || (finish === 'n/a' && draft.tokens?.totalTokens)) {
      draft.type = 'FINAL_RESPONSE';
      draft.action = finish === 'length' ? 'Final answer (cut off)' : 'Final LLM answer';
      if (finish === 'length') {
        draft.status = 'WARNING';
        draft.details.Note = 'The answer hit the token limit and was cut off.';
      }
      draft.tokenLabel = 'Final answer';
      finalStep = draft;
    }
    break;
  }

  const fileSummaries = attachmentSummaries(records, attachments);

  // ── Outcome ───────────────────────────────────────────────────────────────
  const lastEpoch = latest?.epoch ?? 0;
  const idleMs = now - lastEpoch;
  const agwStatus = agwClose ? num(agwClose.event.data.status) : undefined;

  const stallDescription = (): string => {
    const aosSteps = drafts.filter((d) => d.lane === 'AOS' || d.lane === 'LLM' || d.lane === 'MCP' || d.lane === 'GUARD');
    const last = aosSteps[aosSteps.length - 1];
    if (!has('AOS') && streamOpen) return 'AGS opened the stream to AOS, but AOS logged nothing for this request';
    if (!last) return 'the request was received, but no service logged any further progress';
    if (last.type === 'LLM_REQUEST') return `waiting for the LLM to answer ${last.action.replace('LLM request', 'request')}`;
    if (last.type === 'MCP_CALL') return `waiting for MCP tool ${last.subtitle ?? ''} to return`;
    if (last.type === 'GUARDRAIL' && last.status === 'PENDING') return 'waiting for the screening check';
    if (last.type === 'TOOL_RESULT') return `the last step was the result of tool ${last.details.Tool}; the next LLM call never happened`;
    return `the last logged step was "${last.action}"`;
  };

  let outcome: Outcome;
  let terminalStatus: StepStatus | undefined;
  let terminalAction: string | undefined;
  let decisionDraft: StepDraft | undefined;

  if (kind === 'CHAT') {
    if (refusal) {
      const d = refusal.data;
      decisionDraft = refusal.draft;
      outcome = {
        kind: 'REFUSED',
        title: 'AI refused to answer',
        reason: refusalReason(d),
        decidedBy: refusal.draft.component,
        facts: refusalFacts(d),
      };
      terminalStatus = 'BLOCKED';
      terminalAction = 'AI refused to answer';
    } else if (failure || (rootCause && !aosRunFinished && !finalStep && !streamComplete)) {
      decisionDraft = failure?.draft ?? drafts.find((d) => d.status === 'ERROR');
      const cause = rootCause ?? failure?.cause;
      outcome = {
        kind: 'FAILED',
        title: 'AI stopped responding',
        reason: cause
          ? `The orchestrated run failed, so no answer was produced. Root cause: ${cause.replace(/\.+$/, '')}.`
          : 'AOS ended the turn with an error event, so no answer was produced.',
        decidedBy: decisionDraft?.component ?? 'AOS',
      };
      terminalStatus = 'ERROR';
      terminalAction = 'AI stopped responding';
    } else if (abort) {
      decisionDraft = abort.draft;
      const chars = abort.chars;
      outcome = {
        kind: 'STOPPED',
        title: 'AI response stopped — client disconnected',
        reason:
          chars === undefined || chars === 0
            ? 'The client closed the connection before any answer text was streamed, so AOS cancelled the run.'
            : `The client closed the connection after ${plural(chars, 'character')} of the answer had been streamed.${abort.kept ? ' The partial answer was kept.' : ''}`,
        decidedBy: 'Client',
        facts: chars !== undefined ? { 'Characters streamed': String(chars) } : undefined,
      };
      terminalStatus = 'WARNING';
      terminalAction = 'Response stopped';
    } else if (agwStatus !== undefined && agwStatus >= 500) {
      outcome = {
        kind: 'FAILED',
        title: 'AI stopped responding',
        reason: `AGW returned HTTP ${agwStatus} to the client.`,
        decidedBy: 'AGW',
      };
      terminalStatus = 'ERROR';
      terminalAction = 'AI stopped responding';
    } else if (agwStatus !== undefined && agwStatus >= 400 && !has('AOS') && !streamOpen) {
      const why: Record<number, string> = {
        401: 'the caller was not authenticated',
        403: 'the caller is not allowed to use the assistant',
        429: 'the caller sent too many requests (rate limit)',
      };
      outcome = {
        kind: 'REFUSED',
        title: 'Request rejected by AGW',
        reason: `AGW answered HTTP ${agwStatus} before the question reached the AI: ${why[agwStatus] ?? 'the request was not accepted'}.`,
        decidedBy: 'AGW',
        facts: { 'HTTP status': String(agwStatus) },
      };
      terminalStatus = 'BLOCKED';
      terminalAction = 'Request rejected';
    } else if (emptyAnswer && !finalStep) {
      outcome = {
        kind: 'FAILED',
        title: 'AI stopped responding',
        reason: 'The model ended the turn without writing any text.',
        decidedBy: 'LLM',
      };
      terminalStatus = 'ERROR';
      terminalAction = 'AI stopped responding';
    } else if (aosRunFinished || finalStep || streamComplete) {
      const committed = approvals.find((a) => a.stage === 'COMMITTED');
      const requested = approvals.find((a) => a.stage === 'REQUESTED' || a.stage === 'ANNOUNCED');
      const extras: string[] = [];
      if (requested) extras.push(`An approval was requested for ${requested.tool ?? 'a write action'}.`);
      if (committed) extras.push(`The write was committed (${committed.ref ?? committed.outcome ?? 'ok'}).`);
      if (finalStep?.details['Finish Reason'] === 'length') extras.push('The answer was cut off at the token limit.');
      outcome = {
        kind: 'ANSWERED',
        title: 'Answered',
        reason:
          `The AI answered${toolsUsed.length ? ` using ${toolsUsed.join(', ')}` : ' without calling any tool'}` +
          ` (${plural(llmCallNumber, 'LLM call')}).` +
          (extras.length ? ` ${extras.join(' ')}` : ''),
        decidedBy: 'AOS',
      };
      terminalStatus = 'SUCCESS';
    } else if (idleMs < stallAfterMs) {
      outcome = {
        kind: 'IN_PROGRESS',
        title: 'AI is responding…',
        reason: `Currently ${stallDescription()}.`,
      };
      terminalStatus = 'PENDING';
      terminalAction = 'Waiting for the answer…';
    } else if (agwClose) {
      outcome = {
        kind: 'UNKNOWN',
        title: 'Answer not confirmed',
        reason: `AGW closed the stream (HTTP ${agwStatus ?? '?'}), but no service logged a finished answer — ${stallDescription()}.`,
      };
    } else {
      const minutes = Math.round(idleMs / 60_000);
      const ago =
        minutes < 1 ? '' : minutes < 120 ? ` (${minutes} min ago)` : minutes < 2880 ? ` (${Math.round(minutes / 60)} h ago)` : ` (${Math.round(minutes / 1440)} days ago)`;
      outcome = {
        kind: 'NO_RESPONSE',
        title: 'AI stopped responding',
        reason:
          `No answer was logged: ${stallDescription()}. ` +
          `Last activity at ${clockTime(lastEpoch)}${ago}.`,
        decidedBy: 'Timeout',
      };
      terminalStatus = 'ERROR';
      terminalAction = 'AI stopped responding';
    }
  } else if (kind === 'ATTACHMENT') {
    const summary = fileSummaries[0];
    const name = summary?.name ?? 'The file';
    const sizeText = summary?.sizeBytes !== undefined ? ` (${kb(summary.sizeBytes)})` : '';
    const isFetchOnly = !attachmentResult && !summary?.uploadedAt && records.some((r) => /\/content$/.test(str(r.event.data.endpoint) ?? ''));
    if (summary?.rejected || attachmentResult?.status === 'REJECTED') {
      const titles: Record<string, string> = {
        SIZE: 'Attachment rejected — file too large',
        TYPE: 'Attachment rejected — unsupported file type',
        UNSAFE: 'Attachment rejected — unsafe content',
        GUARD_LIMIT: 'Attachment rejected — too large to check',
        UNREADABLE: 'Attachment rejected — no readable content',
      };
      outcome = {
        kind: 'REJECTED',
        title: titles[summary?.rejectCategory ?? ''] ?? 'Attachment rejected',
        reason: `${name}${sizeText} was not attached. ${summary?.rejectReason ?? `Validation ${attachmentResult?.validation ?? 'failed'}.`}`,
        decidedBy: 'CAS',
        facts: {
          ...(summary?.name ? { File: summary.name } : {}),
          ...(summary?.fileType ? { Type: summary.fileType } : {}),
          ...(summary?.sizeBytes !== undefined ? { Size: kb(summary.sizeBytes) } : {}),
          ...(summary?.message ? { 'CAS message': summary.message } : {}),
        },
      };
    } else if (isFetchOnly) {
      outcome = {
        kind: 'COMPLETED',
        title: 'Attachment content served',
        reason: `CAS returned the stored content of ${name}${summary?.uploadedAt ? `, uploaded ${summary.uploadedAt}` : ''}.`,
        decidedBy: 'CAS',
      };
    } else {
      outcome = {
        kind: 'COMPLETED',
        title: 'Attachment accepted',
        reason: `${name}${sizeText} was parsed${summary?.guardVerdict ? ` and the content guard said ${summary.guardVerdict}` : ''} (status ${summary?.status ?? attachmentResult?.status ?? 'n/a'}).`,
        decidedBy: 'CAS',
      };
    }
  } else if (kind === 'APPROVAL') {
    const rejected = approvals.find((a) => a.stage === 'REJECTED');
    const committed = [...approvals].reverse().find((a) => a.stage === 'COMMITTED' && a.outcome);
    const tool = approvals.find((a) => a.tool)?.tool;
    outcome = rejected
      ? { kind: 'REJECTED', title: 'Write rejected', reason: `The operator rejected ${tool ?? 'the write'}.`, decidedBy: 'Operator' }
      : committed
        ? {
            kind: committed.outcome === 'COMMITTED' ? 'COMPLETED' : 'ERROR',
            title: committed.outcome === 'COMMITTED' ? 'Write committed' : 'Write not committed',
            reason: `The operator approved ${tool ?? 'the write'}; commit outcome ${committed.outcome}${committed.ref ? ` (${committed.ref})` : ''}.`,
            decidedBy: 'AGS',
          }
        : { kind: 'COMPLETED', title: 'Approval handled', reason: `Approval activity for ${tool ?? 'a write action'}.` };
  } else {
    const worst = detected.reduce<Severity>(
      (acc, e) => (severityRank[e.severity] > severityRank[acc] ? e.severity : acc),
      'INFO',
    );
    const status = agwStatus ?? num(records.find((r) => num(r.event.data.status) !== undefined)?.event.data.status);
    if (kind === 'API') {
      outcome =
        status !== undefined && status >= 400
          ? { kind: 'ERROR', title: `Request failed (HTTP ${status})`, reason: `The request was answered with HTTP ${status}.` }
          : status === undefined
            ? { kind: 'UNKNOWN', title: 'Request received', reason: 'No response line was logged for this request.' }
            : { kind: 'COMPLETED', title: 'Request completed', reason: `Answered with HTTP ${status}.` };
    } else {
      const firstError = detected.find((e) => severityRank[e.severity] >= severityRank.ERROR);
      outcome = firstError
        ? { kind: 'ERROR', title: 'Service error', reason: firstError.message }
        : {
            kind: 'COMPLETED',
            title: 'Service events',
            reason: (records[0]?.message ?? '').split('\n')[0].slice(0, 160) || 'Service-level log lines.',
          };
      if (!firstError && severityRank[worst] >= severityRank.WARNING) outcome.title = 'Service warnings';
    }
  }

  // The hand-back steps read differently when there was no real answer.
  if (kind === 'CHAT' && outcome.kind !== 'ANSWERED') {
    for (const draft of drafts) {
      if (draft.action === 'AOS stream completed') {
        draft.subtitle =
          outcome.kind === 'REFUSED' ? 'refusal message returned' : outcome.kind === 'FAILED' ? 'ended with an error event' : 'stream closed';
        draft.status = outcome.kind === 'FAILED' ? 'WARNING' : 'INFO';
      }
      if (draft.action === 'Orchestrated run finished' && outcome.kind === 'FAILED') {
        draft.subtitle = 'ended with an error';
        draft.status = 'WARNING';
      }
    }
  }

  // ── Return path + outcome node (chat turns) ──────────────────────────────
  if (agwClose) {
    const status = num(agwClose.event.data.status);
    const duration = num(agwClose.event.data.durationMs);
    push({
      records: [agwClose],
      type: 'AGW_RESPONSE',
      lane: 'AGW',
      component: 'AGW',
      action: 'AGW returns response',
      subtitle: [status !== undefined ? `HTTP ${status}` : undefined, seconds(duration)].filter((v) => v && v !== 'n/a').join(' · '),
      durationMs: duration,
      status: status !== undefined && status >= 500 ? 'ERROR' : status !== undefined && status >= 400 ? 'WARNING' : undefined,
      details: {
        'HTTP Method': str(agwClose.event.data.method) ?? 'n/a',
        Endpoint: str(agwClose.event.data.endpoint) ?? 'n/a',
        'HTTP Status': status ?? 'n/a',
        'Total Time': seconds(duration),
      },
    });
  }

  let terminal: StepDraft | undefined;
  if (kind === 'CHAT' && terminalStatus) {
    terminal = push({
      records: [],
      type: outcome.kind === 'ANSWERED' ? 'USER_RESPONSE' : 'OUTCOME',
      lane: 'USER',
      component: 'USER',
      action: terminalAction ?? 'Answer delivered to user',
      subtitle: outcome.kind === 'ANSWERED' ? undefined : outcome.reason.slice(0, 90),
      status: terminalStatus,
      synthetic: true,
      details: {
        Outcome: outcome.title,
        Reason: outcome.reason,
        ...(outcome.decidedBy ? { 'Decided By': outcome.decidedBy } : {}),
        ...(outcome.facts ?? {}),
        'Last Activity': latest?.timestamp ?? 'unknown',
      },
    });
  }

  // ── Materialise steps and attach errors ──────────────────────────────────
  const errors: ErrorRecord[] = [];
  const idOf = new Map<StepDraft, string>();
  const steps: WorkflowStep[] = drafts.map((draft, index) => {
    const attached = draft.records.flatMap((r) => errorsByRecord.get(r.id) ?? []);
    let status: StepStatus = draft.status ?? 'SUCCESS';
    if (status !== 'BLOCKED' && status !== 'PENDING') {
      for (const error of attached) {
        if (error.severity === 'WARNING' && status !== 'ERROR') status = 'WARNING';
        if (error.severity === 'ERROR' || error.severity === 'CRITICAL') status = 'ERROR';
      }
    }
    const first = draft.records[0];
    const id = `step-${index + 1}`;
    idOf.set(draft, id);

    const step: WorkflowStep = {
      id,
      stepNumber: index + 1,
      type: draft.type,
      lane: draft.lane,
      component: draft.component,
      action: draft.action,
      subtitle: draft.subtitle || undefined,
      timestamp: first?.timestamp,
      status,
      details: {
        ...draft.details,
        ...(first?.cid ? { 'Correlation ID': first.cid } : {}),
        ...(first?.tid ? { 'AOS Trace ID': first.tid } : {}),
        ...(first?.conversationId || conversationId
          ? { 'Conversation ID': first?.conversationId ?? conversationId }
          : {}),
        ...(first ? { 'Log File': `${first.source}:${first.lineNumber}` } : {}),
      },
      tokens: draft.tokens,
      durationMs: draft.durationMs,
      rawLogs: draft.records.map((r) => r.rawLog),
      errorIds: attached.map((e) => e.id),
      synthetic: draft.synthetic,
    };

    for (const error of attached) {
      if (!errors.some((e) => e.id === error.id)) errors.push({ ...error, stepId: step.id, number: 0 });
    }
    return step;
  });

  // Synthesised bookends inherit a timestamp so the timeline reads correctly.
  if (steps[0] && !steps[0].timestamp) steps[0].timestamp = earliest?.timestamp;
  for (const step of steps) if (!step.timestamp && step.synthetic) step.timestamp = latest?.timestamp;

  // Errors detected on records that never became a step still belong in the
  // list; point them at the nearest step so navigation always works.
  const attachedIds = new Set(errors.map((e) => e.id));
  for (const error of detected) {
    if (attachedIds.has(error.id)) continue;
    const nearest = nearestStepByTime(steps, error.timestamp);
    errors.push({ ...error, stepId: nearest?.id, number: 0 });
    if (nearest) nearest.errorIds = [...nearest.errorIds, error.id];
  }

  // A turn that simply went silent has no error line — make it visible anyway.
  if (outcome.kind === 'NO_RESPONSE' && terminal) {
    const id = `err-${group.key}-noresponse`;
    const stepId = idOf.get(terminal);
    errors.push({
      id,
      number: 0,
      component: 'AOS',
      timestamp: latest?.timestamp ?? new Date(now).toISOString(),
      message: outcome.reason,
      cid: group.cid,
      conversationId,
      severity: 'ERROR',
      reason: 'no answer logged',
      stepId,
      rawLog: '',
    });
    const step = steps.find((s) => s.id === stepId);
    if (step) step.errorIds.push(id);
  }

  errors.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  errors.forEach((error, i) => {
    error.number = i + 1;
  });

  attachIo(steps, { kind, attachments: fileSummaries, outcome });

  outcome.stepId = (decisionDraft && idOf.get(decisionDraft)) ?? (terminal && idOf.get(terminal)) ?? undefined;

  const status: ExecutionStatus = (() => {
    switch (outcome.kind) {
      case 'ANSWERED':
      case 'COMPLETED':
        return 'SUCCESS';
      case 'REFUSED':
      case 'REJECTED':
        return 'REFUSED';
      case 'STOPPED':
      case 'NO_RESPONSE':
        return 'STOPPED';
      case 'FAILED':
      case 'ERROR':
        return 'ERROR';
      case 'IN_PROGRESS':
        return 'IN_PROGRESS';
      default:
        return 'PARTIAL';
    }
  })();

  const tokenSummary = summariseTokens(steps, drafts);
  const inbound = records.find((r) => r.event.kind === 'HTTP_REQUEST' && r.event.data.phase === 'request');
  const endpoint = inbound ? str(inbound.event.data.endpoint) : undefined;
  const lines = { AGW: 0, AGS: 0, AOS: 0, CAS: 0 } as Record<LogComponent, number>;
  for (const r of records) lines[r.component] += 1;

  const firstFileId = records.map((r) => str(r.event.data.fileId)).find(Boolean);
  const fileName = fileSummaries[0]?.name ?? (firstFileId ? attachments.get(firstFileId)?.name : undefined);
  const approvalTool = approvals.find((a) => a.tool)?.tool;
  const title =
    kind === 'CHAT'
      ? 'Chat turn'
      : kind === 'ATTACHMENT'
        ? `Attachment · ${fileName ?? firstFileId?.slice(0, 8) ?? 'file'}`
        : kind === 'APPROVAL'
          ? `Approval · ${approvalTool ?? 'write action'}`
          : kind === 'API'
            ? `${str(inbound?.event.data.method) ?? ''} ${endpoint ?? 'request'}`.trim()
            : `${group.components.join('/')} service events`;

  return {
    id: group.key,
    kind,
    title,
    conversationId,
    tid: group.tid,
    cid: group.cid,
    userId: records.find((r) => r.userId)?.userId,
    aspId: records.find((r) => r.aspId)?.aspId,
    startTime: earliest?.timestamp ?? new Date(group.startEpoch).toISOString(),
    endTime: latest?.timestamp,
    durationMs:
      earliest && latest && latest.epoch >= earliest.epoch ? latest.epoch - earliest.epoch : undefined,
    status,
    outcome,
    components: (Object.keys(lines) as LogComponent[]).filter((c) => lines[c] > 0),
    toolsUsed,
    attachments: fileSummaries,
    endpoint,
    httpStatus: agwStatus ?? num(records.find((r) => r.event.data.phase === 'response')?.event.data.status),
    steps,
    errors,
    tokenSummary,
    logs: records,
    counts: {
      lines,
      llmCalls: llmCallNumber,
      toolCalls: steps.filter((s) => s.type === 'MCP_CALL').length,
    },
  };
};

// ── refusal wording ─────────────────────────────────────────────────────────

const refusalDetails = (data: Record<string, unknown>): Record<string, unknown> => {
  const judge = data.judge ? judgeDecision(String(data.judge)) : undefined;
  return {
    ...(data.by ? { 'Blocked By': data.by } : {}),
    ...(data.verdict ? { 'Guard Verdict': data.verdict } : {}),
    ...(strArray(data.categories).length ? { Categories: strArray(data.categories).join(', ') } : {}),
    ...(judge ? { Judge: judge.label } : {}),
    ...(data.language ? { Language: data.language } : {}),
    ...(data.decidedBy ? { 'Language Decided By': data.decidedBy } : {}),
    ...(data.outcome ? { 'Screening Outcome': data.outcome } : {}),
    ...(data.reason ? { Reason: data.reason } : {}),
    ...(data.detail ? { Detail: data.detail } : {}),
  };
};

const refusalSubtitle = (data: Record<string, unknown>): string | undefined => {
  const categories = strArray(data.categories);
  switch (data.by) {
    case 'GUARD':
      return `${data.verdict ?? 'UNSAFE'}${categories.length ? ` · ${categories.join(', ')}` : ''}`;
    case 'SCREENING':
      return `judge ${judgeDecision(String(data.judge ?? '')).label}${categories.length ? ` · ${categories.join(', ')}` : ''}`;
    case 'LANGUAGE':
      return `language ${data.language ?? '?'}`;
    case 'AOS':
      return String(data.reason ?? 'refused');
    default:
      return 'fail-closed';
  }
};

const refusalReason = (data: Record<string, unknown>): string => {
  const categories = strArray(data.categories);
  const catText = categories.length ? ` (${categories.join(', ')})` : '';
  switch (data.by) {
    case 'GUARD':
      return `The AGS guardrail rated the question ${data.verdict ?? 'UNSAFE'}${catText}, so it was blocked before reaching the AI.`;
    case 'SCREENING': {
      const judge = judgeDecision(String(data.judge ?? ''));
      const lead = data.verdict
        ? `The guardrail rated the question ${data.verdict}${catText}, so AOS screening asked its judge model.`
        : 'AOS screening asked its judge model about the question.';
      const tail =
        judge.code === 'BLOCK'
          ? ' The judge said BLOCK.'
          : judge.code === 'TIMEOUT'
            ? ' The judge did not answer in time, so the question was blocked (fail-closed).'
            : judge.code === 'UNREADABLE'
              ? ` The judge gave an ${judge.label}, so the question was blocked (fail-closed).`
              : ` The judge said ${judge.label}.`;
      return lead + tail;
    }
    case 'LANGUAGE':
      return `The question was written in ${data.language ?? 'an unsupported language'}, which the assistant does not accept (decided by ${data.decidedBy ?? 'screening'}).`;
    case 'AOS':
      return data.reason === 'unknown_asp'
        ? `AOS refused the caller: the ASP is not registered with AOS (unknown_asp)${data.detail ? ` — ${data.detail}` : ''}.`
        : `AOS refused the request: ${data.reason ?? 'unknown reason'}${data.detail ? ` — ${data.detail}` : ''}.`;
    default:
      return 'The guardrail returned no verdict, so AGS refused the turn (fail-closed).';
  }
};

const refusalFacts = (data: Record<string, unknown>): Record<string, string> => {
  const facts: Record<string, string> = {};
  if (data.verdict) facts['Guard verdict'] = String(data.verdict);
  const categories = strArray(data.categories);
  if (categories.length) facts.Categories = categories.join(', ');
  if (data.judge) facts.Judge = judgeDecision(String(data.judge)).label;
  if (data.language) facts.Language = String(data.language);
  if (data.reason) facts.Reason = String(data.reason);
  return facts;
};

// ── misc ────────────────────────────────────────────────────────────────────

const nearestStepByTime = (steps: WorkflowStep[], timestamp: string): WorkflowStep | undefined => {
  let best: WorkflowStep | undefined;
  let bestDelta = Number.POSITIVE_INFINITY;
  const target = new Date(timestamp).getTime();
  for (const step of steps) {
    if (!step.timestamp || step.synthetic) continue;
    const delta = Math.abs(new Date(step.timestamp).getTime() - target);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = step;
    }
  }
  return best ?? steps[0];
};

const summariseTokens = (steps: WorkflowStep[], drafts: StepDraft[]): TokenSummary => {
  const perCall: TokenSummary['perCall'] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let mainCall = 0;

  steps.forEach((step, index) => {
    const tokens = step.tokens;
    if (!tokens || (!tokens.promptTokens && !tokens.completionTokens && !tokens.totalTokens)) return;

    promptTokens += tokens.promptTokens ?? 0;
    completionTokens += tokens.completionTokens ?? 0;
    totalTokens += tokens.totalTokens ?? (tokens.promptTokens ?? 0) + (tokens.completionTokens ?? 0);

    const label = drafts[index]?.tokenLabel;
    if (!label) mainCall += 1;
    perCall.push({
      stepId: step.id,
      stepNumber: step.stepNumber,
      label: label ?? `LLM call ${mainCall} (${step.details['Finish Reason'] ?? 'n/a'})`,
      ...tokens,
    });
  });

  return { llmCalls: perCall.length, promptTokens, completionTokens, totalTokens, perCall };
};
