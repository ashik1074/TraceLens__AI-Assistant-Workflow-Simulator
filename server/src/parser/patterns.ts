import type { EventKind, ParsedEvent } from '../types';

/** Leading timestamp, optionally wrapped in brackets. */
export const TIMESTAMP_RE =
  /^\s*\[?(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?)(Z|[+-]\d{2}:?\d{2})?\]?/;

/**
 * Header written by the Java services (AGW, AGS, CAS):
 *   2026-12-22 10:55:07.155.XNIO-1 task-4> c.k.c.l.helper.RequestResponseLogger INFO  - TID[..] - UID[..] - message
 * Thread names may contain spaces, logger names never contain "> ".
 */
export const JAVA_HEADER_RE =
  /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\.(\d{3})\.(.*?)> (\S+)\s+(TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\s+-\s?(.*)$/;

/** `TID[...] - ` / `CID[...] - ` / `UID[...] - ` / `ASP[...] - ` prefixes. */
export const JAVA_FIELD_RE = /^(TID|CID|UID|ASP)\[([^\]]*)\]\s*-\s?/;

/** AOS header block: `[TID=b4fc5881f7a8 CID=261222105538-222ad00]`. */
export const AOS_IDS_RE = /\[TID=([^\s\]]*)\s+CID=([^\s\]]*)\]/;

/** Log level, searched only near the start of the line to avoid false hits. */
export const LEVEL_RE =
  /\b(TRACE|DEBUG|INFO(?:RMATION)?|WARN(?:ING)?|ERROR|FATAL|CRITICAL|SEVERE|NOTICE)\b/;

export const TID_RE = /\bTID\s*[=:]\s*["']?([A-Za-z0-9_.:-]+)/i;
export const CID_RE = /\bCID\s*[=:]\s*["']?([A-Za-z0-9_.:-]+)/i;

export const CONVERSATION_ID_RES = [
  /\bconversation[_\s-]?id\s*[=:]\s*["']?([A-Za-z0-9_-]{6,})/i,
  /\bfor\s+conversation\s+["']?([A-Za-z0-9_-]{6,})/i,
  /\bconversation\s*[=:]\s*["']?([A-Za-z0-9_-]{6,})/i,
];

export const SESSION_ID_RES = [
  /\b(?:mcp[_\s-]?)?session[_\s-]?id\s*[=:]\s*["']?([A-Za-z0-9_.:-]+)/i,
];

const HTTP_VERBS = 'GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const int = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v.replace(/[,_\s]/g, ''));
  return Number.isFinite(n) ? n : undefined;
};

/** "[PII, Jailbreak]" / "null" / "Non-violent Illegal Acts" -> string[] */
const categories = (raw: string | undefined): string[] => {
  if (!raw) return [];
  const cleaned = raw.trim().replace(/^\[|\]$/g, '').trim();
  if (!cleaned || cleaned === 'null' || cleaned === 'None') return [];
  return cleaned.split(/\s*,\s*/).filter(Boolean);
};

/** "a=1 b=two c=absent" -> { a: '1', b: 'two' } (absent values dropped). */
const keyValues = (raw: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(/([\w-]+)=("[^"]*"|\S+)/g)) {
    const value = m[2].replace(/^"|"$/g, '').replace(/,$/, '');
    if (value && value !== 'absent' && value !== 'null') out[m[1]] = value;
  }
  return out;
};

/** "Header:"value", Other:"x"" -> { Header: 'value', Other: 'x' } */
const parseHeaders = (raw: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(/([\w-]+):"([^"]*)"/g)) out[m[1]] = m[2];
  return out;
};

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max)}… (${value.length.toLocaleString('en-US')} chars)` : value;

/** Pulls the readable message out of an OpenAI/LiteLLM error dump. */
const llmErrorSummary = (raw: string): { errorType?: string; error: string; httpStatus?: number } => {
  const type = raw.match(/^\s*([A-Za-z]+Error)\b/)?.[1];
  const code = int(raw.match(/Error code:\s*(\d{3})/)?.[1]);
  const inner = raw.match(/'message':\s*["']([^"']+)/)?.[1];
  // "…access model. This key can only access models=[" -> "…access model."
  const text = (inner ?? raw.replace(/^\s*[A-Za-z]+Error:\s*/, '')).replace(/\s*[^.]*=\[\s*$/, '');
  return {
    errorType: type,
    httpStatus: code,
    error: truncate(text.trim() || 'LLM call failed', 240),
  };
};


// ── CAS messages ────────────────────────────────────────────────────────────

/**
 * CAS's request logger strips every space out of JSON strings, so messages
 * arrive as "Filesizeexceedsthemaximumallowedsizeof1MB". A small dictionary
 * split puts the words back ("File size exceeds the maximum allowed size of 1 MB").
 */
const MESSAGE_WORDS = new Set(
  (
    'a an and are as at be by can cannot check content could corrupt corrupted detected different duplicate empty ' +
    'encrypted error exceed exceeded exceeds exists extension extensions failed file files for format formats from ' +
    'has have image images in invalid is it large larger limit malware many max maximum missing more must name no ' +
    'not of on only or page pages parse parsed password per please protected quota reached read readable rejected ' +
    'safety size smaller supported text than that the this to too try type types unable unreadable unsafe unsupported ' +
    'upload uploaded use user virus was were with allowed accepted blocked guard characters again already'
  ).split(' '),
);

export const unsquash = (raw: string): string => {
  if (!raw || /\s/.test(raw) || raw.length < 10) return raw;
  const lower = raw.toLowerCase();
  const n = raw.length;
  type Cell = { cost: number; tokens: number; prev: number; unknown: boolean };
  const best: Array<Cell | undefined> = new Array(n + 1);
  best[0] = { cost: 0, tokens: 0, prev: -1, unknown: false };
  for (let i = 0; i < n; i += 1) {
    const from = best[i];
    if (!from) continue;
    const relax = (j: number, cost: number, unknown: boolean) => {
      const cell = { cost: from.cost + cost, tokens: from.tokens + 1, prev: i, unknown };
      const current = best[j];
      if (!current || cell.cost < current.cost || (cell.cost === current.cost && cell.tokens < current.tokens)) {
        best[j] = cell;
      }
    };
    for (let len = 1; len <= 14 && i + len <= n; len += 1) {
      if (MESSAGE_WORDS.has(lower.slice(i, i + len))) relax(i + len, 0, false);
    }
    const number = lower.slice(i).match(/^\d+(?:\.\d+)?(?:mb|kb|gb|bytes|b)?/);
    if (number) relax(i + number[0].length, 0, false);
    relax(i + 1, 1, true);
  }
  const pieces: Array<{ text: string; unknown: boolean }> = [];
  for (let j = n; j > 0; ) {
    const cell = best[j]!;
    const text = raw.slice(cell.prev, j);
    if (cell.unknown && pieces[0]?.unknown) pieces[0].text = text + pieces[0].text;
    else pieces.unshift({ text, unknown: cell.unknown });
    j = cell.prev;
  }
  const unknownChars = pieces.filter((p) => p.unknown).reduce((acc, p) => acc + p.text.length, 0);
  if (unknownChars > n * 0.3) return raw;
  return pieces
    .map((p) => p.text.replace(/^(\d+(?:\.\d+)?)(mb|kb|gb)$/i, (_m, num: string, unit: string) => `${num} ${unit.toUpperCase()}`))
    .join(' ');
};

export type RejectCategory = 'SIZE' | 'TYPE' | 'UNSAFE' | 'GUARD_LIMIT' | 'UNREADABLE' | 'OTHER';

/** Turns CAS's rejection message / log wording into a category and a sentence. */
export const describeRejection = (
  message?: string,
  rejectKind?: string,
): { category: RejectCategory; reason: string } => {
  const text = `${rejectKind ?? ''} ${message ?? ''}`.toLowerCase();
  const limit = (message ?? '').match(/(\d+(?:\.\d+)?)\s*(MB|KB|GB)/i);
  if (/oversized|exceeds the maximum|too large(?! for the safety)|size limit/.test(text)) {
    return {
      category: 'SIZE',
      reason: `The file is larger than the allowed upload size${limit ? ` of ${limit[1]} ${limit[2].toUpperCase()}` : ''}.`,
    };
  }
  if (/unsupported|not supported|extension|file type|format/.test(text)) {
    return { category: 'TYPE', reason: 'The file type / extension is not supported.' };
  }
  if (/not allowed by the safety|unsafe/.test(text)) {
    return { category: 'UNSAFE', reason: 'The content guard found the file content unsafe.' };
  }
  if (/too large for the (safety|guard)/.test(text)) {
    return {
      category: 'GUARD_LIMIT',
      reason: 'The extracted text is too large for the safety check, so the file could not be validated.',
    };
  }
  if (/no readable content|unreadable|could not be read/.test(text)) {
    return { category: 'UNREADABLE', reason: 'No readable content could be extracted from the file.' };
  }
  return { category: 'OTHER', reason: message ? `${message}.`.replace(/\.\.$/, '.') : 'CAS rejected the file.' };
};

export interface Matcher {
  id: string;
  kind: EventKind;
  re: RegExp;
  build: (m: RegExpMatchArray, line: string) => Record<string, unknown>;
}

/**
 * Ordered, most-specific-first. The first matcher that hits decides the
 * semantic kind of the line; to support a new log format, add a matcher here
 * and nothing else in the pipeline needs to change.
 */
export const MATCHERS: Matcher[] = [
  // ── Refusals: the request was deliberately not answered ──────────────────
  {
    id: 'ags.refusal.guard',
    kind: 'REFUSAL',
    // Question blocked by the guard, verdict=UNSAFE categories=PII conversationId=…
    re: /Question blocked by the guard,\s*verdict=(\w+)\s+categories=(.*?)\s+conversationId=/i,
    build: (m) => ({ by: 'GUARD', verdict: m[1], categories: categories(m[2]) }),
  },
  {
    id: 'ags.refusal.screening',
    kind: 'REFUSAL',
    // Question blocked by AOS's screening, outcome=blocked judge=BLOCK guardVerdict=CONTROVERSIAL categories=Jailbreak …
    re: /Question blocked by AOS's screening,\s*outcome=(\S+)\s+judge=(.*?)\s+guardVerdict=(\w+)\s+categories=(.*?)\s+conversationId=/i,
    build: (m) => ({
      by: 'SCREENING',
      outcome: m[1],
      judge: m[2],
      verdict: m[3],
      categories: categories(m[4]),
    }),
  },
  {
    id: 'ags.refusal.language',
    kind: 'REFUSAL',
    // Question blocked for its language, language=BANGLISH decidedBy=word list conversationId=…
    re: /Question blocked for its language,\s*language=(\S+)\s+decidedBy=(.*?)\s+conversationId=/i,
    build: (m) => ({ by: 'LANGUAGE', language: m[1], decidedBy: m[2] }),
  },
  {
    id: 'ags.refusal.aos',
    kind: 'REFUSAL',
    // AOS refused the caller, reason=unknown_asp, conversationId=…
    re: /AOS refused the caller,\s*reason=([\w-]+)/i,
    build: (m) => ({ by: 'AOS', reason: m[1] }),
  },
  {
    id: 'ags.refusal.noverdict',
    kind: 'REFUSAL',
    re: /Turn refused for want of a guard verdict/i,
    build: () => ({ by: 'GUARD_UNAVAILABLE' }),
  },
  {
    id: 'aos.refusal.screening',
    kind: 'REFUSAL',
    // Screening stopped the question for conversation X: blocked (language ENGLISH by model, judge BLOCK)
    re: /Screening stopped the question for conversation\s+(\S+?):\s*(\w+)\s*\(language\s+(\S+)\s+by\s+(.*?),\s*judge\s+(.*)\)\s*$/i,
    build: (m) => ({
      by: m[2].toLowerCase() === 'wrong_language' ? 'LANGUAGE' : 'SCREENING',
      outcome: m[2],
      language: m[3],
      decidedBy: m[4],
      judge: m[5] === 'None' ? undefined : m[5],
    }),
  },
  {
    id: 'aos.refusal.request',
    kind: 'REFUSAL',
    // Refusing the request (unknown_asp): ASP '000000000000999' is not registered
    re: /Refusing the request \(([\w-]+)\):\s*(.*)$/i,
    build: (m) => ({ by: 'AOS', reason: m[1], detail: m[2] }),
  },

  // ── Guardrail ────────────────────────────────────────────────────────────
  {
    id: 'ags.guard.none',
    kind: 'GUARD_VERDICT',
    re: /Guard gave no verdict,\s*failing closed/i,
    build: () => ({ verdict: 'NONE', failed: true }),
  },
  {
    id: 'guard.verdict',
    kind: 'GUARD_VERDICT',
    // AGS: Guard verdict=SAFE categories=null conversationId=…
    // CAS: Guard verdict=SAFE categories=[] chunks=1
    re: /Guard verdict=(\w+)\s+categories=(\[[^\]]*\]|.*?)(?:\s+chunks=(\d+))?(?:\s+conversationId=\S+)?\s*$/i,
    build: (m) => ({ verdict: m[1].toUpperCase(), categories: categories(m[2]), chunks: int(m[3]) }),
  },
  {
    id: 'ags.judge.allowed',
    kind: 'JUDGE',
    // AOS's judge allowed a CONTROVERSIAL question, categories=PII judge=ALLOW conversationId=…
    re: /AOS's judge allowed a (\w+) question,\s*categories=(.*?)\s+judge=(\w+)/i,
    build: (m) => ({ decision: m[3].toUpperCase(), verdict: m[1], categories: categories(m[2]) }),
  },
  {
    id: 'aos.judge',
    kind: 'JUDGE',
    // Judge said BLOCK for a CONTROVERSIAL question, categories=Jailbreak product=cms
    re: /Judge said (.+?) for a (\w+) question,\s*categories=(.*?)\s+product=(\S+)/i,
    build: (m) => ({ decision: m[1], verdict: m[2], categories: categories(m[3]), product: m[4] }),
  },
  {
    id: 'aos.screening.issue',
    kind: 'SCREENING',
    // Screening language: unreadable answer '…' / Screening judge: no answer within 2.5s
    // Screening language failed: PermissionDeniedError: …
    re: /Screening (language|judge)( failed)?:\s*(.*)$/i,
    build: (m) => ({
      check: m[1].toLowerCase(),
      failed: Boolean(m[2]),
      issue: m[2] ? llmErrorSummary(m[3]).error : truncate(m[3].trim(), 200),
      timeout: /no answer within/i.test(m[3]),
    }),
  },
  {
    id: 'aos.verification',
    kind: 'VERIFICATION',
    re: /(Lookup check(?: outcome| quick question)?:\s*(.*)|Holding back an answer the lookup check took back\.?)$/i,
    build: (m) => ({
      text: (m[2] ?? m[1]).trim(),
      heldBack: /Holding back/i.test(m[1]),
    }),
  },

  // ── Stopped / failed turns ───────────────────────────────────────────────
  {
    id: 'ags.stream.clientgone',
    kind: 'STREAM_ABORTED',
    re: /Downstream client went away,\s*(keeping the partial answer|cancelling AOS stream)/i,
    build: (m) => ({ by: 'CLIENT', action: m[1] }),
  },
  {
    id: 'aos.stream.clientstopped',
    kind: 'STREAM_ABORTED',
    // Client stopped the stream for conversation X after 0 characters of answer
    re: /Client stopped the stream for conversation\s+(\S+)\s+after\s+([\d,]+)\s+characters?/i,
    build: (m) => ({ by: 'CLIENT', chars: int(m[2]) }),
  },
  {
    id: 'aos.stream.kept',
    kind: 'STREAM_ABORTED',
    re: /Stopped answer for conversation\s+\S+\s+kept in the checkpoint/i,
    build: () => ({ by: 'CLIENT', kept: true }),
  },
  {
    id: 'ags.run.errorevent',
    kind: 'RUN_FAILED',
    re: /AOS ended the turn with an error event/i,
    build: () => ({ detail: 'AOS ended the turn with an error event; AGS stored the turn as FAILED.' }),
  },
  {
    id: 'ags.stream.failed',
    kind: 'RUN_FAILED',
    re: /AOS stream failed/i,
    build: () => ({ detail: 'The stream from AOS failed.' }),
  },
  {
    id: 'aos.run.failed',
    kind: 'RUN_FAILED',
    re: /Orchestrated run failed/i,
    build: () => ({ detail: 'The orchestrated run failed and AOS ended the stream with an error event.' }),
  },

  // ── AGS ↔ AOS stream ─────────────────────────────────────────────────────
  {
    id: 'ags.stream',
    kind: 'STREAM',
    re: /AOS stream (opening|completed)/i,
    build: (m) => ({ phase: m[1].toLowerCase() === 'opening' ? 'open' : 'complete' }),
  },

  // ── Approvals (write actions that need an operator) ──────────────────────
  {
    id: 'approval',
    kind: 'APPROVAL',
    re: /(Approval raised|Proposal accepted|Announcing (\d+) approval card|Approval approved by the operator|Operator approved a write|Operator rejected|Approval rejected|Commit call going out|Commit call reported|Approval outcome recorded|Commit outcome recorded|Approval redeemed|Retired \d+ earlier approval|Told the model about \d+ finished write)/i,
    build: (m, line) => {
      const text = m[1].toLowerCase();
      const stage = /raised|proposal|retired/.test(text)
        ? 'REQUESTED'
        : /announcing/.test(text)
          ? 'ANNOUNCED'
          : /rejected/.test(text)
            ? 'REJECTED'
            : /approved/.test(text)
              ? 'APPROVED'
              : /told the model/.test(text)
                ? 'REPORTED'
                : 'COMMITTED';
      return {
        stage,
        approvalId: line.match(new RegExp(`approvalId=(${UUID})`, 'i'))?.[1],
        tool: line.match(/tool=(\w+)/)?.[1],
        outcome: line.match(/(?:outcome|status)=(\w+)/)?.[1],
        ref: line.match(/ref=(.+?)\s*$/)?.[1],
        cards: int(m[2]),
      };
    },
  },

  // ── AGS user context / capabilities ──────────────────────────────────────
  {
    id: 'ags.context',
    kind: 'USER_CONTEXT',
    // Forwarding to AOS: userAgent=absent version=absent language=en location=absent deviceId=absent
    re: /Forwarding to AOS:\s*(.*)$/i,
    build: (m) => ({ context: keyValues(m[1]) }),
  },
  {
    id: 'ags.roles',
    kind: 'USER_CONTEXT',
    // Role types for AOS: SPA, taken from X-KM-User-Role-Type
    re: /Role types for AOS:\s*(.+?),\s*taken from\s+(\S+)/i,
    build: (m) => ({ roles: m[1].trim(), rolesFrom: m[2] }),
  },
  {
    id: 'ags.capability',
    kind: 'CAPABILITY',
    // User capability for aspId=… conversationId=… capability=FFFF… tools=[a, b, c]
    re: /User capability for aspId=(\S+).*?capability=(\S+)\s+tools=\[([^\]]*)\]?/i,
    build: (m) => {
      const tools = m[3].split(/\s*,\s*/).filter(Boolean);
      return { aspId: m[1], capability: m[2], toolCount: tools.length, tools };
    },
  },
  {
    id: 'conversation.new',
    kind: 'CONVERSATION',
    re: /New conversation started/i,
    build: () => ({ conversationAction: 'New' }),
  },
  {
    id: 'conversation',
    kind: 'CONVERSATION',
    re: /\b(Continuing|Starting|Creating|Resuming|New)\s+conversation\b(?:.*?history=(\w+))?/i,
    build: (m) => ({ conversationAction: m[1], history: m[2] }),
  },

  // ── AOS agent selection / tool budget ────────────────────────────────────
  {
    id: 'aos.agent',
    kind: 'AGENT',
    // ASP 000005000000000, role type(s) SPA -> agent cms.admin
    re: /ASP\s+(\S+),\s*role type\(s\)\s+(.*?)\s*->\s*agent\s+(\S+)/i,
    build: (m) => ({ aspId: m[1], roles: m[2], agent: m[3] }),
  },
  {
    id: 'aos.agent.tools',
    kind: 'CAPABILITY',
    re: /Agent may use (\d+) of them/i,
    build: (m) => ({ agentToolCount: int(m[1]) }),
  },
  {
    id: 'aos.capabilities',
    kind: 'CAPABILITY',
    // Capabilities: 32 requested, 32 granted: …
    re: /Capabilities:\s*(\d+) requested,\s*(\d+) granted/i,
    build: (m) => ({ requested: int(m[1]), granted: int(m[2]) }),
  },
  {
    id: 'aos.agent.warning',
    kind: 'AGENT_WARNING',
    re: /(Tool iteration cap \(\d+\) reached|The model ended the turn with no text|The model requested \d+ tool\(s\) that were not offered|The model repeated \d+ tool call|The model asked for \d+ tool call\(s\) in one round|The model wrote (?:more than )?\d+ characters before calling a tool|MCP server '[^']+' at \S+ is unreachable|server\(s\) unreachable|Capabilities not granted)/i,
    build: (m, line) => {
      const text = m[1];
      const label = /iteration cap/i.test(text)
        ? 'Tool iteration cap reached'
        : /no text/i.test(text)
          ? 'Model returned no text'
          : /not offered/i.test(text)
            ? 'Model asked for an unavailable tool'
            : /repeated/i.test(text)
              ? 'Model repeated a tool call'
              : /in one round/i.test(text)
                ? 'Too many tool calls in one round'
                : /characters before calling/i.test(text)
                  ? 'Text streamed before a tool call'
                  : /unreachable/i.test(text)
                    ? 'MCP server unreachable'
                    : 'Capabilities not granted';
      return {
        label,
        mcpServer: line.match(/MCP server '([^']+)'/)?.[1],
        fatal: /no text/i.test(text),
      };
    },
  },

  // ── Chat attachments (CAS) ───────────────────────────────────────────────
  {
    id: 'cas.parse',
    kind: 'ATTACHMENT',
    re: /Parsing file\.\s*fileId=(\S+)\s+fileType=(\S+)\s+parser=(\S+)/i,
    build: (m) => ({ action: 'PARSE', fileId: m[1], fileType: m[2], parser: m[3] }),
  },
  {
    id: 'cas.vision',
    kind: 'ATTACHMENT',
    re: /Vision model answered\.\s*images=(\d+)\s+ms=(\d+)/i,
    build: (m) => ({ action: 'VISION', images: int(m[1]), durationMs: int(m[2]) }),
  },
  {
    id: 'cas.read',
    kind: 'ATTACHMENT',
    re: /Image read\.\s*(.*)$/i,
    build: (m) => ({ action: 'READ', ...keyValues(m[1]) }),
  },
  {
    id: 'cas.rejected',
    kind: 'ATTACHMENT',
    // Rejected oversized file. userId=… aspId=… name=xx_2.jpg size=5299516
    re: /Rejected ([\w-]+) file\.\s*(.*)$/i,
    build: (m) => {
      const name = m[2].match(/name=(.+?)(?:\s+\w+=|$)/)?.[1];
      return {
        action: 'REJECTED',
        rejectKind: m[1].toLowerCase(),
        name,
        sizeBytes: int(m[2].match(/size=(\d+)/)?.[1]),
        extension: name?.includes('.') ? name.split('.').pop()?.toLowerCase() : undefined,
      };
    },
  },
  {
    id: 'cas.processed',
    kind: 'ATTACHMENT',
    // Attachment processed. fileId=… userId=… aspId=… status=ACTIVE validationResult=SAFE
    re: /Attachment processed\.\s*fileId=(\S+).*?status=(\w+)\s+validationResult=(\w+)/i,
    build: (m) => ({ action: 'PROCESSED', fileId: m[1], status: m[2], validation: m[3] }),
  },
  {
    id: 'cas.guard.skipped',
    kind: 'ATTACHMENT',
    re: /Text too large for the guard\.\s*fileId=(\S+)/i,
    build: (m) => ({ action: 'GUARD_SKIPPED', fileId: m[1] }),
  },

  // ── HTTP ────────────────────────────────────────────────────────────────
  {
    id: 'http.client',
    kind: 'HTTP_REQUEST',
    // [CLIENT-REQ] POST /api/v1/chat/stream | Headers: [Host:"…", …]
    // [CLIENT-RES] POST /api/v1/chat/stream 200 10472ms	{"fileId":"…"}
    re: new RegExp(
      `\\[CLIENT-(REQ|RES)\\]\\s+(${HTTP_VERBS})\\s+(\\S+)(?:\\s+(\\d{3})\\s+(\\d+)ms)?(?:\\s*\\|\\s*Headers:\\s*\\[(.*)\\])?(?:\\s+(\\{[\\s\\S]*))?`,
      'i',
    ),
    build: (m) => {
      const headers = m[6] ? parseHeaders(m[6]) : undefined;
      let body: Record<string, unknown> | undefined;
      if (m[7]) {
        try {
          body = JSON.parse(m[7]) as Record<string, unknown>;
        } catch {
          body = { raw: truncate(m[7], 400) };
        }
        if (typeof body.message === 'string') body = { ...body, message: unsquash(body.message) };
        if (typeof body.content === 'string') {
          body = { ...body, content: undefined, contentChars: (body.content as string).length };
        }
      }
      return {
        phase: m[1].toUpperCase() === 'REQ' ? 'request' : 'response',
        method: m[2].toUpperCase(),
        endpoint: m[3],
        status: int(m[4]),
        durationMs: int(m[5]),
        headers,
        body,
        fileId:
          (body?.fileId as string | undefined) ??
          m[3].match(new RegExp(`/chat-attachments/(${UUID})`, 'i'))?.[1],
      };
    },
  },
  {
    id: 'http.exchange.in',
    kind: 'HTTP_REQUEST',
    // --> POST /ags/api/v1/chat/stream from /10.15.22.100
    re: new RegExp(`-->\\s+(${HTTP_VERBS})\\s+(\\S+)\\s+from\\s+(\\S+)`, 'i'),
    build: (m) => ({ phase: 'request', method: m[1].toUpperCase(), endpoint: m[2], client: m[3] }),
  },
  {
    id: 'http.exchange.out',
    kind: 'HTTP_REQUEST',
    // <-- 200 OK POST /ags/api/v1/chat/stream (12ms, onComplete)
    re: new RegExp(`<--\\s+(\\d{3})\\s+\\w+\\s+(${HTTP_VERBS})\\s+(\\S+)\\s+\\((\\d+)ms`, 'i'),
    build: (m) => ({
      phase: 'response',
      status: int(m[1]),
      method: m[2].toUpperCase(),
      endpoint: m[3],
      durationMs: int(m[4]),
    }),
  },
  {
    id: 'http.outbound',
    kind: 'HTTP_OUTBOUND',
    // httpx: HTTP Request: POST http://…/v1/chat/completions "HTTP/1.1 200 OK"
    re: new RegExp(`HTTP Request:\\s*(${HTTP_VERBS})\\s+(\\S+)\\s+"HTTP/[\\d.]+\\s+(\\d{3})\\s*([^"]*)"`, 'i'),
    build: (m) => ({
      method: m[1].toUpperCase(),
      url: m[2],
      status: int(m[3]),
      statusText: m[4]?.trim() || undefined,
    }),
  },

  // ── Noise that should never become a node ────────────────────────────────
  {
    id: 'noise',
    kind: 'NOISE',
    re: /(MCP session to \S+ carrying caller headers|Not showing \d+ characters written before a tool call|api verification done|^\s*header\s+[\w-]+:|Retrying request to \/chat\/completions)/i,
    build: () => ({}),
  },
  {
    id: 'cas.correlation',
    kind: 'NOISE',
    re: /Generated Correlation Id:\s*(\S+)/i,
    build: (m) => ({ generatedCid: m[1] }),
  },

  // ── LLM / MCP loop (AOS) ─────────────────────────────────────────────────
  {
    id: 'llm.response',
    kind: 'LLM_RESPONSE',
    // LLM response: 12455 tokens (prompt 12425, completion 30), finish=tool_calls, tool calls: find_portal_screen
    re: /LLM response:\s*([\d,_]+)\s*tokens?(?:\s*\(\s*prompt\s*([\d,_]+)\s*,\s*completion\s*([\d,_]+)\s*\))?(?:\s*,\s*finish\s*[=:]\s*([\w.-]+))?(?:\s*,\s*tool\s*calls?\s*[:=]\s*(.+?)\s*$)?/i,
    build: (m) => ({
      totalTokens: int(m[1]),
      promptTokens: int(m[2]),
      completionTokens: int(m[3]),
      finishReason: m[4],
      toolCalls: m[5]
        ? m[5]
            .split(/\s*[,;]\s*/)
            .map((t) => t.replace(/[()'"]/g, '').trim())
            .filter(Boolean)
        : [],
    }),
  },
  {
    id: 'llm.request',
    kind: 'LLM_REQUEST',
    // LLM request: 16 message(s) to http://10.88.231.217:4000/v1
    re: /LLM request:\s*([\d,_]+)\s*messages?(?:\(s\))?(?:\s*to\s+(\S+))?/i,
    build: (m) => ({ messageCount: int(m[1]), endpoint: m[2] }),
  },
  {
    id: 'llm.failure',
    kind: 'LLM_RESPONSE',
    // LLM call failed: APITimeoutError: Request timed out.
    re: /LLM (?:request |call |response )?(?:failed|error|timed out|timeout)\b[:\s-]*(.*)$/i,
    build: (m) => {
      const summary = llmErrorSummary(m[1] ?? '');
      return {
        failed: true,
        error: summary.error,
        errorType: summary.errorType,
        httpStatus: summary.httpStatus,
        timeout: /timed? ?out/i.test(m[1] ?? ''),
      };
    },
  },
  {
    id: 'mcp.result',
    kind: 'MCP_RESULT',
    // MCP result: find_portal_screen (37473 chars, batch took 17ms)
    re: /MCP result:\s*([\w.:-]+)\s*(?:\(\s*([\d,_]+)\s*chars?(?:\s*,\s*batch took\s*([\d,_]+)\s*ms)?\s*\))?/i,
    build: (m) => ({ tool: m[1], responseChars: int(m[2]), durationMs: int(m[3]) }),
  },
  {
    id: 'mcp.failure',
    kind: 'MCP_RESULT',
    re: /MCP (?:call|tool|result)\s*:?\s*([\w.:-]+)?\s*(?:failed|error|timed out)\b[:\s-]*(.*)$/i,
    build: (m) => ({
      tool: m[1],
      failed: true,
      error: m[2]?.trim() || 'MCP tool execution failed',
    }),
  },
  {
    id: 'mcp.call',
    kind: 'MCP_CALL',
    // MCP call: find_portal_screen
    re: /MCP call:\s*([\w.:-]+)(?:\s*(?:args?|arguments?|params?)\s*[=:]\s*(.+))?/i,
    build: (m) => ({ tool: m[1], args: m[2]?.trim() }),
  },
  {
    id: 'mcp.discovery',
    kind: 'MCP_DISCOVERY',
    // MCP server 'cms' at http://…/sse offers 34 tool(s): a, b, c
    re: /MCP server\s*['"]?([\w .:-]+?)['"]?\s.*?offers?\s+([\d,_]+)\s*tools?(?:\(s\))?(?::\s*(.*))?$/i,
    build: (m) => ({
      mcpServer: m[1].trim(),
      toolCount: int(m[2]),
      url: m[0].match(/\bat\s+(\S+)/)?.[1],
      tools: m[3] ? m[3].split(/\s*,\s*/).filter(Boolean) : [],
    }),
  },
  {
    id: 'mcp.connect',
    kind: 'MCP_DISCOVERY',
    re: /(?:Connecting to|Connected to|Initiali[sz]ing)\s+MCP server\s*['"]?([\w .:-]+?)['"]?(?:\s|$)/i,
    build: (m) => ({ mcpServer: m[1].trim(), connecting: true }),
  },
  {
    id: 'run.finished',
    kind: 'RUN_FINISHED',
    re: /Finish(?:ed|ing)?\s+orchestrated run(?:\s+for\s+conversation\s+["']?([\w-]+))?/i,
    build: (m) => ({ conversationId: m[1] }),
  },
  {
    id: 'run.started',
    kind: 'RUN_STARTED',
    re: /(?:Start(?:ing|ed)?|Begin(?:ning)?)\s+orchestrated run(?:\s+for\s+conversation\s+["']?([\w-]+))?/i,
    build: (m) => ({ conversationId: m[1] }),
  },
  {
    id: 'http.access',
    kind: 'HTTP_REQUEST',
    // uvicorn access style:  "POST /aos/api/v1/chat/agent HTTP/1.1" 200
    re: new RegExp('["\'](' + HTTP_VERBS + ')\\s+(/\\S*)\\s+HTTP/[\\d.]+["\']\\s+(\\d{3})(?:\\s+([\\d,_]+)\\s*ms)?', 'i'),
    build: (m) => ({
      method: m[1].toUpperCase(),
      endpoint: m[2],
      status: int(m[3]),
      durationMs: int(m[4]),
    }),
  },
  {
    id: 'http.statusline',
    kind: 'HTTP_REQUEST',
    // POST /aos/api/v1/chat/agent 200 3ms client=10.15.22.100
    re: new RegExp('\\b(' + HTTP_VERBS + ')\\s+(/\\S*)\\s+(\\d{3})\\b(?:\\s+([\\d,_]+)\\s*ms)?', 'i'),
    build: (m) => ({
      phase: 'response',
      method: m[1].toUpperCase(),
      endpoint: m[2],
      status: int(m[3]),
      durationMs: int(m[4]),
    }),
  },
  {
    id: 'http.request',
    kind: 'HTTP_REQUEST',
    // POST /aos/api/v1/chat/agent headers: user-agent=… x-correlation-id=…
    re: new RegExp('\\b(' + HTTP_VERBS + ')\\s+(/\\S+)', 'i'),
    build: (m, line) => {
      const headersAt = line.indexOf('headers:');
      return {
        phase: 'request',
        method: m[1].toUpperCase(),
        endpoint: m[2],
        headers: headersAt >= 0 ? keyValues(line.slice(headersAt + 8)) : undefined,
      };
    },
  },
  {
    id: 'http.responseline',
    kind: 'HTTP_RESPONSE',
    // HTTP/1.1 500 Internal Server Error
    re: /HTTP\/[\d.]+\s+(\d{3})\s*([A-Za-z ]*)/,
    build: (m) => ({ status: int(m[1]), statusText: m[2]?.trim() || undefined }),
  },
  {
    id: 'auth',
    kind: 'AUTH',
    re: /\b(roles header|authenticat\w*|authoriz\w*|unauthorized|forbidden|token expired|invalid token)\b/i,
    build: (m) => ({ authTopic: m[1] }),
  },
];

/** Built-in error detectors. Extra ones are appended from ERROR_PATTERNS. */
export const DEFAULT_ERROR_PATTERNS: Array<{ id: string; re: RegExp }> = [
  { id: 'exception', re: /\b(exception|traceback|stack ?trace)\b/i },
  { id: 'timeout', re: /\b(timed out|deadline exceeded)\b/i },
  {
    id: 'connection',
    re: /\b(connection (?:refused|reset|closed|error)|econnrefused|unreachable|no route to host)\b/i,
  },
  { id: 'failure', re: /\b(failed|failure|cannot|could not|unable to)\b/i },
  {
    id: 'auth',
    re: /\b(unauthorized|forbidden|access denied|permission denied|invalid credentials)\b/i,
  },
  { id: 'http-error', re: /HTTP\/[\d.]+\s+[45]\d{2}\b/ },
  { id: 'mcp-failure', re: /\bMCP\b[^\n]*\b(?:failed|error|unavailable|not available)\b/i },
  { id: 'llm-failure', re: /\bLLM\b[^\n]*\b(?:failed|error|rate limit|overloaded)\b/i },
];

/**
 * WARN lines the services emit on every request that say nothing about this
 * request going wrong. They stay visible in the raw log tabs but are not
 * reported as problems or drawn on the diagram. Extend with BENIGN_PATTERNS.
 */
export const DEFAULT_BENIGN_PATTERNS: RegExp[] = [
  /Roles header is not JSON/i,
  /Ignoring X-KM-User-Agent/i,
  /HV000271/,
  /SpringDoc .* endpoint is enabled by default/i,
  /Buffer pool was not set/i,
  /PostgreSQLDialect does not need to be specified/i,
  /Not showing \d+ characters written before a tool call/i,
];

/** Classify one log message into a semantic event. */
export const buildEvent = (line: string): ParsedEvent => {
  for (const matcher of MATCHERS) {
    const m = line.match(matcher.re);
    if (m) {
      const data = matcher.build(m, line);
      for (const key of Object.keys(data)) {
        if (data[key] === undefined) delete data[key];
      }
      return { kind: matcher.kind, matcher: matcher.id, data };
    }
  }
  return { kind: 'GENERIC', matcher: 'none', data: {} };
};
