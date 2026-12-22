import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import clsx from 'clsx';
import { tone } from '@/lib/color';
import { visualFor } from '@/lib/stepStyles';
import { useSimulatorStore } from '@/store/useSimulatorStore';

export const StepNavigator = () => {
  const execution = useSimulatorStore((s) => s.execution);
  const currentStepIndex = useSimulatorStore((s) => s.currentStepIndex);
  const nextStep = useSimulatorStore((s) => s.nextStep);
  const previousStep = useSimulatorStore((s) => s.previousStep);
  const resetSteps = useSimulatorStore((s) => s.resetSteps);
  const goToStep = useSimulatorStore((s) => s.goToStep);

  const steps = execution?.steps ?? [];
  const total = steps.length;

  // Arrow keys drive the walkthrough, unless the user is typing in a field.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        nextStep();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        previousStep();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [nextStep, previousStep]);

  if (!execution || total === 0) return null;

  const current = steps[currentStepIndex];
  const currentVisual = current ? visualFor(current.type, current.status) : null;

  return (
    <div className="flex items-center gap-2 border-t border-line bg-surface-raised px-3 py-2.5 sm:gap-3 sm:px-4">
      <button
        type="button"
        className="btn"
        onClick={previousStep}
        disabled={currentStepIndex === 0}
      >
        <ChevronLeft className="h-4 w-4" />
        Previous
      </button>

      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="shrink-0 text-sm font-medium">
          Step <span className="font-mono">{currentStepIndex + 1}</span>
          <span className="text-ink-faint"> of {total}</span>
        </span>

        {/* Naming the step here means the rail is readable without the panel. */}
        {current && (
          <span className="hidden min-w-0 shrink items-center gap-1.5 md:flex">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: tone(currentVisual!.color) }}
              aria-hidden
            />
            <span className="truncate text-sm text-ink-muted" title={current.action}>
              {current.action}
            </span>
          </span>
        )}

        {/* Dense progress rail — each tick is a clickable step. */}
        <div className="hidden min-w-0 flex-1 items-center gap-[3px] overflow-x-auto py-1 sm:flex">
          {steps.map((step, index) => {
            const visual = visualFor(step.type, step.status);
            const isCurrent = index === currentStepIndex;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => goToStep(index)}
                title={`Step ${step.stepNumber}: ${step.component} — ${step.action}`}
                aria-label={`Go to step ${step.stepNumber}: ${step.action}`}
                aria-current={isCurrent}
                className={clsx(
                  'h-2.5 shrink-0 rounded-full transition-all',
                  isCurrent ? 'w-7' : 'w-2.5 hover:w-4',
                )}
                style={{
                  backgroundColor:
                    index <= currentStepIndex ? tone(visual.color) : tone('line-strong'),
                  outline: isCurrent ? `2px solid ${tone('focus')}` : undefined,
                  outlineOffset: 2,
                }}
              />
            );
          })}
        </div>

        <button
          type="button"
          className="btn hidden shrink-0 px-2.5 py-1.5 text-xs sm:inline-flex"
          onClick={resetSteps}
          disabled={currentStepIndex === 0}
          title="Back to step 1"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </button>
      </div>

      <button
        type="button"
        className="btn btn-primary"
        onClick={nextStep}
        disabled={currentStepIndex >= total - 1}
      >
        Next
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
};
