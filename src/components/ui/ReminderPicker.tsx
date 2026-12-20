'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { DayPicker } from 'react-day-picker';
import { Bell, Clock, Sun, Calendar, X, Loader2, Repeat2 } from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  computeRelativeReminderAt,
  REMINDER_RELATIVE_RULES,
  type ReminderRelativeRule,
} from '@/lib/tasks/relative-reminder';
import { calendarClassNames } from './calendar-classes';

// ─── Preset helpers ─────────────────────────────────────────────────────────

const DEFAULT_RELATIVE_DUE_TIME = '09:00';

function getLaterToday(): Date | null {
  const now = new Date();
  // If it's past 6pm, "later today" doesn't make sense
  if (now.getHours() >= 18) return null;
  const later = new Date(now);
  // Round up to next hour + 3 hours (or 6pm if sooner)
  later.setMinutes(0, 0, 0);
  later.setHours(Math.min(later.getHours() + 3, 18));
  return later;
}

function getTomorrow9am(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d;
}

function getNextWeekMonday9am(): Date {
  const d = new Date();
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  d.setHours(9, 0, 0, 0);
  return d;
}

function formatPresetTime(d: Date): string {
  return d.toLocaleString('en-US', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatReminderDisplay(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);
  const dayAfter = new Date(tomorrow);
  dayAfter.setDate(dayAfter.getDate() + 1);

  const timeStr = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });

  // Today
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  if (d >= todayStart && d < tomorrow) return `Today, ${timeStr}`;
  if (d >= tomorrow && d < dayAfter) return `Tomorrow, ${timeStr}`;

  return format(d, 'MMM d') + `, ${timeStr}`;
}

// ─── Component ──────────────────────────────────────────────────────────────

export interface ReminderPickerProps {
  value: string | null;
  relativeRule?: ReminderRelativeRule | null;
  nagInterval?: 1 | 5 | 15 | null;
  nagStopAt?: string | null;
  dueDate?: string | null;
  dueTime?: string | null;
  timezone?: string;
  saving?: boolean;
  onChange: (updates: {
    reminderAt?: string | null;
    reminderRelative?: ReminderRelativeRule | null;
    reminderDueTime?: string | null;
    reminderNagInterval?: 1 | 5 | 15 | null;
    reminderNagStopAt?: string | null;
  }) => boolean | Promise<boolean>;
  disabled?: boolean;
  /** Compact inline trigger (used in detail panel) */
  variant?: 'inline' | 'badge';
}

export function ReminderPicker({
  value,
  relativeRule = null,
  nagInterval = null,
  nagStopAt = null,
  dueDate = null,
  dueTime = null,
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  saving = false,
  onChange,
  disabled = false,
  variant = 'inline',
}: ReminderPickerProps) {
  const [open, setOpen] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [relativeDraftRule, setRelativeDraftRule] = useState<ReminderRelativeRule | null>(null);
  const [customTime, setCustomTime] = useState('09:00');
  const [customDate, setCustomDate] = useState<Date | undefined>();
  const [relativeDueTime, setRelativeDueTime] = useState(
    dueTime ?? DEFAULT_RELATIVE_DUE_TIME,
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const relativeTimeInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  // Reset the editor when the popover closes.
  useEffect(() => {
    if (!open) {
      setShowCustom(false);
      setRelativeDraftRule(null);
    }
  }, [open]);

  useEffect(() => {
    setRelativeDueTime(dueTime ?? DEFAULT_RELATIVE_DUE_TIME);
  }, [dueTime]);

  const laterToday = getLaterToday();
  const tomorrow = getTomorrow9am();
  const nextWeek = getNextWeekMonday9am();
  const isPast = value ? new Date(value) < new Date() : false;
  const hasReminder = !!value && !isPast;
  const hasConfiguredReminder = hasReminder || !!relativeRule;
  const nagStopMinutes = nagStopAt && value
    ? Math.round((Date.parse(nagStopAt) - Date.parse(value)) / 60_000)
    : null;
  const customStopMinutes = nagStopMinutes !== null
    && ![30, 60, 120].includes(nagStopMinutes)
    ? nagStopMinutes
    : 180;

  const save = useCallback(async (updates: Parameters<ReminderPickerProps['onChange']>[0]) => {
    setSaveError(null);
    const saved = await onChange(updates);
    if (!saved) {
      setSaveError('The reminder could not be saved. Review the time and try again.');
      return false;
    }
    setOpen(false);
    return true;
  }, [onChange]);

  const handlePreset = useCallback((d: Date) => {
    void save({ reminderAt: d.toISOString() });
  }, [save]);

  const handleCustomSave = useCallback(() => {
    if (!customDate) {
      setSaveError('Choose a date for the reminder.');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(customTime)) {
      setSaveError('Choose a time for the reminder.');
      return;
    }
    const [hours, minutes] = customTime.split(':').map(Number);
    const selected = new Date(customDate);
    selected.setHours(hours, minutes, 0, 0);
    if (hours > 23 || minutes > 59 || selected.getHours() !== hours || selected.getMinutes() !== minutes) {
      setSaveError('Choose a valid local time for the reminder.');
      return;
    }
    if (selected <= new Date()) {
      setSaveError('Choose a reminder date and time in the future.');
      return;
    }
    void save({ reminderAt: selected.toISOString() });
  }, [customDate, customTime, save]);

  const handleClear = useCallback(() => {
    void save({
      reminderAt: null,
      reminderNagInterval: null,
      reminderNagStopAt: null,
    });
  }, [save]);

  const triggerContent = value && !isPast
    ? relativeRule
      ? `${REMINDER_RELATIVE_RULES[relativeRule].label} (${formatReminderDisplay(value)})${nagInterval ? ` · every ${nagInterval}m` : ''}`
      : `${formatReminderDisplay(value)}${nagInterval ? ` · every ${nagInterval}m` : ''}`
    : relativeRule
      ? `${REMINDER_RELATIVE_RULES[relativeRule].label} needs attention`
    : 'Set reminder';

  const handleRelative = useCallback((rule: ReminderRelativeRule) => {
    if (!dueDate) {
      setSaveError('Set a due date before choosing a relative reminder.');
      return;
    }
    if (!relativeDueTime) {
      setSaveError('Set the task due time before choosing a relative reminder.');
      relativeTimeInputRef.current?.focus();
      return;
    }
    const computed = computeRelativeReminderAt({
      dueDate,
      dueTime: relativeDueTime,
      timezone,
      rule,
    });
    if (!computed.success) {
      setSaveError(computed.error);
      return;
    }
    if (new Date(computed.reminderAt) <= new Date()) {
      setSaveError('That relative reminder would be in the past. Choose a later due time or date.');
      return;
    }
    void save({ reminderRelative: rule, reminderDueTime: relativeDueTime });
  }, [dueDate, relativeDueTime, save, timezone]);

  const relativePreview = dueDate && relativeDraftRule && relativeDueTime
    ? computeRelativeReminderAt({ dueDate, dueTime: relativeDueTime, timezone, rule: relativeDraftRule })
    : null;

  return (
    <Popover.Root open={open} onOpenChange={(next) => { if (!disabled) setOpen(next); }}>
      <Popover.Trigger asChild>
        {variant === 'inline' ? (
          <button
            type="button"
            disabled={disabled || saving}
            className={cn(
              'inline-flex items-center gap-1.5 px-2 py-1 text-xs rounded-md transition-[background-color,border-color] duration-150 outline-none',
              'hover:bg-[var(--surface-2)] active:scale-[0.96]',
              'border border-transparent',
              disabled || saving ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
              hasReminder ? 'text-purple-400' : 'text-[var(--text-muted)]',
            )}
            aria-label="Set reminder"
          >
            <Bell size={12} className="shrink-0" />
            <span>{triggerContent}</span>
            {hasConfiguredReminder && !disabled && (
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => { e.stopPropagation(); handleClear(); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); handleClear(); } }}
                className="ml-0.5 hover:text-red-400 transition-colors"
                title="Clear reminder"
                aria-label="Clear reminder"
              >
                <X size={10} />
              </span>
            )}
          </button>
        ) : (
          <button
            type="button"
            disabled={disabled || saving}
            className={cn(
              'inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border transition-colors',
              hasReminder
                ? 'border-purple-800/30 bg-purple-900/20 text-purple-400'
                : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-secondary)]',
              disabled && 'cursor-not-allowed opacity-60',
            )}
            aria-label="Set reminder"
          >
            <Bell size={10} />
            {hasReminder && (
              <span>
                {relativeRule
                  ? `${REMINDER_RELATIVE_RULES[relativeRule].label} (${formatReminderDisplay(value!)})`
                  : formatReminderDisplay(value!)}
              </span>
            )}
          </button>
        )}
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          sideOffset={6}
          align="start"
          className={cn(
            'z-[100] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--border-subtle)]',
            'bg-[var(--surface-1)] shadow-2xl',
            'animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
            showCustom ? 'w-auto' : 'w-72 max-w-[calc(100vw-2rem)]',
          )}
        >
          {!showCustom && !relativeDraftRule ? (
            <div className="py-1">
              <div className="px-3 py-1.5 text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                Remind me
              </div>

              {laterToday && (
                <button
                  onClick={() => handlePreset(laterToday)}
                  disabled={saving}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors"
                >
                  <Clock size={14} className="text-purple-400/70 shrink-0" />
                  <span className="flex-1 text-left">Later today</span>
                  <span className="text-xs text-[var(--text-muted)]">
                    {laterToday.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}
                  </span>
                </button>
              )}

              <button
                onClick={() => handlePreset(tomorrow)}
                disabled={saving}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors"
              >
                <Sun size={14} className="text-purple-400/70 shrink-0" />
                <span className="flex-1 text-left">Tomorrow</span>
                <span className="text-xs text-[var(--text-muted)]">{formatPresetTime(tomorrow)}</span>
              </button>

              <button
                onClick={() => handlePreset(nextWeek)}
                disabled={saving}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors"
              >
                <Calendar size={14} className="text-purple-400/70 shrink-0" />
                <span className="flex-1 text-left">Next week</span>
                <span className="text-xs text-[var(--text-muted)]">{formatPresetTime(nextWeek)}</span>
              </button>

              <button
                onClick={() => {
                  const existing = value && !isPast ? new Date(value) : undefined;
                  setCustomDate(existing);
                  setCustomTime(existing ? format(existing, 'HH:mm') : '09:00');
                  setSaveError(null);
                  setShowCustom(true);
                }}
                disabled={saving}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors"
              >
                <Calendar size={14} className="text-[var(--text-muted)] shrink-0" />
                <span className="flex-1 text-left">Pick a date &amp; time</span>
              </button>

              {dueDate && (
                <>
                  <div className="border-t border-[var(--border-subtle)] my-1" />
                  <div className="px-3 pb-1 pt-1.5 text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                    Before due date
                  </div>
                  {(Object.entries(REMINDER_RELATIVE_RULES) as Array<
                    [ReminderRelativeRule, (typeof REMINDER_RELATIVE_RULES)[ReminderRelativeRule]]
                  >).map(([rule, config]) => (
                      <button
                        key={rule}
                        type="button"
                        onClick={() => {
                          setRelativeDueTime(dueTime ?? DEFAULT_RELATIVE_DUE_TIME);
                          setSaveError(null);
                          setRelativeDraftRule(rule);
                        }}
                        disabled={saving}
                        aria-pressed={relativeRule === rule}
                        className={cn(
                          'flex w-full items-center gap-2.5 px-3 py-2 text-sm transition-colors',
                          relativeRule === rule
                            ? 'bg-purple-500/10 text-purple-300'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]',
                        )}
                      >
                        <Bell size={14} className="shrink-0 text-purple-400/70" />
                        <span className="flex-1 text-left">{config.label}</span>
                      </button>
                  ))}
                </>
              )}

              {hasConfiguredReminder && (
                <>
                  <div className="border-t border-[var(--border-subtle)] my-1" />
                  <div className="px-3 py-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={nagInterval !== null}
                      disabled={saving || !hasReminder}
                      onClick={() => void save({
                        reminderNagInterval: nagInterval ? null : 5,
                        reminderNagStopAt: nagInterval ? null : nagStopAt,
                      })}
                      className="flex min-h-9 w-full items-center gap-2 text-left text-sm text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Repeat2 size={14} className={nagInterval ? 'text-amber-400' : 'text-[var(--text-muted)]'} />
                      <span className="flex-1">Repeat until done</span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          'relative h-5 w-9 rounded-full border transition-colors',
                          nagInterval
                            ? 'border-amber-400/50 bg-amber-500/30'
                            : 'border-[var(--border-strong)] bg-[var(--surface-0)]',
                        )}
                      >
                        <span className={cn(
                          'absolute top-0.5 h-3.5 w-3.5 rounded-full bg-current transition-transform',
                          nagInterval ? 'translate-x-[17px] text-amber-300' : 'translate-x-0.5 text-[var(--text-muted)]',
                        )} />
                      </span>
                    </button>
                    {nagInterval && (
                      <div className="ml-6 mt-2 space-y-2">
                        <fieldset>
                          <legend className="mb-1 text-xs text-[var(--text-muted)]">Alert every</legend>
                          <div className="grid grid-cols-3 gap-1">
                            {([1, 5, 15] as const).map((interval) => (
                              <button
                                key={interval}
                                type="button"
                                aria-pressed={nagInterval === interval}
                                onClick={() => void save({ reminderNagInterval: interval })}
                                className={cn(
                                  'min-h-8 rounded-md border px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60',
                                  nagInterval === interval
                                    ? 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                                    : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-2)]',
                                )}
                              >
                                {interval} min
                              </button>
                            ))}
                          </div>
                        </fieldset>
                        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                          <span>Stop after</span>
                          <Select
                            value={nagStopMinutes === null
                              ? 'none'
                              : [30, 60, 120].includes(nagStopMinutes)
                                ? String(nagStopMinutes)
                                : 'custom'}
                            onValueChange={(nextValue) => {
                              const minutes = nextValue === 'custom'
                                ? customStopMinutes
                                : Number(nextValue);
                              void save({
                                reminderNagStopAt: nextValue === 'none' || !value
                                  ? null
                                  : new Date(Date.parse(value) + minutes * 60_000).toISOString(),
                              });
                            }}
                          >
                            <SelectTrigger
                              variant="inline"
                              aria-label="Stop repeat alerts after"
                              className="ml-auto min-h-8 border-[var(--border)] bg-[var(--surface-0)] px-2"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">Until done</SelectItem>
                              <SelectItem value="30">30 minutes</SelectItem>
                              <SelectItem value="60">1 hour</SelectItem>
                              <SelectItem value="120">2 hours</SelectItem>
                              <SelectItem value="custom">
                                Custom ({customStopMinutes} min)
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {nagStopMinutes !== null && ![30, 60, 120].includes(nagStopMinutes) && (
                          <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                            <span>Minutes</span>
                            <span className="input-glow ml-auto rounded-md">
                              <input
                                key={customStopMinutes}
                                type="number"
                                min={1}
                                max={10_080}
                                defaultValue={customStopMinutes}
                                onBlur={(event) => value && void save({
                                  reminderNagStopAt: new Date(
                                    Date.parse(value)
                                    + Math.min(
                                      10_080,
                                      Math.max(1, Number(event.currentTarget.value) || 1),
                                    ) * 60_000,
                                  ).toISOString(),
                                })}
                                className="min-h-8 w-20 rounded-md border border-[var(--border)] bg-[var(--surface-0)] px-2 text-xs text-[var(--text-secondary)] outline-none"
                              />
                            </span>
                          </label>
                        )}
                        <p className="text-xs leading-4 text-[var(--text-muted)]">
                          Alerts pause during quiet hours and Do Not Disturb.
                        </p>
                      </div>
                    )}
                  </div>
                  <div className="border-t border-[var(--border-subtle)] my-1" />
                  <button
                    onClick={handleClear}
                    disabled={saving}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-red-400 hover:text-red-300 hover:bg-red-900/10 transition-colors"
                  >
                    <X size={14} className="shrink-0" />
                    <span className="flex-1 text-left">Remove reminder</span>
                  </button>
                </>
              )}
              {saveError && (
                <p role="alert" className="border-t border-[var(--border-subtle)] px-3 py-2 text-xs leading-relaxed text-red-400">
                  {saveError}
                </p>
              )}
              {saving && (
                <div className="flex items-center gap-2 border-t border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--text-muted)]">
                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                  Saving reminder…
                </div>
              )}
            </div>
          ) : showCustom ? (
            <div>
              <DayPicker
                mode="single"
                selected={customDate}
                onSelect={(day) => {
                  setCustomDate(day);
                  setSaveError(null);
                }}
                defaultMonth={customDate ?? new Date()}
                disabled={saving ? true : { before: new Date(new Date().setHours(0, 0, 0, 0)) }}
                showOutsideDays
                classNames={calendarClassNames}
              />
              <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-3 py-2">
                <button
                  type="button"
                  onClick={() => setShowCustom(false)}
                  disabled={saving}
                  className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                >
                  ← Back
                </button>
                <div className="flex items-center gap-1.5">
                  <Clock size={12} className="text-[var(--text-muted)]" />
                  <input
                    type="time"
                    value={customTime}
                    onChange={(e) => {
                      setCustomTime(e.target.value);
                      setSaveError(null);
                    }}
                    disabled={saving}
                    aria-label="Reminder time"
                    className="text-xs bg-transparent border border-[var(--border-strong)] rounded px-1.5 py-0.5 text-[var(--text-secondary)] outline-none w-20"
                  />
                </div>
              </div>
              {saveError && (
                <p role="alert" className="border-t border-[var(--border-subtle)] px-3 py-2 text-xs leading-relaxed text-red-400">
                  {saveError}
                </p>
              )}
              <div className="border-t border-[var(--border-subtle)] px-3 py-2">
                <button
                  type="button"
                  onClick={handleCustomSave}
                  disabled={saving}
                  className="w-full rounded-md bg-purple-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-purple-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 disabled:cursor-wait disabled:opacity-60"
                >
                  {saving ? 'Saving reminder…' : 'Set reminder'}
                </button>
              </div>
            </div>
          ) : relativeDraftRule && (
            <div className="p-3">
              <button
                type="button"
                onClick={() => {
                  setRelativeDraftRule(null);
                  setSaveError(null);
                }}
                disabled={saving}
                className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                ← Back
              </button>
              <div className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
                {REMINDER_RELATIVE_RULES[relativeDraftRule].label} due
              </div>
              <div className="mt-1 text-xs text-[var(--text-muted)]">Due {dueDate?.slice(0, 10)}</div>
              <label className="mt-3 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <span title={`Time used for this reminder, in ${timezone}`}>Due time</span>
                <input
                  ref={relativeTimeInputRef}
                  type="time"
                  value={relativeDueTime}
                  onChange={(event) => {
                    setRelativeDueTime(event.target.value);
                    setSaveError(null);
                  }}
                  disabled={saving}
                  aria-label="Task due time for relative reminder"
                  className="ml-auto w-28 rounded border border-[var(--border-strong)] bg-transparent px-1.5 py-1 text-xs text-[var(--text-secondary)] outline-none focus-visible:ring-2 focus-visible:ring-purple-400/60"
                />
              </label>
              <div className="mt-1 text-xs text-[var(--text-muted)]">{timezone}</div>
              {relativePreview?.success && (
                <p className="mt-3 text-xs text-[var(--text-secondary)]" aria-live="polite">
                  Reminder: {formatReminderDisplay(relativePreview.reminderAt)}
                  {new Date(relativePreview.reminderAt) <= new Date() ? ' (past)' : ''}
                  {timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone
                    ? ` (${Intl.DateTimeFormat().resolvedOptions().timeZone})`
                    : ''}
                </p>
              )}
              {saveError && (
                <p role="alert" className="mt-3 text-xs leading-relaxed text-red-400">{saveError}</p>
              )}
              <button
                type="button"
                onClick={() => handleRelative(relativeDraftRule)}
                disabled={saving}
                className="mt-3 w-full rounded-md bg-purple-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-purple-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 disabled:cursor-wait disabled:opacity-60"
              >
                {saving ? 'Saving reminder…' : 'Set reminder'}
              </button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
