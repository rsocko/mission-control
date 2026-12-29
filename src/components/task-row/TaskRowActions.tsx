'use client';

import * as Popover from '@radix-ui/react-popover';
import {
  CalendarDays,
  AlertCircle,
  Archive,
  CircleDot,
  CircleCheck,
  Clock3,
  FileText,
  Filter,
  Loader2,
  MoreHorizontal,
  Repeat,
  Sun,
  XCircle,
} from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { DayPicker } from 'react-day-picker';
import { PlanningHorizonBadge } from '@/components/task-list/PlanningHorizonBadge';
import { SmartScoreBadge } from '@/components/smart-score/SmartScoreBadge';
import { calendarClassNames } from '@/components/ui/calendar-classes';
import { Tooltip } from '@/components/ui/Tooltip';
import { getLocalToday, getLocalTomorrow } from '@/lib/utils/client-date';
import { formatDueDate } from '@/lib/utils/date-format';
import { cn } from '@/lib/utils/cn';
import type { LocalDisposition, PlanningHorizon } from '@/types';
import type { ScoreBreakdown } from '@/lib/smart-score';
import {
  canEditTaskField,
  taskFieldAllowedValues,
  canSetTaskLocalDisposition,
  TASK_DISPOSITION_OPTIONS,
  taskFieldBlockedReason,
} from '@/lib/tasks/client-edit-policy';
import type { TaskEditPolicy } from '@/types';
import {
  DEFAULT_EFFORT_MEASURE,
  EFFORT_BADGE_COLORS,
  EFFORT_MEASURE_LABELS,
  getTaskPriorityVisual,
  getTaskStatusVisual,
  TASK_PRIORITY_VISUALS,
  TASK_STATUS_VISUALS,
} from '@/lib/constants/task-formatting';

const MENU_CONTENT_CLASS =
  'z-[100] min-w-48 rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-1.5 shadow-2xl';
const MENU_ITEM_CLASS =
  'flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-sm text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] focus-visible:bg-[var(--surface-2)] focus-visible:text-[var(--text-primary)]';
const ACTION_BUTTON_CLASS =
  'relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 disabled:cursor-not-allowed disabled:opacity-40';
const EMPTY_PROPERTY_ACTION_CLASS =
  'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100';
const MY_DAY_ACTION_CLASS = 'hover:bg-amber-400/15 hover:text-amber-300';
const DATE_ACTION_CLASS = 'text-sky-400 hover:bg-sky-400/15 hover:text-sky-300';
const OVERDUE_DATE_ACTION_CLASS = 'font-medium text-red-400 hover:bg-red-400/15 hover:text-red-300';
const NOTES_ACTION_CLASS = 'text-violet-400 hover:bg-violet-400/15 hover:text-violet-300';
const SNOOZE_ACTION_CLASS = 'text-blue-400 hover:bg-blue-400/15 hover:text-blue-300';
const EFFORT_LABELS = EFFORT_MEASURE_LABELS[DEFAULT_EFFORT_MEASURE];

const PRIORITY_OPTIONS = [
  ...Object.entries(TASK_PRIORITY_VISUALS).map(([value, visual]) => ({
    value,
    label: visual.label,
    shortLabel: visual.shortLabel,
    color: visual.dotClass,
    actionClass: visual.actionClass,
    badgeClass: visual.badgeClass,
  })),
] as const;

const STATUS_OPTIONS = [
  ...(['todo', 'in_progress', 'done', 'cancelled'] as const).map((value) => ({
    value,
    label: TASK_STATUS_VISUALS[value].label,
    color: TASK_STATUS_VISUALS[value].dotClass,
    actionClass: TASK_STATUS_VISUALS[value].actionClass,
  })),
] as const;

type AsyncAction = () => void | Promise<void>;

function StatusGlyph({ status }: { status: string }) {
  const normalizedStatus = status === 'in-progress' ? 'in_progress' : status === 'completed' ? 'done' : status;
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8" />
      {normalizedStatus === 'in_progress' && (
        <path d="M12 4a8 8 0 0 0 0 16Z" fill="currentColor" stroke="none" />
      )}
      {normalizedStatus === 'blocked' && (
        <>
          <path d="M9.5 9v6" />
          <path d="M14.5 9v6" />
        </>
      )}
      {normalizedStatus === 'done' && <path d="m8.5 12 2.2 2.2 4.8-5" />}
      {normalizedStatus === 'cancelled' && (
        <>
          <path d="m9 9 6 6" />
          <path d="m15 9-6 6" />
        </>
      )}
    </svg>
  );
}

interface ActionPopoverProps {
  label: string;
  icon: ReactNode;
  children: (close: () => void, run: (action: AsyncAction) => Promise<void>) => ReactNode;
  buttonClassName?: string;
  disabled?: boolean;
}

function ActionPopover({
  label,
  icon,
  children,
  buttonClassName,
  disabled = false,
}: ActionPopoverProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  async function run(action: AsyncAction) {
    setPending(true);
    try {
      await action();
      setOpen(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <Popover.Root open={open} onOpenChange={(nextOpen) => !disabled && setOpen(nextOpen)}>
      <Tooltip content={label}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={label}
            disabled={disabled || pending}
            onClick={(event) => event.stopPropagation()}
            className={cn(ACTION_BUTTON_CLASS, buttonClassName)}
          >
            {pending ? <Loader2 size={14} className="animate-spin" /> : icon}
          </button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="center"
          side="bottom"
          sideOffset={6}
          collisionPadding={12}
          onClick={(event) => event.stopPropagation()}
          className={MENU_CONTENT_CLASS}
        >
          {children(() => setOpen(false), run)}
          <Popover.Arrow className="fill-[var(--border)]" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getNextMonday(): Date {
  const date = new Date();
  const daysUntilMonday = ((8 - date.getDay()) % 7) || 7;
  date.setDate(date.getDate() + daysUntilMonday);
  date.setHours(0, 0, 0, 0);
  return date;
}

function getSnoozeTime(kind: 'later' | 'tomorrow' | 'monday'): string {
  const date = kind === 'monday' ? getNextMonday() : new Date();
  if (kind === 'later') {
    date.setHours(Math.min(date.getHours() + 3, 23), date.getHours() >= 20 ? 59 : date.getMinutes(), 0, 0);
  } else if (kind === 'tomorrow') {
    date.setDate(date.getDate() + 1);
    date.setHours(9, 0, 0, 0);
  } else {
    date.setHours(9, 0, 0, 0);
  }
  return date.toISOString();
}

function DateMenu({
  dueDate,
  disabled,
  disabledReason,
  onChange,
}: {
  dueDate: string | null;
  disabled: boolean;
  disabledReason?: string;
  onChange: (date: string | null) => void | Promise<void>;
}) {
  const [showCalendar, setShowCalendar] = useState(false);
  const parsedDate = dueDate ? new Date(`${dueDate.slice(0, 10)}T00:00:00`) : undefined;
  const isOverdue = Boolean(dueDate && dueDate.slice(0, 10) < getLocalToday());
  const dueDateContent = dueDate ? (
    <>
      {isOverdue && <AlertCircle size={10} />}
      <span className="whitespace-nowrap text-xs">{formatDueDate(dueDate)}</span>
    </>
  ) : <CalendarDays size={14} />;

  if (disabled && dueDate) {
    return (
      <span className={cn('flex shrink-0 items-center gap-0.5 text-xs text-[var(--text-muted)]', isOverdue && 'font-medium text-red-400')}>
        {dueDateContent}
      </span>
    );
  }

  return (
    <ActionPopover
      label={disabled && disabledReason
        ? disabledReason
        : dueDate ? `Change due date, currently ${formatDueDate(dueDate)}` : 'Add due date'}
      icon={dueDateContent}
      disabled={disabled}
      buttonClassName={cn(
        dueDate && 'h-7 w-auto gap-0.5 px-1.5',
        isOverdue ? OVERDUE_DATE_ACTION_CLASS : DATE_ACTION_CLASS,
      )}
    >
      {(close, run) => showCalendar ? (
        <DayPicker
          mode="single"
          selected={parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : undefined}
          onSelect={(date) => {
            if (!date) return;
            void run(() => onChange(formatLocalDate(date)));
            setShowCalendar(false);
          }}
          defaultMonth={parsedDate}
          showOutsideDays
          classNames={calendarClassNames}
        />
      ) : (
        <>
          <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Set due date</p>
          <button type="button" className={MENU_ITEM_CLASS} onClick={() => void run(() => onChange(getLocalToday()))}>
            <CalendarDays size={14} className="text-blue-400" /> Today
          </button>
          <button type="button" className={MENU_ITEM_CLASS} onClick={() => void run(() => onChange(getLocalTomorrow()))}>
            <CalendarDays size={14} className="text-orange-400" /> Tomorrow
          </button>
          <button type="button" className={MENU_ITEM_CLASS} onClick={() => void run(() => onChange(formatLocalDate(getNextMonday())))}>
            <CalendarDays size={14} className="text-purple-400" /> Next Monday
          </button>
          <button type="button" className={MENU_ITEM_CLASS} onClick={() => setShowCalendar(true)}>
            <CalendarDays size={14} className="text-[var(--text-muted)]" /> Pick date
          </button>
          {dueDate && (
            <>
              <div className="my-1 h-px bg-[var(--border-subtle)]" />
              <button type="button" className={MENU_ITEM_CLASS} onClick={() => void run(() => onChange(null))}>
                Clear due date
              </button>
            </>
          )}
          <button type="button" className="sr-only" onClick={close}>Close</button>
        </>
      )}
    </ActionPopover>
  );
}

function SnoozeMenu({
  snoozedUntil,
  disabled = false,
  disabledReason,
  onChange,
}: {
  snoozedUntil?: string | null;
  disabled?: boolean;
  disabledReason?: string;
  onChange: (until: string | null) => void | Promise<void>;
}) {
  const [showCalendar, setShowCalendar] = useState(false);

  return (
    <ActionPopover
      label={disabled && disabledReason ? disabledReason : 'Snooze task'}
      icon={<Clock3 size={14} />}
      buttonClassName={SNOOZE_ACTION_CLASS}
      disabled={disabled}
    >
      {(_close, run) => showCalendar ? (
        <DayPicker
          mode="single"
          onSelect={(date) => {
            if (!date) return;
            date.setHours(9, 0, 0, 0);
            void run(() => onChange(date.toISOString()));
            setShowCalendar(false);
          }}
          showOutsideDays
          classNames={calendarClassNames}
        />
      ) : (
        <>
          <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Snooze until</p>
          <button type="button" className={MENU_ITEM_CLASS} onClick={() => void run(() => onChange(getSnoozeTime('later')))}>
            <Clock3 size={14} className="text-blue-400" /> Later today
          </button>
          <button type="button" className={MENU_ITEM_CLASS} onClick={() => void run(() => onChange(getSnoozeTime('tomorrow')))}>
            <Clock3 size={14} className="text-orange-400" /> Tomorrow
          </button>
          <button type="button" className={MENU_ITEM_CLASS} onClick={() => void run(() => onChange(getSnoozeTime('monday')))}>
            <Clock3 size={14} className="text-purple-400" /> Next Monday
          </button>
          <button type="button" className={MENU_ITEM_CLASS} onClick={() => setShowCalendar(true)}>
            <CalendarDays size={14} /> Pick date
          </button>
          {snoozedUntil && (
            <>
              <div className="my-1 h-px bg-[var(--border-subtle)]" />
              <button type="button" className={MENU_ITEM_CLASS} onClick={() => void run(() => onChange(null))}>
                Unsnooze
              </button>
            </>
          )}
        </>
      )}
    </ActionPopover>
  );
}

function StatusMenu({
  status,
  onChange,
  onFilter,
  disabled = false,
  disabledReason,
}: {
  status: string;
  onChange: (status: string) => void | Promise<void>;
  onFilter?: (status: string) => void;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const selected = getTaskStatusVisual(status);
  const popoverDisabled = disabled && !onFilter;
  return (
    <ActionPopover
      label={popoverDisabled && disabledReason
        ? disabledReason
        : `Status: ${selected.label}`}
      icon={<StatusGlyph status={status} />}
      buttonClassName={selected.actionClass}
      disabled={popoverDisabled}
    >
      {(close, run) => (
        <>
          <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Set status</p>
          {STATUS_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              disabled={disabled}
              title={disabled ? disabledReason : undefined}
              className={cn(
                MENU_ITEM_CLASS,
                status === option.value && 'bg-[var(--surface-2)] text-[var(--text-primary)]',
                disabled && 'cursor-not-allowed opacity-40',
              )}
              onClick={() => void run(() => onChange(option.value))}
            >
              <span className={option.actionClass}>
                <StatusGlyph status={option.value} />
              </span>
              {option.label}
            </button>
          ))}
          {onFilter && (
            <>
              <div className="my-1 h-px bg-[var(--border-subtle)]" />
              <button
                type="button"
                className={cn(MENU_ITEM_CLASS, selected.actionClass)}
                onClick={() => {
                  onFilter(status);
                  close();
                }}
              >
                <Filter size={14} />
                Filter by {selected.label}
              </button>
            </>
          )}
        </>
      )}
    </ActionPopover>
  );
}

function PriorityMenu({
  priority,
  allowedValues,
  onChange,
  onFilter,
  disabled = false,
  disabledReason,
}: {
  priority: string;
  allowedValues?: readonly string[];
  onChange: (priority: string) => void | Promise<void>;
  onFilter?: (priority: string) => void;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const selected = getTaskPriorityVisual(priority);
  const popoverDisabled = disabled && !onFilter;
  return (
    <ActionPopover
      label={popoverDisabled && disabledReason
        ? disabledReason
        : `Priority: ${selected.label}`}
      icon={<span>{selected.shortLabel}</span>}
      buttonClassName={cn(
        'h-6 w-[30px] border px-0 text-xs font-semibold',
        selected.badgeClass,
      )}
      disabled={popoverDisabled}
    >
      {(close, run) => (
        <>
          <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Set priority</p>
          {PRIORITY_OPTIONS
            .filter((option) => !allowedValues || allowedValues.includes(option.value))
            .map((option) => (
            <button
              key={option.value}
              type="button"
              disabled={disabled}
              title={disabled ? disabledReason : undefined}
              className={cn(
                MENU_ITEM_CLASS,
                priority === option.value && 'bg-[var(--surface-2)] text-[var(--text-primary)]',
                disabled && 'cursor-not-allowed opacity-40',
              )}
              onClick={() => void run(() => onChange(option.value))}
            >
              <span className={cn('h-2 w-2 rounded-full', option.color)} />
              {option.label}
              <span className="ml-auto text-xs text-[var(--text-muted)]">{option.shortLabel}</span>
            </button>
          ))}
          {onFilter && (
            <>
              <div className="my-1 h-px bg-[var(--border-subtle)]" />
              <button
                type="button"
                className={cn(MENU_ITEM_CLASS, selected.actionClass)}
                onClick={() => {
                  onFilter(priority);
                  close();
                }}
              >
                <Filter size={14} />
                Filter by {selected.shortLabel === '—' ? 'no priority' : `${selected.shortLabel} · ${selected.label}`}
              </button>
            </>
          )}
        </>
      )}
    </ActionPopover>
  );
}

function DispositionMenu({
  disposition,
  editPolicy,
  onChange,
}: {
  disposition: LocalDisposition;
  editPolicy: TaskEditPolicy;
  onChange: (disposition: LocalDisposition) => void | Promise<void>;
}) {
  const visibleOptions = TASK_DISPOSITION_OPTIONS
    .filter((option) => canSetTaskLocalDisposition(editPolicy, disposition, option.value));
  const restoreOnly = visibleOptions.length === 1 && visibleOptions[0]?.value === 'active';
  const iconFor = (value: LocalDisposition) => value === 'active'
    ? <CircleDot size={14} className="text-sky-400" />
    : value === 'handled'
      ? <CircleCheck size={14} className="text-emerald-400" />
      : <XCircle size={14} className="text-rose-400" />;

  return (
    <ActionPopover
      label={restoreOnly
        ? 'Restore task in Mission Control'
        : 'Manage read-only task in Mission Control'}
      icon={<Archive size={14} />}
      buttonClassName="text-emerald-400 hover:bg-emerald-400/15 hover:text-emerald-300"
    >
      {(_close, run) => (
        <>
          <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Mission Control only
          </p>
          <p className="max-w-64 px-2.5 pb-1.5 text-xs text-[var(--text-muted)]">
            {restoreOnly
              ? 'Restore this previously handled task locally. The upstream task is unchanged.'
              : "These actions never change the upstream task's status."}
          </p>
          {visibleOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-label={`${option.label}. ${option.detail}`}
              className={cn(
                MENU_ITEM_CLASS,
                'items-start py-2',
                disposition === option.value && 'bg-[var(--surface-2)] text-[var(--text-primary)]',
              )}
              onClick={() => void run(() => onChange(option.value))}
            >
              <span className="mt-0.5">{iconFor(option.value)}</span>
              <span>
                <span className="block">{option.label}</span>
                <span className="block text-xs text-[var(--text-muted)]">{option.detail}</span>
              </span>
            </button>
          ))}
        </>
      )}
    </ActionPopover>
  );
}

export interface TaskRowActionsProps {
  smartScore?: number | null;
  scoreBreakdown?: ScoreBreakdown;
  scoreDisplayMode?: 'score' | 'percentile';
  activeSortField?: string;
  planningHorizon?: PlanningHorizon | null;
  effort?: number | null;
  dueDate: string | null;
  recurrence?: string | null;
  hasDescription: boolean;
  isInMyDay: boolean;
  priority: string;
  status: string;
  localDisposition?: LocalDisposition;
  editPolicy: TaskEditPolicy;
  surface: 'dashboard' | 'my-day';
  snoozedUntil?: string | null;
  surfaceActions?: ReactNode;
  showMoreActions?: boolean;
  /**
   * Trims the action rail so narrow lists (e.g. Plan/Assign phase columns)
   * keep more room for the task title. Drops the smart score and planning
   * horizon badges entirely and reveals populated attributes later.
   */
  dense?: boolean;
  onSetDueDate: (date: string | null) => void | Promise<void>;
  onSetPriority: (priority: string) => void | Promise<void>;
  onSetStatus: (status: string) => void | Promise<void>;
  onFilterPriority?: (priority: string) => void;
  onFilterStatus?: (status: string) => void;
  onToggleMyDay: () => void | Promise<void>;
  onOpenNotes: (mode: 'read' | 'edit') => void;
  onSnoozeUntil?: (until: string | null) => void | Promise<void>;
  onSetLocalDisposition?: (disposition: LocalDisposition) => void | Promise<void>;
}

export function TaskRowActions({
  smartScore,
  scoreBreakdown,
  scoreDisplayMode = 'score',
  activeSortField,
  planningHorizon,
  effort,
  dueDate,
  recurrence,
  hasDescription,
  isInMyDay,
  priority,
  status,
  localDisposition = 'active',
  editPolicy,
  surface,
  snoozedUntil,
  surfaceActions,
  showMoreActions = false,
  onSetDueDate,
  onSetPriority,
  onSetStatus,
  onFilterPriority,
  onFilterStatus,
  onToggleMyDay,
  onOpenNotes,
  onSnoozeUntil,
  onSetLocalDisposition,
  dense = false,
}: TaskRowActionsProps) {
  const canEditDueDate = canEditTaskField(editPolicy, 'dueDate');
  const canEditDescription = canEditTaskField(editPolicy, 'description');
  const canEditPriority = canEditTaskField(editPolicy, 'priority');
  const canEditSnooze = canEditTaskField(editPolicy, 'snoozedUntil');
  const canEditStatus = canEditTaskField(editPolicy, 'status');
  const validEffort = effort != null && effort >= 1 && effort <= 5 ? effort : null;
  const prioritizeSmartScore = activeSortField === 'smartScore'
    || activeSortField === 'smartScorePercentile';
  const prioritizePlanningHorizon = activeSortField === 'planningHorizon';
  const prioritizeEffort = activeSortField === 'effort';
  const prioritizeDueDate = activeSortField === 'dueDate';
  const forceResponsiveProperty = prioritizeSmartScore
    || prioritizePlanningHorizon
    || prioritizeEffort
    || prioritizeDueDate;
  const propertyGridClass = dense
    ? 'grid-cols-[32px_32px_32px] @min-[480px]:grid-cols-[32px_32px_32px_32px] @min-[640px]:grid-cols-[32px_32px_var(--due-date-column-width)_32px_32px] @min-[720px]:grid-cols-[32px_32px_var(--due-date-column-width)_32px_32px_32px] @min-[1280px]:grid-cols-[32px_30px_32px_var(--due-date-column-width)_32px_32px_96px]'
    : prioritizeSmartScore
      ? 'grid-cols-[var(--score-column-width)_32px_32px_32px] @min-[640px]:grid-cols-[var(--score-column-width)_32px_32px_var(--due-date-column-width)_32px] @min-[720px]:grid-cols-[var(--score-column-width)_32px_32px_var(--due-date-column-width)_32px_32px] @min-[960px]:grid-cols-[var(--score-column-width)_32px_32px_var(--due-date-column-width)_32px_32px_32px] @min-[1280px]:grid-cols-[var(--score-column-width)_44px_32px_30px_32px_var(--due-date-column-width)_32px_32px_96px]'
      : prioritizePlanningHorizon
        ? 'grid-cols-[44px_32px_32px_32px] @min-[640px]:grid-cols-[44px_32px_32px_var(--due-date-column-width)_32px] @min-[720px]:grid-cols-[44px_32px_32px_var(--due-date-column-width)_32px_32px] @min-[960px]:grid-cols-[var(--score-column-width)_44px_32px_32px_var(--due-date-column-width)_32px_32px_32px] @min-[1280px]:grid-cols-[var(--score-column-width)_44px_32px_30px_32px_var(--due-date-column-width)_32px_32px_96px]'
        : prioritizeEffort
          ? 'grid-cols-[32px_30px_32px_32px] @min-[640px]:grid-cols-[32px_30px_32px_var(--due-date-column-width)_32px] @min-[720px]:grid-cols-[32px_30px_32px_var(--due-date-column-width)_32px_32px] @min-[960px]:grid-cols-[var(--score-column-width)_32px_30px_32px_var(--due-date-column-width)_32px_32px_32px] @min-[1280px]:grid-cols-[var(--score-column-width)_44px_32px_30px_32px_var(--due-date-column-width)_32px_32px_96px]'
          : prioritizeDueDate
            ? 'grid-cols-[32px_32px_var(--due-date-column-width)_32px] @min-[720px]:grid-cols-[32px_32px_var(--due-date-column-width)_32px_32px] @min-[960px]:grid-cols-[var(--score-column-width)_32px_32px_var(--due-date-column-width)_32px_32px_32px] @min-[1280px]:grid-cols-[var(--score-column-width)_44px_32px_30px_32px_var(--due-date-column-width)_32px_32px_96px]'
            : 'grid-cols-[32px_32px_32px] @min-[480px]:grid-cols-[32px_32px_32px_32px] @min-[640px]:grid-cols-[32px_32px_var(--due-date-column-width)_32px_32px] @min-[720px]:grid-cols-[32px_32px_var(--due-date-column-width)_32px_32px_32px] @min-[960px]:grid-cols-[var(--score-column-width)_32px_32px_var(--due-date-column-width)_32px_32px_32px] @min-[1280px]:grid-cols-[var(--score-column-width)_44px_32px_30px_32px_var(--due-date-column-width)_32px_32px_96px]';

  return (
    <div
      data-testid="task-row-properties"
      style={{
        '--score-column-width': scoreDisplayMode === 'percentile' ? '48px' : '36px',
        '--due-date-column-width': '104px',
      } as CSSProperties}
      className={cn(
        'grid shrink-0 items-center gap-0.5',
        propertyGridClass,
      )}
    >
      {!dense && (
        <span className={cn(
          'h-7 items-center justify-center',
          prioritizeSmartScore ? 'flex' : 'hidden @min-[960px]:flex',
        )}>
          {smartScore != null && (
            <SmartScoreBadge
              score={smartScore}
              breakdown={scoreBreakdown}
              size="sm"
              displayMode={scoreDisplayMode}
            />
          )}
          {prioritizeSmartScore && smartScore == null && (
            <span
              aria-label="Smart score unavailable"
              className="text-xs font-medium tabular-nums text-[var(--text-muted)]"
            >
              &mdash;
            </span>
          )}
        </span>
      )}

      {!dense && (
        <span className={cn(
          'h-6 items-center justify-center',
          prioritizePlanningHorizon ? 'flex' : 'hidden @min-[1280px]:flex',
        )}>
          {planningHorizon ? (
            <PlanningHorizonBadge planningHorizon={planningHorizon} />
          ) : prioritizePlanningHorizon ? (
            <span aria-label="Planning horizon unavailable" className="text-xs text-[var(--text-muted)]">
              &mdash;
            </span>
          ) : null}
        </span>
      )}

      <span className="flex h-8 w-8 items-center justify-center">
        <PriorityMenu
          priority={priority}
          allowedValues={taskFieldAllowedValues(editPolicy, 'priority')}
          onChange={onSetPriority}
          onFilter={onFilterPriority}
          disabled={!canEditPriority}
          disabledReason={taskFieldBlockedReason(editPolicy, 'priority')}
        />
      </span>

      <span className={cn(
        'h-6 items-center justify-center',
        prioritizeEffort ? 'flex' : 'hidden @min-[1280px]:flex',
      )}>
        {validEffort ? (
          <span
            className={cn(
              'inline-flex h-6 min-w-[30px] items-center justify-center rounded border px-1 text-xs font-semibold',
              EFFORT_BADGE_COLORS[validEffort],
            )}
            title={`Effort: ${EFFORT_LABELS[validEffort]}`}
          >
            {EFFORT_LABELS[validEffort]}
          </span>
        ) : prioritizeEffort ? (
          <span aria-label="Effort unavailable" className="text-xs text-[var(--text-muted)]">
            &mdash;
          </span>
        ) : null}
      </span>

      <span className="flex h-8 w-8 items-center justify-center">
        <StatusMenu
          status={status}
          onChange={onSetStatus}
          onFilter={onFilterStatus}
          disabled={!canEditStatus}
          disabledReason={taskFieldBlockedReason(editPolicy, 'status')}
        />
      </span>

      <span className={cn(
        'h-9 flex-col items-center justify-center',
        dense
          ? 'hidden @min-[720px]:flex'
          : prioritizeDueDate
            ? 'flex'
            : 'hidden @min-[640px]:flex',
        !dueDate && !prioritizeDueDate && EMPTY_PROPERTY_ACTION_CLASS,
      )}>
        <DateMenu
          dueDate={dueDate}
          disabled={!canEditDueDate}
          disabledReason={taskFieldBlockedReason(editPolicy, 'dueDate')}
          onChange={onSetDueDate}
        />
        {recurrence && (
          <Tooltip content={`Repeats: ${recurrence}`}>
            <span
              aria-label={`Repeats: ${recurrence}`}
              className="-mt-0.5 flex h-2 items-center justify-center text-blue-400"
            >
              <Repeat size={8} aria-hidden="true" />
            </span>
          </Tooltip>
        )}
      </span>

      <span className={cn(
        'hidden h-8 w-8 items-center justify-center',
        forceResponsiveProperty ? '@min-[960px]:flex' : '@min-[480px]:flex',
        !isInMyDay && EMPTY_PROPERTY_ACTION_CLASS,
      )}>
        <Tooltip content={isInMyDay ? 'Remove from My Day' : 'Add to My Day'}>
          <button
            type="button"
            aria-label={isInMyDay ? 'Remove from My Day' : 'Add to My Day'}
            onClick={(event) => {
              event.stopPropagation();
              void onToggleMyDay();
            }}
            className={cn(
              ACTION_BUTTON_CLASS,
              MY_DAY_ACTION_CLASS,
              isInMyDay ? 'text-amber-400' : 'text-[var(--text-muted)]',
            )}
          >
            {isInMyDay ? (
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="6" fill="currentColor" />
                <path d="M12 1.5v1.5M12 21v1.5M4.6 4.6l1 1M18.4 18.4l1 1M1.5 12H3M21 12h1.5M5.6 18.4l-1 1M19.4 4.6l-1 1" />
              </svg>
            ) : (
              <Sun size={14} aria-hidden="true" />
            )}
          </button>
        </Tooltip>
      </span>

      <span className={cn(
        'hidden h-8 w-8 items-center justify-center @min-[720px]:flex',
        !hasDescription && EMPTY_PROPERTY_ACTION_CLASS,
      )}>
        {hasDescription ? (
          <Tooltip content="Open notes">
            <button
              type="button"
              aria-label="Open notes"
              onClick={(event) => {
                event.stopPropagation();
                onOpenNotes('read');
              }}
              className={cn(
                ACTION_BUTTON_CLASS,
                NOTES_ACTION_CLASS,
                'after:absolute after:right-1 after:top-1 after:h-1.5 after:w-1.5 after:rounded-full after:bg-current',
              )}
            >
              <FileText size={14} />
            </button>
          </Tooltip>
        ) : (
          <Tooltip content={canEditDescription ? 'Add notes' : taskFieldBlockedReason(editPolicy, 'description')}>
            <button
              type="button"
              aria-label="Add notes"
              onClick={(event) => {
                event.stopPropagation();
                onOpenNotes('edit');
              }}
              disabled={!canEditDescription}
              className={cn(ACTION_BUTTON_CLASS, NOTES_ACTION_CLASS)}
            >
              <FileText size={14} />
            </button>
          </Tooltip>
        )}
      </span>

      <span className={cn(
        'flex h-8 w-8 items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 @min-[1280px]:w-24',
      )}>
        {surface === 'dashboard' && onSnoozeUntil && (
          <span className="hidden @min-[1280px]:contents">
            <SnoozeMenu
              snoozedUntil={snoozedUntil}
              onChange={onSnoozeUntil}
              disabled={!canEditSnooze}
              disabledReason={taskFieldBlockedReason(editPolicy, 'snoozedUntil')}
            />
          </span>
        )}
        <span className="hidden items-center gap-0.5 @min-[1280px]:flex">
          {surfaceActions}
        </span>
        {onSetLocalDisposition
          && TASK_DISPOSITION_OPTIONS.some((option) => (
            option.value !== localDisposition
            && canSetTaskLocalDisposition(editPolicy, localDisposition, option.value)
          )) && (
          <span className="hidden @min-[1280px]:contents">
            <DispositionMenu
              disposition={localDisposition}
              editPolicy={editPolicy}
              onChange={onSetLocalDisposition}
            />
          </span>
        )}
        {showMoreActions && (
          <span className="contents">
            <Tooltip content="More actions">
              <button
                type="button"
                aria-label="More actions"
                className={ACTION_BUTTON_CLASS}
                onClick={(event) => {
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();
                  event.currentTarget.dispatchEvent(new MouseEvent('contextmenu', {
                    bubbles: true,
                    cancelable: true,
                    clientX: rect.right,
                    clientY: rect.bottom,
                  }));
                }}
              >
                <MoreHorizontal size={14} />
              </button>
            </Tooltip>
          </span>
        )}
      </span>
    </div>
  );
}
