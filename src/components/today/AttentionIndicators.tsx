import { CalendarDays, History, RotateCcw } from 'lucide-react';
import type { PlanningAttentionIndicators } from '@/lib/tasks/planning-attention';

export function AttentionLegend() {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="inline-flex items-center gap-0.5 whitespace-nowrap"><History size={12} aria-hidden="true" /> Signals</span>
      <span className="inline-flex items-center gap-0.5 whitespace-nowrap"><RotateCcw size={12} aria-hidden="true" /> Moved</span>
      <span className="inline-flex items-center gap-0.5 whitespace-nowrap"><CalendarDays size={12} aria-hidden="true" /> My Day</span>
    </span>
  );
}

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
          aria-label={`On My Day at least ${indicators.myDayAppearancesAtLeast} times`}
          title={`On My Day at least ${indicators.myDayAppearancesAtLeast} times`}
          className="inline-flex items-center gap-0.5 whitespace-nowrap"
        >
          <CalendarDays size={12} aria-hidden="true" /> {indicators.myDayAppearancesAtLeast}+
        </span>
      )}
    </span>
  );
}
