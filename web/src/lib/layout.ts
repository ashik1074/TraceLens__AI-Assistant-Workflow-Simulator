import type { Edge, Node } from 'reactflow';
import { MarkerType } from 'reactflow';
import { LANE_ORDER } from './stepStyles';
import type { Lane, WorkflowStep } from '@/types';

export const NODE_WIDTH = 236;
const LANE_GAP = 262;
const ROW_HEIGHT = 98;
const LANE_HEADER_Y = -78;

export interface StepNodeData {
  step: WorkflowStep;
  isCurrent: boolean;
  isVisited: boolean;
}

export interface LaneNodeData {
  lane: Lane;
}

/**
 * Lays the workflow out as swimlanes — one column per component — so the
 * hand-offs between AGW, AOS, MCP and the LLM are visible at a glance while
 * the vertical axis stays strictly chronological.
 */
export const buildGraph = (
  steps: WorkflowStep[],
  currentIndex: number,
): { nodes: Node[]; edges: Edge[]; usedLanes: Lane[] } => {
  const usedLanes = LANE_ORDER.filter((lane) => steps.some((step) => step.lane === lane));
  const columnOf = (lane: Lane) => Math.max(usedLanes.indexOf(lane), 0);

  const nodes: Node[] = usedLanes.map((lane) => ({
    id: `lane-${lane}`,
    type: 'lane',
    position: { x: columnOf(lane) * LANE_GAP, y: LANE_HEADER_Y },
    data: { lane } satisfies LaneNodeData,
    draggable: false,
    selectable: false,
    focusable: false,
  }));

  steps.forEach((step, index) => {
    nodes.push({
      id: step.id,
      type: 'step',
      position: { x: columnOf(step.lane) * LANE_GAP, y: index * ROW_HEIGHT },
      data: {
        step,
        isCurrent: index === currentIndex,
        isVisited: index < currentIndex,
      } satisfies StepNodeData,
      draggable: false,
    });
  });

  const edges: Edge[] = steps.slice(0, -1).map((step, index) => {
    const next = steps[index + 1];
    const isActive = index + 1 === currentIndex || index === currentIndex;
    const isError = next.status === 'ERROR' || step.status === 'ERROR' || next.status === 'BLOCKED';
    return {
      id: `${step.id}->${next.id}`,
      source: step.id,
      target: next.id,
      type: 'smoothstep',
      animated: index === currentIndex,
      className: [isError ? 'is-error' : '', isActive ? 'is-active' : ''].filter(Boolean).join(' '),
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 16,
        height: 16,
        color: isError
          ? 'rgb(var(--node-error))'
          : isActive
            ? 'rgb(var(--focus))'
            : 'rgb(var(--line-strong))',
      },
    };
  });

  return { nodes, edges, usedLanes };
};
