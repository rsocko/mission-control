'use client';

import { AlertTriangle, CalendarDays, Flag, Sun } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getTaskPriorityVisual, TASK_PRIORITY_VISUALS } from '@/lib/constants/task-formatting';
import { cn } from '@/lib/utils';
import type { TaskPriority } from '@/types';

export interface CaptureContext {
  priority: TaskPriority;
  dueDate?: 'today' | 'tomorrow' | 'this_week';
  addToMyDay: boolean;
  needsTriage: boolean;
}

interface ContextChipsProps {
  value: CaptureContext;
  onChange: (ctx: CaptureContext) => void;
  className?: string;
}

const PRIORITIES: TaskPriority[] = ['none', 'low', 'medium', 'high', 'critical'];
const DUE_DATES = [
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'this_week', label: 'This week' },
] as const;

const triggerClassName = [
  'h-11 min-h-[44px] w-full justify-start rounded-lg border px-3 text-sm font-medium',
  'bg-[var(--surface-1)] text-[var(--text-secondary)]',
  'hover:border-[var(--border-strong)] hover:bg-[var(--surface-2)]',
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-500)]',
  'focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-0)]',
].join(' ');

const neutralTriggerClassName = 'border-[var(--border)]';

export function ContextChips({ value, onChange, className }: ContextChipsProps) {
  const selectedPriority = getTaskPriorityVisual(value.priority);

  return (
    <div
      role="group"
      aria-label="Task attributes"
      className={cn('grid grid-cols-2 gap-2 sm:flex sm:flex-wrap', className)}
    >
      <button
        type="button"
        onClick={() => onChange({ ...value, addToMyDay: !value.addToMyDay })}
        aria-label={value.addToMyDay ? 'Remove from My Day' : 'Add to My Day'}
        aria-pressed={value.addToMyDay}
        className={cn(
          'flex h-11 min-h-[44px] w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-500)]',
          'focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-0)] sm:w-auto',
          value.addToMyDay
            ? 'border-amber-400/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15'
            : 'border-[var(--border)] bg-[var(--surface-1)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-2)]',
        )}
      >
        <Sun size={16} className={value.addToMyDay ? 'text-amber-300' : 'text-[var(--text-tertiary)]'} />
        My Day
      </button>

      <Select
        value={value.priority}
        onValueChange={(priority) => {
          const selectedPriority = PRIORITIES.find((option) => option === priority);
          if (selectedPriority) onChange({ ...value, priority: selectedPriority });
        }}
      >
        <SelectTrigger
          aria-label="Task priority"
          className={cn(
            triggerClassName,
            value.priority === 'none'
              ? neutralTriggerClassName
              : selectedPriority.badgeClass,
            'sm:w-auto sm:min-w-36',
          )}
        >
          <Flag size={16} className={selectedPriority.textClass} />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PRIORITIES.map((priority) => {
            const visual = TASK_PRIORITY_VISUALS[priority];
            return (
              <SelectItem key={priority} value={priority} className={visual.textClass}>
                <span className={cn('mr-2 inline-block size-2 rounded-full', visual.dotClass)} aria-hidden="true" />
                {priority === 'none' ? 'No priority' : `${visual.shortLabel} · ${visual.label}`}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>

      <Select
        value={value.dueDate ?? 'none'}
        onValueChange={(dueDate) => {
          const selectedDate = DUE_DATES.find((option) => option.value === dueDate)?.value;
          onChange({ ...value, dueDate: dueDate === 'none' ? undefined : selectedDate });
        }}
      >
        <SelectTrigger
          aria-label="Due date"
          className={cn(
            triggerClassName,
            value.dueDate
              ? 'border-[var(--accent)]/50 bg-[var(--accent-muted)] text-[var(--text-primary)]'
              : neutralTriggerClassName,
            'sm:w-auto sm:min-w-32',
          )}
        >
          <CalendarDays size={16} className={value.dueDate ? 'text-[var(--accent-soft)]' : 'text-[var(--text-tertiary)]'} />
          <SelectValue placeholder="Due date" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No due date</SelectItem>
          {DUE_DATES.map((date) => (
            <SelectItem key={date.value} value={date.value}>{date.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <button
        type="button"
        onClick={() => onChange({ ...value, needsTriage: !value.needsTriage })}
        aria-pressed={value.needsTriage}
        className={cn(
          'flex h-11 min-h-[44px] w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-500)]',
          'focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-0)] sm:w-auto',
          value.needsTriage
            ? 'border-orange-500/40 bg-orange-500/10 text-orange-300 hover:bg-orange-500/15'
            : 'border-[var(--border)] bg-[var(--surface-1)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-2)]',
        )}
      >
        <AlertTriangle size={16} className={value.needsTriage ? 'text-orange-300' : 'text-[var(--text-tertiary)]'} />
        Triage
      </button>
    </div>
  );
}
