'use client';

import { useId, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { CalendarX2, CircleHelp, Plus, Sparkles } from 'lucide-react';
import {
  TaskContextMenu,
  type HubProject,
  type TaskContextMenuActions,
} from '@/components/task-list/TaskContextMenu';
import { ConnectorIcon } from './SortableTaskRow';
import { getTaskBlockerLabel, TaskStatusIndicator } from '@/components/task-list/TaskStatusIndicator';
import { CompletionBurst } from '@/components/ui/CompletionBurst';
import { Tooltip } from '@/components/ui/Tooltip';
import { formatDueDate } from '@/lib/utils/date-format';
import { getLocalToday } from '@/lib/utils/client-date';
import { cn } from '@/lib/utils';
import { extractRecurrenceFromMetadata } from '@/lib/utils/recurrence';
import { canEditTaskField, taskFieldBlockedReason } from '@/lib/tasks/client-edit-policy';
import { PLANNING_HORIZON_LABELS } from '@/lib/tasks/planning-horizon';
import type { ListGroup } from '@/types/dashboard';
import type { SourceList, SuggestionTask } from './types';

const DISPLAY_LIMIT = 5;

function suggestionReason(task: SuggestionTask): string {
  const today = getLocalToday();
  const date = task.dueDate?.split('T')[0];
  const reasons: string[] = [];
  if (task.priority === 'critical') reasons.push('Critical priority');
  else if (task.priority === 'high') reasons.push('High priority');
  if (date && date < today) {
    const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
    reasons.push(Number.isFinite(days) ? `${days} ${days === 1 ? 'day' : 'days'} overdue` : `Overdue · ${formatDueDate(task.dueDate)}`);
  }
  else if (date === today) reasons.push('Due today');
  else if (date) reasons.push(`Due ${formatDueDate(task.dueDate)}`);
  if (task.planningHorizon === 'next' || task.planningHorizon === 'soon') {
    reasons.push(`Planned for ${PLANNING_HORIZON_LABELS[task.planningHorizon]}`);
  }
  if ((task.pushCount ?? 0) >= 2) reasons.push(`Rescheduled ${task.pushCount} times`);
  return reasons.join(' · ') || 'Strong fit for today';
}

export function SuggestedForToday({
  tasks,
  onAdd,
  onNotToday,
  onComplete,
  onSelect,
  completingIds,
  getContextMenuActions,
  sourceLists = [],
  listGroups = [],
  projects = [],
  className,
}: {
  tasks: SuggestionTask[];
  onAdd: (taskId: string) => void;
  onNotToday?: (taskId: string) => void;
  onComplete: (task: SuggestionTask) => void;
  onSelect: (taskId: string) => void;
  completingIds: ReadonlySet<string>;
  getContextMenuActions?: (task: SuggestionTask) => TaskContextMenuActions;
  sourceLists?: SourceList[];
  listGroups?: ListGroup[];
  projects?: HubProject[];
  className?: string;
}) {
  const headingId = useId();
  const [visibleCount, setVisibleCount] = useState(DISPLAY_LIMIT);
  const visibleTasks = tasks.slice(0, visibleCount);
  if (visibleTasks.length === 0) return null;

  return (
    <section
      className={cn(
        'overflow-hidden rounded-[var(--radius-lg)] border border-purple-800/40 bg-purple-950/20',
        className,
      )}
      aria-labelledby={headingId}
    >
      <div className="border-b border-purple-800/25 px-3 py-2.5">
        <h4
          id={headingId}
          className="flex items-center gap-1.5 text-xs font-semibold text-purple-300"
        >
          <Sparkles size={12} aria-hidden="true" />
          Suggested for Today
        </h4>
      </div>
      <div className="divide-y divide-purple-800/20">
        {visibleTasks.map((task) => (
          <SuggestedTaskRow
            key={task.id}
            task={task}
            onAdd={onAdd}
            onNotToday={onNotToday}
            onComplete={onComplete}
            onSelect={onSelect}
            isCompleting={completingIds.has(task.id)}
            contextMenuActions={getContextMenuActions?.(task)}
            sourceLists={sourceLists}
            listGroups={listGroups}
            projects={projects}
          />
        ))}
      </div>
      {tasks.length > DISPLAY_LIMIT && (
        <div className="flex items-center gap-4 border-t border-purple-800/25 px-3 py-2">
          {visibleCount < tasks.length && (
            <button
              type="button"
              onClick={() => setVisibleCount((count) => count + DISPLAY_LIMIT)}
              className="rounded text-xs font-medium text-purple-200 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
            >
              Show more
            </button>
          )}
          {visibleCount > DISPLAY_LIMIT && (
            <button
              type="button"
              onClick={() => setVisibleCount(DISPLAY_LIMIT)}
              className="rounded text-xs font-medium text-purple-200 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
            >
              Show less
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function SuggestedTaskRow({
  task,
  onAdd,
  onNotToday,
  onComplete,
  onSelect,
  isCompleting,
  contextMenuActions,
  sourceLists,
  listGroups,
  projects,
}: {
  task: SuggestionTask;
  onAdd: (taskId: string) => void;
  onNotToday?: (taskId: string) => void;
  onComplete: (task: SuggestionTask) => void;
  onSelect: (taskId: string) => void;
  isCompleting: boolean;
  contextMenuActions?: TaskContextMenuActions;
  sourceLists: SourceList[];
  listGroups: ListGroup[];
  projects: HubProject[];
}) {
  const [reasonOpen, setReasonOpen] = useState(false);
  const canComplete = canEditTaskField(task.editPolicy, 'status');
  const completionBlockedReason = taskFieldBlockedReason(task.editPolicy, 'status');
  const blockerLabel = getTaskBlockerLabel(task.status, task.microStatus);
  const reason = suggestionReason(task);
  const row = (
    <div className="flex min-h-10 items-center gap-1 px-1">
      <CompletionBurst celebrating={isCompleting}>
        <Tooltip content={canComplete ? 'Mark complete' : completionBlockedReason}>
          <button
            type="button"
            onClick={() => onComplete(task)}
            disabled={isCompleting || !canComplete}
            aria-label={canComplete ? `Mark "${task.title}" complete` : completionBlockedReason}
            className="group/status flex h-5 w-5 shrink-0 items-center justify-center disabled:cursor-not-allowed"
          >
            <TaskStatusIndicator
              status={task.status}
              microStatus={task.microStatus}
              isCompleting={isCompleting}
              size="sm"
            />
          </button>
        </Tooltip>
      </CompletionBurst>
      <Tooltip content={task.title} placement="left" className="[overflow-wrap:anywhere]">
        <button
          type="button"
          onClick={() => onSelect(task.id)}
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md py-1 text-left transition-colors hover:bg-purple-400/10 hover:text-purple-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
        >
          <ConnectorIcon type={task.connectorType} size={12} />
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--text-primary)]">
            {task.title}
            {blockerLabel && <span className="sr-only">, {blockerLabel}</span>}
          </span>
        </button>
      </Tooltip>
      <div className="flex shrink-0 items-center gap-0.5">
        <Popover.Root open={reasonOpen} onOpenChange={setReasonOpen}>
          <Tooltip content={reason} placement="left" disabled={reasonOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                aria-label={`Why "${task.title}" is suggested`}
                className="flex h-8 w-7 items-center justify-center rounded-md text-purple-200/70 transition-colors hover:bg-purple-400/10 hover:text-purple-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
              >
                <CircleHelp size={14} aria-hidden="true" />
              </button>
            </Popover.Trigger>
          </Tooltip>
          <Popover.Portal>
            <Popover.Content
              side="left"
              sideOffset={6}
              className="z-[9999] max-w-60 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-3)] px-2.5 py-1.5 text-xs leading-snug text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
              aria-label={`Why "${task.title}" is suggested`}
            >
              {reason}
              <Popover.Arrow className="fill-[var(--surface-3)]" />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        {onNotToday && (
          <Tooltip content="Not today">
            <button
              type="button"
              onClick={() => onNotToday(task.id)}
              className="flex h-8 w-7 items-center justify-center rounded-md text-purple-200/70 transition-colors hover:bg-purple-400/10 hover:text-purple-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
              aria-label={`Hide "${task.title}" from today's suggestions`}
            >
              <CalendarX2 size={13} aria-hidden="true" />
            </button>
          </Tooltip>
        )}
        <Tooltip content="Add to My Day">
          <button
            type="button"
            onClick={() => onAdd(task.id)}
            className="flex h-8 w-7 items-center justify-center rounded-md border border-purple-700/40 text-purple-300 transition-colors hover:border-purple-500/60 hover:bg-purple-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
            aria-label={`Add "${task.title}" to My Day`}
          >
            <Plus size={13} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </div>
  );

  if (!contextMenuActions) return row;

  return (
    <TaskContextMenu
      task={{
        id: task.id,
        title: task.title,
        status: task.status,
        priority: task.priority,
        connectorType: task.connectorType,
        connectorInstanceId: task.connectorInstanceId,
        sourceId: task.sourceId,
        dueDate: task.dueDate,
        recurrence: extractRecurrenceFromMetadata(task.metadata),
        localDisposition: task.localDisposition,
        taskSourceModel: task.taskSourceModel,
        editPolicy: task.editPolicy,
      }}
      actions={contextMenuActions}
      sourceLists={sourceLists}
      listGroups={listGroups}
      projects={projects}
    >
      {row}
    </TaskContextMenu>
  );
}
