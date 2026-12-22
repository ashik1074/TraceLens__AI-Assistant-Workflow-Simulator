import clsx from 'clsx';
import { memo } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { tone } from '@/lib/color';
import { formatTime } from '@/lib/format';
import { LANE_COLORS, LANE_LABELS, visualFor } from '@/lib/stepStyles';
import type { LaneNodeData, StepNodeData } from '@/lib/layout';

const HANDLE_STYLE = { opacity: 0, width: 1, height: 1, border: 'none' } as const;

export const StepNode = memo(({ data }: NodeProps<StepNodeData>) => {
  const { step, isCurrent, isVisited } = data;
  const visual = visualFor(step.type, step.status);
  const color = visual.color;
  const Icon = visual.icon;
  const isError = step.status === 'ERROR';
  const isWarning = step.status === 'WARNING';
  const isBlocked = step.status === 'BLOCKED';
  const isPending = step.status === 'PENDING';
  const flag = isError
    ? { text: 'error', token: 'node-error' }
    : isBlocked
      ? { text: 'blocked', token: 'node-guard' }
      : isWarning
        ? { text: 'warning', token: 'node-tool' }
        : isPending
          ? { text: 'waiting', token: 'node-user' }
          : null;
  const isOutcome = step.type === 'OUTCOME' || step.type === 'REFUSAL' || step.type === 'STOPPED';

  return (
    <div
      className={clsx(
        'w-[236px] cursor-pointer rounded-xl border-2 px-3 py-2.5 transition-all duration-150',
        isCurrent && 'animate-pulse-ring scale-[1.03]',
        !isCurrent && !isVisited && !isOutcome && 'opacity-70 hover:opacity-100',
      )}
      style={{
        backgroundColor: isCurrent ? tone(color, 0.16) : 'rgb(var(--surface-raised))',
        borderColor: isCurrent
          ? tone('focus')
          : isError
            ? tone('node-error')
            : isBlocked
              ? tone('node-guard')
              : isOutcome
                ? tone(color, 0.8)
                : isVisited
              ? tone(color, 0.7)
              : tone('line-strong'),
        boxShadow: isCurrent ? `0 8px 24px ${tone(color, 0.25)}` : undefined,
      }}
      title={`Step ${step.stepNumber}: ${step.action}`}
    >
      <Handle type="target" position={Position.Top} style={HANDLE_STYLE} />

      <div className="flex items-start gap-2">
        <span
          className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md"
          style={{ backgroundColor: tone(color, 0.16), color: tone(color) }}
          aria-hidden
        >
          <Icon className="h-3.5 w-3.5" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className="truncate text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: tone(color) }}
            >
              {step.component}
            </span>
            <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-faint">
              #{step.stepNumber}
            </span>
          </div>

          <p className="truncate text-[13px] font-medium leading-tight text-ink" title={step.action}>
            {step.action}
          </p>

          {step.subtitle && (
            <p
              className="mt-0.5 truncate font-mono text-[11px] leading-tight text-ink-muted"
              title={step.subtitle}
            >
              {step.subtitle}
            </p>
          )}

          <div className="mt-1 flex items-center gap-2 text-[10px] text-ink-faint">
            {step.timestamp && <span className="font-mono">{formatTime(step.timestamp)}</span>}
            {step.tokens?.totalTokens !== undefined && (
              <span className="font-mono">{step.tokens.totalTokens.toLocaleString('en-US')} tok</span>
            )}
            {flag && (
              <span className="ml-auto font-semibold uppercase" style={{ color: tone(flag.token) }}>
                {flag.text}
              </span>
            )}
          </div>
        </div>
      </div>

      <Handle type="source" position={Position.Bottom} style={HANDLE_STYLE} />
    </div>
  );
});
StepNode.displayName = 'StepNode';

export const LaneNode = memo(({ data }: NodeProps<LaneNodeData>) => (
  <div
    className="w-[236px] rounded-lg border px-3 py-1.5 text-center text-[11px] font-semibold uppercase tracking-[0.12em]"
    style={{
      color: tone(LANE_COLORS[data.lane]),
      borderColor: tone(LANE_COLORS[data.lane], 0.3),
      backgroundColor: tone(LANE_COLORS[data.lane], 0.08),
    }}
  >
    {LANE_LABELS[data.lane]}
  </div>
));
LaneNode.displayName = 'LaneNode';
