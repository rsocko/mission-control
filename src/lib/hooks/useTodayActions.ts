'use client';

import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { toast } from '@/lib/toast';
import { useTaskCompletion } from '@/lib/hooks/useTaskCompletion';
import { pushUndoWithToast } from '@/lib/stores/undoStore';
import { getLocalToday as getClientToday, getLocalTomorrow as getClientTomorrow } from '@/lib/utils/client-date';
import { NAVIGATION_COUNTS_REFRESH_EVENT } from '@/lib/navigation/badges';
import { notifyTaskChanged } from '@/lib/task-change-events';
import {
  EMPTY_SUGGESTION_GROUPS,
  type CalendarEvent,
  type ConfirmDialogState,
  type DayPlan,
  type EnergyLevel,
  type MyDayItem,
  type SaveTemplateTask,
  type ScheduledTask,
  type SourceList,
  type SuggestionGroups,
  type SuggestionTask,
} from '@/components/today/types';
import type { LocalDisposition, TaskEditPolicy, TaskField } from '@/types';
import { createOptimisticMyDayItem } from '@/lib/utils/my-day-view';
import {
  canEditTaskField,
  canRemoveTask,
  canSetTaskLocalDisposition,
  taskDispositionBlockedReason,
  taskFieldBlockedReason,
  taskRemovalConfirmation,
  taskRemovalRequiresConfirmation,
} from '@/lib/tasks/client-edit-policy';
import {
  canUndoTaskRemoval,
  removeTask as removeTaskRequest,
  taskRemovalResultLabel,
  undoTaskRemoval,
} from '@/lib/tasks/task-removal';

interface UseTodayActionsParams {
  items: MyDayItem[];
  setItems: Dispatch<SetStateAction<MyDayItem[]>>;
  suggestions?: SuggestionGroups;
  setSuggestions?: Dispatch<SetStateAction<SuggestionGroups>>;
  scheduled: ScheduledTask[];
  calendarEvents: CalendarEvent[];
  sourceLists: SourceList[];
  energyLevel: EnergyLevel | null;
  setEnergyLevel: Dispatch<SetStateAction<EnergyLevel | null>>;
  todayISO: string;
  fetchData: (options?: { skipSync?: boolean }) => Promise<void>;
  trackPendingAdd?: (taskId: string) => () => void;
}

/**
 * Removes a task from every suggestion group. Used to optimistically keep the
 * "My Day" suggestion panel in sync when a suggested task is completed or
 * deleted from the task detail panel without first being added to My Day
 * (i.e. it only ever existed in `suggestions`, never in `items`).
 */
function removeTaskFromSuggestions(suggestions: SuggestionGroups, taskId: string): SuggestionGroups {
  const next = { ...suggestions };
  for (const key of Object.keys(next) as (keyof SuggestionGroups)[]) {
    next[key] = next[key].filter((task) => task.id !== taskId);
  }
  return next;
}

function findSuggestedTask(suggestions: SuggestionGroups, taskId: string): SuggestionTask | undefined {
  return Object.values(suggestions).flat().find((task) => task.id === taskId);
}

function restoreTaskToSuggestions(
  current: SuggestionGroups,
  previous: SuggestionGroups,
  taskId: string,
): SuggestionGroups {
  const next = { ...current };
  for (const key of Object.keys(next) as (keyof SuggestionGroups)[]) {
    const previousTask = previous[key].find((task) => task.id === taskId);
    if (previousTask && !next[key].some((task) => task.id === taskId)) {
      next[key] = [...next[key], previousTask];
    }
  }
  return next;
}

type VisibleTaskUpdate = Partial<Pick<SuggestionTask, 'dueDate' | 'priority' | 'status'>>;

function updateVisibleSuggestion(
  task: SuggestionTask,
  taskId: string,
  updates: VisibleTaskUpdate,
  expected?: VisibleTaskUpdate,
): SuggestionTask {
  if (task.id !== taskId) return task;
  if (
    expected
    && (
      (expected.dueDate !== undefined && task.dueDate !== expected.dueDate)
      || (expected.priority !== undefined && task.priority !== expected.priority)
      || (expected.status !== undefined && task.status !== expected.status)
    )
  ) {
    return task;
  }
  return { ...task, ...updates };
}

const DEFAULT_CONFIRM_DIALOG: ConfirmDialogState = {
  open: false,
  title: '',
  message: '',
  confirmLabel: '',
  variant: 'danger',
  onConfirm: () => {},
};

export function useTodayActions({
  items,
  setItems,
  suggestions = EMPTY_SUGGESTION_GROUPS,
  setSuggestions = () => {},
  scheduled,
  calendarEvents,
  sourceLists,
  energyLevel,
  setEnergyLevel,
  todayISO,
  fetchData,
  trackPendingAdd,
}: UseTodayActionsParams) {
  const { completingIds, runTaskCompletion } = useTaskCompletion();
  const [focusTask, setFocusTask] = useState<MyDayItem | null>(null);
  const [showTimer, setShowTimer] = useState(false);
  const [showScheduleModal, setShowScheduleModal] = useState<string | null>(null);
  const [scheduleTime, setScheduleTime] = useState('09:00');
  const [scheduleDuration, setScheduleDuration] = useState(30);
  const [whatsNextResult, setWhatsNextResult] = useState<string | null>(null);
  const [whatsNextLoading, setWhatsNextLoading] = useState(false);
  const [dayPlan, setDayPlan] = useState<DayPlan | null>(null);
  const [planningDay, setPlanningDay] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>(DEFAULT_CONFIRM_DIALOG);
  const [saveTemplateTask, setSaveTemplateTask] = useState<SaveTemplateTask | null>(null);
  const visibleTaskMutationVersionsRef = useRef<Record<string, number>>({});
  const beginVisibleTaskMutation = (taskId: string, field: keyof VisibleTaskUpdate) => {
    const key = `${taskId}:${field}`;
    const version = (visibleTaskMutationVersionsRef.current[key] ?? 0) + 1;
    visibleTaskMutationVersionsRef.current[key] = version;
    return { key, version };
  };
  const updateVisibleTask = (
    taskId: string,
    updates: VisibleTaskUpdate,
    expected?: VisibleTaskUpdate,
  ) => {
    setItems((current) => current.map((item) => {
      if (item.taskId !== taskId) return item;
      if (
        expected
        && (
          (expected.dueDate !== undefined && item.dueDate !== expected.dueDate)
          || (expected.priority !== undefined && item.priority !== expected.priority)
          || (expected.status !== undefined && item.status !== expected.status)
        )
      ) {
        return item;
      }
      return { ...item, ...updates };
    }));
    setSuggestions((current) => {
      const next = { ...current };
      for (const key of Object.keys(next) as (keyof SuggestionGroups)[]) {
        next[key] = next[key].map((task) => (
          updateVisibleSuggestion(task, taskId, updates, expected)
        ));
      }
      return next;
    });
  };
  const taskPolicy = (taskId: string, context?: { editPolicy?: TaskEditPolicy }) => (
    items.find((item) => item.taskId === taskId)?.editPolicy ?? context?.editPolicy
  );
  const ensureFieldEditable = (
    taskId: string,
    field: TaskField,
    context?: { editPolicy?: TaskEditPolicy },
  ) => {
    const policy = taskPolicy(taskId, context);
    if (canEditTaskField(policy, field)) return true;
    toast.error(taskFieldBlockedReason(policy, field));
    return false;
  };

  async function addToDay(taskId: string) {
    const previousSuggestions = suggestions;
    const suggestedTask = findSuggestedTask(suggestions, taskId);
    const optimisticItem = suggestedTask
      ? createOptimisticMyDayItem({
          taskId,
          title: suggestedTask.title,
          status: suggestedTask.status,
          priority: suggestedTask.priority,
          dueDate: suggestedTask.dueDate,
          connectorType: suggestedTask.connectorType,
          connectorInstanceId: suggestedTask.connectorInstanceId,
          sourceId: suggestedTask.sourceId,
          sourceListName: suggestedTask.sourceListName,
          localDisposition: suggestedTask.localDisposition,
          taskSourceModel: suggestedTask.taskSourceModel,
          editPolicy: suggestedTask.editPolicy,
        }, items.length + 1)
      : null;

    const settlePendingAdd = trackPendingAdd?.(taskId);
    if (optimisticItem) {
      setItems((current) => current.some((item) => item.taskId === taskId)
        ? current
        : [...current, optimisticItem]);
      setSuggestions((current) => removeTaskFromSuggestions(current, taskId));
    }

    try {
      const res = await fetch('/api/my-day', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, date: todayISO }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add task to My Day');
      window.dispatchEvent(new Event(NAVIGATION_COUNTS_REFRESH_EVENT));
      notifyTaskChanged(taskId);
      if (data.writeBack?.attempted && !data.writeBack?.success) {
        toast.warning('Added to My Day locally, but failed to sync to Microsoft To Do');
      }
      // Release just before fetchData, which cancels any older in-flight response.
      settlePendingAdd?.();
      void fetchData({ skipSync: true });
    } catch (error) {
      settlePendingAdd?.();
      if (optimisticItem) {
        setItems((current) => current.filter((item) => item.id !== optimisticItem.id));
        setSuggestions((current) => restoreTaskToSuggestions(
          current,
          previousSuggestions,
          taskId,
        ));
      }
      toast.error(error instanceof Error ? error.message : 'Failed to add task to My Day');
    }
  }

  async function skipSuggestionForToday(taskId: string) {
    const previousTask = suggestions.aiRecommended.find((task) => task.id === taskId);
    if (!previousTask) return;
    const previousIndex = suggestions.aiRecommended.findIndex((task) => task.id === taskId);

    setSuggestions((current) => ({
      ...current,
      aiRecommended: current.aiRecommended.filter((task) => task.id !== taskId),
    }));

    try {
      const response = await fetch('/api/my-day/suggestions/not-today', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, date: todayISO }),
      });
      if (!response.ok) throw new Error('Failed to hide suggestion');

      pushUndoWithToast('Hidden from today\'s suggestions', async () => {
        const params = new URLSearchParams({ taskId, date: todayISO });
        const undoResponse = await fetch(
          `/api/my-day/suggestions/not-today?${params.toString()}`,
          { method: 'DELETE' },
        );
        if (!undoResponse.ok) throw new Error('Failed to restore suggestion');
        await fetchData({ skipSync: true });
      });
    } catch (error) {
      setSuggestions((current) => {
        if (current.aiRecommended.some((task) => task.id === taskId)) return current;
        const restored = [...current.aiRecommended];
        restored.splice(Math.min(previousIndex, restored.length), 0, previousTask);
        return { ...current, aiRecommended: restored };
      });
      toast.error(error instanceof Error ? error.message : 'Failed to hide suggestion');
    }
  }

  async function removeFromDay(taskId: string) {
    const previousItems = items;
    setItems((prev) => prev.filter((item) => item.taskId !== taskId));
    try {
      const params = new URLSearchParams({ taskId, date: todayISO });
      const res = await fetch(`/api/my-day?${params.toString()}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to remove task from My Day');
      window.dispatchEvent(new Event(NAVIGATION_COUNTS_REFRESH_EVENT));
      notifyTaskChanged(taskId);
      if (data.writeBack?.attempted && !data.writeBack?.success) {
        toast.warning('Removed from My Day locally, but failed to sync to Microsoft To Do');
      }
      pushUndoWithToast('Removed from My Day', async () => {
        const restoreResponse = await fetch('/api/my-day', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskId, date: todayISO }),
        });
        if (!restoreResponse.ok) throw new Error('Failed to restore task to My Day');
        setItems(previousItems);
        window.dispatchEvent(new Event(NAVIGATION_COUNTS_REFRESH_EVENT));
        notifyTaskChanged(taskId);
        await fetchData({ skipSync: true });
      });
      fetchData({ skipSync: true });
    } catch (error) {
      setItems(previousItems);
      toast.error(error instanceof Error ? error.message : 'Failed to remove task from My Day');
    }
  }

  async function setTaskLocalDisposition(
    taskId: string,
    disposition: LocalDisposition,
    taskContext?: { localDisposition: LocalDisposition; editPolicy: TaskEditPolicy },
  ) {
    const item = items.find((candidate) => candidate.taskId === taskId);
    const currentDisposition = item?.localDisposition ?? taskContext?.localDisposition;
    const policy = item?.editPolicy ?? taskContext?.editPolicy;
    if (
      !currentDisposition
      || !canSetTaskLocalDisposition(policy, currentDisposition, disposition)
    ) {
      toast.error(currentDisposition
        ? taskDispositionBlockedReason(policy, currentDisposition, disposition)
        : 'Task disposition is unavailable');
      return false;
    }

    const previousItems = items;
    const previousSuggestions = suggestions;
    setItems((current) => disposition === 'active'
      ? current.map((candidate) => candidate.taskId === taskId
        ? { ...candidate, localDisposition: disposition }
        : candidate)
      : current.filter((candidate) => candidate.taskId !== taskId));
    if (disposition !== 'active') {
      setSuggestions((current) => removeTaskFromSuggestions(current, taskId));
    }

    try {
      const response = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localDisposition: disposition }),
      });
      const data = await response.json() as {
        fields?: { localDisposition?: { persisted?: boolean } };
        error?: string;
      };
      if (!response.ok || data.fields?.localDisposition?.persisted !== true) {
        throw new Error(data.error || 'Mission Control state was not saved');
      }
      notifyTaskChanged(taskId);
      toast.success(disposition === 'handled'
        ? 'Marked handled in Mission Control'
        : disposition === 'dismissed'
          ? 'Dismissed in Mission Control'
          : 'Restored in Mission Control');
      await fetchData({ skipSync: true });
      return true;
    } catch (error) {
      setItems(previousItems);
      setSuggestions(previousSuggestions);
      toast.error(error instanceof Error ? error.message : 'Failed to update Mission Control state');
      return false;
    }
  }

  async function completeTask(taskId: string, taskContext?: { title: string; status: string; editPolicy?: TaskEditPolicy }) {
    if (!ensureFieldEditable(taskId, 'status', taskContext)) return false;
    const item = items.find((current) => current.taskId === taskId);
    const taskTitle = item?.title || taskContext?.title || 'Task';
    const previousStatus = item?.status || taskContext?.status || 'todo';
    const previousCompletedAt = item?.completedAt ?? null;
    const previousSuggestions = suggestions;

    const outcome = await runTaskCompletion(taskId, {
      optimisticUpdate: () => {
        setItems((current) => current.map((candidate) => (
          candidate.taskId === taskId
            ? { ...candidate, status: 'done', completedAt: new Date().toISOString() }
            : candidate
        )));
        // The task may only exist as a suggestion (never added to My Day), so
        // remove it from every suggestion group too -- otherwise it lingers
        // there until the next full refetch.
        setSuggestions((current) => removeTaskFromSuggestions(current, taskId));
      },
      request: async () => {
        const response = await fetch(`/api/tasks/${taskId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'done' }),
        });
        if (!response.ok) throw new Error('Failed to complete task');
        notifyTaskChanged(taskId);
      },
      rollback: () => {
        setItems((current) => current.map((candidate) => (
          candidate.taskId === taskId && candidate.status === 'done'
            ? { ...candidate, status: previousStatus, completedAt: previousCompletedAt }
            : candidate
        )));
        setSuggestions(previousSuggestions);
      },
    });

    if (outcome === 'completed') {
      pushUndoWithToast(`"${taskTitle}" completed`, async () => {
        await fetch(`/api/tasks/${taskId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: previousStatus }),
        });
        notifyTaskChanged(taskId);
        await fetchData({ skipSync: true });
      });
      // The connector can briefly return its pre-completion state after write-through.
      void fetchData({ skipSync: true });
      return true;
    }

    if (outcome === 'failed') toast.error('Failed to complete task');
    return false;
  }

  async function setTaskDueDate(taskId: string, date: string | null, taskContext?: { editPolicy?: TaskEditPolicy }) {
    if (!ensureFieldEditable(taskId, 'dueDate', taskContext)) return;
    const currentTask = items.find((item) => item.taskId === taskId)
      ?? findSuggestedTask(suggestions, taskId);
    const previousDate = currentTask?.dueDate ?? null;
    const mutation = beginVisibleTaskMutation(taskId, 'dueDate');
    updateVisibleTask(taskId, { dueDate: date });
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dueDate: date }),
      });
      if (!res.ok) throw new Error('Failed');
      notifyTaskChanged(taskId);
      toast.success('Due date updated');
      if (visibleTaskMutationVersionsRef.current[mutation.key] === mutation.version) {
        void fetchData({ skipSync: true });
      }
    } catch {
      if (visibleTaskMutationVersionsRef.current[mutation.key] === mutation.version) {
        updateVisibleTask(taskId, { dueDate: previousDate }, { dueDate: date });
        toast.error('Failed to update due date');
      }
    }

  }

  async function setTaskPriority(taskId: string, priority: string, taskContext?: { editPolicy?: TaskEditPolicy }) {
    if (!ensureFieldEditable(taskId, 'priority', taskContext)) return;
    const previousPriority = items.find((item) => item.taskId === taskId)?.priority
      ?? findSuggestedTask(suggestions, taskId)?.priority;
    const mutation = beginVisibleTaskMutation(taskId, 'priority');
    updateVisibleTask(taskId, { priority });
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priority }),
      });
      if (!res.ok) throw new Error('Failed');
      notifyTaskChanged(taskId);
      toast.success('Priority updated');
      if (visibleTaskMutationVersionsRef.current[mutation.key] === mutation.version) {
        void fetchData({ skipSync: true });
      }
    } catch {
      if (
        visibleTaskMutationVersionsRef.current[mutation.key] === mutation.version
        && previousPriority !== undefined
      ) {
        updateVisibleTask(taskId, { priority: previousPriority }, { priority });
        toast.error('Failed to update priority');
      }
    }
  }

  async function updateTaskTitle(taskId: string, title: string) {
    if (!ensureFieldEditable(taskId, 'title')) return;
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      if (!res.ok) throw new Error('Failed');
      notifyTaskChanged(taskId);
      fetchData({ skipSync: true });
    } catch {
      toast.error('Failed to update title');
    }
  }

  async function updateTaskDescription(taskId: string, description: string) {
    if (!ensureFieldEditable(taskId, 'description')) return;
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description }),
      });
      if (!res.ok) throw new Error('Failed');
      notifyTaskChanged(taskId);
    } catch {
      toast.error('Failed to update description');
    }
  }

  async function setTaskStatus(taskId: string, status: string, taskContext?: { editPolicy?: TaskEditPolicy }) {
    if (!ensureFieldEditable(taskId, 'status', taskContext)) return;
    const previousStatus = items.find((item) => item.taskId === taskId)?.status
      ?? findSuggestedTask(suggestions, taskId)?.status;
    const mutation = beginVisibleTaskMutation(taskId, 'status');
    updateVisibleTask(taskId, { status });
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error('Failed');
      notifyTaskChanged(taskId);
      toast.success('Status updated');
      if (visibleTaskMutationVersionsRef.current[mutation.key] === mutation.version) {
        void fetchData({ skipSync: true });
      }
    } catch {
      if (
        visibleTaskMutationVersionsRef.current[mutation.key] === mutation.version
        && previousStatus !== undefined
      ) {
        updateVisibleTask(taskId, { status: previousStatus }, { status });
        toast.error('Failed to update status');
      }
    }
  }

  async function deleteTask(taskId: string, taskContext?: { title: string; editPolicy?: TaskEditPolicy }) {
    const item = items.find((current) => current.taskId === taskId);
    const editPolicy = item?.editPolicy ?? taskContext?.editPolicy;
    if (!editPolicy || !canRemoveTask(editPolicy)) {
      toast.error(editPolicy?.removalReason ?? 'This task cannot be removed');
      return;
    }

    const taskTitle = item?.title || taskContext?.title || 'this task';
    const previousLocalDisposition = item?.localDisposition ?? 'active';
    const performRemoval = () => {
      requestAnimationFrame(() => {
        const previousItems = items;
        const previousSuggestions = suggestions;
        setItems((prev) => prev.filter((current) => current.taskId !== taskId));
        setSuggestions((current) => removeTaskFromSuggestions(current, taskId));

        void (async () => {
          try {
            const result = await removeTaskRequest(taskId);
            notifyTaskChanged(taskId);
            const label = taskRemovalResultLabel(result);
            if (canUndoTaskRemoval(result)) {
              pushUndoWithToast(label, async () => {
                await undoTaskRemoval(taskId, result, previousLocalDisposition);
                setItems(previousItems);
                setSuggestions(previousSuggestions);
                notifyTaskChanged(taskId);
                await fetchData({ skipSync: true });
              });
            } else {
              toast.success(label);
            }
            await fetchData({ skipSync: true });
          } catch (error) {
            setItems(previousItems);
            setSuggestions(previousSuggestions);
            toast.error(error instanceof Error ? error.message : 'Failed to remove task');
          }
        })();
      });
    };

    if (!taskRemovalRequiresConfirmation(editPolicy)) {
      performRemoval();
      return;
    }

    const confirmation = taskRemovalConfirmation(editPolicy, taskTitle);
    setConfirmDialog({
      open: true,
      ...confirmation,
      variant: 'danger',
      onConfirm: () => {
        setConfirmDialog((dialog) => ({ ...dialog, open: false }));
        performRemoval();
      },
    });
  }

  async function moveTaskToList(taskId: string, targetListId: string) {
    const targetList = sourceLists.find((list) => list.id === targetListId);
    try {
      const res = await fetch(`/api/tasks/${taskId}/move-to-list`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetListId }),
      });
      if (!res.ok) throw new Error('Failed');
      notifyTaskChanged(taskId);
      const data = await res.json();
      toast.success(`Moved to ${targetList?.name || 'list'}`, {
        action: data.previousListId ? {
          label: 'Undo',
          onClick: async () => {
            await fetch(`/api/tasks/${taskId}/move-to-list`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ targetListId: data.previousListId }),
            });
            notifyTaskChanged(taskId);
            fetchData();
          },
        } : undefined,
        duration: 5000,
      });
      fetchData();
    } catch {
      toast.error('Failed to move task');
    }
  }

  async function scheduleTask(taskId: string) {
    await fetch('/api/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId,
        date: todayISO,
        time: scheduleTime,
        duration: scheduleDuration,
        isTimeBlocked: true,
      }),
    });
    setShowScheduleModal(null);
    fetchData();
  }

  async function unscheduleTask(taskId: string) {
    await fetch(`/api/schedule?taskId=${taskId}`, { method: 'DELETE' });
    fetchData();
  }

  async function scheduleTaskAtTime(taskId: string, time: string, duration: number) {
    await fetch('/api/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, date: todayISO, time, duration, isTimeBlocked: true }),
    });
    fetchData();
  }

  async function resizeScheduledTask(taskId: string, newDuration: number) {
    const task = scheduled.find((current) => current.taskId === taskId);
    if (!task) return;

    await fetch('/api/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId,
        date: todayISO,
        time: task.scheduledTime,
        duration: newDuration,
        isTimeBlocked: true,
      }),
    });
    fetchData();
  }

  async function getWhatsNext() {
    setWhatsNextLoading(true);
    try {
      const res = await fetch('/api/ai/whats-next', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeAvailable: 60, energy: energyLevel || 'medium' }),
      });
      const data = await res.json();
      setWhatsNextResult(data.recommendation || data.error);
    } catch {
      setWhatsNextResult('Could not get recommendation. Check AI provider.');
    } finally {
      setWhatsNextLoading(false);
    }
  }

  async function planMyDay() {
    setPlanningDay(true);
    setDayPlan(null);
    try {
      const res = await fetch('/api/ai/plan-day', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: todayISO, calendarEvents, energy: energyLevel || 'medium' }),
      });
      const data = await res.json();
      if (data.error) setWhatsNextResult(`Plan failed: ${data.error}`);
      else setDayPlan(data);
    } catch {
      setWhatsNextResult('Could not generate day plan. Check AI provider.');
    } finally {
      setPlanningDay(false);
    }
  }

  function startFocus(item: MyDayItem) {
    setFocusTask(item);
    setShowTimer(true);
  }

  return {
    addToDay,
    skipSuggestionForToday,
    removeFromDay,
    setTaskLocalDisposition,
    completeTask,
    setTaskDueDate,
    setTaskPriority,
    setTaskStatus,
    updateTaskTitle,
    updateTaskDescription,
    deleteTask,
    moveTaskToList,
    scheduleTask,
    unscheduleTask,
    scheduleTaskAtTime,
    resizeScheduledTask,
    getWhatsNext,
    planMyDay,
    startFocus,
    getLocalToday: getClientToday,
    getLocalTomorrow: getClientTomorrow,
    completingIds,
    focusTask,
    setFocusTask,
    showTimer,
    setShowTimer,
    showScheduleModal,
    setShowScheduleModal,
    scheduleTime,
    setScheduleTime,
    scheduleDuration,
    setScheduleDuration,
    whatsNextResult,
    setWhatsNextResult,
    whatsNextLoading,
    dayPlan,
    setDayPlan,
    planningDay,
    confirmDialog,
    setConfirmDialog,
    saveTemplateTask,
    setSaveTemplateTask,
    setEnergyLevel,
  };
}
