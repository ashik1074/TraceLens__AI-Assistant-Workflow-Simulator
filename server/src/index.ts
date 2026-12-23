import compression from 'compression';
import cors from 'cors';
import express from 'express';
import { COMPONENTS, config } from './config/env';
import { requireAuth } from './middleware/auth';
import { sessionSecretIsEphemeral } from './auth/session';
import { loadUsers } from './auth/users';
import { authRouter } from './routes/auth';
import { errorHandler, notFound } from './middleware/errorHandler';
import { healthRouter } from './routes/health';
import { logsRouter } from './routes/logs';
import { getExecutions } from './services/logStore';

const app = express();

app.disable('x-powered-by');
// Behind the Vite proxy / a reverse proxy, so req.ip and req.secure are real.
app.set('trust proxy', 'loopback');
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(
  cors({
    origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((o) => o.trim()),
    credentials: true,
  }),
);

// Health stays unauthenticated so probes work without the shared secret.
app.use('/api/health', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/logs', requireAuth, logsRouter);

app.use('/api', notFound);
app.use(errorHandler);

const server = app.listen(config.port, () => {
  console.log(`\n  TraceLens — API`);
  console.log(`  ─────────────────────────────────────`);
  console.log(`  listening   http://localhost:${config.port}`);
  console.log(
    `  log source  ${config.logSource}${config.logSource === 'ssh' ? ` (${config.ssh.host}:${config.ssh.port})` : ' (bundled sample logs)'}`,
  );
  for (const component of COMPONENTS) {
    const s = config.sources[component];
    const user = config.logSource === 'ssh' ? ` as ${config.credentials[component].username}` : '';
    console.log(`  ${component}         ${s.current}${s.archiveDir ? ` + ${s.archiveDir}/` : ''}${user}`);
  }
  console.log(`  history     ${config.historyDays ? `${config.historyDays} day(s)` : 'everything available'}`);
  console.log(`  sign-in     ${loadUsers().length} user(s) from ${config.auth.usersFile}`);
  if (sessionSecretIsEphemeral) {
    console.log('  sign-in     SESSION_SECRET not set — sessions end whenever the server restarts');
  }
  console.log(`  api key     ${config.apiToken ? 'accepted as an alternative to sign-in' : 'not configured'}\n`);

  // Warm the cache so the first page load does not wait for the full read.
  const started = Date.now();
  getExecutions(true)
    .then(({ executions, status }) => {
      console.log(
        `  [logs] loaded ${executions.length} records in ${((Date.now() - started) / 1000).toFixed(1)}s` +
          (status.message ? ` — ${status.message}` : ''),
      );
    })
    .catch((err) => console.warn(`  [logs] initial read failed: ${(err as Error).message}`));
});

const shutdown = (signal: string) => {
  console.log(`\n[api] ${signal} received, shutting down.`);
  server.close(() => process.exit(0));
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
