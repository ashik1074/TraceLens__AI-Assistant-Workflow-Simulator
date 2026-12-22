/** Mirror of server/src/types.ts — the API contract between the two packages. */

export type LogComponent = 'AGW' | 'AGS' | 'AOS' | 'CAS';

export type LogLevel = 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL' | 'UNKNOWN';

export interface ParsedEvent {
  kind: string;
  matcher: string;
  data: Record<string, unknown>;
}

export interface LogRecord {
  id: string;
  timestamp: string;
  rawTimestamp: string;
  epoch: number;
  precision: 'ms' | 's';
  component: LogComponent;
  level: LogLevel;
  cid?: string;
  tid?: string;
  conversationId?: string;
  sessionId?: string;
  userId?: string;
  aspId?: string;
  logger?: string;
  message: string;
  rawLog: string;
  lineNumber: number;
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
  component: string;
  action: string;
  subtitle?: string;
  timestamp?: string;
  status: StepStatus;
  details: Record<string, unknown>;
  tokens?: TokenUsage;
  durationMs?: number;
  rawLogs: string[];
  errorIds: string[];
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
  reason: string;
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

export interface Outcome {
  kind: OutcomeKind;
  title: string;
  reason: string;
  decidedBy?: string;
  stepId?: string;
  facts?: Record<string, string>;
}

export interface AttachmentSummary {
  fileId?: string;
  name?: string;
  fileType?: string;
  extension?: string;
  sizeBytes?: number;
  sizeKb?: number;
  status?: string;
  validation?: string;
  guardVerdict?: string;
  uploadedAt?: string;
  rejected: boolean;
  rejectCategory?: 'SIZE' | 'TYPE' | 'UNSAFE' | 'GUARD_LIMIT' | 'UNREADABLE' | 'OTHER';
  rejectReason?: string;
  message?: string;
}

export interface ExecutionRecord {
  id: string;
  kind: ExecutionKind;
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
  counts: { lines: Record<LogComponent, number>; llmCalls: number; toolCalls: number };
}

export type ExecutionSummary = Omit<ExecutionRecord, 'steps' | 'logs' | 'errors'> & {
  errorCount: number;
  stepCount: number;
};

export interface SourceStatus {
  source: 'ssh' | 'mock';
  host?: string;
  lastRefresh?: string;
  refreshMs?: number;
  reachable: boolean;
  message?: string;
  components: Array<{
    component: LogComponent;
    ok: boolean;
    files: number;
    lines: number;
    bytes: number;
    error?: string;
  }>;
  files: Array<{
    component: LogComponent;
    path: string;
    role: 'current' | 'archive';
    bytes: number;
    lines: number;
    ok: boolean;
    error?: string;
  }>;
}

export interface Facets {
  status: Record<ExecutionStatus, number>;
  kind: Record<ExecutionKind, number>;
}

export interface LatestResponse {
  source: SourceStatus;
  total: number;
  matched: number;
  facets: Facets;
  records: ExecutionSummary[];
}

export interface LogFilters {
  q: string;
  component: 'ALL' | LogComponent;
  /** Empty = every status. */
  statuses: ExecutionStatus[];
  /** Empty = every kind. */
  kinds: ExecutionKind[];
  tool: string;
  from: string;
  to: string;
}

export const ALL_COMPONENTS: LogComponent[] = ['AGW', 'AGS', 'AOS', 'CAS'];
