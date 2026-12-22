import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { Check, Copy } from 'lucide-react';

/**
 * Copies an identifier or log line to the clipboard. Long ids and raw log
 * lines are the values people actually need to paste into a ticket, so every
 * one of them gets this button rather than asking for a careful selection.
 */
export const CopyButton = ({
  value,
  label = 'Copy',
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) => {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>();

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Older browsers and insecure origins have no clipboard API.
      const area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
      } finally {
        area.remove();
      }
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1400);
  }, [value]);

  return (
    <button
      type="button"
      onClick={copy}
      title={copied ? 'Copied' : label}
      aria-label={copied ? 'Copied' : label}
      className={clsx(
        'inline-grid h-5 w-5 shrink-0 place-items-center rounded text-ink-faint transition',
        'hover:bg-surface-sunken hover:text-ink focus-visible:outline-none',
        'focus-visible:ring-1 focus-visible:ring-[rgb(var(--focus))]',
        className,
      )}
    >
      {copied ? (
        <Check className="h-3 w-3" style={{ color: 'rgb(var(--node-success))' }} />
      ) : (
        <Copy className="h-3 w-3" />
      )}
    </button>
  );
};
