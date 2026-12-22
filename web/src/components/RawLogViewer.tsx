import { useMemo, useState, type ReactNode } from 'react';
import { Check, Copy, Search } from 'lucide-react';
import { tone } from '@/lib/color';
import { COMPONENT_TOKENS } from './Badges';
import { useSimulatorStore } from '@/store/useSimulatorStore';
import type { LogComponent, LogRecord } from '@/types';

/** Token colours for the lightweight log highlighter. */
const TOKEN_STYLES: Record<string, string> = {
  timestamp: 'node-user',
  error: 'node-error',
  warn: 'node-tool',
  info: 'node-aos',
  id: 'node-agw',
  number: 'node-llm',
  string: 'node-mcp',
  url: 'node-aos',
  guard: 'node-guard',
};

const PATTERN = new RegExp(
  [
    '(?<timestamp>\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d+)?)',
    '(?<error>\\b(?:ERROR|FATAL|CRITICAL)\\b)',
    '(?<warn>\\b(?:WARN|WARNING)\\b)',
    '(?<info>\\b(?:INFO|DEBUG|TRACE)\\b)',
    '(?<id>\\b(?:TID|CID|UID|ASP)\\[[^\\]]*\\]|\\b(?:TID|CID|conversationId|session_id|sessionId|fileId|approvalId)\\s*[=:]\\s*[\\w-]+)',
    '(?<guard>\\b(?:verdict=\\w+|judge=\\w+|Question blocked[^,]*|Screening stopped|Guard verdict=\\w+)\\b)',
    '(?<url>https?://\\S+)',
    '(?<string>"[^"]*")',
    '(?<number>\\b\\d[\\d,._]*\\b)',
  ].join('|'),
  'g',
);

const highlight = (line: string): ReactNode[] => {
  const output: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  for (const match of line.matchAll(PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) output.push(line.slice(lastIndex, index));

    const groups = match.groups ?? {};
    const name = Object.keys(groups).find((groupName) => groups[groupName] !== undefined);
    const token = TOKEN_STYLES[name ?? ''];

    output.push(
      token ? (
        <span key={key++} style={{ color: tone(token) }}>
          {match[0]}
        </span>
      ) : (
        match[0]
      ),
    );
    lastIndex = index + match[0].length;
  }

  if (lastIndex < line.length) output.push(line.slice(lastIndex));
  return output;
};

const LogLines = ({ logs, query }: { logs: LogRecord[]; query: string }) => {
  const filtered = useMemo(() => {
    if (!query.trim()) return logs;
    const needle = query.toLowerCase();
    return logs.filter((log) => log.rawLog.toLowerCase().includes(needle));
  }, [logs, query]);

  if (filtered.length === 0) {
    return (
      <p className="p-6 text-center text-sm text-ink-muted">
        {logs.length === 0
          ? 'No log lines were captured for this component.'
          : `No line matches "${query}".`}
      </p>
    );
  }

  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full border-collapse font-mono text-[12px] leading-relaxed">
        <tbody>
          {filtered.map((log) => (
            <tr key={log.id} className="align-top hover:bg-surface-sunken">
              <td
                className="select-none whitespace-nowrap border-r border-line px-2 py-0.5 text-right text-ink-faint"
                title={`${log.source}:${log.lineNumber}`}
              >
                {log.lineNumber}
              </td>
              <td
                className="w-10 select-none whitespace-nowrap px-2 py-0.5 text-[10px] font-semibold"
                style={{ color: tone(COMPONENT_TOKENS[log.component] ?? 'node-user') }}
                title={log.source}
              >
                {log.component}
              </td>
              <td className="whitespace-pre-wrap px-2 py-0.5 text-ink-muted">
                {highlight(log.rawLog)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export const RawLogViewer = ({ component }: { component?: LogComponent }) => {
  const execution = useSimulatorStore((s) => s.execution);
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);

  const logs = useMemo(() => {
    const all = execution?.logs ?? [];
    return component ? all.filter((log) => log.component === component) : all;
  }, [execution, component]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(logs.map((log) => log.rawLog).join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <div className="relative max-w-xs flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
          <input
            className="field py-1 pl-8 text-xs"
            placeholder="Filter lines…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Filter raw log lines"
          />
        </div>
        <span className="text-xs text-ink-faint">{logs.length} lines</span>
        <button type="button" className="btn ml-auto px-2.5 py-1.5 text-xs" onClick={copy}>
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto bg-surface-sunken">
        <LogLines logs={logs} query={query} />
      </div>
    </div>
  );
};
