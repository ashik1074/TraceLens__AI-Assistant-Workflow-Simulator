import { Router, type Request } from 'express';
import { COMPONENTS, config } from '../config/env';
import { HttpError } from '../middleware/errorHandler';
import { findExecution, getExecutions, searchTextOf, toSummary } from '../services/logStore';
import type { ExecutionKind, ExecutionRecord, ExecutionStatus, LogComponent } from '../types';

export const logsRouter = Router();

const KINDS: ExecutionKind[] = ['CHAT', 'ATTACHMENT', 'APPROVAL', 'API', 'SYSTEM'];
const STATUSES: ExecutionStatus[] = ['SUCCESS', 'REFUSED', 'STOPPED', 'ERROR', 'PARTIAL', 'IN_PROGRESS'];

const queryString = (req: Request, key: string): string | undefined => {
  const value = req.query[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

const listOf = <T extends string>(raw: string | undefined, allowed: readonly T[]): T[] | undefined => {
  if (!raw) return undefined;
  const values = raw
    .toUpperCase()
    .split(',')
    .map((v) => v.trim())
    .filter((v): v is T => (allowed as readonly string[]).includes(v));
  return values.length ? values : undefined;
};

interface Filters {
  q?: string;
  components?: LogComponent[];
  statuses?: ExecutionStatus[];
  kinds?: ExecutionKind[];
  tool?: string;
  from?: number;
  to?: number;
}

const readFilters = (req: Request): Filters => {
  const from = queryString(req, 'from');
  const to = queryString(req, 'to');
  const status = queryString(req, 'status');
  return {
    q: queryString(req, 'q')?.toLowerCase(),
    components: listOf(queryString(req, 'component'), COMPONENTS),
    statuses: status && status.toUpperCase() !== 'ALL' ? listOf(status, STATUSES) : undefined,
    kinds: listOf(queryString(req, 'kind'), KINDS),
    tool: queryString(req, 'tool')?.toLowerCase(),
    from: from ? new Date(from).getTime() : undefined,
    to: to ? new Date(to).getTime() : undefined,
  };
};

/** Everything except status and kind — those are what the facet chips count. */
const matchesBase = (execution: ExecutionRecord, filters: Filters): boolean => {
  if (filters.components && !filters.components.some((c) => execution.components.includes(c))) return false;
  if (filters.tool && !execution.toolsUsed.some((t) => t.toLowerCase().includes(filters.tool!))) {
    return false;
  }
  const started = new Date(execution.startTime).getTime();
  if (filters.from && Number.isFinite(filters.from) && started < filters.from) return false;
  if (filters.to && Number.isFinite(filters.to) && started > filters.to) return false;
  if (filters.q && !searchTextOf(execution.id).includes(filters.q)) return false;
  return true;
};

/**
 * How many records to return. Everything found is the default: omit `limit`,
 * or pass `0` / `all`, and the whole list comes back. A positive `limit` pages
 * it down, and `MAX_EXECUTIONS` (when set) is a hard ceiling over both.
 */
const readLimit = (req: Request): number => {
  const ceiling = config.maxExecutions > 0 ? config.maxExecutions : Number.POSITIVE_INFINITY;
  const raw = queryString(req, 'limit');
  if (raw === undefined || raw.toLowerCase() === 'all') return ceiling;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return ceiling;
  return Math.min(Math.trunc(parsed), ceiling);
};

const cap = <T>(records: T[], limit: number): T[] =>
  Number.isFinite(limit) ? records.slice(0, limit) : records;

const listResponse = (executions: ExecutionRecord[], req: Request) => {
  const filters = readFilters(req);
  const base = executions.filter((e) => matchesBase(e, filters));

  // Status counts honour the kind filter and vice versa, so each chip shows
  // what clicking it would give.
  const statusFacets = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<ExecutionStatus, number>;
  const kindFacets = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<ExecutionKind, number>;
  for (const e of base) {
    if (!filters.kinds || filters.kinds.includes(e.kind)) statusFacets[e.status] += 1;
    if (!filters.statuses || filters.statuses.includes(e.status)) kindFacets[e.kind] += 1;
  }

  const filtered = base.filter(
    (e) =>
      (!filters.kinds || filters.kinds.includes(e.kind)) &&
      (!filters.statuses || filters.statuses.includes(e.status)),
  );
  return {
    total: executions.length,
    matched: filtered.length,
    facets: { status: statusFacets, kind: kindFacets },
    records: cap(filtered, readLimit(req)).map(toSummary),
  };
};

/** GET /api/logs/latest — record list, newest first. */
logsRouter.get('/latest', async (req, res, next) => {
  try {
    const { executions, status } = await getExecutions();
    res.json({ source: status, ...listResponse(executions, req) });
  } catch (err) {
    next(err);
  }
});

/** POST /api/logs/refresh — read whatever was appended since the last read. */
logsRouter.post('/refresh', async (req, res, next) => {
  try {
    const { executions, status } = await getExecutions(true);
    if (!status.reachable) {
      res.status(502).json({
        error: 'RemoteReadError',
        message: status.message ?? 'No log file could be read.',
        source: status,
      });
      return;
    }
    res.json({ source: status, ...listResponse(executions, req) });
  } catch (err) {
    next(err);
  }
});

/** GET /api/logs/:id — full execution: steps, errors, tokens and raw logs. */
logsRouter.get('/:id', async (req, res, next) => {
  try {
    const execution = await findExecution(req.params.id);
    if (!execution) throw new HttpError(404, `No execution record with id "${req.params.id}".`);
    res.json(execution);
  } catch (err) {
    next(err);
  }
});

/** GET /api/logs/:id/workflow — just the steps + token summary. */
logsRouter.get('/:id/workflow', async (req, res, next) => {
  try {
    const execution = await findExecution(req.params.id);
    if (!execution) throw new HttpError(404, `No execution record with id "${req.params.id}".`);
    res.json({
      id: execution.id,
      status: execution.status,
      outcome: execution.outcome,
      steps: execution.steps,
      tokenSummary: execution.tokenSummary,
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/logs/:id/errors — error list for the error panel. */
logsRouter.get('/:id/errors', async (req, res, next) => {
  try {
    const execution = await findExecution(req.params.id);
    if (!execution) throw new HttpError(404, `No execution record with id "${req.params.id}".`);
    res.json({ id: execution.id, count: execution.errors.length, errors: execution.errors });
  } catch (err) {
    next(err);
  }
});

/** GET /api/logs/:id/raw?component=AGW|AGS|AOS|CAS — raw lines for the log viewer. */
logsRouter.get('/:id/raw', async (req, res, next) => {
  try {
    const execution = await findExecution(req.params.id);
    if (!execution) throw new HttpError(404, `No execution record with id "${req.params.id}".`);
    const component = listOf(queryString(req, 'component'), COMPONENTS)?.[0];
    const logs = component ? execution.logs.filter((l) => l.component === component) : execution.logs;
    res.json({ id: execution.id, component: component ?? 'ALL', count: logs.length, logs });
  } catch (err) {
    next(err);
  }
});
