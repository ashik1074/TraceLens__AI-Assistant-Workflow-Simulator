import type { ReactNode } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Crosshair,
  Fingerprint,
  Hourglass,
  OctagonX,
  Paperclip,
  Timer,
  Wrench,
} from 'lucide-react';
import { COMPONENT_TOKENS, EXECUTION_TOKENS, HttpStatusBadge, ToneBadge } from './Badges';
import { CopyButton } from './CopyButton';
import { tone } from '@/lib/color';
import { formatDuration, formatTimestamp } from '@/lib/format';
import { useSimulatorStore } from '@/store/useSimulatorStore';
import { ALL_COMPONENTS, type AttachmentSummary, type ExecutionRecord } from '@/types';

const Card = ({ title, icon: Icon, children }: { title: string; icon: typeof Timer; children: ReactNode }) => (
  <section className="rounded-lg border border-line bg-surface-overlay p-3">
    <h4 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
      <Icon className="h-3.5 w-3.5" />
      {title}
    </h4>
    <div className="mt-2">{children}</div>
  </section>
);

/** Label / value row with an optional copy button and explanation. */
const Row = ({
  label,
  value,
  hint,
  copy = false,
}: {
  label: string;
  value?: string;
  hint?: string;
  copy?: boolean;
}) => (
  <div className="flex items-baseline gap-2 border-b border-line/60 py-1 last:border-b-0" title={hint}>
    <dt className="w-[92px] shrink-0 text-[11px] font-medium uppercase tracking-wide text-ink-faint">{label}</dt>
    <dd className="min-w-0 flex-1 break-all font-mono text-[12px] text-ink">{value || '—'}</dd>
    {copy && value && <CopyButton value={value} label={`Copy ${label}`} />}
  </div>
);

/** The plain-language answer to "what happened to this request?". */
const OutcomeCard = ({ execution }: { execution: ExecutionRecord }) => {
  const selectStepById = useSimulatorStore((s) => s.selectStepById);
  const { outcome, status } = execution;
  const token = EXECUTION_TOKENS[status];
  const Icon =
    status === 'SUCCESS'
      ? CheckCircle2
      : status === 'REFUSED'
        ? Ban
        : status === 'IN_PROGRESS'
          ? Hourglass
          : status === 'STOPPED' || status === 'ERROR'
            ? OctagonX
            : AlertTriangle;
  const facts = Object.entries(outcome.facts ?? {});

  return (
    <section
      className="rounded-lg border p-3"
      style={{ borderColor: tone(token, 0.45), backgroundColor: tone(token, 0.08) }}
    >
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: tone(token) }} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-tight" style={{ color: tone(token) }}>
            {outcome.title}
          </p>
          {outcome.decidedBy && (
            <p className="text-[10px] font-medium uppercase tracking-wide text-ink-faint">
              decided by {outcome.decidedBy}
            </p>
          )}
        </div>
        {outcome.stepId && (
          <button
            type="button"
            className="btn shrink-0 px-2 py-0.5 text-[11px]"
            onClick={() => selectStepById(outcome.stepId!)}
            title="Jump to the step that decided this outcome"
          >
            <Crosshair className="h-3 w-3" />
            Show step
          </button>
        )}
      </div>
      <p className="mt-1.5 text-[13px] leading-snug text-ink">{outcome.reason}</p>
      {facts.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {facts.map(([key, value]) => (
            <span key={key} className="chip border-line font-mono text-[10px] text-ink-muted">
              {key}: {value}
            </span>
          ))}
        </div>
      )}
    </section>
  );
};

const sizeText = (file: AttachmentSummary): string =>
  file.sizeKb !== undefined
    ? `${file.sizeKb.toLocaleString('en-US')} KB (${file.sizeBytes?.toLocaleString('en-US')} bytes)`
    : 'not logged by CAS';

const AttachmentCard = ({ file }: { file: AttachmentSummary }) => (
  <div className="rounded-md border border-line bg-surface-sunken p-2">
    <div className="flex items-center gap-1.5">
      <Paperclip className="h-3.5 w-3.5 shrink-0" style={{ color: tone('node-cas') }} />
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] font-semibold text-ink" title={file.name}>
        {file.name ?? file.fileId ?? 'unnamed file'}
      </span>
      <ToneBadge token={file.rejected ? 'node-guard' : 'node-success'}>
        {file.rejected ? 'rejected' : (file.status ?? 'attached').toLowerCase()}
      </ToneBadge>
    </div>
    <dl className="mt-1.5">
      <Row label="File type" value={file.fileType ?? (file.extension ? `.${file.extension}` : undefined)} />
      <Row
        label="File size"
        value={sizeText(file)}
        hint="CAS logs the byte size only when it rejects a file for being too large."
      />
      {file.validation && <Row label="Validation" value={file.validation} />}
      {file.guardVerdict && <Row label="Content guard" value={file.guardVerdict} />}
      {file.uploadedAt && <Row label="Uploaded" value={formatTimestamp(file.uploadedAt)} />}
      {file.fileId && <Row label="File ID" value={file.fileId} copy />}
    </dl>
    {file.rejected && (
      <div
        className="mt-1.5 rounded border px-2 py-1.5 text-[12px] leading-snug"
        style={{ borderColor: tone('node-guard', 0.45), backgroundColor: tone('node-guard', 0.08) }}
      >
        <p className="font-semibold" style={{ color: tone('node-guard') }}>
          Why it was not attached
        </p>
        <p className="text-ink">{file.rejectReason ?? 'CAS rejected the file.'}</p>
        {file.message && <p className="mt-0.5 font-mono text-[11px] text-ink-muted">CAS: “{file.message}”</p>}
      </div>
    )}
  </div>
);

/**
 * Everything about the selected record that used to crowd the top of the
 * screen: outcome, ids (TID / CID), timings, attachments and tools.
 */
export const RecordSummary = () => {
  const execution = useSimulatorStore((s) => s.execution);
  if (!execution) return null;
  const lines = execution.counts.lines;
  const totalLines = Object.values(lines).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-3">
      <OutcomeCard execution={execution} />

      <Card title="Identifiers" icon={Fingerprint}>
        <dl>
          <Row
            label="CID"
            value={execution.cid}
            hint="Correlation id — AGW logs it as TID[…], AGS as CID[…], AOS as CID=…"
            copy
          />
          <Row label="TID" value={execution.tid} hint="AOS trace id (TID=…)" copy />
          <Row label="Conversation" value={execution.conversationId} copy />
          <Row label="User" value={execution.userId} copy />
          <Row label="ASP" value={execution.aspId} copy />
        </dl>
      </Card>

      <Card title="Timing & traffic" icon={Timer}>
        <dl>
          <Row label="Started" value={formatTimestamp(execution.startTime)} />
          <Row label="Ended" value={formatTimestamp(execution.endTime)} />
          <Row label="Duration" value={formatDuration(execution.durationMs)} />
          <Row label="Steps" value={`${execution.steps.length} · ${totalLines} log lines`} />
          {execution.endpoint && <Row label="Endpoint" value={execution.endpoint} />}
        </dl>
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <HttpStatusBadge status={execution.httpStatus} />
          {ALL_COMPONENTS.filter((c) => lines[c] > 0).map((c) => (
            <ToneBadge key={c} token={COMPONENT_TOKENS[c]}>
              {c} {lines[c]}
            </ToneBadge>
          ))}
        </div>
      </Card>

      {execution.attachments.length > 0 && (
        <Card title={`Attachment${execution.attachments.length > 1 ? 's' : ''}`} icon={Paperclip}>
          <div className="space-y-2">
            {execution.attachments.map((file, i) => (
              <AttachmentCard key={file.fileId ?? `${file.name}-${i}`} file={file} />
            ))}
          </div>
        </Card>
      )}

      {execution.toolsUsed.length > 0 && (
        <Card title="Tools used" icon={Wrench}>
          <div className="flex flex-wrap gap-1">
            {execution.toolsUsed.map((tool) => (
              <ToneBadge key={tool} token="node-tool" className="font-mono">
                {tool}
              </ToneBadge>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
};
