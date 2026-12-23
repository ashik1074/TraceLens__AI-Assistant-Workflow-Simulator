import { Router } from 'express';
import { config } from '../config/env';
import { getExecutions } from '../services/logStore';
import { SESSION_COOKIE, readCookie, readToken } from '../auth/session';
import { findUser } from '../auth/users';

export const healthRouter = Router();

/** GET /api/health — liveness plus whether the log source is actually usable. */
healthRouter.get('/', async (req, res) => {
  // Probes get liveness only; the host and file layout are for signed-in users.
  const session = readToken(readCookie(req, SESSION_COOKIE));
  const key = req.header('x-api-key');
  const trusted = (session && findUser(session.sub)) || (config.apiToken && key === config.apiToken);
  if (!trusted) {
    res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
    return;
  }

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
