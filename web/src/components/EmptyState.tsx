import { Loader2, MousePointerClick, ServerCrash, Workflow } from 'lucide-react';
import { tone } from '@/lib/color';
import { useSimulatorStore } from '@/store/useSimulatorStore';

const LEGEND = [
  { token: 'node-user', label: 'User' },
  { token: 'node-agw', label: 'AGW' },
  { token: 'node-ags', label: 'AGS' },
  { token: 'node-guard', label: 'Guardrail' },
  { token: 'node-aos', label: 'AOS' },
  { token: 'node-mcp', label: 'MCP server' },
  { token: 'node-tool', label: 'MCP tool' },
  { token: 'node-llm', label: 'LLM' },
  { token: 'node-cas', label: 'CAS' },
  { token: 'node-error', label: 'Error' },
];

export const SelectionPrompt = () => {
  const records = useSimulatorStore((s) => s.records);
  const source = useSimulatorStore((s) => s.source);

  return (
    <div className="grid h-full place-content-center gap-4 p-8 text-center">
      <Workflow className="mx-auto h-10 w-10 text-ink-faint" />
      <div>
        <h2 className="text-base font-semibold">Select a log record to visualise its workflow</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
          {records.length > 0 ? (
            <>
              <MousePointerClick className="mr-1 inline h-4 w-4" />
              Pick one of the {records.length} transactions on the left. The simulator rebuilds the
              full execution path from the correlated AGW, AGS, AOS and CAS log lines — including why
              a question was refused or where a turn stopped.
            </>
          ) : source?.reachable ? (
            'No record matches the current filters. Try widening the outcome or type filters, or refresh.'
          ) : (
            'The log source is not reachable yet. Check the backend configuration, then press Refresh Logs.'
          )}
        </p>
      </div>

      <ul className="mx-auto flex flex-wrap justify-center gap-2">
        {LEGEND.map((item) => (
          <li
            key={item.label}
            className="chip"
            style={{
              color: tone(item.token),
              borderColor: tone(item.token, 0.35),
              backgroundColor: tone(item.token, 0.1),
            }}
          >
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
};

export const LoadingExecution = () => (
  <div className="grid h-full place-content-center gap-3 text-center">
    <Loader2 className="mx-auto h-8 w-8 animate-spin text-[rgb(var(--focus))]" />
    <p className="text-sm text-ink-muted">Parsing logs and rebuilding the execution flow…</p>
  </div>
);

export const ExecutionError = ({ message }: { message: string }) => {
  const selectedId = useSimulatorStore((s) => s.selectedId);
  const selectExecution = useSimulatorStore((s) => s.selectExecution);

  return (
    <div className="grid h-full place-content-center gap-3 p-8 text-center">
      <ServerCrash className="mx-auto h-9 w-9" style={{ color: tone('node-error') }} />
      <div>
        <h2 className="text-base font-semibold">Could not build this workflow</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">{message}</p>
      </div>
      {selectedId && (
        <button
          type="button"
          className="btn mx-auto"
          onClick={() => selectExecution(selectedId)}
        >
          Try again
        </button>
      )}
    </div>
  );
};
