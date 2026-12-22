import compression from 'compression';
import cors from 'cors';
import express from 'express';
import { COMPONENTS, config } from './config/env';
import { requireApiToken } from './middleware/auth';
import { errorHandler, notFound } from './middleware/errorHandler';
import { healthRouter } from './routes/health';
import { logsRouter } from './routes/logs';
import { getExecutions } from './services/logStore';

const app = express();

app.disable('x-powered-by');
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(
  cors({
    origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((o) => o.trim()),
    credentials: false,
  }),
);

// Health stays unauthenticated so probes work without the shared secret.
app.use('/api/health', healthRouter);
app.use('/api/logs', requireApiToken, logsRouter);

app.use('/api', notFound);
app.use(errorHandler);

const server = app.listen(config.port, () => {
  console.log(`\n  AI Assistant Workflow Simulator — API`);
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
  console.log(`  auth        ${config.apiToken ? 'x-api-key required' : 'disabled'}\n`);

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
