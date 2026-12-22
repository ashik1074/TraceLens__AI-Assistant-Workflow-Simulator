import { Filter, Search, X } from 'lucide-react';
import { useState } from 'react';
import clsx from 'clsx';
import { EXECUTION_LABELS, EXECUTION_TOKENS, KIND_LABELS } from './Badges';
import { tone } from '@/lib/color';
import { DEFAULT_KINDS, useSimulatorStore } from '@/store/useSimulatorStore';
import { ALL_COMPONENTS, type ExecutionKind, type ExecutionStatus, type LogComponent } from '@/types';

const STATUSES: ExecutionStatus[] = ['SUCCESS', 'REFUSED', 'STOPPED', 'ERROR', 'IN_PROGRESS', 'PARTIAL'];
const KINDS: ExecutionKind[] = ['CHAT', 'ATTACHMENT', 'APPROVAL', 'API', 'SYSTEM'];

const STATUS_HINTS: Record<ExecutionStatus, string> = {
  SUCCESS: 'Answered / completed',
  REFUSED: 'AI refused to answer: guardrail, screening, language, AGW or CAS rejection',
  STOPPED: 'AI stopped responding: client disconnected or no answer was ever logged',
  ERROR: 'The run failed (LLM/MCP error, HTTP 5xx, service error)',
  IN_PROGRESS: 'Still running (recent activity)',
  PARTIAL: 'Response returned but no finished answer was logged',
};

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((v) => b.includes(v));

/** A toggle chip that shows how many records clicking it would give. */
const Chip = ({
  active,
  label,
  count,
  token,
  title,
  onClick,
}: {
  active: boolean;
  label: string;
  count?: number;
  token?: string;
  title?: string;
  onClick: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={active}
    title={title}
    className={clsx(
      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition',
      !active && 'border-line text-ink-muted hover:text-ink',
    )}
    style={
      active
        ? {
            color: tone(token ?? 'focus'),
            borderColor: tone(token ?? 'focus', 0.5),
            backgroundColor: tone(token ?? 'focus', 0.12),
          }
        : undefined
    }
  >
    {token && (
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: tone(token) }} aria-hidden />
    )}
    {label}
    {count !== undefined && <span className="font-mono text-[10px] opacity-75">{count}</span>}
  </button>
);

export const LogFiltersBar = () => {
  const filters = useSimulatorStore((s) => s.filters);
  const facets = useSimulatorStore((s) => s.facets);
  const setFilters = useSimulatorStore((s) => s.setFilters);
  const resetFilters = useSimulatorStore((s) => s.resetFilters);
  const limit = useSimulatorStore((s) => s.limit);
  const setLimit = useSimulatorStore((s) => s.setLimit);
  const [expanded, setExpanded] = useState(false);

  const toggleStatus = (status: ExecutionStatus) =>
    setFilters({
      statuses: filters.statuses.includes(status)
        ? filters.statuses.filter((s) => s !== status)
        : [...filters.statuses, status],
    });
  const toggleKind = (kind: ExecutionKind) => {
    const next = filters.kinds.includes(kind)
      ? filters.kinds.filter((k) => k !== kind)
      : [...filters.kinds, kind];
    setFilters({ kinds: next });
  };

  const advancedActive =
    filters.component !== 'ALL' || Boolean(filters.tool || filters.from || filters.to);
  const anyActive =
    advancedActive || filters.statuses.length > 0 || !sameSet(filters.kinds, DEFAULT_KINDS) || Boolean(filters.q);

  return (
    <div className="space-y-2 border-b border-line px-3 py-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
        <input
          className="field pl-8 pr-8"
          placeholder="Search tool, conversation, correlation id, reason…"
          value={filters.q}
          onChange={(event) => setFilters({ q: event.target.value })}
          aria-label="Search log records"
        />
        {filters.q && (
          <button
            type="button"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
            onClick={() => setFilters({ q: '' })}
            aria-label="Clear search"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Outcome is what people filter by most, so it is always visible. */}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by outcome">
        <Chip
          active={filters.statuses.length === 0}
          label="All outcomes"
          onClick={() => setFilters({ statuses: [] })}
        />
        {STATUSES.map((status) => {
          const count = facets?.status[status];
          if (count === 0 && !filters.statuses.includes(status) && (status === 'PARTIAL' || status === 'IN_PROGRESS')) {
            return null;
          }
          return (
            <Chip
              key={status}
              active={filters.statuses.includes(status)}
              label={EXECUTION_LABELS[status]}
              count={count}
              token={EXECUTION_TOKENS[status]}
              title={STATUS_HINTS[status]}
              onClick={() => toggleStatus(status)}
            />
          );
        })}
      </div>

      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by record type">
        {KINDS.map((kind) => (
          <Chip
            key={kind}
            active={filters.kinds.includes(kind)}
            label={KIND_LABELS[kind]}
            count={facets?.kind[kind]}
            title={
              kind === 'API'
                ? 'Other HTTP calls through AGW (conversation list, scanners, 401s)'
                : kind === 'SYSTEM'
                  ? 'Service-level lines with no request id (start-up, background errors)'
                  : undefined
            }
            onClick={() => toggleKind(kind)}
          />
        ))}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className={clsx(
            'inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs font-medium text-ink-muted transition hover:text-ink',
            advancedActive && 'border-[rgb(var(--focus)/0.5)] text-[rgb(var(--focus))]',
          )}
          aria-expanded={expanded}
        >
          <Filter className="h-3.5 w-3.5" />
          More filters{advancedActive ? ' · on' : ''}
        </button>
        {anyActive && (
          <button
            type="button"
            onClick={resetFilters}
            className="text-xs text-ink-faint underline-offset-2 hover:text-ink hover:underline"
          >
            Reset
          </button>
        )}
        <span className="ml-auto text-xs text-ink-faint">Show</span>
        <select
          className="rounded-md border border-line bg-surface-sunken px-1.5 py-1 text-xs text-ink focus:outline-none"
          value={limit}
          onChange={(event) => setLimit(Number(event.target.value))}
          aria-label="Number of records to show"
          title="How many records to list. All is the default."
        >
          {[0, 25, 50, 100, 250, 500].map((value) => (
            <option key={value} value={value} className="bg-surface-raised">
              {value === 0 ? 'All' : `Last ${value}`}
            </option>
          ))}
        </select>
      </div>

      {expanded && (
        <div className="animate-fade-in grid grid-cols-2 gap-2 pt-1">
          <label className="col-span-1 space-y-1">
            <span className="kv-key">Service</span>
            <select
              className="field"
              value={filters.component}
              onChange={(event) =>
                setFilters({ component: event.target.value as 'ALL' | LogComponent })
              }
            >
              <option value="ALL" className="bg-surface-raised">
                All services
              </option>
              {ALL_COMPONENTS.map((value) => (
                <option key={value} value={value} className="bg-surface-raised">
                  {value}
                </option>
              ))}
            </select>
          </label>

          <label className="col-span-1 space-y-1">
            <span className="kv-key">Tool name</span>
            <input
              className="field"
              placeholder="find_cms_action"
              value={filters.tool}
              onChange={(event) => setFilters({ tool: event.target.value })}
            />
          </label>

          <label className="col-span-1 space-y-1">
            <span className="kv-key">From</span>
            <input
              type="datetime-local"
              className="field"
              value={filters.from}
              onChange={(event) => setFilters({ from: event.target.value })}
            />
          </label>

          <label className="col-span-1 space-y-1">
            <span className="kv-key">To</span>
            <input
              type="datetime-local"
              className="field"
              value={filters.to}
              onChange={(event) => setFilters({ to: event.target.value })}
            />
          </label>
        </div>
      )}
    </div>
  );
};
