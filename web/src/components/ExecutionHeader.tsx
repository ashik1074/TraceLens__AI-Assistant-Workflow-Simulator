import clsx from 'clsx';
import { AlertTriangle } from 'lucide-react';
import { EXECUTION_TOKENS, KindBadge, StatusBadge } from './Badges';
import { tone } from '@/lib/color';
import { formatTimestamp } from '@/lib/format';
import { useSimulatorStore, type TabId } from '@/store/useSimulatorStore';
import type { LogComponent } from '@/types';

const TABS: Array<{ id: TabId; label: string; component?: LogComponent }> = [
  { id: 'workflow', label: 'Workflow' },
  { id: 'agw', label: 'AGW', component: 'AGW' },
  { id: 'ags', label: 'AGS', component: 'AGS' },
  { id: 'aos', label: 'AOS', component: 'AOS' },
  { id: 'cas', label: 'CAS', component: 'CAS' },
  { id: 'combined', label: 'All logs' },
];

/**
 * One slim row: which record, how it ended, and the view tabs. Everything
 * else (ids, timings, outcome reason, attachments) lives in the bottom panel,
 * so the diagram keeps the height.
 */
export const ExecutionHeader = () => {
  const execution = useSimulatorStore((s) => s.execution);
  const activeTab = useSimulatorStore((s) => s.activeTab);
  const setActiveTab = useSimulatorStore((s) => s.setActiveTab);
  const toggleErrorPanel = useSimulatorStore((s) => s.toggleErrorPanel);

  if (!execution) return null;
  const token = EXECUTION_TOKENS[execution.status];

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-line bg-surface-raised px-4 py-2">
      <h2 className="shrink-0 text-sm font-semibold">{execution.title}</h2>
      <KindBadge kind={execution.kind} />
      <StatusBadge status={execution.status} title={execution.outcome.reason} />
      <span className="shrink-0 font-mono text-xs text-ink-faint" title={execution.startTime}>
        {formatTimestamp(execution.startTime)}
      </span>
      <span
        className="min-w-0 flex-1 truncate text-[13px] font-medium"
        style={{ color: execution.status === 'SUCCESS' ? 'rgb(var(--ink-muted))' : tone(token) }}
        title={`${execution.outcome.title} — ${execution.outcome.reason}`}
      >
        {execution.outcome.title}
      </span>
      {execution.errors.length > 0 && (
        <button
          type="button"
          onClick={() => toggleErrorPanel(true)}
          className="chip shrink-0 transition hover:brightness-110"
          style={{
            color: tone('node-error'),
            borderColor: tone('node-error', 0.35),
            backgroundColor: tone('node-error', 0.12),
          }}
        >
          <AlertTriangle className="h-3 w-3" />
          {execution.errors.length} error{execution.errors.length === 1 ? '' : 's'}
        </button>
      )}

      <nav className="ml-auto flex shrink-0 gap-1" aria-label="Execution views">
        {TABS.map((tab) => {
          const count = tab.component ? execution.counts.lines[tab.component] : undefined;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={activeTab === tab.id}
              disabled={count === 0}
              title={tab.component ? `Raw ${tab.component} log lines for this record` : undefined}
              className={clsx(
                'rounded-md px-2 py-0.5 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40',
                activeTab === tab.id
                  ? 'bg-[rgb(var(--focus)/0.15)] text-ink ring-1 ring-[rgb(var(--focus)/0.45)]'
                  : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
              )}
            >
              {tab.label}
              {count !== undefined && (
                <span className="ml-1 font-mono text-[11px] text-ink-faint">{count}</span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
};
