import { AlertTriangle, ArrowRight, CheckCircle2, X } from 'lucide-react';
import { ComponentBadge, HttpStatusBadge, SeverityBadge } from './Badges';
import { tone } from '@/lib/color';
import { formatTimestamp } from '@/lib/format';
import { useSimulatorStore } from '@/store/useSimulatorStore';
import type { ErrorRecord } from '@/types';

const ErrorCard = ({ error, onJump }: { error: ErrorRecord; onJump: () => void }) => (
  <li
    className="rounded-lg border p-3"
    style={{
      borderColor: tone(error.severity === 'WARNING' ? 'node-tool' : 'node-error', 0.35),
      backgroundColor: tone(error.severity === 'WARNING' ? 'node-tool' : 'node-error', 0.06),
    }}
  >
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-xs font-semibold text-ink-faint">Error #{error.number}</span>
      <SeverityBadge severity={error.severity} />
      <ComponentBadge component={error.component} />
      <HttpStatusBadge status={error.httpStatus} />
    </div>

    <p className="mt-2 font-mono text-[13px] leading-snug text-ink">{error.message}</p>

    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
      <div>
        <dt className="kv-key">Timestamp</dt>
        <dd className="font-mono text-ink-muted">{formatTimestamp(error.timestamp)}</dd>
      </div>
      {error.endpoint && (
        <div>
          <dt className="kv-key">Endpoint</dt>
          <dd className="truncate font-mono text-ink-muted" title={error.endpoint}>
            {error.endpoint}
          </dd>
        </div>
      )}
      {error.tid && (
        <div>
          <dt className="kv-key">TID</dt>
          <dd className="truncate font-mono text-ink-muted">{error.tid}</dd>
        </div>
      )}
      {error.cid && (
        <div>
          <dt className="kv-key">CID</dt>
          <dd className="truncate font-mono text-ink-muted" title={error.cid}>
            {error.cid}
          </dd>
        </div>
      )}
      {error.conversationId && (
        <div className="col-span-2">
          <dt className="kv-key">Conversation ID</dt>
          <dd className="truncate font-mono text-ink-muted">{error.conversationId}</dd>
        </div>
      )}
      <div className="col-span-2">
        <dt className="kv-key">Detected by</dt>
        <dd className="font-mono text-ink-faint">{error.reason}</dd>
      </div>
    </dl>

    <details className="mt-2">
      <summary className="cursor-pointer text-xs text-ink-faint hover:text-ink">Raw log</summary>
      <pre className="mt-1 max-h-40 overflow-auto rounded-md border border-line bg-surface-sunken p-2 font-mono text-[11px] leading-relaxed text-ink-muted">
        {error.rawLog}
      </pre>
    </details>

    <button type="button" className="btn mt-3 w-full" onClick={onJump} disabled={!error.stepId}>
      Go to step in diagram
      <ArrowRight className="h-4 w-4" />
    </button>
  </li>
);

export const ErrorPanel = () => {
  const open = useSimulatorStore((s) => s.errorPanelOpen);
  const toggle = useSimulatorStore((s) => s.toggleErrorPanel);
  const execution = useSimulatorStore((s) => s.execution);
  const focusError = useSimulatorStore((s) => s.focusError);

  if (!open || !execution) return null;
  const errors = execution.errors;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-label="Detected errors">
      <button
        type="button"
        className="absolute inset-0 bg-black/45 backdrop-blur-[1px]"
        onClick={() => toggle(false)}
        aria-label="Close error panel"
      />

      <aside className="animate-fade-in relative flex h-full w-full max-w-md flex-col border-l border-line bg-surface-raised shadow-2xl">
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle
                className="h-4 w-4"
                style={{ color: tone(errors.length ? 'node-error' : 'node-success') }}
              />
              Detected errors ({errors.length})
            </h2>
            <p className="mt-0.5 text-xs text-ink-faint">
              From the AGW, AGS, AOS and CAS logs of this record
            </p>
          </div>
          <button
            type="button"
            className="btn px-2 py-1.5"
            onClick={() => toggle(false)}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {errors.length === 0 ? (
            <div className="grid h-full place-content-center gap-2 text-center">
              <CheckCircle2
                className="mx-auto h-8 w-8"
                style={{ color: tone('node-success') }}
              />
              <p className="text-sm font-medium">No errors detected</p>
              <p className="text-xs text-ink-muted">
                This execution completed without warnings or failures.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {errors.map((error) => (
                <ErrorCard
                  key={error.id}
                  error={error}
                  onJump={() => focusError(error.stepId)}
                />
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
};
