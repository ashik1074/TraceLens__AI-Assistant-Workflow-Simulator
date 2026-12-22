import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { GripHorizontal } from 'lucide-react';
import { DETAILS_MIN_HEIGHT, useSimulatorStore } from '@/store/useSimulatorStore';

/** How far one arrow-key press moves the divider. */
const KEY_STEP = 32;

/**
 * Divider between the diagram and the details panel.
 *
 * It is a real `separator` widget: draggable with the pointer, movable with the
 * arrow keys, reset on double-click. Dragging upwards grows the details panel
 * and shrinks the diagram, so the two always add up to the available height.
 */
export const ResizeHandle = () => {
  const detailsHeight = useSimulatorStore((s) => s.detailsHeight);
  const detailsCollapsed = useSimulatorStore((s) => s.detailsCollapsed);
  const setDetailsHeight = useSimulatorStore((s) => s.setDetailsHeight);
  const resetDetailsHeight = useSimulatorStore((s) => s.resetDetailsHeight);
  const toggleDetailsCollapsed = useSimulatorStore((s) => s.toggleDetailsCollapsed);
  const setDetailsDragging = useSimulatorStore((s) => s.setDetailsDragging);

  const [dragging, setDragging] = useState(false);
  const origin = useRef({ y: 0, height: 0 });

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      origin.current = { y: event.clientY, height: detailsCollapsed ? 0 : detailsHeight };
      if (detailsCollapsed) toggleDetailsCollapsed(false);
      setDragging(true);
      setDetailsDragging(true);
    },
    [detailsCollapsed, detailsHeight, toggleDetailsCollapsed, setDetailsDragging],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      setDetailsHeight(origin.current.height + (origin.current.y - event.clientY));
    },
    [dragging, setDetailsHeight],
  );

  const endDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
    setDetailsDragging(false);
  }, [setDetailsDragging]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const nudge = (delta: number) => {
        event.preventDefault();
        if (detailsCollapsed) toggleDetailsCollapsed(false);
        setDetailsHeight((detailsCollapsed ? DETAILS_MIN_HEIGHT : detailsHeight) + delta);
      };
      if (event.key === 'ArrowUp') nudge(KEY_STEP);
      else if (event.key === 'ArrowDown') nudge(-KEY_STEP);
      else if (event.key === 'Home') nudge(9999);
      else if (event.key === 'End') nudge(-9999);
      else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleDetailsCollapsed();
      }
    },
    [detailsCollapsed, detailsHeight, setDetailsHeight, toggleDetailsCollapsed],
  );

  // While dragging, keep the whole document in resize cursor and kill text
  // selection — otherwise a fast drag selects the panels underneath.
  useEffect(() => {
    if (!dragging) return;
    const { body } = document;
    const previous = { cursor: body.style.cursor, select: body.style.userSelect };
    body.style.cursor = 'row-resize';
    body.style.userSelect = 'none';
    return () => {
      body.style.cursor = previous.cursor;
      body.style.userSelect = previous.select;
    };
  }, [dragging]);

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize the step details panel"
      aria-valuenow={detailsCollapsed ? 0 : detailsHeight}
      aria-valuemin={0}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={resetDetailsHeight}
      onKeyDown={onKeyDown}
      className={clsx(
        'group relative hidden h-4 shrink-0 cursor-row-resize items-center justify-center',
        'border-t border-line bg-surface-raised transition-colors lg:flex',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset',
        'focus-visible:ring-[rgb(var(--focus))]',
        dragging ? 'bg-[rgb(var(--focus)/0.25)]' : 'hover:bg-[rgb(var(--focus)/0.15)]',
      )}
      title="Drag to resize · double-click to reset"
    >
      {/* A visible grab pill, like a bottom sheet: drag it up for more detail. */}
      <span
        className={clsx(
          'flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[10px] font-medium transition-colors',
          dragging
            ? 'bg-[rgb(var(--focus)/0.25)] text-[rgb(var(--focus))]'
            : 'bg-surface-sunken text-ink-faint group-hover:text-ink-muted',
        )}
      >
        <GripHorizontal className="h-3 w-3" />
        <span className="hidden sm:inline">drag to resize</span>
      </span>

    </div>
  );
};
