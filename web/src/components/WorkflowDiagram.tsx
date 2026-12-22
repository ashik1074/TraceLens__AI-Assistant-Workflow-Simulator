import { useCallback, useEffect, useMemo, useRef } from 'react';
import ReactFlow, {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlowProvider,
  useReactFlow,
  type Node,
  type NodeMouseHandler,
} from 'reactflow';
import 'reactflow/dist/style.css';
import clsx from 'clsx';
import { Crosshair, Maximize, Maximize2, Minimize2 } from 'lucide-react';
import { LaneNode, StepNode } from './nodes/StepNode';
import { buildGraph, type StepNodeData } from '@/lib/layout';
import { tone } from '@/lib/color';
import { LANE_COLORS, LANE_LABELS, visualFor } from '@/lib/stepStyles';
import { useSimulatorStore } from '@/store/useSimulatorStore';

const NODE_TYPES = { step: StepNode, lane: LaneNode };

/** The Fit button is a true fit-to-screen, however small that ends up. */
const FULL_FIT_OPTIONS = { padding: 0.18, duration: 400 };
/** How many step rows the opening view frames, alongside the lane headers. */
const OPENING_ROWS = 5;

const DiagramCanvas = () => {
  const execution = useSimulatorStore((s) => s.execution);
  const currentStepIndex = useSimulatorStore((s) => s.currentStepIndex);
  const selectStepById = useSimulatorStore((s) => s.selectStepById);
  const diagramFullscreen = useSimulatorStore((s) => s.diagramFullscreen);
  const toggleDiagramFullscreen = useSimulatorStore((s) => s.toggleDiagramFullscreen);
  const { fitView, setCenter, getNode } = useReactFlow();
  const viewSeq = useSimulatorStore((s) => s.viewSeq);
  /** viewSeq the canvas has already been fitted for. */
  const fittedSeq = useRef<number | null>(null);
  /** When the opening fit ran — a resize right after it refits instead of re-centring. */
  const openedAt = useRef(0);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const steps = useMemo(() => execution?.steps ?? [], [execution]);
  const { nodes, edges, usedLanes } = useMemo(
    () => buildGraph(steps, currentStepIndex),
    [steps, currentStepIndex],
  );

  /**
   * Opening view. A long workflow is far taller than the canvas, so a true fit
   * would render every node unreadably small and land mid-flow. Instead we
   * frame the lane headers (which span the full width) plus the first rows —
   * that keeps the text legible and starts the reader at the top of the flow.
   * The Fit button still gives the whole-workflow overview on demand.
   */
  const fitOpening = useCallback(() => {
    openedAt.current = Date.now();
    if (steps.length <= OPENING_ROWS + 2 && usedLanes.length <= 4) {
      fitView({ ...FULL_FIT_OPTIONS, minZoom: 0.5, maxZoom: 1 });
      return;
    }
    // Eight lanes side by side are wider than the screen, so the opening view
    // frames only the first rows and the lanes they use, at a readable zoom.
    // Navigation pans along; Fit shows the whole workflow.
    const first = steps.slice(0, OPENING_ROWS);
    const lanes = usedLanes.filter((lane) => first.some((step) => step.lane === lane));
    fitView({
      nodes: [...lanes.map((lane) => ({ id: `lane-${lane}` })), ...first.map((step) => ({ id: step.id }))],
      padding: 0.12,
      minZoom: 0.6,
      maxZoom: 1,
      duration: 400,
    });
  }, [fitView, steps, usedLanes]);

  const centreOnCurrent = useCallback(() => {
    const step = steps[currentStepIndex];
    if (!step) return;
    const node = getNode(step.id);
    if (!node) return;
    setCenter(node.position.x + 118, node.position.y + 40, { zoom: 1.05, duration: 350 });
  }, [currentStepIndex, getNode, setCenter, steps]);

  /**
   * A newly selected record opens fitted; moving between steps re-centres.
   *
   * Both cases share one effect, and the choice is made inside the timer
   * callback rather than in the effect body, so React StrictMode's double
   * invocation (whose cleanup cancels the first timer) cannot leave the canvas
   * centred on step 1 without ever having fitted it.
   */
  useEffect(() => {
    if (!steps.length) return;
    const timer = window.setTimeout(() => {
      if (fittedSeq.current !== viewSeq) {
        fittedSeq.current = viewSeq;
        fitOpening();
      } else {
        centreOnCurrent();
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [viewSeq, centreOnCurrent, fitOpening, steps.length]);

  /**
   * The canvas just changed size (fullscreen, a panel resize, the sidebar).
   * Re-centre on the step being read so the new space is used for the part of
   * the flow the user is actually looking at.
   */
  useEffect(() => {
    const element = wrapperRef.current;
    if (!element || !steps.length) return;
    let last = { w: 0, h: 0 };
    let timer = 0;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (Math.abs(width - last.w) < 4 && Math.abs(height - last.h) < 4) return;
      const first = last.w === 0;
      last = { w: width, h: height };
      if (first) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => (Date.now() - openedAt.current < 2500 ? fitOpening() : centreOnCurrent()),
        180,
      );
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [centreOnCurrent, fitOpening, steps.length]);

  const peekDetails = useSimulatorStore((s) => s.peekDetails);
  const onNodeClick: NodeMouseHandler = useCallback(
    (_event, node) => {
      if (node.type !== 'step') return;
      selectStepById(node.id);
      // Clicking a node opens the details panel a little; drag it up for more.
      peekDetails();
    },
    [selectStepById, peekDetails],
  );

  const minimapColor = useCallback((node: Node) => {
    const data = node.data as Partial<StepNodeData>;
    if (!data?.step) return tone('line-strong');
    return tone(visualFor(data.step.type, data.step.status).color);
  }, []);

  return (
    <div className="flex h-full w-full flex-col">
      {/*
        A real toolbar rather than buttons floating over the canvas: at this
        density a floating control always lands on top of a node.
      */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-surface-raised px-3 py-1.5">
        {diagramFullscreen && (
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="shrink-0 text-[13px] font-semibold">Workflow</h3>
            <span
              className="truncate font-mono text-xs text-ink-faint"
              title={execution?.conversationId}
            >
              {execution?.conversationId ?? 'no conversation id'}
            </span>
            <span className="h-4 w-px bg-line" aria-hidden />
          </div>
        )}

        {/* Which column is which — the diagram's own key. */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {usedLanes.map((lane) => (
            <span
              key={lane}
              className="chip"
              style={{
                color: tone(LANE_COLORS[lane]),
                borderColor: tone(LANE_COLORS[lane], 0.35),
                backgroundColor: tone(LANE_COLORS[lane], 0.08),
              }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: tone(LANE_COLORS[lane]) }}
                aria-hidden
              />
              {LANE_LABELS[lane]}
            </span>
          ))}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            className="btn px-2.5 py-1 text-xs"
            onClick={centreOnCurrent}
            title="Centre on the current step"
          >
            <Crosshair className="h-3.5 w-3.5" />
            Centre
          </button>
          <button
            type="button"
            className="btn px-2.5 py-1 text-xs"
            onClick={() => fitView(FULL_FIT_OPTIONS)}
            title="Fit the whole workflow on screen"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Fit
          </button>
          <button
            type="button"
            className={clsx('btn px-2.5 py-1 text-xs', diagramFullscreen && 'btn-primary')}
            onClick={toggleDiagramFullscreen}
            aria-pressed={diagramFullscreen}
            title={
              diagramFullscreen ? 'Leave fullscreen (Esc or F)' : 'Show the diagram fullscreen (F)'
            }
          >
            {diagramFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize className="h-3.5 w-3.5" />
            )}
            {diagramFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            <kbd className="rounded border border-current/30 px-1 font-mono text-[10px] opacity-70">
              {diagramFullscreen ? 'Esc' : 'F'}
            </kbd>
          </button>
        </div>
      </div>

      <div ref={wrapperRef} className="relative min-h-0 flex-1">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodeClick={onNodeClick}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          proOptions={{ hideAttribution: true }}
          minZoom={0.2}
          maxZoom={2}
          fitView
          fitViewOptions={{ ...FULL_FIT_OPTIONS, maxZoom: 1 }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="rgb(var(--line))" />
          <Controls showInteractive={false} position="bottom-left" />
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            maskColor="rgb(var(--surface-sunken) / 0.75)"
            nodeColor={minimapColor}
            nodeStrokeWidth={2}
          />
        </ReactFlow>
      </div>
    </div>
  );
};

export const WorkflowDiagram = () => (
  <ReactFlowProvider>
    <DiagramCanvas />
  </ReactFlowProvider>
);
