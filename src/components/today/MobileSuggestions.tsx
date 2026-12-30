'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle, ArrowUpDown, Calendar, CalendarClock,
  ChevronDown, ChevronRight, ChevronUp,
  Flame, History, Plus, RotateCcw, Sparkles,
  TimerReset,
} from 'lucide-react';
import { ConnectorIcon } from './SortableTaskRow';
import { SuggestedForToday } from './SuggestedForToday';
import { formatDueDate } from '@/lib/utils/date-format';
import { getLocalToday } from '@/lib/utils/client-date';
import { RECENTLY_DUE_SUGGESTION, REPLANNING_SUGGESTION, type SuggestionGroups, type SuggestionTask } from './types';
import { TaskBlockedBadge, TaskStatusIndicator } from '@/components/task-list/TaskStatusIndicator';
import { NEXT_7_DAYS_LABEL } from '@/lib/tasks/due-window';
import { resolveSuggestionGroupColors } from './suggestion-group-colors';
import { AttentionIndicators } from './AttentionIndicators';
import { AttentionControls, AttentionSnoozeControl, selectAttentionTasks, type AttentionFilter, type AttentionSort } from './AttentionControls';
import { Tooltip } from '@/components/ui/Tooltip';

interface MobileSuggestionsProps {
  suggestions: SuggestionGroups;
  onAddToDay: (taskId: string) => void;
  onNotToday?: (taskId: string) => void;
  onCompleteTask: (taskId: string) => void;
  onSelectTask: (taskId: string) => void;
  completingIds: ReadonlySet<string>;
  initialExpanded?: boolean;
}

interface GroupConfig {
  key: keyof SuggestionGroups;
  title: string;
  icon: React.ReactNode;
  color: string;
  sortable?: boolean;
  defaultSortDirection?: 'asc' | 'desc';
  description?: string;
  learnMoreHref?: string;
  attentionLegend?: boolean;
}

const GROUPS: GroupConfig[] = [
  {
    key: 'needsAttention',
    title: REPLANNING_SUGGESTION.title,
    icon: <RotateCcw size={16} />,
    color: 'orange',
    description: REPLANNING_SUGGESTION.description,
    learnMoreHref: REPLANNING_SUGGESTION.insightsHref,
    attentionLegend: true,
  },
  { key: 'planningNext', title: 'Planned for Next', icon: <TimerReset size={16} />, color: 'emerald' },
  { key: 'yesterday', title: "Yesterday's Incomplete", icon: <History size={16} />, color: 'amber' },
  {
    key: 'recentlyDue',
    title: RECENTLY_DUE_SUGGESTION.title,
    icon: <CalendarClock size={16} />,
    color: 'amber',
    sortable: true,
  },
  {
    key: 'overdue',
    title: 'Overdue',
    icon: <AlertCircle size={16} />,
    color: 'red',
    sortable: true,
    defaultSortDirection: 'desc',
  },
  { key: 'dueToday', title: 'Due Today', icon: <CalendarClock size={16} />, color: 'blue' },
  { key: 'dueThisWeek', title: NEXT_7_DAYS_LABEL, icon: <Calendar size={16} />, color: 'cyan', sortable: true },
  { key: 'highPriority', title: 'High Priority', icon: <Flame size={16} />, color: 'orange' },
  { key: 'recentlyAdded', title: 'Recently Added', icon: <Plus size={16} />, color: 'emerald' },
];

const COLOR_STYLES: Record<string, { header: string; border: string; bg: string }> = {
  red: { header: 'text-red-400', border: 'border-red-800/40', bg: 'bg-red-900/20' },
  orange: { header: 'text-orange-400', border: 'border-orange-800/40', bg: 'bg-orange-900/20' },
  amber: { header: 'text-amber-400', border: 'border-amber-800/40', bg: 'bg-amber-900/20' },
  blue: { header: 'text-blue-400', border: 'border-blue-800/40', bg: 'bg-blue-900/20' },
  cyan: { header: 'text-cyan-400', border: 'border-cyan-800/40', bg: 'bg-cyan-900/20' },
  purple: { header: 'text-purple-400', border: 'border-purple-800/40', bg: 'bg-purple-900/20' },
  emerald: { header: 'text-emerald-400', border: 'border-emerald-800/40', bg: 'bg-emerald-900/20' },
  rose: { header: 'text-rose-400', border: 'border-rose-800/40', bg: 'bg-rose-900/20' },
  neutral: { header: 'text-[var(--text-secondary)]', border: 'border-[var(--border)]', bg: 'bg-[var(--surface-2)]' },
};

const PAGE_SIZE = 5;

/**
 * Accordion-style suggestions for mobile Today view.
 * Each group expands/collapses independently with pagination and optional sort.
 * Only one group is open at a time; expanding a group snaps it into view.
 */
export function MobileSuggestions({
  suggestions,
  onAddToDay,
  onNotToday,
  onCompleteTask,
  onSelectTask,
  completingIds,
  initialExpanded = false,
}: MobileSuggestionsProps) {
  const [sectionExpanded, setSectionExpanded] = useState(initialExpanded);
  const [expandedGroup, setExpandedGroup] = useState<keyof SuggestionGroups | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const totalSuggestions = GROUPS.reduce((sum, group) => sum + (
    group.key === 'needsAttention'
      ? suggestions[group.key].filter(task => !task.attentionSnooze).length
      : suggestions[group.key].length
  ), 0);
  const hasGroups = GROUPS.some(group => suggestions[group.key].length > 0);
  const hasSuggestedTasks = suggestions.aiRecommended.length > 0;
  const groupColors = resolveSuggestionGroupColors(GROUPS, suggestions);

  const handleGroupToggle = useCallback((key: keyof SuggestionGroups) => {
    setExpandedGroup((prev) => (prev === key ? null : key));
  }, []);

  if (!hasGroups && !hasSuggestedTasks) return null;

  return (
    <div className="md:hidden mt-4">
      <SuggestedForToday
        tasks={suggestions.aiRecommended}
        onAdd={onAddToDay}
        onNotToday={onNotToday}
        onComplete={(task) => onCompleteTask(task.id)}
        onSelect={onSelectTask}
        completingIds={completingIds}
        className="mx-4 mb-4"
      />

      {hasGroups && (
        <div className="border-t border-[var(--border)]">
          <button
            onClick={() => setSectionExpanded(!sectionExpanded)}
            className="w-full flex items-center justify-between px-4 py-3 active:bg-[var(--surface-0)] transition-colors"
            aria-expanded={sectionExpanded}
            aria-label={`Suggestions (${totalSuggestions} available)`}
          >
            <span className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
              <Sparkles size={14} className="text-purple-400" />
              Suggestions
              <span className="text-xs text-[var(--text-muted)] bg-[var(--surface-2)] px-1.5 py-0.5 rounded-full">
                {totalSuggestions}
              </span>
            </span>
            {sectionExpanded ? <ChevronUp size={16} className="text-[var(--text-muted)]" /> : <ChevronDown size={16} className="text-[var(--text-muted)]" />}
          </button>

          <AnimatePresence>
            {sectionExpanded && (
              <motion.div
                initial={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
                animate={prefersReducedMotion ? undefined : { height: 'auto', opacity: 1 }}
                exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
                transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2 }}
                className="overflow-hidden"
              >
                <div className="px-4 pb-4 space-y-2">
                  {GROUPS.map(({
                    key,
                    title,
                    icon,
                    color,
                    sortable,
                    defaultSortDirection,
                    description,
                    learnMoreHref,
                    attentionLegend,
                  }) => {
                    const tasks = suggestions[key] ?? [];
                    if (tasks.length === 0) return null;
                    return (
                      <MobileSuggestionAccordion
                        key={key}
                        groupKey={key}
                        title={title}
                        icon={icon}
                        color={groupColors[key] ?? color}
                        tasks={tasks}
                        sortable={sortable}
                        defaultSortDirection={defaultSortDirection}
                        description={description}
                        learnMoreHref={learnMoreHref}
                        attentionLegend={attentionLegend}
                        expanded={expandedGroup === key}
                        onToggle={handleGroupToggle}
                        onAdd={onAddToDay}
                        onSelect={onSelectTask}
                      />
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

function MobileSuggestionAccordion({
  groupKey,
  title,
  icon,
  color,
  tasks,
  sortable,
  defaultSortDirection = 'asc',
  description,
  learnMoreHref,
  attentionLegend,
  expanded,
  onToggle,
  onAdd,
  onSelect,
}: {
  groupKey: keyof SuggestionGroups;
  title: string;
  icon: React.ReactNode;
  color: string;
  tasks: SuggestionTask[];
  sortable?: boolean;
  defaultSortDirection?: 'asc' | 'desc';
  description?: string;
  learnMoreHref?: string;
  attentionLegend?: boolean;
  expanded: boolean;
  onToggle: (key: keyof SuggestionGroups) => void;
  onAdd: (taskId: string) => void;
  onSelect: (taskId: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(defaultSortDirection);
  const [attentionFilter, setAttentionFilter] = useState<AttentionFilter>('all');
  const [attentionSort, setAttentionSort] = useState<AttentionSort>('signals');
  const styles = COLOR_STYLES[color] || COLOR_STYLES.blue;

  const sortedTasks = useMemo(() => {
    if (attentionLegend) return selectAttentionTasks(tasks, attentionFilter, attentionSort);
    if (!sortable) return tasks;
    return [...tasks].sort((a, b) => {
      if (!a.dueDate && !b.dueDate) return 0;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      const cmp = a.dueDate.localeCompare(b.dueDate);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [tasks, sortable, sortDir, attentionLegend, attentionFilter, attentionSort]);

  const totalPages = Math.ceil(sortedTasks.length / PAGE_SIZE);
  const displayedCount = attentionLegend ? tasks.filter(task => !task.attentionSnooze).length : tasks.length;
  const clampedPage = Math.min(pageIndex, Math.max(0, totalPages - 1));
  const visibleTasks = sortedTasks.slice(clampedPage * PAGE_SIZE, (clampedPage + 1) * PAGE_SIZE);

  useEffect(() => {
    if (totalPages > 0 && pageIndex >= totalPages) {
      setPageIndex(totalPages - 1);
    }
  }, [pageIndex, totalPages]);

  const handleToggle = useCallback(() => {
    onToggle(groupKey);
    // Snap into view after expansion animation settles
    if (!expanded) {
      setTimeout(() => {
        containerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 250);
    }
  }, [expanded, groupKey, onToggle]);

  const handlePageChange = useCallback((dir: 'prev' | 'next') => {
    setPageIndex((prev) => dir === 'prev' ? Math.max(0, prev - 1) : Math.min(totalPages - 1, prev + 1));
  }, [totalPages]);

  return (
    <div ref={containerRef} className={`rounded-lg border ${styles.border} overflow-hidden`}>
      {/* Group header — always visible */}
      <button
        onClick={handleToggle}
        className={`w-full flex items-center gap-3 px-4 py-3 min-h-[48px] ${styles.bg} active:brightness-110 transition-[filter]`}
        aria-expanded={expanded}
        aria-label={`${title} (${displayedCount})`}
      >
        <span className={styles.header}>{icon}</span>
        <span className={`text-sm font-semibold ${styles.header} flex-1 text-left uppercase`}>{title}</span>
        <span className={`text-sm font-mono ${styles.header}`}>{displayedCount}</span>
        <motion.span
          animate={{ rotate: expanded ? 90 : 0 }}
          transition={{ duration: 0.15 }}
          className={styles.header}
        >
          <ChevronRight size={14} />
        </motion.span>
      </button>

      {/* Expanded content with tasks + pagination */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.25, 0.1, 0.25, 1] }}
            className="overflow-hidden"
          >
            {attentionLegend && (
              <AttentionControls
                tasks={tasks}
                filter={attentionFilter}
                onFilterChange={value => { setAttentionFilter(value); setPageIndex(0); }}
                onSortChange={value => { setAttentionSort(value); setPageIndex(0); }}
                insightsHref={learnMoreHref}
              />
            )}
            {description && !attentionLegend && (
              <div className="border-b border-[var(--border-subtle)] px-4 py-3 text-xs leading-relaxed text-[var(--text-muted)]">
                {description}
                {learnMoreHref && (
                  <a className="ml-2 inline-block font-medium text-[var(--accent-400)] underline-offset-2 active:underline" href={learnMoreHref} aria-label="View planning friction insights">
                    Insights
                  </a>
                )}
              </div>
            )}
            {/* Sort control */}
            {sortable && (
              <div className="px-4 py-2 border-b border-[var(--border-subtle)] flex items-center">
                <button
                  onClick={() => {
                    setSortDir((dir) => dir === 'asc' ? 'desc' : 'asc');
                    setPageIndex(0);
                  }}
                  className="text-xs text-[var(--text-muted)] active:text-[var(--text-secondary)] flex items-center gap-1.5 min-h-[36px] transition-colors"
                >
                  <ArrowUpDown size={12} />
                  Due date: {sortDir === 'asc' ? 'oldest first' : 'newest first'}
                </button>
              </div>
            )}

            {/* Task list */}
            <div className="divide-y divide-[var(--border-subtle)]">
              {visibleTasks.map((task) => (
                <div key={task.id} className="flex items-center min-h-[52px]">
                  <Tooltip content={task.title} placement="left" className="[overflow-wrap:anywhere]">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
                      onClick={() => onSelect(task.id)}
                    >
                      <TaskStatusIndicator status={task.status} microStatus={task.microStatus} />
                      <ConnectorIcon type={task.connectorType} size={14} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-[var(--text-primary)] truncate">{task.title}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                          {task.dueDate && (
                            <span className={`whitespace-nowrap text-xs ${task.dueDate < getLocalToday() ? 'text-red-400' : 'text-[var(--text-muted)]'}`}>
                              {formatDueDate(task.dueDate)}
                            </span>
                          )}
                          <TaskBlockedBadge status={task.status} microStatus={task.microStatus} />
                          {task.attentionIndicators && <AttentionIndicators indicators={task.attentionIndicators} />}
                        </span>
                        {!task.attentionReasons && (task.pushCount ?? 0) >= 2 && (
                          <span className="mt-0.5 block text-xs text-amber-400">
                            Rescheduled {task.pushCount ?? 0} times
                          </span>
                        )}
                      </span>
                    </button>
                  </Tooltip>
                  {attentionLegend && <AttentionSnoozeControl task={task} />}
                  <button
                    type="button"
                    onClick={() => onAdd(task.id)}
                    className="mr-4 flex-shrink-0 px-3 py-2 text-xs font-medium text-[var(--accent-400)] bg-[var(--accent-500)]/10 rounded-md active:bg-[var(--accent-500)]/20 transition-colors min-h-[44px] flex items-center"
                    aria-label={`Add "${task.title}" to My Day`}
                  >
                    Add
                  </button>
                </div>
              ))}
              {sortedTasks.length === 0 && <p className="px-4 py-4 text-sm text-[var(--text-secondary)]">No matching suggestions.</p>}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="px-4 py-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between">
                <button
                  onClick={() => handlePageChange('prev')}
                  disabled={clampedPage === 0}
                  className="text-xs text-[var(--text-muted)] active:text-[var(--text-secondary)] py-2 px-3 rounded-md active:bg-white/5 transition-colors disabled:opacity-30 disabled:pointer-events-none min-h-[40px] flex items-center gap-1"
                >
                  <ChevronDown size={12} className="rotate-90" />
                  Prev
                </button>
                <span className="text-xs text-[var(--text-muted)]">{clampedPage + 1} / {totalPages}</span>
                <button
                  onClick={() => handlePageChange('next')}
                  disabled={clampedPage >= totalPages - 1}
                  className="text-xs text-[var(--text-muted)] active:text-[var(--text-secondary)] py-2 px-3 rounded-md active:bg-white/5 transition-colors disabled:opacity-30 disabled:pointer-events-none min-h-[40px] flex items-center gap-1"
                >
                  Next
                  <ChevronDown size={12} className="-rotate-90" />
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
