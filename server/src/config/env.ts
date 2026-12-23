import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import type { LogComponent } from '../types';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const str = (key: string, fallback = ''): string => (process.env[key] ?? fallback).trim();
const num = (key: string, fallback: number): number => {
  const raw = str(key);
  const parsed = Number(raw);
  return raw !== '' && Number.isFinite(parsed) ? parsed : fallback;
};

export const COMPONENTS: LogComponent[] = ['AGW', 'AGS', 'AOS', 'CAS'];

export interface ComponentCredentials {
  username: string;
  password?: string;
  privateKey?: Buffer;
  passphrase?: string;
}

const credentialsFor = (component: LogComponent): ComponentCredentials => {
  const prefix = `SSH_${component}`;
  const keyPath = str(`${prefix}_PRIVATE_KEY_PATH`);
  let privateKey: Buffer | undefined;
  if (keyPath) {
    try {
      privateKey = fs.readFileSync(path.resolve(keyPath));
    } catch (err) {
      // Surfaced at connect time rather than crashing boot.
      console.warn(`[config] cannot read private key for ${component}: ${(err as Error).message}`);
    }
  }
  return {
    username: str(`${prefix}_USER`, component.toLowerCase()),
    // A shared SSH_PASSWORD covers every account that has no password of its own.
    password: str(`${prefix}_PASSWORD`) || str('SSH_PASSWORD') || undefined,
    privateKey,
    passphrase: str(`${prefix}_PASSPHRASE`) || undefined,
  };
};

const parsePatterns = (key: string): RegExp[] => {
  const raw = str(key);
  if (!raw) return [];
  return raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((p) => {
      try {
        return [new RegExp(p, 'i')];
      } catch {
        console.warn(`[config] ignoring invalid ${key} entry: ${p}`);
        return [];
      }
    });
};

export interface LogSourceConfig {
  /** The live file — newest day, appended to while the service runs. */
  current: string;
  /** Directory of rotated days. Empty when the service does not rotate. */
  archiveDir: string;
  /** File names in `archiveDir` that count as rotated logs. */
  archivePattern: RegExp;
}

/** Rotated files carry their day in the name, e.g. `cas-2026-12-21-0.log`. */
const DEFAULT_ARCHIVE_PATTERN = '\\d{4}-\\d{2}-\\d{2}(?:-\\d+)?\\.log$';

const sourceFor = (
  component: LogComponent,
  defaults: { current: string; archiveDir: string },
): LogSourceConfig => {
  const rawPattern = str(`${component}_ARCHIVE_PATTERN`, DEFAULT_ARCHIVE_PATTERN);
  let archivePattern: RegExp;
  try {
    archivePattern = new RegExp(rawPattern);
  } catch {
    console.warn(`[config] invalid ${component}_ARCHIVE_PATTERN, using the default`);
    archivePattern = new RegExp(DEFAULT_ARCHIVE_PATTERN);
  }
  return {
    current: str(`${component}_LOG_PATH`, defaults.current),
    archiveDir: str(`${component}_ARCHIVE_DIR`, defaults.archiveDir),
    archivePattern,
  };
};

export const config = {
  port: num('PORT', 4000),
  corsOrigin: str('CORS_ORIGIN', 'http://localhost:5173'),
  apiToken: str('API_TOKEN') || undefined,

  /** Sign-in. Users live in USERS_FILE as scrypt hashes; sessions are signed cookies. */
  auth: {
    usersFile: path.resolve(__dirname, '../..', str('USERS_FILE', 'data/users.json')),
    sessionSecret: str('SESSION_SECRET') || undefined,
    sessionHours: num('SESSION_HOURS', 12),
    rememberDays: num('SESSION_REMEMBER_DAYS', 7),
    secureCookie: str('COOKIE_SECURE', 'auto').toLowerCase(),
  },

  logSource: (str('LOG_SOURCE', 'mock').toLowerCase() === 'ssh' ? 'ssh' : 'mock') as 'ssh' | 'mock',

  ssh: {
    host: str('SSH_HOST', '10.15.22.100'),
    port: num('SSH_PORT', 22311),
    readyTimeout: num('SSH_READY_TIMEOUT_MS', 15000),
  },

  credentials: {
    AGW: credentialsFor('AGW'),
    AGS: credentialsFor('AGS'),
    AOS: credentialsFor('AOS'),
    CAS: credentialsFor('CAS'),
  } as Record<LogComponent, ComponentCredentials>,

  /**
   * Allow-list of readable files. Remote reads are restricted to these exact
   * paths (and to file names in the archive directory that match the archive
   * pattern) — no user input ever reaches the shell command.
   */
  sources: {
    AGW: sourceFor('AGW', {
      current: '/home/agw/log/agw-io-core1-qa-QA-1.log',
      archiveDir: '/home/agw/log/archive',
    }),
    AGS: sourceFor('AGS', {
      current: '/home/ags/log/ags-io-core1-qa-ags.log',
      archiveDir: '/home/ags/log/archive',
    }),
    AOS: sourceFor('AOS', {
      current: '/home/aos/agent-orchestration/logs/uvicorn.log',
      archiveDir: '',
    }),
    CAS: sourceFor('CAS', {
      current: '/home/cas/log/cas.log',
      archiveDir: '/home/cas/log/archive',
    }),
  } as Record<LogComponent, LogSourceConfig>,

  /**
   * How many days of history to load. `0` (the default) loads every rotated
   * file in the archive directories plus the live files.
   */
  historyDays: Math.max(num('HISTORY_DAYS', 0), 0),

  /**
   * Offset of the log server's clock, e.g. `+06:00`. Log lines carry no zone,
   * so without this they are read in the API server's local time zone.
   */
  logTzOffset: /^[+-]\d{2}:\d{2}$/.test(str('LOG_TZ_OFFSET')) ? str('LOG_TZ_OFFSET') : '',

  orphanWindowMs: num('ORPHAN_WINDOW_MS', 120_000),
  groupGapMs: num('GROUP_GAP_MS', 600_000),
  /** A turn with no new log line for this long is reported as "stopped responding". */
  stallAfterMs: num('STALL_AFTER_MS', 120_000),
  /**
   * Hard ceiling on how many executions `/api/logs/latest` will return.
   * `0` (the default) means no ceiling.
   */
  maxExecutions: Math.min(Math.max(num('MAX_EXECUTIONS', 0), 0), 50_000),
  /** Reads within this window of the last one reuse it. */
  cacheTtlMs: num('CACHE_TTL_MS', 10_000),
  /** Forced refreshes closer together than this reuse the last read. */
  minRefreshGapMs: num('MIN_REFRESH_GAP_MS', 2_000),

  extraErrorPatterns: parsePatterns('ERROR_PATTERNS'),
  /** Known-harmless WARN lines that should not be reported as problems. */
  extraBenignPatterns: parsePatterns('BENIGN_PATTERNS'),

  mockDir: path.resolve(__dirname, '../mock'),
} as const;
