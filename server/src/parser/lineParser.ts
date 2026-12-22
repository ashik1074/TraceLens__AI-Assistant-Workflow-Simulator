import crypto from 'crypto';
import type { LogComponent, LogLevel, LogRecord } from '../types';
import {
  AOS_IDS_RE,
  buildEvent,
  CID_RE,
  CONVERSATION_ID_RES,
  JAVA_FIELD_RE,
  JAVA_HEADER_RE,
  LEVEL_RE,
  SESSION_ID_RES,
  TID_RE,
  TIMESTAMP_RE,
} from './patterns';

const normaliseLevel = (raw?: string): LogLevel => {
  if (!raw) return 'UNKNOWN';
  const upper = raw.toUpperCase();
  if (upper.startsWith('WARN')) return 'WARN';
  if (upper.startsWith('INFO') || upper === 'NOTICE') return 'INFO';
  if (upper === 'CRITICAL' || upper === 'FATAL' || upper === 'SEVERE') return 'FATAL';
  if (upper === 'ERROR') return 'ERROR';
  if (upper === 'DEBUG') return 'DEBUG';
  if (upper === 'TRACE') return 'TRACE';
  return 'UNKNOWN';
};

/** Placeholder ids the services write when a line belongs to no request. */
const cleanId = (value?: string): string | undefined => {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '-' || trimmed === 'None' || trimmed === 'null') return undefined;
  return trimmed;
};

/**
 * Turns "2026-08-27 12:00:07,123" into a real Date. Log files carry no zone,
 * so the value is read in LOG_TZ_OFFSET when configured, otherwise in the API
 * server's local time zone.
 */
const toDate = (raw: string, offset?: string): Date | null => {
  const cleaned = raw.replace(',', '.').replace(' ', 'T');
  const iso = offset ? `${cleaned}${offset}` : cleaned;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

const firstMatch = (line: string, regexes: RegExp[]): string | undefined => {
  for (const re of regexes) {
    const m = line.match(re);
    if (m?.[1]) return m[1];
  }
  return undefined;
};

const hash = (input: string): string =>
  crypto.createHash('sha1').update(input).digest('hex').slice(0, 10);

/** A physical line that starts a new record, vs. a continuation (stack trace). */
export const startsRecord = (line: string): boolean => TIMESTAMP_RE.test(line);

export interface ParseOptions {
  component: LogComponent;
  /** Basename of the file being parsed. */
  source: string;
  /** Line number of the first line of `text` within the original file. */
  startLine?: number;
  /** `+06:00`-style offset applied to zone-less timestamps. */
  tzOffset?: string;
}

/**
 * Parses a chunk of a log file into structured records.
 *
 * Continuation lines (anything not starting with a timestamp — Java stack
 * traces, Python tracebacks) are folded into the record above them so a
 * multi-line exception stays one event.
 */
export const parseLogText = (text: string, options: ParseOptions): LogRecord[] => {
  const { startLine = 1 } = options;
  const lines = text.split(/\r?\n/);
  const records: LogRecord[] = [];

  let current: { headerLine: string; body: string[]; lineNumber: number } | null = null;

  const flush = () => {
    if (!current) return;
    const record = buildRecord(current.headerLine, current.body, current.lineNumber, options);
    if (record) records.push(record);
    current = null;
  };

  lines.forEach((line, idx) => {
    if (line.trim() === '') {
      if (current) current.body.push(line);
      return;
    }
    if (startsRecord(line)) {
      flush();
      current = { headerLine: line, body: [], lineNumber: startLine + idx };
    } else if (current) {
      current.body.push(line);
    } else {
      // Leading fragment (uvicorn's own "INFO:" lines, a truncated tail) —
      // keep it so nothing is lost.
      current = { headerLine: line, body: [], lineNumber: startLine + idx };
    }
  });
  flush();

  return records;
};

interface HeaderParts {
  rawTimestamp: string;
  date: Date | null;
  precision: 'ms' | 's';
  level: LogLevel;
  logger?: string;
  cid?: string;
  tid?: string;
  userId?: string;
  aspId?: string;
  message: string;
}

/** AGW / AGS / CAS: `date time.ms.thread> logger LEVEL - TID[..] - UID[..] - ASP[..] - msg`. */
const parseJavaHeader = (headerLine: string, tzOffset?: string): HeaderParts | null => {
  const m = headerLine.match(JAVA_HEADER_RE);
  if (!m) return null;
  const rawTimestamp = `${m[1]} ${m[2]}.${m[3]}`;
  let rest = m[7] ?? '';
  const fields: Record<string, string | undefined> = {};
  for (let guard = 0; guard < 6; guard += 1) {
    const field = rest.match(JAVA_FIELD_RE);
    if (!field) break;
    fields[field[1]] = cleanId(field[2]);
    rest = rest.slice(field[0].length);
  }
  return {
    rawTimestamp,
    date: toDate(rawTimestamp, tzOffset),
    precision: 'ms',
    level: normaliseLevel(m[6]),
    logger: m[5],
    // AGW and CAS call the shared correlation id TID, AGS calls it CID.
    cid: fields.TID ?? fields.CID,
    userId: fields.UID,
    aspId: fields.ASP,
    message: rest.trimEnd(),
  };
};

/** AOS (uvicorn) and anything else: `date time LEVEL [TID=.. CID=..] logger: msg`. */
const parseGenericHeader = (headerLine: string, tzOffset?: string): HeaderParts => {
  const tsMatch = headerLine.match(TIMESTAMP_RE);
  const rawTimestamp = tsMatch?.[1] ?? '';
  const date = tsMatch ? toDate(tsMatch[1], tsMatch[2] ?? tzOffset) : null;
  let rest = tsMatch ? headerLine.slice(tsMatch[0].length) : headerLine;

  // Level normally sits right after the timestamp; only look at the head of
  // the line so words like "error" inside a message are not mistaken for one.
  const head = rest.slice(0, 40);
  const levelMatch = head.match(LEVEL_RE);
  const level = normaliseLevel(levelMatch?.[1]);
  if (levelMatch) {
    rest = rest.slice(0, levelMatch.index!) + rest.slice(levelMatch.index! + levelMatch[0].length);
  }

  let tid: string | undefined;
  let cid: string | undefined;
  const ids = rest.match(AOS_IDS_RE);
  if (ids) {
    tid = cleanId(ids[1]);
    cid = cleanId(ids[2]);
    rest = rest.replace(AOS_IDS_RE, '');
  } else {
    tid = cleanId(rest.match(TID_RE)?.[1]);
    cid = cleanId(rest.match(CID_RE)?.[1]);
    rest = rest.replace(/\[[^\]\n]*\bTID\s*[=:][^\]\n]*\]/i, '');
  }

  rest = rest.replace(/^[\s:|-]+/, '');
  // "uvicorn: msg" / "httpx: msg" / "mcp.client.sse: msg"
  const loggerMatch = rest.match(/^([A-Za-z_][\w.]*):\s/);
  const logger = loggerMatch?.[1];
  if (loggerMatch) rest = rest.slice(loggerMatch[0].length);

  return {
    rawTimestamp,
    date,
    precision: /[.,]\d/.test(rawTimestamp) ? 'ms' : 's',
    level,
    logger,
    tid,
    cid,
    message: rest.trim(),
  };
};

const buildRecord = (
  headerLine: string,
  body: string[],
  lineNumber: number,
  options: ParseOptions,
): LogRecord | null => {
  const { component, source, tzOffset } = options;
  const rawLog = [headerLine, ...body].join('\n').trimEnd();

  const header =
    (component !== 'AOS' ? parseJavaHeader(headerLine, tzOffset) : null) ??
    parseGenericHeader(headerLine, tzOffset);

  let message = header.message;
  if (body.length) message = `${message}${message ? '\n' : ''}${body.join('\n')}`.trim();
  if (!message && !header.rawTimestamp) return null;

  const event = buildEvent(message || rawLog);

  // CAS creates the correlation id itself on internal calls and logs it once.
  const cid = header.cid ?? (event.data.generatedCid as string | undefined);

  const conversationId = firstMatch(rawLog, CONVERSATION_ID_RES);
  const sessionId = firstMatch(rawLog, SESSION_ID_RES);
  const epoch = header.date ? header.date.getTime() : 0;

  return {
    id: `${component.toLowerCase()}-${hash(`${source}:${lineNumber}:${rawLog}`)}`,
    timestamp: header.date ? header.date.toISOString() : header.rawTimestamp,
    rawTimestamp: header.rawTimestamp,
    epoch,
    precision: header.precision,
    component,
    level: header.level,
    cid,
    tid: header.tid,
    conversationId,
    sessionId,
    userId: header.userId,
    aspId: header.aspId,
    logger: header.logger,
    message,
    rawLog,
    lineNumber,
    source,
    event,
  };
};
