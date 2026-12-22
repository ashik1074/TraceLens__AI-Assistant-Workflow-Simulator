import type { EventKind, ErrorRecord, LogRecord, Severity } from '../types';
import { DEFAULT_BENIGN_PATTERNS, DEFAULT_ERROR_PATTERNS } from './patterns';

export interface DetectedError extends ErrorRecord {
  /** Log record that triggered the detection — used to attach it to a step. */
  sourceRecordId: string;
}

const severityRank: Record<Severity, number> = {
  INFO: 0,
  WARNING: 1,
  ERROR: 2,
  CRITICAL: 3,
};

const statusOf = (record: LogRecord): number | undefined => {
  const value = record.event.data.status;
  return typeof value === 'number' ? value : undefined;
};

const endpointOf = (record: LogRecord): string | undefined => {
  const value = record.event.data.endpoint;
  return typeof value === 'string' ? value : undefined;
};

/** First meaningful line of the message — stack traces get truncated. */
const summarise = (message: string): string => {
  const firstLine = message.split('\n').find((l) => l.trim().length > 0) ?? message;
  const trimmed = firstLine.trim();
  return trimmed.length > 300 ? `${trimmed.slice(0, 297)}...` : trimmed;
};

/**
 * Decisions, not faults: a refusal or a client hanging up is reported as the
 * outcome of the request, not as an error in it.
 */
const NOT_ERRORS = new Set<EventKind>(['REFUSAL', 'STREAM_ABORTED', 'JUDGE', 'NOISE', 'VERIFICATION']);

export interface DetectOptions {
  extraPatterns?: RegExp[];
  benignPatterns?: RegExp[];
}

export const isBenign = (record: LogRecord, extra: RegExp[] = []): boolean =>
  [...DEFAULT_BENIGN_PATTERNS, ...extra].some((re) => re.test(record.message));

/**
 * Scans parsed records for anything a QA engineer would want flagged:
 * error/warn levels, HTTP 4xx/5xx, explicit failure events, and the
 * configurable text patterns from `DEFAULT_ERROR_PATTERNS` + ERROR_PATTERNS.
 */
export const detectErrors = (
  records: LogRecord[],
  options: DetectOptions = {},
): DetectedError[] => {
  const extra = (options.extraPatterns ?? []).map((re, i) => ({ id: `custom-${i + 1}`, re }));
  const patterns = [...DEFAULT_ERROR_PATTERNS, ...extra];
  const detected: DetectedError[] = [];

  for (const record of records) {
    if (NOT_ERRORS.has(record.event.kind)) continue;
    if (isBenign(record, options.benignPatterns)) continue;
    // Successful outbound calls are noise even when they mention "error".
    if (record.event.kind === 'HTTP_OUTBOUND' && (statusOf(record) ?? 0) < 400) continue;

    let severity: Severity | null = null;
    const reasons: string[] = [];

    if (record.level === 'FATAL') {
      severity = 'CRITICAL';
      reasons.push('log level FATAL/CRITICAL');
    } else if (record.level === 'ERROR') {
      severity = 'ERROR';
      reasons.push('log level ERROR');
    } else if (record.level === 'WARN') {
      severity = 'WARNING';
      reasons.push('log level WARN');
    }

    const status = statusOf(record);
    if (status !== undefined && status >= 400) {
      const httpSeverity: Severity = status >= 500 ? 'ERROR' : 'WARNING';
      reasons.push(`HTTP ${status}`);
      if (!severity || severityRank[httpSeverity] > severityRank[severity]) severity = httpSeverity;
    }

    if (record.event.data.failed === true || record.event.kind === 'RUN_FAILED') {
      reasons.push(`${record.event.kind.toLowerCase()} reported a failure`);
      if (!severity || severityRank.ERROR > severityRank[severity]) severity = 'ERROR';
    }

    if (!severity && record.event.kind !== 'GUARD_VERDICT') {
      for (const pattern of patterns) {
        if (pattern.re.test(record.message)) {
          reasons.push(`pattern:${pattern.id}`);
          // A text match on an otherwise INFO line is a warning, not an error.
          severity = 'WARNING';
          break;
        }
      }
    }

    if (!severity) continue;

    detected.push({
      id: `err-${record.id}`,
      sourceRecordId: record.id,
      number: 0, // assigned once the execution is assembled
      component: record.component,
      timestamp: record.timestamp,
      message: summarise(record.message) || summarise(record.rawLog),
      tid: record.tid,
      cid: record.cid,
      conversationId: record.conversationId,
      httpStatus: status !== undefined && status >= 400 ? status : undefined,
      endpoint: endpointOf(record),
      severity,
      reason: reasons.join(', '),
      rawLog: record.rawLog,
    });
  }

  return detected;
};
