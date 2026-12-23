import clsx from 'clsx';
import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Database,
  Moon,
  RefreshCw,
  Sun,
  Timer,
  Workflow,
} from 'lucide-react';
import { ToneBadge } from './Badges';
import { UserMenu } from './UserMenu';
import { formatRelative } from '@/lib/format';
import { AUTO_REFRESH_OPTIONS, useSimulatorStore } from '@/store/useSimulatorStore';

/** Re-renders every second so relative times and the countdown stay current. */
const useTick = () => {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
};

const Countdown = () => {
  useTick();
  const nextRefreshAt = useSimulatorStore((s) => s.nextRefreshAt);
  const refreshing = useSimulatorStore((s) => s.refreshing);
  if (refreshing) return <span className="font-mono text-[11px] text-ink-faint">reading…</span>;
  if (!nextRefreshAt) return null;
  const seconds = Math.max(0, Math.ceil((nextRefreshAt - Date.now()) / 1000));
  const label = seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
  return (
    <span className="font-mono text-[11px] text-ink-faint" title="Time until the next automatic refresh">
      in {label}
    </span>
  );
};

const SourceBadge = () => {
  useTick();
  const source = useSimulatorStore((s) => s.source);
  const sourceOk = source?.reachable ?? false;
  const degraded = sourceOk && Boolean(source?.message);

  const detail = source
    ? source.components
        .map(
          (c) =>
            `${c.component}: ${c.ok ? `${c.files} file(s), ${c.lines.toLocaleString('en-US')} lines` : c.error ?? 'unreachable'}`,
        )
        .join('\n')
    : 'Not loaded yet';

  return (
    <div className="hidden items-center gap-2 lg:flex">
      <ToneBadge
        token={!sourceOk ? 'node-error' : degraded ? 'node-tool' : 'node-success'}
        title={detail}
      >
        <Activity className="h-3 w-3" />
        {source?.source === 'ssh' ? `SSH ${source.host}` : 'Demo mode (sample logs)'}
      </ToneBadge>
      {source && (
        <span className="hidden gap-1 xl:flex">
          {source.components.map((c) => (
            <span
              key={c.component}
              className="chip border-line font-mono text-[10px]"
              style={{ color: c.ok ? undefined : 'rgb(var(--node-error))' }}
              title={c.ok ? `${c.files} file(s) · ${c.lines.toLocaleString('en-US')} lines` : c.error}
            >
              {c.component} {c.ok ? '✓' : '✕'}
            </span>
          ))}
        </span>
      )}
      {source?.lastRefresh && (
        <span className="text-xs text-ink-faint" title={source.lastRefresh}>
          <Database className="mr-1 inline h-3 w-3" />
          updated {formatRelative(source.lastRefresh)}
          {source.refreshMs !== undefined && ` · ${(source.refreshMs / 1000).toFixed(1)}s read`}
        </span>
      )}
    </div>
  );
};

export const Header = () => {
  const refresh = useSimulatorStore((s) => s.refresh);
  const refreshing = useSimulatorStore((s) => s.refreshing);
  const refreshError = useSimulatorStore((s) => s.refreshError);
  const autoRefreshMs = useSimulatorStore((s) => s.autoRefreshMs);
  const setAutoRefreshMs = useSimulatorStore((s) => s.setAutoRefreshMs);
  const theme = useSimulatorStore((s) => s.theme);
  const toggleTheme = useSimulatorStore((s) => s.toggleTheme);
  const execution = useSimulatorStore((s) => s.execution);
  const toggleErrorPanel = useSimulatorStore((s) => s.toggleErrorPanel);
  const errorPanelOpen = useSimulatorStore((s) => s.errorPanelOpen);

  const errorCount = execution?.errors.length ?? 0;

  return (
    <header className="border-b border-line bg-surface-raised">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <span
            className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-surface-sunken"
            aria-hidden
          >
            <Workflow className="h-5 w-5 text-[rgb(var(--focus))]" />
          </span>
          <div className="leading-tight">
            <h1 className="text-[15px] font-semibold tracking-tight">TraceLens</h1>
            <p className="text-xs text-ink-muted">
              AI request tracing · AGW · AGS · Guardrail · AOS · MCP · LLM · CAS
            </p>
          </div>
        </div>

        <SourceBadge />

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => toggleErrorPanel()}
            className={clsx('btn', errorCount > 0 && 'border-[rgb(var(--node-error)/0.5)]')}
            style={errorCount > 0 ? { color: 'rgb(var(--node-error))' } : undefined}
            aria-pressed={errorPanelOpen}
            disabled={!execution}
          >
            <AlertTriangle className="h-4 w-4" />
            Errors ({errorCount})
          </button>

          <label className="flex items-center gap-2 rounded-lg border border-line bg-surface-overlay px-2.5 py-1.5">
            <Timer className="h-3.5 w-3.5 text-ink-faint" aria-hidden />
            <span className="text-xs text-ink-muted">Auto refresh</span>
            <select
              className="bg-transparent text-sm font-medium text-ink focus:outline-none"
              value={autoRefreshMs}
              onChange={(event) => setAutoRefreshMs(Number(event.target.value))}
              aria-label="Auto refresh interval"
            >
              {AUTO_REFRESH_OPTIONS.map((option) => (
                <option key={option.value} value={option.value} className="bg-surface-raised">
                  {option.label}
                </option>
              ))}
            </select>
            <Countdown />
          </label>

          <button
            type="button"
            onClick={toggleTheme}
            className="btn px-2.5"
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            aria-label="Toggle colour theme"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => refresh()}
            className="btn btn-primary"
            disabled={refreshing}
            title="Read everything appended to the four services' logs since the last read"
          >
            <RefreshCw className={clsx('h-4 w-4', refreshing && 'animate-spin')} />
            {refreshing ? 'Refreshing…' : 'Refresh Logs'}
          </button>

          <UserMenu />
        </div>
      </div>

      {refreshError && (
        <p
          className="flex items-center gap-2 border-t px-4 py-1.5 text-xs"
          style={{
            color: 'rgb(var(--node-error))',
            borderColor: 'rgb(var(--node-error) / 0.3)',
            backgroundColor: 'rgb(var(--node-error) / 0.08)',
          }}
          role="alert"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {refreshError} — the list still shows the last successful read.
        </p>
      )}
    </header>
  );
};
