'use client';

import { useEffect, useState } from 'react';
import { AlarmClock, CalendarDays, History, RotateCcw } from 'lucide-react';
import { toast } from '@/lib/toast';
import { requestTaskRefresh } from '@/lib/tasks/task-refresh-events';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import type { SuggestionTask } from './types';

export type AttentionFilter = 'all' | 'signals' | 'moved' | 'myDay' | 'snoozed';
export type AttentionSort = 'signals' | 'moved' | 'myDay' | 'due';

export function selectAttentionTasks(
  tasks: SuggestionTask[],
  filter: AttentionFilter,
  sort: AttentionSort,
): SuggestionTask[] {
  return tasks.filter(task => {
    if (filter === 'snoozed') return Boolean(task.attentionSnooze);
    if (task.attentionSnooze) return false;
    if (filter === 'signals') return task.attentionIndicators?.planningSignals !== undefined;
    if (filter === 'moved') return task.attentionIndicators?.rescheduled !== undefined;
    if (filter === 'myDay') return task.attentionIndicators?.myDayAppearancesAtLeast !== undefined;
    return true;
  }).sort((a, b) => {
    const indicatorsA = a.attentionIndicators;
    const indicatorsB = b.attentionIndicators;
    const comparison = sort === 'signals'
      ? (indicatorsB?.planningSignals ?? 0) - (indicatorsA?.planningSignals ?? 0)
      : sort === 'moved'
        ? (indicatorsB?.rescheduled ?? 0) - (indicatorsA?.rescheduled ?? 0)
        : sort === 'myDay'
          ? (indicatorsB?.myDayAppearances ?? 0) - (indicatorsA?.myDayAppearances ?? 0)
          : (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999');
    return comparison || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
}

export function AttentionControls({
  tasks,
  filter,
  onFilterChange,
  onSortChange,
}: {
  tasks: SuggestionTask[];
  filter: AttentionFilter;
  onFilterChange: (value: AttentionFilter) => void;
  onSortChange: (value: AttentionSort) => void;
}) {
  const active = tasks.filter(task => !task.attentionSnooze);
  const counts = {
    all: active.length,
    signals: active.filter(task => task.attentionIndicators?.planningSignals !== undefined).length,
    moved: active.filter(task => task.attentionIndicators?.rescheduled !== undefined).length,
    myDay: active.filter(task => task.attentionIndicators?.myDayAppearancesAtLeast !== undefined).length,
    snoozed: tasks.length - active.length,
  };

  useEffect(() => {
    const now = Date.now();
    const next = tasks.reduce((earliest, task) => {
      const expiry = task.attentionSnooze?.untilAt;
      const time = expiry ? Date.parse(expiry) : NaN;
      return Number.isFinite(time) && time > now ? Math.min(earliest, time) : earliest;
    }, Infinity);
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(
      () => requestTaskRefresh([]),
      Math.min(next - now + 50, 2_147_483_647),
    );
    return () => window.clearTimeout(timer);
  }, [tasks]);

  const reasonButtons = [
    { filter: 'signals' as const, sort: 'signals' as const, label: 'Signals', count: counts.signals, Icon: History },
    { filter: 'moved' as const, sort: 'moved' as const, label: 'Moved', count: counts.moved, Icon: RotateCcw },
    { filter: 'myDay' as const, sort: 'myDay' as const, label: 'My Day', count: counts.myDay, Icon: CalendarDays },
  ];

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] px-3 py-2 text-xs">
      <button type="button" aria-label={`Show all attention reasons (${counts.all})`}
        aria-pressed={filter === 'all'}
        onClick={() => { onFilterChange('all'); onSortChange('signals'); }}
        className={`inline-flex min-h-11 items-center rounded-md px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-500)] ${filter === 'all' ? 'bg-[var(--surface-2)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)]'}`}>
        All <span className="ml-1 tabular-nums">{counts.all}</span>
      </button>
      {reasonButtons.map(({ filter: reason, sort, label, count, Icon }) => (
        <button key={reason} type="button"
          aria-label={`Filter and sort by ${label} (${count})`}
          aria-pressed={filter === reason}
          title={`Filter to ${label.toLowerCase()} and sort by most ${label === 'My Day' ? 'appearances' : label.toLowerCase()}`}
          onClick={() => {
            const selected = filter === reason;
            onFilterChange(selected ? 'all' : reason);
            onSortChange(selected ? 'signals' : sort);
          }}
          className={`inline-flex min-h-11 items-center gap-1 rounded-md px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-500)] ${filter === reason ? 'bg-[var(--surface-2)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)]'}`}>
          <Icon size={14} aria-hidden="true" />
          <span>{label}</span>
          <span className="tabular-nums">{count}</span>
        </button>
      ))}
      <button type="button" aria-label={`Show snoozed suggestions (${counts.snoozed})`}
        aria-pressed={filter === 'snoozed'}
        onClick={() => onFilterChange(filter === 'snoozed' ? 'all' : 'snoozed')}
        className={`inline-flex min-h-11 items-center gap-1 rounded-md px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-500)] ${filter === 'snoozed' ? 'bg-[var(--surface-2)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)]'}`}>
        <AlarmClock size={14} aria-hidden="true" />
        <span>Snoozed</span>
        <span className="tabular-nums">{counts.snoozed}</span>
      </button>
      <p className="w-full text-[var(--text-secondary)]">
        Snoozes end early when a new planning signal is recorded.
      </p>
    </div>
  );
}

export function AttentionSnoozeControl({ task }: { task: SuggestionTask }) {
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState(false);
  const [customDate, setCustomDate] = useState('');

  async function changeSnooze(untilAt: string | null | 'restore') {
    setBusy(true);
    try {
      const response = await fetch(
        untilAt === 'restore'
          ? `/api/my-day/suggestions/attention-snooze?taskId=${encodeURIComponent(task.id)}`
          : '/api/my-day/suggestions/attention-snooze',
        untilAt === 'restore'
          ? { method: 'DELETE' }
          : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ taskId: task.id, untilAt }),
          },
      );
      if (!response.ok) throw new Error('Request failed');
      setCustom(false);
      requestTaskRefresh([task.id]);
      toast.success(untilAt === 'restore' ? 'Suggestion restored' : 'Suggestion snoozed');
    } catch {
      toast.error('Could not update the suggestion. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (task.attentionSnooze) {
    return (
      <button type="button" disabled={busy} onClick={() => void changeSnooze('restore')}
        className="mr-2 rounded px-2 py-1 text-xs text-[var(--accent-400)] disabled:opacity-50"
        aria-label={`Restore "${task.title}" to needs attention`}>
        Restore
      </button>
    );
  }

  return (
    <span className="mr-2 flex shrink-0 flex-col gap-1">
      <Select
        value=""
        onValueChange={value => {
          if (value === 'custom') { setCustom(true); return; }
          if (value === 'signal') { void changeSnooze(null); return; }
          if (value === 'day' || value === 'week') {
            void changeSnooze(new Date(Date.now() + (value === 'day' ? 1 : 7) * 86_400_000).toISOString());
          }
        }}
      >
        <SelectTrigger
          variant="inline"
          aria-label={`Snooze "${task.title}"`}
          title="A new planning signal ends the snooze early."
          disabled={busy}
          hideChevron
          className="size-11 min-w-11 justify-center p-0"
        >
          <AlarmClock size={16} aria-hidden="true" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="day">1 day</SelectItem>
          <SelectItem value="week">1 week</SelectItem>
          <SelectItem value="signal">Until new signal</SelectItem>
          <SelectItem value="custom">Choose time</SelectItem>
        </SelectContent>
      </Select>
      {custom && (
        <span className="flex flex-col gap-1">
          <input type="datetime-local" value={customDate} onChange={event => setCustomDate(event.target.value)}
            aria-label={`Snooze "${task.title}" until`} className="max-w-36 rounded border border-[var(--border)] bg-[var(--surface-1)] text-xs" />
          <button type="button" disabled={busy} onClick={() => {
            const date = new Date(customDate);
            if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
              toast.error('Choose a future date and time.');
              return;
            }
            void changeSnooze(date.toISOString());
          }} className="rounded bg-[var(--surface-2)] px-2 py-1 text-xs">Save snooze</button>
          <button type="button" onClick={() => setCustom(false)} className="text-xs text-[var(--text-secondary)]">Cancel</button>
        </span>
      )}
    </span>
  );
}
