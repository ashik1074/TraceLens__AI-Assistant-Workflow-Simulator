import { useEffect, useRef, type CSSProperties } from 'react';
import clsx from 'clsx';
import { ChevronUp, RotateCcw } from 'lucide-react';
import { ErrorPanel } from '@/components/ErrorPanel';
import { ExecutionError, LoadingExecution, SelectionPrompt } from '@/components/EmptyState';
import { ExecutionHeader } from '@/components/ExecutionHeader';
import { Header } from '@/components/Header';
import { LogList } from '@/components/LogList';
import { RawLogViewer } from '@/components/RawLogViewer';
import { ResizeHandle } from '@/components/ResizeHandle';
import { StepDetails } from '@/components/StepDetails';
import { StepNavigator } from '@/components/StepNavigator';
import { WorkflowDiagram } from '@/components/WorkflowDiagram';
import { EXECUTION_TOKENS, StepStatusBadge } from '@/components/Badges';
import { tone } from '@/lib/color';
import { formatDuration, formatNumber, formatTimestamp } from '@/lib/format';
import { visualFor } from '@/lib/stepStyles';
import { useSimulatorStore } from '@/store/useSimulatorStore';

/** Debounced reload whenever a filter changes. */
const useFilterSync = () => {
  const filters = useSimulatorStore((s) => s.filters);
  const limit = useSimulatorStore((s) => s.limit);
  const loadLatest = useSimulatorStore((s) => s.loadLatest);

  useEffect(() => {
    const timer = window.setTimeout(() => loadLatest(), 250);
    return () => window.clearTimeout(timer);
  }, [filters, limit, loadLatest]);
};

/**
 * Re-reads the logs on the interval chosen in the header. The next tick is
 * scheduled only after the previous refresh finished, so a slow read never
 * piles requests up, and the header can count down to it.
 */
const useAutoRefresh = () => {
  const autoRefreshMs = useSimulatorStore((s) => s.autoRefreshMs);
  const refresh = useSimulatorStore((s) => s.refresh);
  const setNextRefreshAt = useSimulatorStore((s) => s.setNextRefreshAt);

  useEffect(() => {
    if (!autoRefreshMs) {
      setNextRefreshAt(null);
      return;
    }
    let cancelled = false;
    let timer = 0;
    const schedule = () => {
      if (cancelled) return;
      setNextRefreshAt(Date.now() + autoRefreshMs);
      timer = window.setTimeout(async () => {
        await refresh({ auto: true });
        schedule();
      }, autoRefreshMs);
    };
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setNextRefreshAt(null);
    };
  }, [autoRefreshMs, refresh, setNextRefreshAt]);
};

/**
 * `F` expands the diagram, `Escape` brings it back. Both are ignored while a
 * field has focus so they never fight with the filter inputs.
 */
const useDiagramShortcuts = () => {
  const toggleDiagramFullscreen = useSimulatorStore((s) => s.toggleDiagramFullscreen);
  const setDiagramFullscreen = useSimulatorStore((s) => s.setDiagramFullscreen);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'Escape') {
        // The error drawer sits on top, so it is what Escape closes first.
        const { errorPanelOpen, toggleErrorPanel } = useSimulatorStore.getState();
        if (errorPanelOpen) toggleErrorPanel(false);
        else setDiagramFullscreen(false);
      } else if ((event.key === 'f' || event.key === 'F') && !event.metaKey && !event.ctrlKey) {
        const { execution, activeTab } = useSimulatorStore.getState();
        if (!execution || activeTab !== 'workflow') return;
        event.preventDefault();
        toggleDiagramFullscreen();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [setDiagramFullscreen, toggleDiagramFullscreen]);
};

/**
 * A shrinking window must not leave the details panel taller than the space
 * the diagram needs, so the stored height is re-clamped against the new size.
 */
const useReclampOnResize = () => {
  useEffect(() => {
    let timer = 0;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const { detailsHeight, setDetailsHeight } = useSimulatorStore.getState();
        setDetailsHeight(detailsHeight);
      }, 200);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);
};

/**
 * Mirrors the in-app fullscreen state onto the browser's own fullscreen, so
 * the diagram can use the physical screen rather than just the tab. The CSS
 * overlay is what actually guarantees the space — if the browser refuses the
 * request (no user gesture, embedded frame) the expanded view still works.
 */
const useNativeFullscreen = (stage: React.RefObject<HTMLElement>, wanted: boolean) => {
  const setDiagramFullscreen = useSimulatorStore((s) => s.setDiagramFullscreen);

  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setDiagramFullscreen(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [setDiagramFullscreen]);

  useEffect(() => {
    const element = stage.current;
    if (wanted && element && !document.fullscreenElement) {
      void element.requestFullscreen?.().catch(() => undefined);
    } else if (!wanted && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined);
    }
  }, [stage, wanted]);
};

const WorkflowArea = () => {
  const execution = useSimulatorStore((s) => s.execution);
  const loading = useSimulatorStore((s) => s.executionLoading);
  const error = useSimulatorStore((s) => s.executionError);
  const activeTab = useSimulatorStore((s) => s.activeTab);

  if (loading) return <LoadingExecution />;
  if (error) return <ExecutionError message={error} />;
  if (!execution) return <SelectionPrompt />;

  if (activeTab === 'agw') return <RawLogViewer component="AGW" />;
  if (activeTab === 'ags') return <RawLogViewer component="AGS" />;
  if (activeTab === 'aos') return <RawLogViewer component="AOS" />;
  if (activeTab === 'cas') return <RawLogViewer component="CAS" />;
  if (activeTab === 'combined') return <RawLogViewer />;

  if (execution.steps.length === 0) {
    return (
      <div className="grid h-full place-content-center p-8 text-center">
        <p className="text-sm font-medium">No workflow could be derived</p>
        <p className="mt-1 max-w-md text-sm text-ink-muted">
          The correlated log lines contain no recognisable execution events. Open the raw log tabs
          to inspect them directly.
        </p>
      </div>
    );
  }

  return <WorkflowDiagram />;
};

/**
 * Always-visible bar on top of the details panel: the current step, how the
 * record ended, and a clearly labelled Collapse / Expand button. When the
 * panel is collapsed this bar is all that remains.
 */
const PanelHeader = () => {
  const execution = useSimulatorStore((s) => s.execution);
  const currentStepIndex = useSimulatorStore((s) => s.currentStepIndex);
  const detailsCollapsed = useSimulatorStore((s) => s.detailsCollapsed);
  const toggleDetailsCollapsed = useSimulatorStore((s) => s.toggleDetailsCollapsed);
  const peekDetails = useSimulatorStore((s) => s.peekDetails);
  const resetDetailsHeight = useSimulatorStore((s) => s.resetDetailsHeight);

  const step = execution?.steps[currentStepIndex];
  if (!execution || !step) return null;
  const visual = visualFor(step.type, step.status);
  const Icon = visual.icon;
  const outcomeToken = EXECUTION_TOKENS[execution.status];

  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-line bg-surface-raised px-4 py-1.5">
      <span
        className="grid h-7 w-7 shrink-0 place-items-center rounded-md"
        style={{ backgroundColor: tone(visual.color, 0.14), color: tone(visual.color) }}
        aria-hidden
      >
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 shrink">
        <p className="flex items-center gap-2">
          <span className="truncate text-[14px] font-semibold">{step.action}</span>
          <StepStatusBadge status={step.status} />
          {step.synthetic && (
            <span className="hidden text-[11px] text-ink-faint sm:inline" title="Derived from the surrounding log evidence">
              derived
            </span>
          )}
        </p>
        <p className="truncate font-mono text-[11px] text-ink-faint">
          <span style={{ color: tone(visual.color) }}>{step.component}</span>
          {` · step ${step.stepNumber} of ${execution.steps.length}`}
          {step.timestamp ? ` · ${formatTimestamp(step.timestamp)}` : ''}
          {step.durationMs !== undefined ? ` · ${formatDuration(step.durationMs)}` : ''}
          {step.tokens?.totalTokens !== undefined ? ` · ${formatNumber(step.tokens.totalTokens)} tok` : ''}
        </p>
      </div>

      {/* The record's outcome stays visible even while the panel is collapsed. */}
      <span
        className="ml-2 hidden min-w-0 flex-1 truncate rounded-md border px-2 py-1 text-[12px] md:block"
        style={{ borderColor: tone(outcomeToken, 0.35), backgroundColor: tone(outcomeToken, 0.07) }}
        title={`${execution.outcome.title} — ${execution.outcome.reason}`}
      >
        <span className="font-semibold" style={{ color: tone(outcomeToken) }}>
          {execution.outcome.title}
        </span>
        <span className="text-ink-muted"> — {execution.outcome.reason}</span>
      </span>

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {!detailsCollapsed && (
          <button
            type="button"
            onClick={resetDetailsHeight}
            className="btn hidden px-2 py-1 lg:inline-flex"
            title="Reset the panel to its default height"
            aria-label="Reset details panel height"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => (detailsCollapsed ? peekDetails() : toggleDetailsCollapsed(true))}
          className="btn btn-primary px-3 py-1 text-[13px]"
          aria-expanded={!detailsCollapsed}
          title={detailsCollapsed ? 'Show the details panel (drag its top edge to make it taller)' : 'Hide the details panel'}
        >
          {/* One chevron that turns over, rather than swapping icons. */}
          <ChevronUp
            className={clsx(
              'h-4 w-4 transition-transform duration-300 ease-out-expo motion-reduce:transition-none',
              !detailsCollapsed && 'rotate-180',
            )}
          />
          <span className="inline-block min-w-[6.5rem] text-left">
            {detailsCollapsed ? 'Expand details' : 'Collapse details'}
          </span>
        </button>
      </div>
    </div>
  );
};

/**
 * Draggable details panel — shared by the docked and the fullscreen layout.
 *
 * The body is always mounted and slides open / shut: a grid row animating
 * between 0fr and 1fr works whether the body has a dragged height (desktop)
 * or its natural height (phone). While the divider is dragged the height
 * follows the pointer with no easing, so resizing never feels laggy.
 */
const DetailsPanel = () => {
  const detailsHeight = useSimulatorStore((s) => s.detailsHeight);
  const detailsCollapsed = useSimulatorStore((s) => s.detailsCollapsed);
  const dragging = useSimulatorStore((s) => s.detailsDragging);
  const open = !detailsCollapsed;

  return (
    <>
      <ResizeHandle />
      <PanelHeader />
      <div
        className={clsx(
          'grid shrink-0 bg-surface-raised',
          'transition-[grid-template-rows] duration-[380ms] ease-out-expo motion-reduce:transition-none',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        {/* The grid item itself must carry no height, or 0fr cannot shrink it. */}
        <div
          {...(open ? {} : { inert: '' })}
          aria-hidden={!open}
          className={clsx(
            'min-h-0 overflow-hidden',
            'transition-[opacity,transform,visibility] duration-[380ms] ease-out-expo motion-reduce:transition-none',
            open ? 'visible translate-y-0 opacity-100' : 'invisible translate-y-3 opacity-0',
          )}
        >
          <section
            className={clsx(
              'lg:h-[var(--details-h)]',
              // Reset / reclamp glide too; a drag follows the pointer directly.
              !dragging && 'transition-[height] duration-[380ms] ease-out-expo motion-reduce:transition-none',
            )}
            style={{ '--details-h': `${detailsHeight}px` } as CSSProperties}
            aria-label="Step and record details"
          >
            <StepDetails />
          </section>
        </div>
      </div>
    </>
  );
};

export const App = () => {
  const loadLatest = useSimulatorStore((s) => s.loadLatest);
  const execution = useSimulatorStore((s) => s.execution);
  const activeTab = useSimulatorStore((s) => s.activeTab);
  const diagramFullscreen = useSimulatorStore((s) => s.diagramFullscreen);
  const setDiagramFullscreen = useSimulatorStore((s) => s.setDiagramFullscreen);
  const stageRef = useRef<HTMLElement>(null);

  useFilterSync();
  useAutoRefresh();
  useDiagramShortcuts();
  useReclampOnResize();

  useEffect(() => {
    void loadLatest();
    // Reopen the record named in the URL (#cid:…), e.g. from a shared link.
    const fromHash = decodeURIComponent(window.location.hash.replace(/^#/, ''));
    if (fromHash) void useSimulatorStore.getState().selectExecution(fromHash);
  }, [loadLatest]);

  const isWorkflow = activeTab === 'workflow';
  const showDetails = Boolean(execution) && isWorkflow;
  const fullscreen = diagramFullscreen && isWorkflow && Boolean(execution);

  useNativeFullscreen(stageRef, fullscreen);

  // Leaving the workflow tab must not strand the user in a fullscreen canvas.
  useEffect(() => {
    if (!isWorkflow) setDiagramFullscreen(false);
  }, [isWorkflow, setDiagramFullscreen]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-base">
      <Header />

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <LogList />

        {/*
          At `lg` and up this column is a fixed-height dashboard: the diagram
          flexes and the details panel takes the height the user dragged.
          Below `lg` the column scrolls instead, with the diagram given a
          usable fixed height, so a phone gets a real workflow view rather
          than a squeezed sliver.
        */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          <ExecutionHeader />

          <section
            ref={stageRef}
            className={clsx(
              'flex min-w-0 flex-col bg-surface-base',
              fullscreen
                ? 'fixed inset-0 z-40 h-[100dvh] w-screen'
                : 'h-[62vh] min-h-[340px] shrink-0 lg:h-auto lg:min-h-0 lg:flex-1',
            )}
          >
            <div className="min-h-0 flex-1">
              <WorkflowArea />
            </div>

            {/* In fullscreen the details and the navigator travel with the canvas. */}
            {fullscreen && showDetails && <DetailsPanel />}
            {fullscreen && <StepNavigator />}
          </section>

          {!fullscreen && showDetails && <DetailsPanel />}

          {!fullscreen && isWorkflow && (
            <div className="sticky bottom-0 z-10 shrink-0 lg:static">
              <StepNavigator />
            </div>
          )}
        </main>
      </div>

      <ErrorPanel />
    </div>
  );
};
