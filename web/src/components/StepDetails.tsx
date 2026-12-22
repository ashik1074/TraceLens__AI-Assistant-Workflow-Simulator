import { AlertTriangle, Coins, FileTerminal, Info, Layers } from 'lucide-react';
import { SeverityBadge } from './Badges';
import { CopyButton } from './CopyButton';
import { RecordSummary } from './RecordSummary';
import { tone } from '@/lib/color';
import { formatNumber, isBlank } from '@/lib/format';
import { useSimulatorStore } from '@/store/useSimulatorStore';
import type { ErrorRecord, TokenSummary, TokenUsage, WorkflowStep } from '@/types';

/** Values longer than this get their own full-width block instead of a row. */
const INLINE_LIMIT = 68;

/** Objects and JSON-looking strings are pretty-printed so they can be read. */
const asText = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  const text = String(value);
  const trimmed = text.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return text;
    }
  }
  return text;
};

/** A short fact — label on the left, value on the right, one per row. */
const FactRow = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline gap-3 border-b border-line/60 py-1.5 last:border-b-0">
    <dt className="w-[38%] max-w-[170px] shrink-0 text-[11px] font-medium uppercase tracking-wide text-ink-faint">
      {label}
    </dt>
    <dd className="min-w-0 flex-1 break-words font-mono text-[13px] text-ink">{value}</dd>
  </div>
);

/** A long fact — headline, then the payload in its own scrollable block. */
const FactBlock = ({ label, value }: { label: string; value: string }) => (
  <section className="min-w-0">
    <div className="flex items-center gap-1.5">
      <h5 className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">{label}</h5>
      <CopyButton value={value} label={`Copy ${label}`} />
    </div>
    <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-surface-sunken p-2.5 font-mono text-[12px] leading-relaxed text-ink-muted">
      {value}
    </pre>
  </section>
);

const TokenBlock = ({ tokens }: { tokens: TokenUsage }) => (
  <section
    className="rounded-lg border p-3"
    style={{ borderColor: tone('node-llm', 0.35), backgroundColor: tone('node-llm', 0.07) }}
  >
    <h4
      className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide"
      style={{ color: tone('node-llm') }}
    >
      <Coins className="h-3.5 w-3.5" />
      Token consumption
    </h4>
    <dl className="mt-2 grid grid-cols-3 gap-2">
      {[
        ['Prompt', tokens.promptTokens],
        ['Completion', tokens.completionTokens],
        ['Total', tokens.totalTokens],
      ].map(([label, value]) => (
        <div key={label as string}>
          <dt className="kv-key">{label as string}</dt>
          <dd className="font-mono text-base font-semibold text-ink">
            {formatNumber(value as number | undefined)}
          </dd>
        </div>
      ))}
    </dl>
  </section>
);

export const WorkflowTokenSummary = ({ summary }: { summary: TokenSummary }) => {
  const selectStepById = useSimulatorStore((s) => s.selectStepById);
  const currentStepIndex = useSimulatorStore((s) => s.currentStepIndex);
  const steps = useSimulatorStore((s) => s.execution?.steps);
  const currentStepId = steps?.[currentStepIndex]?.id;

  if (summary.llmCalls === 0) {
    return (
      <section className="rounded-lg border border-line p-3">
        <h4 className="kv-key">Token consumption</h4>
        <p className="mt-1 text-sm text-ink-muted">No LLM token usage was reported in these logs.</p>
      </section>
    );
  }

  const peak = Math.max(...summary.perCall.map((call) => call.totalTokens ?? 0), 1);

  return (
    <section className="rounded-lg border border-line bg-surface-overlay p-3">
      <h4 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
        <Coins className="h-3.5 w-3.5" />
        Workflow token total
      </h4>

      <p className="mt-1.5 font-mono text-2xl font-semibold" style={{ color: tone('node-llm') }}>
        {formatNumber(summary.totalTokens)}
      </p>
      <p className="text-xs text-ink-muted">
        across {summary.llmCalls} LLM call{summary.llmCalls === 1 ? '' : 's'}
      </p>

      <dl className="mt-2 grid grid-cols-2 gap-2 border-t border-line pt-2">
        <div>
          <dt className="kv-key">Prompt</dt>
          <dd className="font-mono text-sm text-ink">{formatNumber(summary.promptTokens)}</dd>
        </div>
        <div>
          <dt className="kv-key">Completion</dt>
          <dd className="font-mono text-sm text-ink">{formatNumber(summary.completionTokens)}</dd>
        </div>
      </dl>

      <ul className="mt-2 space-y-1 border-t border-line pt-2">
        {summary.perCall.map((call) => {
          const isCurrent = call.stepId === currentStepId;
          const share = Math.round(((call.totalTokens ?? 0) / peak) * 100);
          return (
            <li key={call.stepId}>
              <button
                type="button"
                onClick={() => selectStepById(call.stepId)}
                aria-current={isCurrent}
                title={`Jump to step ${call.stepNumber}`}
                className={`w-full rounded-md px-1.5 py-1 text-left transition hover:bg-surface-sunken ${
                  isCurrent ? 'bg-[rgb(var(--focus)/0.12)]' : ''
                }`}
              >
                <span className="flex items-center gap-2 text-xs">
                  <span className="font-mono text-ink-faint">#{call.stepNumber}</span>
                  <span className="truncate text-ink-muted">{call.label}</span>
                  <span className="ml-auto shrink-0 font-mono text-ink">
                    {formatNumber(call.totalTokens)}
                  </span>
                </span>
                {/* Relative size of each call, so the expensive one stands out. */}
                <span className="mt-1 block h-1 rounded-full bg-surface-sunken" aria-hidden>
                  <span
                    className="block h-1 rounded-full"
                    style={{ width: `${share}%`, backgroundColor: tone('node-llm', 0.8) }}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

const ErrorBanner = ({ errors }: { errors: ErrorRecord[] }) => (
  <section
    className="rounded-lg border p-3"
    style={{ borderColor: tone('node-error', 0.45), backgroundColor: tone('node-error', 0.08) }}
  >
    <h4
      className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide"
      style={{ color: tone('node-error') }}
    >
      <AlertTriangle className="h-3.5 w-3.5" />
      {errors.length === 1 ? 'Error at this step' : `${errors.length} errors at this step`}
    </h4>
    <ul className="mt-2 space-y-2">
      {errors.map((error) => (
        <li key={error.id} className="text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={error.severity} />
            <span className="font-mono text-xs text-ink-faint">{error.reason}</span>
            <CopyButton value={error.message} label="Copy error message" />
          </div>
          <p className="mt-1 font-mono text-[13px] leading-snug text-ink">{error.message}</p>
        </li>
      ))}
    </ul>
  </section>
);

export const StepDetails = () => {
  const execution = useSimulatorStore((s) => s.execution);
  const currentStepIndex = useSimulatorStore((s) => s.currentStepIndex);

  if (!execution) return null;
  const step: WorkflowStep | undefined = execution.steps[currentStepIndex];

  if (!step) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-ink-muted">
        This execution produced no workflow steps.
      </div>
    );
  }

  const stepErrors = execution.errors.filter((error) => step.errorIds.includes(error.id));

  const entries = Object.entries(step.details)
    .filter(([, value]) => !isBlank(value))
    .map(([label, value]) => [label, asText(value)] as const);
  const inlineEntries = entries.filter(
    ([, text]) => text.length <= INLINE_LIMIT && !text.includes('\n'),
  );
  const blockEntries = entries.filter(
    ([, text]) => text.length > INLINE_LIMIT || text.includes('\n'),
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-4">
            {step.subtitle && (
              <p className="break-words font-mono text-[13px] text-ink-muted">{step.subtitle}</p>
            )}

            {stepErrors.length > 0 && <ErrorBanner errors={stepErrors} />}

            {step.tokens &&
              (step.tokens.totalTokens !== undefined || step.tokens.promptTokens !== undefined) && (
                <TokenBlock tokens={step.tokens} />
              )}

            {inlineEntries.length > 0 && (
              <section>
                <h4 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
                  <Info className="h-3.5 w-3.5" />
                  Execution information
                </h4>
                {/* Two aligned label/value columns read far faster than a
                    free-flowing grid of stacked pairs. */}
                <dl className="mt-1.5 gap-x-8 sm:columns-2 sm:[&>div]:break-inside-avoid">
                  {inlineEntries.map(([label, text]) => (
                    <FactRow key={label} label={label} value={text} />
                  ))}
                </dl>
              </section>
            )}

            {blockEntries.length > 0 && (
              <section className="space-y-3">
                <h4 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
                  <Layers className="h-3.5 w-3.5" />
                  Payload
                </h4>
                {blockEntries.map(([label, text]) => (
                  <FactBlock key={label} label={label} value={text} />
                ))}
              </section>
            )}

            {step.rawLogs.length > 0 && (
              <section>
                <div className="flex items-center gap-1.5">
                  <h4 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
                    <FileTerminal className="h-3.5 w-3.5" />
                    Source log line{step.rawLogs.length > 1 ? 's' : ''}
                    <span className="font-mono text-ink-faint">({step.rawLogs.length})</span>
                  </h4>
                  <CopyButton value={step.rawLogs.join('\n')} label="Copy source log lines" />
                </div>
                <pre className="mt-1.5 max-h-56 overflow-auto rounded-md border border-line bg-surface-sunken p-3 font-mono text-[12px] leading-relaxed text-ink-muted">
                  {step.rawLogs.join('\n')}
                </pre>
              </section>
            )}
          </div>

          {/* The record (outcome, TID/CID, timings, attachments) sits beside the step. */}
          <div className="space-y-3 lg:order-none">
            <RecordSummary />
            <WorkflowTokenSummary summary={execution.tokenSummary} />
          </div>
        </div>
      </div>
    </div>
  );
};
