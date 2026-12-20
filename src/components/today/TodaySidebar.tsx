'use client';

import { AlertCircle, Calendar, CalendarClock, Clock, Flame, History, PanelRightClose, Plus, RotateCcw, Sparkles, Target, TimerReset } from 'lucide-react';
import { SuggestionGroup } from './SuggestionGroup';
import { SuggestedForToday } from './SuggestedForToday';
import { Button } from '@/components/ui/button';
import type { HubProject, TaskContextMenuActions } from '@/components/task-list/TaskContextMenu';
import type { ListGroup } from '@/types/dashboard';
import { RECENTLY_DUE_SUGGESTION, REPLANNING_SUGGESTION, type SourceList, type SuggestionGroups, type SuggestionTask } from './types';
import { NEXT_7_DAYS_LABEL } from '@/lib/tasks/due-window';
import { cn } from '@/lib/utils';
import { resolveSuggestionGroupColors } from './suggestion-group-colors';

const GROUPS = [
  { key: 'planningSignals', title: REPLANNING_SUGGESTION.title, icon: <RotateCcw size={12} />, color: 'rose', description: REPLANNING_SUGGESTION.description, learnMoreHref: REPLANNING_SUGGESTION.insightsHref },
  { key: 'planningNext', title: 'Planned for Next', icon: <TimerReset size={12} />, color: 'emerald' },
  { key: 'yesterday', title: "Yesterday's Incomplete", icon: <History size={12} />, color: 'amber' },
  { key: 'recentlyDue', title: RECENTLY_DUE_SUGGESTION.title, icon: <CalendarClock size={12} />, color: 'amber', description: RECENTLY_DUE_SUGGESTION.description, sortable: true },
  { key: 'overdue', title: 'Overdue', icon: <AlertCircle size={12} />, color: 'red', sortable: true, defaultSortDirection: 'desc' },
  { key: 'dueToday', title: 'Due Today', icon: <CalendarClock size={12} />, color: 'blue' },
  { key: 'dueThisWeek', title: NEXT_7_DAYS_LABEL, icon: <Calendar size={12} />, color: 'cyan', sortable: true },
  { key: 'highPriority', title: 'High Priority', icon: <Flame size={12} />, color: 'orange' },
  { key: 'recentlyAdded', title: 'Recently Added', icon: <Plus size={12} />, color: 'emerald' },
  { key: 'carriedForward', title: 'Carried Forward', icon: <RotateCcw size={12} />, color: 'rose' },
  { key: 'repeatedlyRescheduled', title: 'Repeatedly Rescheduled', icon: <CalendarClock size={12} />, color: 'amber' },
] satisfies Array<{
  key: keyof SuggestionGroups;
  title: string;
  icon: React.ReactNode;
  color: string;
  description?: string;
  learnMoreHref?: string;
  sortable?: boolean;
  defaultSortDirection?: 'asc' | 'desc';
}>;

interface TodaySidebarProps {
  suggestions: SuggestionGroups;
  whatsNextLoading: boolean;
  onAddToDay: (taskId: string) => void;
  onNotToday: (taskId: string) => void;
  onCompleteTask: (task: SuggestionTask) => void;
  onSelectTask: (taskId: string) => void;
  completingIds: ReadonlySet<string>;
  getContextMenuActions: (task: SuggestionTask) => TaskContextMenuActions;
  sourceLists: SourceList[];
  listGroups: ListGroup[];
  projects: HubProject[];
  onGetWhatsNext: () => void;
  onCollapse?: () => void;
  className?: string;
}

export function TodaySidebar({
  suggestions,
  whatsNextLoading,
  onAddToDay,
  onNotToday,
  onCompleteTask,
  onSelectTask,
  completingIds,
  getContextMenuActions,
  sourceLists,
  listGroups,
  projects,
  onGetWhatsNext,
  onCollapse,
  className,
}: TodaySidebarProps) {
  const groupColors = resolveSuggestionGroupColors(GROUPS, suggestions);
  const interactionProps = {
    onAdd: onAddToDay,
    onComplete: onCompleteTask,
    onSelect: onSelectTask,
    completingIds,
    getContextMenuActions,
    sourceLists,
    listGroups,
    projects,
  };

  return (
    <aside
      className={cn(
        'flex h-full min-h-0 w-80 flex-shrink-0 flex-col overflow-hidden border-l border-[var(--border)] bg-[var(--surface-1)]',
        className,
      )}
      aria-label="Plan and focus suggestions"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] p-4">
        <h3 className="font-semibold text-[var(--text-primary)] text-sm">Plan & Focus</h3>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            className="rounded p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            aria-label="Collapse Suggested"
            title="Collapse Suggested"
          >
            <PanelRightClose size={14} />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-2)] p-3">
          <h4 className="mb-2 flex items-center gap-1 text-xs font-semibold uppercase text-[var(--accent-400)]"><Target size={11} /> Do Next</h4>
          <p className="text-xs text-[var(--text-tertiary)] mb-2">Get AI-powered focus recommendation</p>
          <Button size="sm" onClick={onGetWhatsNext} disabled={whatsNextLoading} className="w-full">
            {whatsNextLoading ? 'Thinking...' : 'Suggest Next Task'}
          </Button>
        </div>

        <SuggestedForToday
          tasks={suggestions.aiRecommended}
          onAdd={onAddToDay}
          onNotToday={onNotToday}
          onComplete={onCompleteTask}
          onSelect={onSelectTask}
          completingIds={completingIds}
          getContextMenuActions={getContextMenuActions}
          sourceLists={sourceLists}
          listGroups={listGroups}
          projects={projects}
        />

        <div className="space-y-1">
          <h4 className="text-xs font-semibold text-[var(--text-tertiary)] uppercase mb-2 flex items-center gap-1"><Sparkles size={11} /> Suggestions</h4>
          {GROUPS.map(({ key, ...group }) => (
            <SuggestionGroup
              key={key}
              {...group}
              tasks={suggestions[key]}
              color={groupColors[key] ?? group.color}
              {...interactionProps}
            />
          ))}
          {Object.values(suggestions).every((group) => group.length === 0) && (
            <div className="border border-[var(--border)] rounded-md p-3 text-center">
              <p className="text-xs text-[var(--text-muted)]">You&apos;re all caught up   nice work! ??</p>
            </div>
          )}
        </div>

        <div className="p-3 bg-blue-900/30 rounded-lg border border-blue-800/30">
          <p className="text-xs text-blue-300">
            <strong>Tips:</strong> Click <Target size={9} className="inline" /> to enter focus mode. Click <Clock size={9} className="inline" /> to time-block a task. Use the Timeline view to see your day at a glance.
          </p>
        </div>
      </div>
    </aside>
  );
}
