import { ArrowDownToLine, ArrowUpFromLine, CornerDownRight, CornerUpLeft, Flag } from 'lucide-react';
import { CopyButton } from './CopyButton';
import { tone } from '@/lib/color';
import { useSimulatorStore } from '@/store/useSimulatorStore';
import type { IoItem, IoSide, StepIo } from '@/types';

const TONE_TOKEN: Record<NonNullable<IoItem['tone']>, string> = {
  good: 'node-success',
  bad: 'node-error',
  warn: 'node-tool',
};

/** Long values (URLs, tool lists, ids) get a copy button. */
const COPY_AFTER = 28;

const Fact = ({ fact }: { fact: IoItem }) => {
  const token = fact.tone ? TONE_TOKEN[fact.tone] : undefined;
  return (
    <div className="group flex items-baseline gap-2 border-b border-line/50 py-1 last:border-b-0">
      <dt className="w-[36%] max-w-[150px] shrink-0 text-[11px] font-medium uppercase tracking-wide text-ink-faint">
        {fact.label}
      </dt>
      <dd
        className="min-w-0 flex-1 break-words font-mono text-[12.5px] leading-snug"
        style={{ color: token ? tone(token) : 'rgb(var(--ink))' }}
      >
        {fact.value}
      </dd>
      {fact.value.length > COPY_AFTER && (
        <span className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <CopyButton value={fact.value} label={`Copy ${fact.label}`} />
        </span>
      )}
    </div>
  );
};

const Side = ({ kind, side }: { kind: 'entered' | 'exited'; side: IoSide }) => {
  const selectStepById = useSimulatorStore((s) => s.selectStepById);
  const entered = kind === 'entered';
  const token = entered ? 'node-agw' : 'node-success';
  const Icon = entered ? ArrowDownToLine : ArrowUpFromLine;
  const PeerIcon = entered ? CornerUpLeft : CornerDownRight;

  return (
    <section
      className="flex min-w-0 flex-col rounded-lg border bg-surface-overlay"
      style={{ borderColor: tone(token, 0.35) }}
      aria-label={entered ? 'What entered this phase' : 'What exited this phase'}
    >
      <header
        className="flex items-center gap-2 rounded-t-lg border-b px-3 py-2"
        style={{ borderColor: tone(token, 0.25), backgroundColor: tone(token, 0.08) }}
      >
        <Icon className="h-4 w-4 shrink-0" style={{ color: tone(token) }} aria-hidden />
        <h4 className="text-[12px] font-semibold uppercase tracking-wide" style={{ color: tone(token) }}>
          {entered ? 'What entered this phase' : 'What exited this phase'}
        </h4>
      </header>

      <div className="flex flex-1 flex-col gap-2 px-3 py-2.5">
        <p className="text-[13px] leading-snug text-ink">{side.summary}</p>

        {side.items.length > 0 ? (
          <dl>
            {side.items.map((fact) => (
              <Fact key={fact.label} fact={fact} />
            ))}
          </dl>
        ) : (
          <p className="text-[12px] italic text-ink-faint">No further detail was logged for this side.</p>
        )}

        <div className="mt-auto pt-1">
          {side.peer ? (
            <button
              type="button"
              onClick={() => selectStepById(side.peer!.stepId)}
              className="flex w-full items-center gap-1.5 rounded-md border border-line px-2 py-1 text-left text-[11.5px]
                text-ink-muted transition hover:border-line-strong hover:bg-surface-sunken hover:text-ink"
              title={entered ? 'Go to the step this came from' : 'Go to the step this goes to'}
            >
              <PeerIcon className="h-3.5 w-3.5 shrink-0" />
              <span className="shrink-0 text-ink-faint">{entered ? 'from' : 'to'}</span>
              <span className="truncate font-medium">{side.peer.label}</span>
            </button>
          ) : (
            <p className="flex items-center gap-1.5 px-2 py-1 text-[11.5px] text-ink-faint">
              <Flag className="h-3.5 w-3.5" />
              {entered ? 'This is where the record starts.' : 'This is where the record ends.'}
            </p>
          )}
        </div>
      </div>
    </section>
  );
};

/** The two sections at the top of the bottom panel: input → output of the phase. */
export const PhaseFlow = ({ io }: { io: StepIo }) => (
  <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3">
    <Side kind="entered" side={io.entered} />
    <Side kind="exited" side={io.exited} />
  </div>
);
