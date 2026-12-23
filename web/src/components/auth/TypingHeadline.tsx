import { useEffect, useState } from 'react';
import clsx from 'clsx';

const TITLE = 'TraceLens';
const LEAD = 'A platform where you can explore';

/** Each line completes "A platform where you can explore …". */
export const FEATURES = [
  'every AI request, end to end.',
  'why the AI answered, refused or stopped.',
  'guardrail verdicts, step by step.',
  'LLM calls, tool calls and token usage.',
  'attachments and why a file was rejected.',
  'live logs from AGW, AGS, AOS and CAS.',
];

type Phase = 'title' | 'lead' | 'typing' | 'holding' | 'deleting';

const SPEED = { title: 95, lead: 38, typing: 34, deleting: 16 };
const PAUSE = { afterTitle: 350, afterLead: 450, hold: 1900, afterDelete: 280 };

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Types the product name, then the lead line, then cycles through the
 * features: type, hold, erase, next. With reduced motion the text is shown in
 * full and the features simply change every few seconds.
 */
const useTypingSequence = () => {
  const reduced = prefersReducedMotion();
  const [phase, setPhase] = useState<Phase>(reduced ? 'holding' : 'title');
  const [title, setTitle] = useState(reduced ? TITLE : '');
  const [lead, setLead] = useState(reduced ? LEAD : '');
  const [index, setIndex] = useState(0);
  const [feature, setFeature] = useState(reduced ? FEATURES[0] : '');

  useEffect(() => {
    let timer = 0;
    const later = (fn: () => void, ms: number) => {
      timer = window.setTimeout(fn, ms);
    };
    const target = FEATURES[index];

    if (reduced) {
      later(() => {
        const next = (index + 1) % FEATURES.length;
        setIndex(next);
        setFeature(FEATURES[next]);
      }, 3200);
      return () => window.clearTimeout(timer);
    }

    switch (phase) {
      case 'title':
        if (title.length < TITLE.length) later(() => setTitle(TITLE.slice(0, title.length + 1)), SPEED.title);
        else later(() => setPhase('lead'), PAUSE.afterTitle);
        break;
      case 'lead':
        if (lead.length < LEAD.length) later(() => setLead(LEAD.slice(0, lead.length + 1)), SPEED.lead);
        else later(() => setPhase('typing'), PAUSE.afterLead);
        break;
      case 'typing':
        if (feature.length < target.length) later(() => setFeature(target.slice(0, feature.length + 1)), SPEED.typing);
        else setPhase('holding');
        break;
      case 'holding':
        later(() => setPhase('deleting'), PAUSE.hold);
        break;
      case 'deleting':
        if (feature.length > 0) later(() => setFeature(feature.slice(0, -1)), SPEED.deleting);
        else
          later(() => {
            setIndex((i) => (i + 1) % FEATURES.length);
            setPhase('typing');
          }, PAUSE.afterDelete);
        break;
    }
    return () => window.clearTimeout(timer);
  }, [phase, title, lead, feature, index, reduced]);

  return { phase, title, lead, feature, index, reduced };
};

const Caret = ({ className }: { className?: string }) => (
  <span
    aria-hidden
    className={clsx(
      'ml-1 inline-block w-[3px] translate-y-[0.1em] rounded-full bg-sky-300 align-baseline motion-safe:animate-caret',
      className,
    )}
  />
);

/**
 * The typed text sits on top of an invisible copy of the full line, so the
 * layout is the final size from the first frame and nothing jumps.
 */
const Ghosted = ({
  full,
  typed,
  caret,
  textClassName,
}: {
  full: string;
  typed: string;
  caret?: React.ReactNode;
  /** Applied to the typed text itself (a gradient fill must sit on the text's own box). */
  textClassName?: string;
}) => (
  <span className="relative inline-block">
    <span className="invisible">{full}</span>
    <span className="absolute inset-0">
      <span className={textClassName}>{typed}</span>
      {caret}
    </span>
  </span>
);

export const TypingHeadline = ({ onFeature }: { onFeature?: (index: number) => void }) => {
  const { phase, title, lead, feature, index, reduced } = useTypingSequence();

  useEffect(() => {
    onFeature?.(index);
  }, [index, onFeature]);

  const featureActive = phase === 'typing' || phase === 'holding' || phase === 'deleting';

  return (
    <div>
      {/* Screen readers get the whole message once, not every keystroke. */}
      <h1 className="sr-only">
        {TITLE}. {LEAD}: {FEATURES.join(' ')}
      </h1>

      <div aria-hidden>
        <p className="text-[clamp(2.75rem,6.2vw,5rem)] font-bold leading-[1.08] tracking-tight">
          <Ghosted
            full={TITLE}
            typed={title}
            textClassName="tl-gradient-text"
            caret={phase === 'title' ? <Caret className="h-[0.85em]" /> : undefined}
          />
        </p>

        <p className="mt-4 text-[clamp(1.1rem,1.9vw,1.55rem)] font-medium text-slate-300">
          <Ghosted
            full={LEAD}
            typed={lead}
            caret={phase === 'lead' ? <Caret className="h-[1em]" /> : undefined}
          />
        </p>

        {/* Two lines reserved, so a long feature never pushes the page about. */}
        <p className="mt-2 min-h-[2.6em] text-[clamp(1.1rem,1.9vw,1.55rem)] font-semibold leading-snug">
          <span
            className="tl-gradient-text"
          >
            {feature}
          </span>
          {featureActive && !reduced && <Caret className="h-[1em] bg-fuchsia-300" />}
        </p>
      </div>
    </div>
  );
};
