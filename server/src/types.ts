/**
 * Shared domain model for the AI Assistant Workflow Simulator.
 * The web app keeps a mirror of these types in web/src/types.ts.
 */

/**
 * The four services whose logs are read.
 *  - AGW  Agent Gateway            (edge: every client request)
 *  - AGS  Agent Governance Service (user context, guardrail, approvals)
 *  - AOS  Agent Orchestration      (screening, LLM loop, MCP tools)
 *  - CAS  Chat Attachment Service  (upload, parsing, content guard)
 */
export type LogComponent = 'AGW' | 'AGS' | 'AOS' | 'CAS';

export type LogLevel =
  | 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL' | 'UNKNOWN';

/** Semantic meaning recovered from a single log line. */
export type EventKind =
  | 'HTTP_REQUEST'
  | 'HTTP_RESPONSE'
  | 'HTTP_OUTBOUND'
  | 'CONVERSATION'
  | 'USER_CONTEXT'
  | 'CAPABILITY'
  | 'AGENT'
  | 'GUARD_VERDICT'
  | 'SCREENING'
  | 'JUDGE'
  | 'REFUSAL'
  | 'VERIFICATION'
  | 'STREAM'
  | 'STREAM_ABORTED'
  | 'RUN_FAILED'
  | 'AGENT_WARNING'
  | 'APPROVAL'
  | 'ATTACHMENT'
  | 'MCP_DISCOVERY'
  | 'MCP_SESSION'
  | 'MCP_CALL'
  | 'MCP_RESULT'
  | 'LLM_REQUEST'
  | 'LLM_RESPONSE'
  | 'RUN_STARTED'
  | 'RUN_FINISHED'
  | 'AUTH'
  | 'NOISE'
  | 'ERROR'
  | 'GENERIC';

export interface ParsedEvent {
  kind: EventKind;
  /** Pattern id that produced this event — useful when debugging the parser. */
  matcher: string;
  data: Record<string, unknown>;
}

export interface LogRecord {
  id: string;
  /** ISO-8601, normalised. */
  timestamp: string;
  /** Exactly as it appeared in the file. */
  rawTimestamp: string;
  /** Milliseconds since epoch, for sorting. */
  epoch: number;
  /** AOS logs whole seconds, the Java services log milliseconds. */
  precision: 'ms' | 's';
  component: LogComponent;
  level: LogLevel;
  /**
   * Correlation id shared by every service for one request
   * (AGW `TID[..]`, AGS `CID[..]`, AOS `CID=..`, CAS `TID[..]`).
   */
  cid?: string;
  /** AOS-internal trace id (`TID=..`). Not shared with other services. */
  tid?: string;
  conversationId?: string;
  sessionId?: string;
  userId?: string;
  aspId?: string;
  /** Java logger / Python logger name. */
  logger?: string;
  /** Message body with the header stripped off. */
  message: string;
  /** The complete original line(s), including any continuation lines. */
  rawLog: string;
  /** Line number inside `source`. */
  lineNumber: number;
  /** File the line came from (basename), e.g. `cas-2026-12-21-0.log`. */
  source: string;
  event: ParsedEvent;
}

export type StepType =
  | 'USER_REQUEST'
  | 'AGW_REQUEST'
  | 'AGW_RESPONSE'
  | 'AGS_STEP'
  | 'AOS_REQUEST'
  | 'AOS_RESPONSE'
  | 'AOS_STEP'
  | 'GUARDRAIL'
  | 'VERIFICATION'
  | 'REFUSAL'
  | 'STOPPED'
  | 'APPROVAL'
  | 'ATTACHMENT'
  | 'MCP_DISCOVERY'
  | 'LLM_REQUEST'
  | 'LLM_RESPONSE'
  | 'TOOL_DECISION'
  | 'MCP_CALL'
  | 'TOOL_RESULT'
  | 'FINAL_RESPONSE'
  | 'ERROR'
  | 'USER_RESPONSE'
  | 'OUTCOME'
  | 'GENERIC';

/** Swimlane the node is drawn in. */
export type Lane = 'USER' | 'AGW' | 'AGS' | 'GUARD' | 'AOS' | 'MCP' | 'LLM' | 'CAS';

export type StepStatus = 'SUCCESS' | 'ERROR' | 'WARNING' | 'BLOCKED' | 'PENDING' | 'INFO';

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface WorkflowStep {
  id: string;
  stepNumber: number;
  type: StepType;
  lane: Lane;
  /** Human readable owner, e.g. "AGW", "AGS Guard", "Portal Guide MCP". */
  component: string;
  /** Short title shown on the node. */
  action: string;
  /** Optional second line on the node. */
  subtitle?: string;
  timestamp?: string;
  status: StepStatus;
  /** Free-form key/value pairs rendered by the details panel. */
  details: Record<string, unknown>;
  tokens?: TokenUsage;
  durationMs?: number;
  /** Raw log lines that produced this step. */
  rawLogs: string[];
  /** Ids of ErrorRecords attached to this step. */
  errorIds: string[];
  /** True when the step was synthesised (USER node, outcome node...). */
  synthetic?: boolean;
  /** What entered this phase and what left it. */
  io?: StepIo;
}

/** One fact on the way into or out of a phase. */
export interface IoItem {
  label: string;
  value: string;
  tone?: 'good' | 'bad' | 'warn';
}

export interface IoSide {
  /** Plain-language sentence: what this is. */
  summary: string;
  items: IoItem[];
  /** The step it came from (entered) or goes to (exited). */
  peer?: { stepId: string; label: string };
}

export interface StepIo {
  entered: IoSide;
  exited: IoSide;
}

export type Severity = 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';

export interface ErrorRecord {
  id: string;
  number: number;
  component: string;
  timestamp: string;
  message: string;
  tid?: string;
  cid?: string;
  conversationId?: string;
  httpStatus?: number;
  endpoint?: string;
  severity: Severity;
  /** Which detector fired. */
  reason: string;
  /** Step to jump to when the error is clicked. */
  stepId?: string;
  rawLog: string;
}

export interface TokenSummary {
  llmCalls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  perCall: Array<{ stepId: string; stepNumber: number; label: string } & TokenUsage>;
}

/** What kind of activity one correlated record is. */
export type ExecutionKind = 'CHAT' | 'ATTACHMENT' | 'APPROVAL' | 'API' | 'SYSTEM';

export type ExecutionStatus =
  | 'SUCCESS'
  | 'REFUSED'
  | 'STOPPED'
  | 'ERROR'
  | 'PARTIAL'
  | 'IN_PROGRESS';

export type OutcomeKind =
  | 'ANSWERED'
  | 'REFUSED'
  | 'STOPPED'
  | 'FAILED'
  | 'NO_RESPONSE'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'REJECTED'
  | 'ERROR'
  | 'UNKNOWN';

/** The plain-language answer to "what happened to this request?". */
export interface Outcome {
  kind: OutcomeKind;
  /** e.g. "AI refused to answer". */
  title: string;
  /** e.g. "Blocked by the AGS guardrail: verdict UNSAFE (PII)". */
  reason: string;
  /** Which service decided. */
  decidedBy?: string;
  /** Step that shows the decision. */
  stepId?: string;
  /** Extra facts (verdict, categories, judge, chars streamed...). */
  facts?: Record<string, string>;
}

/** What is known about one attached file. */
export interface AttachmentSummary {
  fileId?: string;
  name?: string;
  /** MIME type when CAS parsed it, otherwise the extension. */
  fileType?: string;
  extension?: string;
  /** Only logged by CAS for oversized rejections. */
  sizeBytes?: number;
  sizeKb?: number;
  status?: string;
  validation?: string;
  guardVerdict?: string;
  uploadedAt?: string;
  rejected: boolean;
  rejectCategory?: 'SIZE' | 'TYPE' | 'UNSAFE' | 'GUARD_LIMIT' | 'UNREADABLE' | 'OTHER';
  rejectReason?: string;
  /** CAS's own message, spaces restored. */
  message?: string;
}

export interface ExecutionRecord {
  id: string;
  kind: ExecutionKind;
  /** One-line description for the record list. */
  title: string;
  conversationId?: string;
  tid?: string;
  cid?: string;
  userId?: string;
  aspId?: string;
  startTime: string;
  endTime?: string;
  durationMs?: number;
  status: ExecutionStatus;
  outcome: Outcome;
  components: LogComponent[];
  toolsUsed: string[];
  attachments: AttachmentSummary[];
  endpoint?: string;
  httpStatus?: number;
  steps: WorkflowStep[];
  errors: ErrorRecord[];
  tokenSummary: TokenSummary;
  logs: LogRecord[];
  /** Counts for the sidebar summary. */
  counts: { lines: Record<LogComponent, number>; llmCalls: number; toolCalls: number };
}

/** Sidebar-sized projection — no steps, no raw logs. */
export type ExecutionSummary = Omit<ExecutionRecord, 'steps' | 'logs' | 'errors'> & {
  errorCount: number;
  stepCount: number;
};

export interface SourceFileStatus {
  component: LogComponent;
  /** Full path on the log server (or local mock path). */
  path: string;
  /** `current` is the live file, `archive` a rotated day. */
  role: 'current' | 'archive';
  bytes: number;
  lines: number;
  ok: boolean;
  error?: string;
}

export interface SourceStatus {
  source: 'ssh' | 'mock';
  host?: string;
  lastRefresh?: string;
  /** How long the last read took. */
  refreshMs?: number;
  reachable: boolean;
  message?: string;
  /** One entry per component, files folded in. */
  components: Array<{
    component: LogComponent;
    ok: boolean;
    files: number;
    lines: number;
    bytes: number;
    error?: string;
  }>;
  files: SourceFileStatus[];
}
