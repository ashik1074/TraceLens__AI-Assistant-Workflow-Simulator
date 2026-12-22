import {
  AlertTriangle,
  ArrowLeftRight,
  Ban,
  Boxes,
  Brain,
  CheckCircle2,
  Cpu,
  FileText,
  GitBranch,
  Hourglass,
  Landmark,
  OctagonX,
  Paperclip,
  Server,
  ShieldCheck,
  ShieldQuestion,
  Sparkles,
  Stamp,
  User,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { Lane, StepStatus, StepType } from '@/types';

export interface StepVisual {
  /** CSS colour variable name driving border, glow and icon tint. */
  color: string;
  icon: LucideIcon;
  label: string;
}

/** USER grey, AGW purple, AGS teal, guardrail pink, AOS blue, MCP green,
 *  tool orange, LLM yellow, CAS cyan, error red, final answer green. */
export const STEP_VISUALS: Record<StepType, StepVisual> = {
  USER_REQUEST: { color: 'node-user', icon: User, label: 'User' },
  USER_RESPONSE: { color: 'node-success', icon: User, label: 'User' },
  OUTCOME: { color: 'node-user', icon: User, label: 'Outcome' },
  AGW_REQUEST: { color: 'node-agw', icon: Server, label: 'AGW' },
  AGW_RESPONSE: { color: 'node-agw', icon: ArrowLeftRight, label: 'AGW' },
  AGS_STEP: { color: 'node-ags', icon: Landmark, label: 'AGS' },
  AOS_REQUEST: { color: 'node-aos', icon: Cpu, label: 'AOS' },
  AOS_RESPONSE: { color: 'node-aos', icon: ArrowLeftRight, label: 'AOS' },
  AOS_STEP: { color: 'node-aos', icon: Cpu, label: 'AOS' },
  GUARDRAIL: { color: 'node-guard', icon: ShieldCheck, label: 'Guardrail' },
  VERIFICATION: { color: 'node-guard', icon: ShieldQuestion, label: 'Answer check' },
  REFUSAL: { color: 'node-guard', icon: Ban, label: 'Refused' },
  STOPPED: { color: 'node-tool', icon: OctagonX, label: 'Stopped' },
  APPROVAL: { color: 'node-ags', icon: Stamp, label: 'Approval' },
  ATTACHMENT: { color: 'node-cas', icon: Paperclip, label: 'CAS' },
  MCP_DISCOVERY: { color: 'node-mcp', icon: Boxes, label: 'MCP Server' },
  MCP_CALL: { color: 'node-tool', icon: Wrench, label: 'MCP Tool' },
  TOOL_RESULT: { color: 'node-mcp', icon: Boxes, label: 'Tool Result' },
  LLM_REQUEST: { color: 'node-llm', icon: Brain, label: 'LLM' },
  LLM_RESPONSE: { color: 'node-llm', icon: Brain, label: 'LLM' },
  TOOL_DECISION: { color: 'node-llm', icon: GitBranch, label: 'Decision' },
  FINAL_RESPONSE: { color: 'node-success', icon: Sparkles, label: 'Final Response' },
  ERROR: { color: 'node-error', icon: AlertTriangle, label: 'Error' },
  GENERIC: { color: 'node-user', icon: CheckCircle2, label: 'Step' },
};

export const LANE_ORDER: Lane[] = ['USER', 'AGW', 'AGS', 'GUARD', 'AOS', 'MCP', 'LLM', 'CAS'];

export const LANE_LABELS: Record<Lane, string> = {
  USER: 'User',
  AGW: 'AGW · Gateway',
  AGS: 'AGS · Governance',
  GUARD: 'Guardrail',
  AOS: 'AOS · Orchestration',
  MCP: 'MCP Servers',
  LLM: 'LLM',
  CAS: 'CAS · Attachments',
};

export const LANE_COLORS: Record<Lane, string> = {
  USER: 'node-user',
  AGW: 'node-agw',
  AGS: 'node-ags',
  GUARD: 'node-guard',
  AOS: 'node-aos',
  MCP: 'node-mcp',
  LLM: 'node-llm',
  CAS: 'node-cas',
};

/** The step's status wins over its own palette when something went wrong. */
export const visualFor = (type: StepType, status: StepStatus | string): StepVisual => {
  const base = STEP_VISUALS[type] ?? STEP_VISUALS.GENERIC;
  if (status === 'ERROR') return { ...base, color: 'node-error', icon: type === 'OUTCOME' ? OctagonX : AlertTriangle };
  if (status === 'BLOCKED') return { ...base, color: 'node-guard', icon: Ban };
  if (status === 'PENDING' && (type === 'OUTCOME' || type === 'GUARDRAIL')) return { ...base, icon: Hourglass };
  if (type === 'OUTCOME' && status === 'WARNING') return { ...base, color: 'node-tool', icon: OctagonX };
  if (type === 'ATTACHMENT' && status === 'INFO') return { ...base, icon: FileText };
  return base;
};
