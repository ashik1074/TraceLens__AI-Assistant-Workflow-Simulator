import clsx from 'clsx';
import type { ReactNode } from 'react';
import { tone } from '@/lib/color';
import type { ExecutionKind, ExecutionStatus, LogComponent, Severity, StepStatus } from '@/types';

interface ToneBadgeProps {
  token: string;
  children: ReactNode;
  className?: string;
  title?: string;
}

/** Badge whose colour comes from a runtime CSS token. */
export const ToneBadge = ({ token, children, className, title }: ToneBadgeProps) => (
  <span
    className={clsx('chip', className)}
    title={title}
    style={{
      color: tone(token),
      borderColor: tone(token, 0.35),
      backgroundColor: tone(token, 0.12),
    }}
  >
    {children}
  </span>
);

export const EXECUTION_TOKENS: Record<ExecutionStatus, string> = {
  SUCCESS: 'node-success',
  REFUSED: 'node-guard',
  STOPPED: 'node-tool',
  ERROR: 'node-error',
  PARTIAL: 'node-user',
  IN_PROGRESS: 'node-aos',
};

export const EXECUTION_LABELS: Record<ExecutionStatus, string> = {
  SUCCESS: 'Success',
  REFUSED: 'Refused',
  STOPPED: 'Stopped',
  ERROR: 'Error',
  PARTIAL: 'Unconfirmed',
  IN_PROGRESS: 'In progress',
};

export const StatusBadge = ({ status, title }: { status: ExecutionStatus; title?: string }) => (
  <ToneBadge token={EXECUTION_TOKENS[status]} title={title}>
    {EXECUTION_LABELS[status]}
  </ToneBadge>
);

export const KIND_LABELS: Record<ExecutionKind, string> = {
  CHAT: 'Chat',
  ATTACHMENT: 'Attachment',
  APPROVAL: 'Approval',
  API: 'API call',
  SYSTEM: 'Service',
};

export const KindBadge = ({ kind }: { kind: ExecutionKind }) => (
  <span className="chip border-line text-ink-muted">{KIND_LABELS[kind]}</span>
);

const STEP_TOKENS: Record<StepStatus, string> = {
  SUCCESS: 'node-success',
  ERROR: 'node-error',
  WARNING: 'node-tool',
  BLOCKED: 'node-guard',
  PENDING: 'node-user',
  INFO: 'node-aos',
};

export const StepStatusBadge = ({ status }: { status: StepStatus }) => (
  <ToneBadge token={STEP_TOKENS[status]}>{status.toLowerCase()}</ToneBadge>
);

const SEVERITY_TOKENS: Record<Severity, string> = {
  INFO: 'node-aos',
  WARNING: 'node-tool',
  ERROR: 'node-error',
  CRITICAL: 'node-error',
};

export const SeverityBadge = ({ severity }: { severity: Severity }) => (
  <ToneBadge token={SEVERITY_TOKENS[severity]}>{severity}</ToneBadge>
);

export const COMPONENT_TOKENS: Record<LogComponent, string> = {
  AGW: 'node-agw',
  AGS: 'node-ags',
  AOS: 'node-aos',
  CAS: 'node-cas',
};

export const ComponentBadge = ({ component }: { component: LogComponent | string }) => (
  <ToneBadge token={COMPONENT_TOKENS[component as LogComponent] ?? 'node-user'}>{component}</ToneBadge>
);

export const HttpStatusBadge = ({ status }: { status?: number }) => {
  if (status === undefined) return null;
  const token = status >= 500 ? 'node-error' : status >= 400 ? 'node-tool' : 'node-success';
  return <ToneBadge token={token}>HTTP {status}</ToneBadge>;
};
