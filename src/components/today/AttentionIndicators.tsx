import { CalendarDays, History, RotateCcw } from 'lucide-react';
import type { PlanningAttentionIndicators } from '@/lib/tasks/planning-attention';

export function AttentionIndicators({ indicators }: { indicators: PlanningAttentionIndicators }) {
  const signalsLabel = `${indicators.planningSignals} recent planning friction ${indicators.planningSignals === 1 ? 'signal' : 'signals'}`;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)]">
      {indicators.planningSignals !== undefined && (
        <span
          role="img"
          aria-label={signalsLabel}
          title={signalsLabel}
          className="inline-flex items-center gap-0.5 whitespace-nowrap"
        >
          <History size={12} aria-hidden="true" /> {indicators.planningSignals}
        </span>
      )}
      {indicators.rescheduled !== undefined && (
        <span
          role="img"
          aria-label={`Rescheduled ${indicators.rescheduled} times`}
          title={`Rescheduled ${indicators.rescheduled} times`}
          className="inline-flex items-center gap-0.5 whitespace-nowrap"
        >
          <RotateCcw size={12} aria-hidden="true" /> {indicators.rescheduled}
        </span>
      )}
      {indicators.myDayAppearancesAtLeast !== undefined && (
        <span
          role="img"
          aria-label={indicators.myDayAppearances === undefined
            ? `On My Day at least ${indicators.myDayAppearancesAtLeast} times`
            : `On My Day ${indicators.myDayAppearances} times`}
          title={indicators.myDayAppearances === undefined
            ? `On My Day at least ${indicators.myDayAppearancesAtLeast} times`
            : `On My Day ${indicators.myDayAppearances} times`}
          className="inline-flex items-center gap-0.5 whitespace-nowrap"
        >
          <CalendarDays size={12} aria-hidden="true" />
          {indicators.myDayAppearances ?? `${indicators.myDayAppearancesAtLeast}+`}
        </span>
      )}
    </span>
  );
}
