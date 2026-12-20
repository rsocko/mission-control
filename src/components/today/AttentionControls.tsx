'use client';

import { useEffect, useState } from 'react';
import { toast } from '@/lib/toast';
import { requestTaskRefresh } from '@/lib/tasks/task-refresh-events';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { SuggestionTask } from './types';

export type AttentionFilter = 'all' | 'signals' | 'moved' | 'myDay' | 'snoozed';
export type AttentionSort = 'signals' | 'moved' | 'due';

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
        : (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999');
    return comparison || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
}

export function AttentionControls({
  tasks,
  filter,
  sort,
  onFilterChange,
  onSortChange,
}: {
  tasks: SuggestionTask[];
  filter: AttentionFilter;
  sort: AttentionSort;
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

  return (
    <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] px-3 py-2 text-xs">
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-[var(--text-secondary)]">
        Reason
        <Select value={filter} onValueChange={value => onFilterChange(value as AttentionFilter)}>
          <SelectTrigger aria-label="Filter needs attention by reason" className="w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All ({counts.all})</SelectItem>
            <SelectItem value="signals">Signals ({counts.signals})</SelectItem>
            <SelectItem value="moved">Moved ({counts.moved})</SelectItem>
            <SelectItem value="myDay">My Day ({counts.myDay})</SelectItem>
            <SelectItem value="snoozed">Snoozed ({counts.snoozed})</SelectItem>
          </SelectContent>
        </Select>
      </label>
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-[var(--text-secondary)]">
        Sort
        <Select value={sort} onValueChange={value => onSortChange(value as AttentionSort)}>
          <SelectTrigger aria-label="Sort needs attention" className="w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="signals">Most signals</SelectItem>
            <SelectItem value="moved">Most moved</SelectItem>
            <SelectItem value="due">Due date</SelectItem>
          </SelectContent>
        </Select>
      </label>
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
          className="max-w-24 text-xs"
        >
          <SelectValue placeholder="Snooze" />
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
