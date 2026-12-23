import clsx from 'clsx';

const NODES = [
  { id: 'USER', label: 'User', token: 'node-user' },
  { id: 'AGW', label: 'AGW', token: 'node-agw' },
  { id: 'AGS', label: 'AGS', token: 'node-ags' },
  { id: 'GUARD', label: 'Guard', token: 'node-guard' },
  { id: 'AOS', label: 'AOS', token: 'node-aos' },
  { id: 'MCP', label: 'MCP', token: 'node-mcp' },
  { id: 'LLM', label: 'LLM', token: 'node-llm' },
  { id: 'CAS', label: 'CAS', token: 'node-cas' },
] as const;

/** Which services each typed feature is about (indexes match FEATURES). */
const FOCUS: string[][] = [
  NODES.map((n) => n.id),
  ['GUARD', 'AOS', 'LLM'],
  ['GUARD', 'AGS'],
  ['LLM', 'MCP', 'AOS'],
  ['CAS', 'GUARD'],
  ['AGW', 'AGS', 'AOS', 'CAS'],
];

/**
 * A miniature of what TraceLens draws: the services a request passes through,
 * a pulse running along them, and the services the current feature line is
 * about lit up.
 */
export const TraceFlow = ({ feature }: { feature: number }) => {
  const focus = new Set(FOCUS[feature % FOCUS.length]);
  return (
    <div className="relative mt-8 max-w-[560px]" aria-hidden>
      {/* The wire and the request travelling along it. */}
      <div className="absolute left-4 right-4 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-sky-500/10 via-violet-400/40 to-cyan-400/10">
        <span
          className="absolute top-1/2 h-2 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-r from-transparent via-sky-300 to-transparent blur-[1px] motion-safe:animate-trace-run"
        />
      </div>

      <ol className="relative flex items-center justify-between gap-1.5">
        {NODES.map((node, i) => {
          const lit = focus.has(node.id);
          return (
            <li
              key={node.id}
              className={clsx(
                'rounded-lg border px-2 py-1.5 font-mono text-[11px] font-semibold tracking-wide',
                'transition-[opacity,border-color,background-color,color] duration-500 sm:px-2.5 sm:text-[12px]',
                'motion-safe:animate-node-lit',
                lit ? 'opacity-100' : 'opacity-40',
              )}
              style={
                {
                  '--glow': `rgb(var(--${node.token}) / 0.55)`,
                  animationDelay: `${(i * 6) / NODES.length}s`,
                  color: `rgb(var(--${node.token}))`,
                  borderColor: `rgb(var(--${node.token}) / ${lit ? 0.7 : 0.3})`,
                  // Tint over a solid base, so the travelling pulse passes behind the chip.
                  background: `linear-gradient(rgb(var(--${node.token}) / ${lit ? 0.16 : 0.06}), rgb(var(--${node.token}) / ${lit ? 0.16 : 0.06})), #080c17`,
                } as React.CSSProperties
              }
            >
              {node.label}
            </li>
          );
        })}
      </ol>
    </div>
  );
};
