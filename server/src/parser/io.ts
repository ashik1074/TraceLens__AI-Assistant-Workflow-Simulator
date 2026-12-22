import type {
  AttachmentSummary,
  ExecutionKind,
  IoItem,
  IoSide,
  Outcome,
  StepIo,
  WorkflowStep,
} from '../types';

/**
 * Works out, for every step of a workflow, what entered that phase and what
 * left it. Everything comes from the step's own logged facts plus the step
 * before and after it. Message text (prompts, answers, file content) is never
 * logged, and the panel says so rather than leaving a gap.
 */

interface IoContext {
  kind: ExecutionKind;
  attachments: AttachmentSummary[];
  outcome: Outcome;
}

/** Facts that belong to the record, not the phase; the Identifiers card shows them. */
const RECORD_KEYS = new Set([
  'Correlation ID',
  'AOS Trace ID',
  'Log File',
  'Description',
  'Started at',
  'Purpose',
  'Phase',
  // Stamped on every step; the steps that are about it add it explicitly.
  'Conversation ID',
]);

/** Facts that describe what came into a phase. Anything else is treated as output. */
const INPUT_KEYS = new Set([
  'HTTP Method',
  'Endpoint',
  'Client IP',
  'User Agent',
  'Content Length',
  'Language',
  'Role Type',
  'Role Types',
  'User ID',
  'File ID',
  'File Name',
  'File Type',
  'File Size',
  'Uploaded At',
  'Upload Guard Verdict',
  'Upload Status',
  'Request Messages',
  'LLM Endpoint',
  'Prompt Tokens',
  'Tool',
  'Arguments',
  'MCP Server',
  'URL',
  'Check',
  'Chunks',
  'Guard Verdict',
  'Product',
  'Approval ID',
]);

const NOT_LOGGED = new Set(['n/a', 'none', 'unknown', '']);

const text = (value: unknown): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) return value.length ? value.join(' · ') : undefined;
  if (typeof value === 'object') return JSON.stringify(value);
  const s = String(value).trim();
  return NOT_LOGGED.has(s) ? undefined : s;
};

const toneOf = (label: string, value: string): IoItem['tone'] => {
  if (/^(Verdict|Decision|Guard Verdict|Upload Guard Verdict)$/.test(label) && value.length <= 24) {
    if (/^(SAFE|ALLOW)$/i.test(value)) return 'good';
    if (/^(UNSAFE|BLOCK)$/i.test(value)) return 'bad';
    return 'warn';
  }
  if (label === 'HTTP Status') {
    const code = Number(value);
    if (code >= 500) return 'bad';
    if (code >= 400) return 'warn';
    if (code >= 200) return 'good';
  }
  if (/^(Error|Root Cause|What|Reason|Issue|Traceback)$/.test(label)) return 'bad';
  if (label === 'Finish Reason') {
    if (value === 'stop' || value === 'tool_calls') return 'good';
    return 'warn';
  }
  if (/^(Status|Validation Result|Upload Status)$/.test(label)) {
    return /REJECT|FAIL|INVALID/i.test(value) ? 'bad' : 'good';
  }
  return undefined;
};

/** `tone: null` means "plain", overriding the automatic colouring. */
const item = (label: string, value: unknown, tone?: IoItem['tone'] | null): IoItem | undefined => {
  const v = text(value);
  if (!v) return undefined;
  const resolved = tone === null ? undefined : (tone ?? toneOf(label, v));
  return resolved ? { label, value: v, tone: resolved } : { label, value: v };
};

const compact = (items: Array<IoItem | undefined>): IoItem[] => {
  const seen = new Set<string>();
  return items.filter((i): i is IoItem => {
    if (!i || seen.has(i.label)) return false;
    seen.add(i.label);
    return true;
  });
};

/** Splits a step's own details into the two sides, using the key lists above. */
const splitDetails = (step: WorkflowStep, outputOnly = false): { input: IoItem[]; output: IoItem[] } => {
  const input: IoItem[] = [];
  const output: IoItem[] = [];
  for (const [label, value] of Object.entries(step.details)) {
    if (RECORD_KEYS.has(label)) continue;
    // A JSON body reads better as a few named facts than as one long string.
    if (label === 'Response Body' && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, v] of Object.entries(value as Record<string, unknown>).slice(0, 8)) {
        if (v === null || typeof v === 'object') continue;
        const entry = item(`Response · ${key}`, v, /status/i.test(key) && /REJECT|FAIL/i.test(String(v)) ? 'bad' : undefined);
        if (entry) output.push(entry);
      }
      continue;
    }
    const entry = item(label, value);
    if (!entry) continue;
    if (!outputOnly && INPUT_KEYS.has(label)) input.push(entry);
    else output.push(entry);
  }
  return { input, output };
};

const fileItems = (files: AttachmentSummary[]): IoItem[] =>
  files.flatMap((file, i) => {
    const n = files.length > 1 ? ` ${i + 1}` : '';
    return compact([
      item(`File${n}`, file.name ?? file.fileId),
      item(`Type${n}`, file.fileType ?? (file.extension ? `.${file.extension}` : undefined)),
      item(`Size${n}`, file.sizeKb !== undefined ? `${file.sizeKb.toLocaleString('en-US')} KB` : 'not logged by CAS'),
    ]);
  });

const peerOf = (step: WorkflowStep | undefined) =>
  step ? { stepId: step.id, label: `#${step.stepNumber} ${step.component} · ${step.action}` } : undefined;

const detail = (step: WorkflowStep | undefined, key: string) => (step ? text(step.details[key]) : undefined);

interface Draft {
  inSummary?: string;
  outSummary?: string;
  inItems?: Array<IoItem | undefined>;
  outItems?: Array<IoItem | undefined>;
  /** Put every detail on the exit side (for steps that only report a result). */
  outputOnly?: boolean;
  /** The flow ends here: nothing is handed on. */
  terminal?: boolean;
  /** Use only the items listed above, not the step's raw details. */
  skipDetails?: boolean;
}

const describe = (
  step: WorkflowStep,
  prev: WorkflowStep | undefined,
  next: WorkflowStep | undefined,
  steps: WorkflowStep[],
  ctx: IoContext,
): Draft => {
  const d = (key: string) => detail(step, key);
  const handedTo = next ? `${next.component} (${next.action.toLowerCase()})` : undefined;

  switch (step.type) {
    case 'USER_REQUEST': {
      const agw = steps.find((s) => s.type === 'AGW_REQUEST' || s.component === 'CAS');
      const request = agw ? `${detail(agw, 'HTTP Method') ?? ''} ${detail(agw, 'Endpoint') ?? ''}`.trim() : undefined;
      if (ctx.kind === 'ATTACHMENT') {
        return {
          inSummary: 'The file the user picked in the chat.',
          inItems: fileItems(ctx.attachments),
          outSummary: `The file is uploaded${agw ? ` to ${agw.component}` : ''}.`,
          outItems: [item('Request', request)],
        };
      }
      if (ctx.kind === 'APPROVAL') {
        return {
          inSummary: 'The approval card the operator acted on.',
          inItems: [item('Tool', steps.map((s) => detail(s, 'Tool')).find(Boolean))],
          outSummary: 'The decision is sent to the gateway.',
          outItems: [item('Request', request)],
        };
      }
      return {
        inSummary: "The user's question. The text itself is not written to the logs.",
        inItems: [
          item('Conversation', step.details['Conversation ID']),
          ...(ctx.attachments.length ? fileItems(ctx.attachments) : []),
        ],
        outSummary: 'The question is sent to the AI Assistant gateway.',
        outItems: [item('Request', request), item('Content Length', detail(agw, 'Content Length'))],
      };
    }

    case 'AGW_REQUEST':
      return {
        inSummary: 'The HTTP request from the user’s app, with its headers.',
        outSummary: handedTo ? `The request is forwarded to ${handedTo}.` : 'The request is forwarded for processing.',
      };

    case 'AGW_RESPONSE':
      return {
        inSummary: 'The result produced behind the gateway.',
        inItems: [item('HTTP Method', d('HTTP Method')), item('Endpoint', d('Endpoint'))],
        outSummary: 'The HTTP response returned to the user’s app.',
        outItems: [item('HTTP Status', d('HTTP Status')), item('Total Time', d('Total Time'))],
        outputOnly: true,
      };

    case 'USER_RESPONSE':
    case 'OUTCOME': {
      const answered = ctx.outcome.kind === 'ANSWERED';
      return {
        inSummary: answered
          ? 'The answer streamed back to the user (answer text is not logged).'
          : `What the user got: ${ctx.outcome.title.toLowerCase()}.`,
        inItems: [
          item('Outcome', d('Outcome')),
          item('Reason', d('Reason'), answered ? null : 'bad'),
          item('Decided By', d('Decided By')),
          ...Object.entries(ctx.outcome.facts ?? {}).map(([k, v]) => item(k, v)),
        ],
        outSummary: 'The flow ends here — nothing is passed on.',
        outItems: [item('Last Activity', d('Last Activity'))],
        terminal: true,
        skipDetails: true,
      };
    }

    case 'GUARDRAIL': {
      if (step.action === 'Screening judge') {
        return {
          inSummary: 'The guardrail’s borderline verdict, sent to a judge model for a decision.',
          inItems: [item('Guard Verdict', d('Guard Verdict')), item('Categories', d('Categories')), item('Product', d('Product'))],
          outSummary: 'The judge’s decision on whether the question may go on.',
          outItems: [item('Decision', d('Decision'))],
        };
      }
      if (/Screening LLM call/.test(step.action)) {
        return {
          inSummary: 'Messages sent to the model to screen the question (language check / judge).',
          inItems: [item('Request Messages', d('Request Messages')), item('LLM Endpoint', d('LLM Endpoint'))],
          outSummary: 'What the screening model returned.',
        };
      }
      if (step.component === 'CAS Content Guard') {
        return {
          inSummary: 'The text extracted from the attachment.',
          outSummary: /skipped/i.test(step.action)
            ? 'No verdict — the text was too large for the guard.'
            : 'The guard’s verdict on the attachment content.',
          outputOnly: true,
          inItems: [item('File ID', d('File ID')), item('Chunks', d('Chunks'))],
        };
      }
      if (/check (failed|timed out|issue)/.test(step.action)) {
        return {
          inSummary: 'The user’s question, screened before it reaches the agent.',
          inItems: [item('Check', d('Check'))],
          outSummary: 'The problem the screening check reported.',
        };
      }
      return {
        inSummary: 'The user’s question, checked by the guard model (text not logged).',
        inItems: [item('Check', d('Check'))],
        outSummary: d('Meaning') ? `Guard verdict — ${d('Meaning')}` : 'The guard model’s verdict.',
        outputOnly: true,
      };
    }

    case 'VERIFICATION':
      return {
        inSummary: 'The answer the agent drafted, checked against what was looked up.',
        outSummary: 'The result of the answer check.',
        outputOnly: true,
      };

    case 'REFUSAL':
      return {
        inSummary: 'The question that was being processed when it was blocked.',
        inItems: [item('Blocked By', d('Blocked By')), item('Guard Verdict', d('Guard Verdict')), item('Language', d('Language'))],
        outSummary: 'A refusal is returned instead of an answer.',
        outItems: Object.entries(step.details)
          .filter(([k]) => !['Blocked By', 'Guard Verdict', 'Language', ...RECORD_KEYS].includes(k) && k !== 'Conversation ID')
          .map(([k, v]) => item(k, v, k === 'Reason' || k === 'Detail' ? 'bad' : undefined)),
        outputOnly: true,
      };

    case 'STOPPED':
      return {
        inSummary: 'The answer that was streaming to the user.',
        outSummary: 'The stream stopped because the client went away.',
        outputOnly: true,
      };

    case 'ERROR':
      return {
        inSummary: prev ? `Work handed over by ${prev.component} (${prev.action.toLowerCase()}).` : 'The work in progress.',
        outSummary: 'The error this phase produced.',
      };

    case 'AGS_STEP': {
      if (step.action === 'Resolve user context') {
        const agw = steps.find((s) => s.type === 'AGW_REQUEST');
        return {
          inSummary: 'Request headers forwarded by AGW (user agent, language, roles header).',
          inItems: [
            item('Client IP', detail(agw, 'Client IP')),
            item('Header Language', detail(agw, 'Language')),
            item('Header Role Type', detail(agw, 'Role Type')),
          ],
          outSummary: 'The user context AGS resolved for the rest of the turn.',
          outputOnly: true,
        };
      }
      if (step.action === 'Resolve user capabilities') {
        const context = steps.find((s) => s.action === 'Resolve user context');
        return {
          inSummary: 'The user’s roles.',
          inItems: [item('Role Types', detail(context, 'Role Types')), item('User ID', detail(context, 'User ID'))],
          outSummary: 'Which tools this user is allowed to use.',
          outputOnly: true,
        };
      }
      if (/conversation/i.test(step.action)) {
        return {
          inSummary: 'The conversation id sent with the request.',
          inItems: [item('Conversation ID', step.details['Conversation ID'])],
          outSummary: 'Whether a new conversation starts or history is carried over.',
        };
      }
      if (step.action === 'Open stream to AOS') {
        const verdict = steps.find((s) => s.type === 'GUARDRAIL' && s.component === 'AGS Guard');
        const context = steps.find((s) => s.action === 'Resolve user context');
        return {
          inSummary: 'The question that passed the guardrail, with the user context.',
          inItems: [
            item('Guard Verdict', detail(verdict, 'Verdict')),
            item('Language', detail(context, 'Language')),
            item('Role Types', detail(context, 'Role Types')),
          ],
          outSummary: 'A streaming call to AOS to orchestrate the answer.',
          outItems: [item('Handed To', next?.component === 'AOS' ? 'AOS' : handedTo)],
        };
      }
      if (/stream completed/i.test(step.action)) {
        const answer = steps.find((s) => s.type === 'FINAL_RESPONSE');
        return {
          inSummary: 'The event stream from AOS.',
          inItems: [item('Answer Tokens', detail(answer, 'Completion Tokens'))],
          outSummary:
            ctx.outcome.kind === 'ANSWERED'
              ? 'The answer is passed back through AGW to the user.'
              : `${step.subtitle ? `${step.subtitle[0].toUpperCase()}${step.subtitle.slice(1)}` : 'The stream result'} — passed back through AGW.`,
          outItems: [item('Result', ctx.outcome.title)],
        };
      }
      break;
    }

    case 'AOS_REQUEST':
      if (step.action === 'Orchestrated run started') {
        return {
          inSummary: 'The question and conversation handed over by AGS.',
          inItems: [item('Conversation ID', step.details['Conversation ID'])],
          outSummary: 'AOS starts orchestrating: screening, agent selection, tools and the model.',
        };
      }
      return {
        inSummary: 'The streaming request from AGS.',
        outSummary: handedTo ? `Accepted and passed to ${handedTo}.` : 'Accepted for orchestration.',
      };

    case 'AOS_RESPONSE': {
      const answer = steps.find((s) => s.type === 'FINAL_RESPONSE');
      return {
        inSummary: 'The result of the orchestrated run.',
        inItems: [
          item('LLM Calls', steps.filter((s) => s.type === 'LLM_REQUEST').length || undefined),
          item('Tool Calls', steps.filter((s) => s.type === 'MCP_CALL').length || undefined),
          item('Answer Tokens', detail(answer, 'Completion Tokens')),
        ],
        outSummary: step.status === 'WARNING' ? 'The run ended with an error event.' : 'The answer is streamed back to AGS.',
        outItems: [item('Result', ctx.outcome.title)],
      };
    }

    case 'AOS_STEP':
      if (/Agent/.test(step.action)) {
        const context = steps.find((s) => s.action === 'Resolve user context');
        const caps = steps.find((s) => s.action === 'Resolve user capabilities');
        return {
          inSummary: 'The user’s roles and the capabilities AGS granted.',
          inItems: [
            item('Role Types', detail(context, 'Role Types')),
            item('Capability Mask', detail(caps, 'Capability Mask')),
            item('MCP Servers Found', steps.filter((s) => s.type === 'MCP_DISCOVERY').length || undefined),
          ],
          outSummary: 'The agent chosen to answer and the tools it may use.',
        };
      }
      return { inSummary: 'Work in progress inside AOS.', outSummary: 'What AOS reported.', outputOnly: true };

    case 'MCP_DISCOVERY':
      return {
        inSummary: 'AOS connects to the MCP server.',
        outSummary: 'The tools this server offers to the agent.',
      };

    case 'LLM_REQUEST':
      return {
        inSummary:
          'The messages AOS assembled for the model: instructions, conversation history, the question and any tool results. Message text is not logged.',
        outSummary: 'The request is sent to the language model.',
        outItems: [item('Sent To', d('LLM Endpoint'))],
      };

    case 'LLM_RESPONSE':
    case 'FINAL_RESPONSE': {
      if (step.component === 'Vision model') {
        return {
          inSummary: 'The image(s) from the attachment.',
          outSummary: 'A text description of the image for the parser.',
          outputOnly: true,
        };
      }
      const request = [...steps.slice(0, step.stepNumber - 1)].reverse().find((s) => s.type === 'LLM_REQUEST');
      return {
        inSummary: 'The prompt the model read.',
        inItems: [item('Request Messages', detail(request, 'Request Messages'))],
        outSummary:
          step.type === 'FINAL_RESPONSE'
            ? 'The final answer for the user (answer text is not logged).'
            : d('Tools Requested')
              ? 'The model asked for tools instead of answering.'
              : 'What the model returned.',
      };
    }

    case 'TOOL_DECISION':
      return {
        inSummary: 'The model’s response.',
        inItems: [item('Finish Reason', detail(prev, 'Finish Reason')), item('Completion Tokens', detail(prev, 'Completion Tokens'))],
        outSummary: 'The tool calls AOS must run before the model can answer.',
        outputOnly: true,
      };

    case 'MCP_CALL':
      return {
        inSummary: 'The tool call the model asked for, with its arguments.',
        outSummary: `The call is executed on ${step.component}.`,
        outItems: [item('Executed On', step.component)],
      };

    case 'TOOL_RESULT':
      return {
        inSummary: 'The tool call being answered.',
        outSummary: d('Error') ? 'The tool failed.' : 'The tool’s result, sent back to the model (content not logged).',
      };

    case 'ATTACHMENT': {
      if (step.action === 'CAS received upload') {
        return {
          inSummary: 'The uploaded file.',
          inItems: fileItems(ctx.attachments),
          outSummary: ctx.attachments.some((f) => f.rejected)
            ? 'CAS accepted the request but refused to attach the file.'
            : 'What CAS answered to the upload.',
          outItems: ctx.attachments.flatMap((f) => [
            item('Result', f.rejected ? 'REJECTED — not attached' : f.status, f.rejected ? 'bad' : 'good'),
            item('Why', f.rejected ? f.rejectReason : undefined, 'bad'),
            item('CAS Message', f.message),
          ]),
        };
      }
      if (step.action === 'CAS returns attachment content') {
        return {
          inSummary: 'AOS asks for the stored file’s content (get_attachment_content).',
          outSummary: 'The extracted text is returned to the tool call (content not logged).',
        };
      }
      if (/Rejected|rejected/.test(step.action)) {
        return {
          inSummary: 'The file that was checked.',
          outSummary: 'The file was not attached.',
        };
      }
      if (step.action === 'Parse the attachment') {
        return {
          inSummary: 'The stored file.',
          outSummary: 'The file is parsed into text.',
          outItems: [item('Parser', d('Parser'))],
        };
      }
      if (step.action === 'Attachment processed') {
        return {
          inSummary: 'The parsed and checked file.',
          outSummary: 'The final upload result.',
        };
      }
      break;
    }

    case 'APPROVAL':
      return {
        inSummary: 'The write the AI proposed.',
        outSummary: 'What happened at this approval stage.',
      };

    default:
      break;
  }
  return {};
};

const side = (summary: string, items: IoItem[], peer?: IoSide['peer']): IoSide => ({
  summary,
  items,
  ...(peer ? { peer } : {}),
});

/** Adds `io` (entered / exited) to every step of one execution. */
export const attachIo = (steps: WorkflowStep[], ctx: IoContext): void => {
  steps.forEach((step, i) => {
    const prev = steps[i - 1];
    const next = steps[i + 1];
    const spec = describe(step, prev, next, steps, ctx);
    const split = spec.skipDetails ? { input: [], output: [] } : splitDetails(step, spec.outputOnly);

    const inItems = compact([...(spec.inItems ?? []), ...split.input]);
    const inLabels = new Set(inItems.map((i) => i.label));
    const outItems = compact([...(spec.outItems ?? []), ...split.output]).filter((i) => !inLabels.has(i.label));

    const entered = side(
      spec.inSummary ??
        (prev ? `Handed over by ${prev.component} (${prev.action.toLowerCase()}).` : 'The start of this record.'),
      inItems,
      peerOf(prev),
    );
    const exited = side(
      spec.outSummary ??
        (next ? `Passed on to ${next.component} (${next.action.toLowerCase()}).` : 'The record ends here.'),
      outItems,
      spec.terminal ? undefined : peerOf(next),
    );
    step.io = { entered, exited } satisfies StepIo;
  });
};
