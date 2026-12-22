import clsx from 'clsx';
import {
  AlertTriangle,
  Clock,
  Inbox,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  ScrollText,
  ServerCrash,
  Wrench,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ComponentBadge, EXECUTION_TOKENS, KindBadge, StatusBadge } from './Badges';
import { LogFiltersBar } from './LogFilters';
import { formatDuration, formatTimestamp, shortId } from '@/lib/format';
import { tone } from '@/lib/color';
import { useSimulatorStore } from '@/store/useSimulatorStore';
import type { ExecutionSummary } from '@/types';

const RecordCard = ({
  record,
  selected,
  onSelect,
}: {
  record: ExecutionSummary;
  selected: boolean;
  onSelect: () => void;
}) => (
  <button
    type="button"
    onClick={onSelect}
    aria-current={selected}
    className={clsx(
      'w-full rounded-lg border p-2.5 text-left transition',
      selected
        ? 'border-[rgb(var(--focus))] bg-[rgb(var(--focus)/0.08)]'
        : 'border-line bg-surface-overlay hover:border-line-strong hover:bg-surface-sunken',
    )}
  >
    {/* When it ran is what people scan for, so it leads the card. */}
    <div className="flex items-center gap-2">
      <Clock className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
      <span className="whitespace-nowrap font-mono text-[13px] font-medium text-ink">
        {formatTimestamp(record.startTime)}
      </span>
      {record.durationMs !== undefined && (
        <span className="whitespace-nowrap font-mono text-xs text-ink-faint">
          {formatDuration(record.durationMs)}
        </span>
      )}
      <span className="ml-auto shrink-0">
        <StatusBadge status={record.status} title={record.outcome.reason} />
      </span>
    </div>

    {/* What happened, in words — the reason a refused or stopped turn ended. */}
    <p
      className="mt-1 line-clamp-2 text-xs leading-snug"
      style={{ color: record.status === 'SUCCESS' ? 'rgb(var(--ink-muted))' : tone(EXECUTION_TOKENS[record.status]) }}
      title={record.outcome.reason}
    >
      <span className="font-semibold">{record.outcome.title}</span>
      {record.status !== 'SUCCESS' && record.outcome.reason ? ` — ${record.outcome.reason}` : ''}
    </p>

    <p
      className="mt-1 truncate font-mono text-[11px] text-ink-faint"
      title={record.conversationId ?? record.cid ?? record.title}
    >
      {record.kind === 'CHAT' || record.kind === 'APPROVAL'
        ? record.conversationId
          ? `conv ${shortId(record.conversationId, 18)}`
          : record.title
        : record.title}
    </p>

    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <KindBadge kind={record.kind} />
      {record.components.map((component) => (
        <ComponentBadge key={component} component={component} />
      ))}
      <span className="chip border-line text-ink-faint">{record.stepCount} steps</span>
      {record.errorCount > 0 && (
        <span
          className="chip"
          style={{
            color: tone('node-error'),
            borderColor: tone('node-error', 0.35),
            backgroundColor: tone('node-error', 0.12),
          }}
        >
          <AlertTriangle className="h-3 w-3" />
          {record.errorCount} error{record.errorCount === 1 ? '' : 's'}
        </span>
      )}
    </div>

    {record.toolsUsed.length > 0 && (
      <div className="mt-1.5 flex items-start gap-1.5 text-xs">
        <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: tone('node-tool') }} />
        <span className="truncate font-mono text-ink-muted" title={record.toolsUsed.join(', ')}>
          {record.toolsUsed.join(' · ')}
        </span>
      </div>
    )}
  </button>
);

const PAGE = 120;

const Skeleton = () => (
  <div className="space-y-2 p-3">
    {[0, 1, 2, 3].map((i) => (
      <div key={i} className="h-[104px] animate-pulse rounded-lg border border-line bg-surface-sunken" />
    ))}
  </div>
);

/** Slim strip shown in place of the sidebar once it is collapsed. */
const SidebarRail = ({
  count,
  onExpand,
  shown,
}: {
  count: number;
  onExpand: () => void;
  shown: boolean;
}) => (
  <div
    {...(shown ? {} : { inert: '' })}
    aria-hidden={!shown}
    className={clsx(
      'absolute inset-y-0 left-0 hidden w-11 flex-col items-center gap-3 bg-surface-raised py-3 lg:flex',
      'transition-[opacity,visibility] ease-out motion-reduce:transition-none',
      // Fades in once the list has mostly slid away, and out immediately.
      shown ? 'visible opacity-100 delay-150 duration-200' : 'invisible opacity-0 duration-100',
    )}
  >
    <button
      type="button"
      onClick={onExpand}
      className="btn px-2 py-2"
      title="Show the log records list"
      aria-label="Show the log records list"
    >
      <PanelLeftOpen className="h-4 w-4" />
    </button>
    <div className="flex flex-col items-center gap-2 text-ink-faint">
      <ScrollText className="h-4 w-4" />
      <span className="font-mono text-[11px]">{count}</span>
    </div>
    <span
      className="mt-1 text-[11px] font-medium uppercase tracking-[0.2em] text-ink-faint"
      style={{ writingMode: 'vertical-rl' }}
    >
      Log records
    </span>
  </div>
);

export const LogList = () => {
  const records = useSimulatorStore((s) => s.records);
  const selectedId = useSimulatorStore((s) => s.selectedId);
  const listLoading = useSimulatorStore((s) => s.listLoading);
  const listError = useSimulatorStore((s) => s.listError);
  const source = useSimulatorStore((s) => s.source);
  const totalRecords = useSimulatorStore((s) => s.totalRecords);
  const matchedRecords = useSimulatorStore((s) => s.matchedRecords);
  const selectExecution = useSimulatorStore((s) => s.selectExecution);
  const loadLatest = useSimulatorStore((s) => s.loadLatest);
  const sidebarCollapsed = useSimulatorStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useSimulatorStore((s) => s.toggleSidebar);
  const filters = useSimulatorStore((s) => s.filters);

  // Thousands of records: render a page at a time, more as the list scrolls.
  const [visible, setVisible] = useState(PAGE);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => setVisible(PAGE), [filters]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setVisible((v) => v + PAGE);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible, records.length]);

  return (
    // The outer shell animates its width (370px ⇄ 44px rail). The list inside
    // keeps its full width and slides / fades, so nothing reflows mid-motion.
    // Collapsing is a desktop affordance — on a phone the list is the only way
    // to pick a record, so there it always stays visible and height-bounded.
    <div
      className={clsx(
        'relative w-full shrink-0 border-b border-line lg:h-full lg:overflow-hidden lg:border-b-0 lg:border-r',
        'lg:transition-[width] lg:duration-[420ms] lg:ease-out-expo motion-reduce:transition-none',
        sidebarCollapsed ? 'lg:w-11' : 'lg:w-[370px]',
      )}
    >
      <SidebarRail count={records.length} onExpand={() => toggleSidebar(false)} shown={sidebarCollapsed} />

      <aside
        className={clsx(
          `flex min-h-0 w-full flex-col bg-surface-raised max-h-[45vh]
           lg:h-full lg:max-h-none lg:w-[370px]`,
          'lg:transition-[opacity,transform,visibility] lg:duration-[420ms] lg:ease-out-expo motion-reduce:transition-none',
          sidebarCollapsed && 'lg:invisible lg:-translate-x-6 lg:opacity-0',
        )}
      >
      <div className="flex items-center gap-2 px-3 pt-3">
        <h2 className="text-sm font-semibold">Log Records</h2>
        <span
          className="chip border-line text-ink-muted"
          title={
            matchedRecords > records.length
              ? `Showing ${records.length} of ${matchedRecords} matching transactions ` +
                `(${totalRecords} read in total). Set Show to "All" to list them all.`
              : `${records.length} transaction${records.length === 1 ? '' : 's'} read from the logs`
          }
        >
          {records.length}
          {matchedRecords > records.length ? ` / ${matchedRecords}` : ''}
        </span>
        <button
          type="button"
          onClick={() => toggleSidebar(true)}
          className="ml-auto hidden rounded-md p-1 text-ink-faint transition hover:bg-surface-sunken hover:text-ink lg:block"
          title="Hide the list and give the diagram more room"
          aria-label="Hide the log records list"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
      </div>
      <p className="px-3 pb-1 pt-0.5 text-xs text-ink-faint">
        AGW · AGS · AOS · CAS combined · newest first
        {matchedRecords > records.length && ' · list capped, choose Show: All'}
      </p>

      <LogFiltersBar />

      <div className="min-h-0 flex-1 overflow-y-auto">
        {listLoading && records.length === 0 && <Skeleton />}

        {listError && (
          <div className="m-3 rounded-lg border p-3" style={{ borderColor: tone('node-error', 0.4) }}>
            <p className="flex items-center gap-2 text-sm font-medium" style={{ color: tone('node-error') }}>
              <ServerCrash className="h-4 w-4" />
              Could not load log records
            </p>
            <p className="mt-1 text-xs text-ink-muted">{listError}</p>
            <button type="button" className="btn mt-3 w-full" onClick={() => loadLatest()}>
              Try again
            </button>
          </div>
        )}

        {!listLoading && !listError && records.length === 0 && (
          <div className="p-6 text-center">
            <Inbox className="mx-auto h-8 w-8 text-ink-faint" />
            <p className="mt-2 text-sm font-medium">No log records found</p>
            <p className="mt-1 text-xs text-ink-muted">
              {source?.reachable
                ? 'The log files were read but no record matched the current filters.'
                : (source?.message ?? 'The log source could not be read.')}
            </p>
          </div>
        )}

        <div className="space-y-2 p-3 pt-0">
          {records.slice(0, visible).map((record) => (
            <RecordCard
              key={record.id}
              record={record}
              selected={record.id === selectedId}
              onSelect={() => selectExecution(record.id)}
            />
          ))}
          {visible < records.length && (
            <div ref={sentinel} className="py-2 text-center text-xs text-ink-faint">
              {records.length - visible} more…
            </div>
          )}
        </div>

        {listLoading && records.length > 0 && (
          <p className="flex items-center justify-center gap-2 pb-4 text-xs text-ink-faint">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            updating…
          </p>
        )}
      </div>
      </aside>
    </div>
  );
};
