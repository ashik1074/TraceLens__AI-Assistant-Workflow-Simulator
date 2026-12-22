import { Router } from 'express';
import { config } from '../config/env';
import { getExecutions } from '../services/logStore';

export const healthRouter = Router();

/** GET /api/health — liveness plus whether the log source is actually usable. */
healthRouter.get('/', async (_req, res) => {
  const base = {
    status: 'ok' as const,
    uptimeSeconds: Math.round(process.uptime()),
    logSource: config.logSource,
    host: config.logSource === 'ssh' ? `${config.ssh.host}:${config.ssh.port}` : 'local mock files',
    sources: Object.fromEntries(
      Object.entries(config.sources).map(([c, s]) => [c, { current: s.current, archiveDir: s.archiveDir }]),
    ),
    authEnabled: Boolean(config.apiToken),
  };

  try {
    const { status, executions } = await getExecutions();
    res.json({
      ...base,
      status: status.reachable ? (status.message ? 'degraded' : 'ok') : 'degraded',
      source: status,
      executionCount: executions.length,
    });
  } catch (err) {
    res.status(503).json({
      ...base,
      status: 'degraded',
      message: err instanceof Error ? err.message : 'Log source unavailable.',
    });
  }
});
