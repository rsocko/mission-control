import type { IConnector, ConnectorFactory } from '../index';
import type {
 TaskItem,
 InboundNotification,
 ConnectorConfig,
 ConnectorCapabilities,
 SourceList,
} from '@/types';
import { getTimezone } from '@/lib/mode';
import { connectorLogger } from '@/lib/logger';
import { getLocalToday } from '@/lib/utils/date';
import { resetRecurringSuccessorSubtasks } from '@/lib/sync/recurring-task-reconciliation';
import { MICROSOFT_TODO_TASK_AUTHORITY } from '../task-source-profiles';
import { mergeAsyncStreams } from '../task-page-stream';
import { isMicroStatusSyncEnabled, updateTagsWithMicroStatus } from '@/lib/micro-status';
import { getWorkerPersistenceRepositories } from '@/lib/persistence/worker-runtime';
import { mergeConnectorSettings } from '../shared/connector-config-store';
import {
  assertConnectorRecurrenceWriteAllowed,
  assertTaskRecurrenceWriteAllowed,
  getTaskRecurrenceOwnership,
  type ConnectorRecurrenceContract,
  type RecurrenceWriteOperation,
} from '../recurrence-ownership';

import { createGraphClient, GRAPH_BASE_URL, SUBSTRATE_BASE_URL } from './graph-client';
import type { GraphClient } from './graph-client';
import type { SyncRunMetrics, SyncTodoMetrics } from '@/lib/sync/metrics';
import {
  graphTodoChecklistItemPath,
  graphTodoListPath,
  graphTodoTaskPath,
  graphTodoTasksPath,
} from './resource-paths';
import { mapGraphTask, mapSubstrateTask, mapChecklistItem, statusToGraph, priorityToImportance, parseSourceId } from './task-transformer';
import { removeMicrosoftTodoTitleTag } from './title-tags';
import { writeMicrosoftSourceRecurrence } from './source-recurrence-write';
import { MicrosoftTodoMoveNotStartedError } from './source-list-move';
import type {
  GraphChecklistItem,
  GraphLinkedResource,
  GraphRemovedTodoTask,
  GraphTodoList,
  GraphTodoTask,
  MicrosoftTodoConfig,
  SubstrateMyDayTask,
} from './types';

export type { SubstrateMyDayTask } from './types';

export const MICROSOFT_TODO_RECURRENCE_CONTRACT = {
  imported: {
    series: 'provider',
    occurrences: 'provider',
  },
  writes: {
    'create-series': ['mission-control'],
    'update-series': ['mission-control'],
    'delete-series': ['mission-control', 'provider'],
  },
} as const satisfies ConnectorRecurrenceContract;

const LIST_FETCH_CONCURRENCY = 3;
const GRAPH_BATCH_SUBREQUEST_LIMIT = 20;
const GRAPH_BATCH_CONCURRENCY = 2;
const GRAPH_FALLBACK_CONCURRENCY = 4;

type TodoGraphBatchResponse = {
  responses?: Array<{
    id: string;
    status: number;
    body?: {
      value?: unknown[];
      '@odata.nextLink'?: string;
    };
  }>;
};

function parseParentTaskSourceId(sourceId: string): { listId: string; taskId: string } {
  const { listId, taskId, checklistItemId } = parseSourceId(sourceId);
  if (checklistItemId) {
    throw new Error('Microsoft To Do checklist item ID cannot be used as a parent task ID');
  }
  return { listId, taskId };
}

function resolveChecklistItemId(sourceId: string): string {
  if (!sourceId.includes(':')) return sourceId;
  const { checklistItemId } = parseSourceId(sourceId);
  if (!checklistItemId) {
    throw new Error('Invalid Microsoft To Do checklist item source ID');
  }
  return checklistItemId;
}

export class MicrosoftTodoConnector implements IConnector {
  readonly id: string = '';
  readonly type = 'microsoft-todo';
  readonly displayName = 'Microsoft Todo';
  readonly icon = '✅';
  readonly capabilities: ConnectorCapabilities = {
    read: true,
    write: true,
    delete: true,
    sync: true,
    subtasks: true,
    subtaskOrderRead: false,
    subtaskOrderWrite: false,
    lists: true,
    tags: true,
    tagWriteBack: true,
    priority: true,
    priorityWriteBack: true,
    dueDate: true,
    microStatusSync: true,
    microStatusWriteBack: true,
    listSelectionMode: 'optional',
    tagScope: 'global',
    tagCreationMode: 'freeform',
    managedRecurrence: true,
    attachments: true,
    taskCreate: true,
    ...MICROSOFT_TODO_TASK_AUTHORITY,
  };

  private config: ConnectorConfig | null = null;
  private accessToken: string = '';
  private deltaToken: string | null = null;
  private taskDeltaLinks = new Map<string, string>();
  private pendingTaskDeltaLinks = new Map<string, string>();
  private deferredTaskDeltaLinks = new Set<string>();
  private deletedTaskSourceIds = new Set<string>();
  private client!: GraphClient;
  private graphMetrics = {
    requests: 0,
    retries: 0,
    failures: 0,
    rateLimited: 0,
    durationMs: 0,
  };
  private todoMetrics: SyncTodoMetrics = this.createTodoMetrics();

  async initialize(config: ConnectorConfig): Promise<void> {
    this.config = config;
    (this as { id: string }).id = config.id;
    const creds = config.credentials as unknown as MicrosoftTodoConfig;
    if (creds.accessToken) {
      this.accessToken = creds.accessToken;
    }
    this.client = createGraphClient(config.id, (metric) => {
      this.graphMetrics.requests++;
      this.graphMetrics.durationMs += metric.durationMs;
      if (metric.retry) this.graphMetrics.retries++;
      if (metric.failed) this.graphMetrics.failures++;
      if (metric.rateLimited) this.graphMetrics.rateLimited++;
    });
  }

  async testConnection(): Promise<{ success: boolean; message: string }> {
    try {
      const res = await this.client.graphFetch('/me/todo/lists');
      if (res.ok) {
        const data = await res.json();
        if (this.config) {
          try {
            const meRes = await this.client.graphFetch('/me');
            if (meRes.ok) {
              const me = await meRes.json();
              const currentSettings = (this.config.settings || {}) as Record<string, unknown>;
              this.config.settings = await mergeConnectorSettings(
                this.config.id,
                currentSettings,
                {
                  authenticatedUser: me.userPrincipalName || me.mail || me.displayName,
                },
              ) as ConnectorConfig['settings'];
            }
          } catch { /* Non-critical */ }
        }
        return { success: true, message: `Connected. Found ${data.value.length} lists.` };
      }
      return { success: false, message: `HTTP ${res.status}: ${res.statusText}` };
    } catch (err) {
      return { success: false, message: `Connection failed: ${err}` };
    }
  }

  async dispose(): Promise<void> {
    this.config = null;
    this.accessToken = '';
    this.taskDeltaLinks.clear();
    this.pendingTaskDeltaLinks.clear();
    this.deferredTaskDeltaLinks.clear();
    this.deletedTaskSourceIds.clear();
  }

  async writeSourceRecurrence(
    sourceId: string,
    input: {
      expectedRecurrence: unknown;
      expectedModifiedAt: string | null;
      desiredRecurrence: NonNullable<GraphTodoTask['recurrence']> | null;
      beforeDispatch: (current: GraphTodoTask) => Promise<boolean>;
    },
  ): Promise<GraphTodoTask> {
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    return writeMicrosoftSourceRecurrence({
      client: this.client,
      listId,
      taskId,
      ...input,
    });
  }

  async readSourceRecurrence(sourceId: string): Promise<GraphTodoTask> {
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    const response = await this.client.graphFetch(graphTodoTaskPath(listId, taskId));
    if (!response.ok) {
      throw new Error(`Could not read the Microsoft To Do task (${response.status})`);
    }
    return await response.json() as GraphTodoTask;
  }

  async fetchSourceLists(): Promise<SourceList[]> {
    let allLists: GraphTodoList[] = [];
    let url = '/me/todo/lists?$top=100';

    while (url) {
      const res = await this.client.graphFetch(url);
      if (!res.ok) throw new Error(`Failed to fetch lists: ${res.status}`);
      const data = await res.json();
      allLists = allLists.concat(data.value || []);
      url = data['@odata.nextLink'] ? data['@odata.nextLink'].replace(GRAPH_BASE_URL, '') : '';
    }

    const knownIds = new Set(allLists.map(l => l.id));

    // Discover hidden lists via Substrate
    const hiddenFolderIds = new Set<string>();
    try {
      const res = await this.client.substrateFetch(
        '/taskfolders?$select=*,AllExtensions/Com_Wunderlist_Import,AllExtensions/com_microsoft_uno&maxpagesize=200'
      );
      if (res.ok) {
        const data = await res.json();
        const substrateFolders = data.value || data.Value || [];
        for (const folder of substrateFolders) {
          const folderId = folder.Id || folder.id;
          if (folderId && !knownIds.has(folderId)) {
            const name = folder.Name || folder.name || folder.DisplayName || folder.displayName;
            if (name) {
              allLists.push({
                id: folderId,
                displayName: name,
                wellKnownListName: folder.IsDefaultFolder ? 'defaultList' : 'none',
                isOwner: folder.IsOwner ?? true,
                isShared: folder.IsSharedFolder ?? false,
                parentFolderGroupId: folder.ParentFolderGroupId || undefined,
              });
              hiddenFolderIds.add(folderId);
            }
          } else if (folderId && knownIds.has(folderId)) {
            if (folder.ParentFolderGroupId) {
              const existing = allLists.find(l => l.id === folderId);
              if (existing) existing.parentFolderGroupId = folder.ParentFolderGroupId;
            }
          }
        }
        if (hiddenFolderIds.size > 0) {
          connectorLogger.info({ hiddenFolderCount: hiddenFolderIds.size, totalListCount: allLists.length }, 'Discovered additional source lists via Substrate task folders');
        }
      }
    } catch (e) {
      connectorLogger.warn({ err: e }, 'Substrate task folder discovery failed');
    }

    // Fallback discovery via task scanning — cap at 10 pages to avoid prolonged blocking
    if (hiddenFolderIds.size === 0) {
      try {
        const taskEndpoints = ['/tasks?$top=500', '/tasks?$top=500&$filter=Status eq \'Completed\''];
        for (const startUrl of taskEndpoints) {
          let taskUrl: string | null = startUrl;
          let pages = 0;
          while (taskUrl && pages < 10) {
            pages++;
            const res = await this.client.substrateFetch(taskUrl);
            if (!res.ok) break;
            const data = await res.json();
            const tasks = data.value || data.Value || [];
            if (tasks.length === 0) break;
            for (const t of tasks) {
              const folderId = t.ParentFolderId || t.parentFolderId;
              if (folderId && !knownIds.has(folderId)) hiddenFolderIds.add(folderId);
            }
            const nextLink = data['@odata.nextLink'] || data['@nextLink'] || '';
            taskUrl = nextLink ? nextLink.replace(SUBSTRATE_BASE_URL, '') : '';
            // Yield between pages to keep event loop responsive
            if (taskUrl) await new Promise(resolve => setTimeout(resolve, 25));
          }
        }
      } catch (e) {
        connectorLogger.warn({ err: e }, 'Substrate task discovery fallback failed');
      }
    }

    // Resolve hidden folder names
    const unresolvedFolderIds = new Set<string>();
    for (const folderId of hiddenFolderIds) {
      if (!allLists.some(l => l.id === folderId)) unresolvedFolderIds.add(folderId);
    }

    for (const folderId of unresolvedFolderIds) {
      try {
        const res = await this.client.graphFetch(graphTodoListPath(folderId));
        if (res.ok) {
          const data = await res.json();
          if (data.displayName) {
            allLists.push({ id: folderId, displayName: data.displayName, wellKnownListName: data.wellKnownListName || 'none', isOwner: data.isOwner ?? true, isShared: data.isShared ?? false });
            continue;
          }
        }
      } catch { /* fall through */ }

      try {
        const res = await this.client.substrateFetch(`/taskfolders/${encodeURIComponent(folderId)}`);
        if (res.ok) {
          const folder = await res.json();
          const name = folder.Name || folder.name || folder.DisplayName || folder.displayName;
          if (name) {
            allLists.push({ id: folderId, displayName: name, wellKnownListName: 'none', isOwner: true, isShared: false });
            continue;
          }
        }
      } catch { /* last resort */ }

      allLists.push({ id: folderId, displayName: `[Hidden List]`, wellKnownListName: 'none', isOwner: true, isShared: false });
    }

    return allLists.map((list) => ({
      id: `${this.id}:${list.id}`,
      connectorInstanceId: this.id,
      sourceId: list.id,
      name: list.displayName,
      type: 'list' as const,
      taskCount: 0,
      lastSyncedAt: new Date().toISOString(),
      wellKnownListName: list.wellKnownListName && list.wellKnownListName !== 'none' ? list.wellKnownListName : undefined,
      parentFolderGroupId: list.parentFolderGroupId,
    }));
  }

  async fetchFolderGroups(): Promise<Array<{ id: string; name: string; orderDateTime?: string }>> {
    try {
      const res = await this.client.substrateFetch('/foldergroups');
      if (!res.ok) return [];
      const data = await res.json();
      const groups = data.value || data.Value || [];
      return groups.map((g: Record<string, unknown>) => ({
        id: g.Id as string || g.id as string,
        name: g.Name as string || g.name as string,
        orderDateTime: g.OrderDateTime as string || undefined,
      }));
    } catch { return []; }
  }

  async *fetchTasks(since?: Date): AsyncGenerator<TaskItem[], void, unknown> {
    connectorLogger.info({ since: since?.toISOString() ?? null }, 'Starting Microsoft Todo task fetch');
    const taskDelta = (await getWorkerPersistenceRepositories()).connectorState.taskDelta;
    this.taskDeltaLinks = new Map(
      (await taskDelta.list(this.id)).map((checkpoint) => [
        checkpoint.listSourceId,
        checkpoint.deltaLink,
      ]),
    );
    this.pendingTaskDeltaLinks.clear();
    this.deletedTaskSourceIds.clear();
    const lists = await this.getListsToSync();
    const fetchedListIds = new Set(lists.map(l => l.id));
    let taskCount = 0;

    const listStreams = lists.map(list => this.fetchListTaskPages(list, since));
    for await (const page of mergeAsyncStreams(listStreams, LIST_FETCH_CONCURRENCY)) {
      taskCount += page.length;
      yield page;
    }

    // Hidden list tasks: source lists Mission Control already knows about that
    // the remote list enumeration did not return this run.
    try {
      const execution = (await getWorkerPersistenceRepositories()).execution;
      const localLists = await execution.lists.list(this.id);

      for (const local of localLists) {
        if (!fetchedListIds.has(local.sourceId)) {
          try {
            let listName = local.name;
            try {
              const listRes = await this.client.graphFetch(graphTodoListPath(local.sourceId));
              if (listRes.ok) {
                const listData = await listRes.json();
                if (listData.displayName) listName = listData.displayName;
              }
            } catch { /* use DB name */ }

            for await (const page of this.fetchTasksFromList(local.sourceId, listName, since)) {
              taskCount += page.length;
              yield page;
            }
            fetchedListIds.add(local.sourceId);
          } catch { /* not accessible */ }
        }
      }
    } catch (e) {
      connectorLogger.warn({ err: e }, 'Hidden list source-list lookup failed');
    }

    // Substrate hidden list tasks
    try {
      for await (const page of this.fetchTasksFromHiddenLists(fetchedListIds, since)) {
        taskCount += page.length;
        yield page;
      }
    } catch (e) {
      connectorLogger.warn({ err: e }, 'Hidden list Substrate fetch failed');
    }

    connectorLogger.info({ taskCount }, 'Completed Microsoft Todo task fetch');
  }

  private async *fetchListTaskPages(
    list: GraphTodoList,
    since?: Date,
  ): AsyncGenerator<TaskItem[], void, unknown> {
    yield* this.fetchTasksFromList(list.id, list.displayName, since, list.wellKnownListName);
  }

  async fetchNotifications(): Promise<InboundNotification[]> { return []; }

  getDeletedTaskSourceIds(): readonly string[] {
    return [...this.deletedTaskSourceIds];
  }

  async commitTaskFetch(): Promise<void> {
    if (this.pendingTaskDeltaLinks.size === 0) return;
    const checkpoints = [...this.pendingTaskDeltaLinks]
      .filter(([listSourceId]) => !this.deferredTaskDeltaLinks.has(listSourceId));
    this.todoMetrics.checkpointsDeferred = this.deferredTaskDeltaLinks.size;
    if (checkpoints.length === 0) {
      this.pendingTaskDeltaLinks.clear();
      this.deferredTaskDeltaLinks.clear();
      this.deletedTaskSourceIds.clear();
      return;
    }
    await (await getWorkerPersistenceRepositories()).connectorState.taskDelta.replace({
      connectorId: this.id,
      checkpoints: checkpoints.map(([listSourceId, deltaLink]) => ({
        listSourceId,
        deltaLink,
      })),
      removedListSourceIds: [],
      now: new Date().toISOString(),
    });
    for (const [listSourceId, deltaLink] of checkpoints) {
      this.taskDeltaLinks.set(listSourceId, deltaLink);
    }
    this.todoMetrics.checkpointsCommitted = checkpoints.length;
    this.pendingTaskDeltaLinks.clear();
    this.deferredTaskDeltaLinks.clear();
    this.deletedTaskSourceIds.clear();
  }

  deferTaskFetchCheckpoints(sourceListIds: readonly string[]): void {
    for (const sourceListId of sourceListIds) {
      this.deferredTaskDeltaLinks.add(sourceListId);
    }
  }

  getSyncMetrics(): Partial<SyncRunMetrics> {
    return {
      graph: { ...this.graphMetrics },
      todo: { ...this.todoMetrics },
      concurrency: {
        listFetchLimit: LIST_FETCH_CONCURRENCY,
        graphBatchSubrequestLimit: GRAPH_BATCH_SUBREQUEST_LIMIT,
        graphBatchConcurrency: GRAPH_BATCH_CONCURRENCY,
        graphFallbackConcurrency: GRAPH_FALLBACK_CONCURRENCY,
      },
    };
  }

  beginSyncMetrics(): void {
    this.resetSyncMetrics();
  }

  async createTask(task: Partial<TaskItem>): Promise<TaskItem> {
    const listId = task.sourceListId || await this.getDefaultListId();
    const metadata = task.metadata as Record<string, unknown> | undefined;
    const missionControlTaskId = metadata?.missionControlTaskId;
    const heartbeat = typeof metadata?.missionControlPushHeartbeat === 'function'
      ? metadata.missionControlPushHeartbeat as () => Promise<void>
      : null;
    const marker = typeof missionControlTaskId === 'string'
      ? `[Mission Control Task ID: ${missionControlTaskId}]`
      : null;

    if (marker) {
      let url = `${graphTodoTasksPath(listId)}?$top=100`;
      while (url) {
        await heartbeat?.();
        const existingRes = await this.client.graphFetch(url);
        if (!existingRes.ok) throw new Error(`Failed to reconcile task creation: ${existingRes.status}`);
        const data = await existingRes.json() as {
          value?: GraphTodoTask[];
          '@odata.nextLink'?: string;
        };
        const existing = data.value?.find((candidate) => candidate.body?.content?.includes(marker));
        if (existing) {
          return mapGraphTask(existing, listId, '', this.type, this.id);
        }
        url = data['@odata.nextLink']?.replace(GRAPH_BASE_URL, '') || '';
      }
    }

    await heartbeat?.();
    const description = [task.description, marker].filter(Boolean).join('\n\n');
    const body: Record<string, unknown> = {
      title: task.title,
      body: description ? { content: description, contentType: 'text' } : undefined,
      importance: priorityToImportance(task.priority),
      dueDateTime: task.dueDate ? { dateTime: task.dueDate, timeZone: getTimezone() } : undefined,
    };

    const recurrencePattern = metadata?.recurrence as string | undefined;
    if (recurrencePattern && recurrencePattern !== 'none') {
      assertTaskRecurrenceWriteAllowed({
        contract: MICROSOFT_TODO_RECURRENCE_CONTRACT,
        operation: 'create-series',
        metadata,
        legacyOwnership: {
          series: 'mission-control',
          occurrences: 'mission-control',
        },
      });
      body.recurrence = this.buildRecurrencePattern(recurrencePattern, task.dueDate);
    }

    const res = await this.client.graphFetch(graphTodoTasksPath(listId), { method: 'POST', body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Failed to create task: ${res.status}`);
    const created = await res.json();
    return mapGraphTask(created, listId, '', this.type, this.id);
  }

  async updateTask(sourceId: string, updates: Partial<TaskItem>): Promise<TaskItem> {
    const { listId, taskId, checklistItemId } = parseSourceId(sourceId);
    if (checklistItemId) {
      const updated = await this.patchChecklistItem(listId, taskId, checklistItemId, updates);
      return mapChecklistItem(
        updated ?? {
          id: checklistItemId,
          displayName: updates.title ?? '',
          isChecked: updates.status === 'done',
        },
        listId,
        taskId,
        '',
        this.type,
        this.id,
      );
    }
    const body: Record<string, unknown> = {};

    if (updates.title) body.title = updates.title;
    if (updates.description) body.body = { content: updates.description, contentType: 'text' };
    if (updates.priority) body.importance = priorityToImportance(updates.priority);
    if (updates.dueDate) body.dueDateTime = { dateTime: updates.dueDate, timeZone: getTimezone() };
    if (updates.status !== undefined) body.status = statusToGraph(updates.status);

    const metadata = updates.metadata as Record<string, unknown> | undefined;
    const recurrencePattern = metadata?.recurrence as string | undefined;
    if (recurrencePattern !== undefined) {
      assertTaskRecurrenceWriteAllowed({
        contract: MICROSOFT_TODO_RECURRENCE_CONTRACT,
        operation: 'update-series',
        metadata,
      });
      body.recurrence = recurrencePattern && recurrencePattern !== 'none'
        ? this.buildRecurrencePattern(recurrencePattern, updates.dueDate)
        : null;
    }

    const isTerminalUpdate = updates.status === 'done' || updates.status === 'cancelled';
    if (
      updates.microStatus !== undefined
      && (
        isTerminalUpdate
        || isMicroStatusSyncEnabled((this.config?.settings || {}) as Record<string, unknown>)
      )
    ) {
      body.categories = await this.getCategoriesWithMicroStatus(listId, taskId, updates.microStatus || null);
    }

    if (updates.dueDate) {
      const recurringTask = await this.updateRecurringDueDate(listId, taskId, updates.dueDate);
      if (recurringTask) {
        delete body.dueDateTime;
        if (Object.keys(body).length === 0) {
          return mapGraphTask(recurringTask, listId, '', this.type, this.id);
        }
      }
    }

    const res = await this.client.graphFetch(graphTodoTaskPath(listId, taskId), { method: 'PATCH', body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Failed to update task: ${res.status}`);
    const updated = await res.json();
    return mapGraphTask(updated, listId, '', this.type, this.id);
  }

  private async updateRecurringDueDate(
    listId: string,
    taskId: string,
    dueDate: string,
  ): Promise<GraphTodoTask | null> {
    const graphPath = graphTodoTaskPath(listId, taskId);
    const currentRes = await this.client.graphFetch(graphPath);
    if (!currentRes.ok) throw new Error(`Failed to read task before due-date update: ${currentRes.status}`);
    const current = await currentRes.json() as GraphTodoTask;
    if (!current.recurrence) return null;
    if (current.dueDateTime?.dateTime.slice(0, 10) === dueDate) return current;
    if (current.recurrence.range.type !== 'noEnd'
      || !['daily', 'weekly', 'absoluteMonthly', 'absoluteYearly'].includes(current.recurrence.pattern.type)) {
      throw new Error('Cannot safely update due date: unsupported native To Do recurrence');
    }

    const substratePath = `/taskfolders/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`;
    const nativeRes = await this.client.substrateFetch(substratePath);
    if (!nativeRes.ok) throw new Error(`Failed to read native recurrence: ${nativeRes.status}`);
    const native = await nativeRes.json() as {
      Id: string;
      Recurrence?: {
        RecurrenceType?: string;
        IntervalType?: string;
        Interval?: number;
        WeekDays?: string[];
        FirstDayOfWeek?: string;
      } | null;
    };
    const recurrence = native.Recurrence;
    if (native.Id !== taskId || !recurrence?.RecurrenceType
      || !['Daily', 'Weekly', 'WeekDays', 'Monthly', 'Yearly', 'Custom'].includes(recurrence.RecurrenceType)) {
      throw new Error('Cannot safely update due date: unsupported native To Do recurrence');
    }
    if (recurrence.RecurrenceType === 'Custom'
      && (!['Days', 'Weeks', 'Months', 'Years'].includes(recurrence.IntervalType ?? '')
        || typeof recurrence.Interval !== 'number'
        || !Number.isInteger(recurrence.Interval) || recurrence.Interval < 1
        || (recurrence.IntervalType === 'Weeks' && !recurrence.WeekDays?.length))) {
      throw new Error('Cannot safely update due date: invalid native To Do custom recurrence');
    }

    // Graph's due-date-only PATCH can create another open occurrence. Match
    // native Skip instead, carrying the source's rule (not our local projection).
    const res = await this.client.substrateFetch(substratePath, {
      method: 'PATCH',
      body: JSON.stringify({
        DueDateTime: { DateTime: dueDate, TimeZone: getTimezone() },
        Recurrence: {
          FirstDayOfWeek: recurrence.FirstDayOfWeek ?? 'Sunday',
          RecurrenceType: recurrence.RecurrenceType,
          ...(recurrence.RecurrenceType === 'Custom' ? {
            IntervalType: recurrence.IntervalType,
            Interval: recurrence.Interval,
            ...(recurrence.IntervalType === 'Weeks' ? { WeekDays: recurrence.WeekDays } : {}),
          } : {}),
        },
      }),
    });
    if (!res.ok) throw new Error(`Failed to update native recurring task due date: ${res.status}`);
    const updated = await res.json() as {
      Id: string;
      DueDateTime?: { DateTime: string } | null;
    };
    if (updated.Id !== taskId) throw new Error('Native To Do due-date update changed the task identity');
    if (updated.DueDateTime?.DateTime.slice(0, 10) !== dueDate) {
      throw new Error('Native To Do due-date update did not apply the requested date');
    }

    const refreshed = await this.client.graphFetch(graphPath);
    if (!refreshed.ok) throw new Error(`Failed to refresh recurring task after due-date update: ${refreshed.status}`);
    return await refreshed.json() as GraphTodoTask;
  }

  async completeTask(sourceId: string): Promise<void> {
    const { listId, taskId, checklistItemId } = parseSourceId(sourceId);
    if (checklistItemId) {
      await this.patchChecklistItem(listId, taskId, checklistItemId, { status: 'done' });
      return;
    }
    const categories = await this.getCategoriesWithMicroStatus(listId, taskId, null);
    const res = await this.client.graphFetch(graphTodoTaskPath(listId, taskId), {
      method: 'PATCH',
      body: JSON.stringify({ status: 'completed', categories }),
    });
    if (res.status === 404) return; // Task already deleted remotely — treat as success
    if (!res.ok) throw new Error(`Failed to complete task: ${res.status}`);
  }

  async cancelTask(sourceId: string): Promise<void> {
    await this.completeTask(sourceId);
  }

  private async getCategoriesWithMicroStatus(
    listId: string,
    taskId: string,
    microStatus: string | null,
  ): Promise<string[]> {
    const currentRes = await this.client.graphFetch(
      `${graphTodoTaskPath(listId, taskId)}?$select=categories`,
    );
    if (currentRes.status === 404) return [];
    if (!currentRes.ok) {
      throw new Error(`Failed to fetch task categories: ${currentRes.status}`);
    }
    const currentData = await currentRes.json();
    const currentCategories = Array.isArray(currentData.categories) ? currentData.categories : [];
    return updateTagsWithMicroStatus(currentCategories, microStatus);
  }

  async createSubTask(parentSourceId: string, task: Partial<TaskItem>): Promise<TaskItem> {
    const { listId, taskId } = parseParentTaskSourceId(parentSourceId);
    const body = { displayName: task.title || 'Untitled', isChecked: task.status === 'done' };
    const res = await this.client.graphFetch(`${graphTodoTaskPath(listId, taskId)}/checklistItems`, { method: 'POST', body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Failed to create checklist item: ${res.status}`);
    const created = await res.json();
    return mapChecklistItem(created, listId, taskId, '', this.type, this.id);
  }

  async completeSubTask(parentSourceId: string, subTaskSourceId: string): Promise<void> {
    const { listId, taskId } = parseParentTaskSourceId(parentSourceId);
    const checklistItemId = resolveChecklistItemId(subTaskSourceId);
    const res = await this.client.graphFetch(graphTodoChecklistItemPath(listId, taskId, checklistItemId), { method: 'PATCH', body: JSON.stringify({ isChecked: true }) });
    if (res.status === 404) return; // Task or checklist item already deleted remotely — treat as success
    if (!res.ok) throw new Error(`Failed to complete checklist item: ${res.status}`);
  }

  async updateSubTask(parentSourceId: string, subTaskSourceId: string, updates: Partial<TaskItem>): Promise<void> {
    const { listId, taskId } = parseParentTaskSourceId(parentSourceId);
    const checklistItemId = resolveChecklistItemId(subTaskSourceId);
    await this.patchChecklistItem(listId, taskId, checklistItemId, updates);
  }

  private async patchChecklistItem(
    listId: string,
    taskId: string,
    checklistItemId: string,
    updates: Partial<TaskItem>,
  ): Promise<GraphChecklistItem | null> {
    const body: Record<string, unknown> = {};
    if (updates.title !== undefined) body.displayName = updates.title;
    if (updates.status !== undefined) body.isChecked = updates.status === 'done';
    const res = await this.client.graphFetch(graphTodoChecklistItemPath(listId, taskId, checklistItemId), { method: 'PATCH', body: JSON.stringify(body) });
    if (res.status === 404) return null; // Task or checklist item already deleted remotely — treat as success
    if (!res.ok) throw new Error(`Failed to update checklist item: ${res.status}`);
    if (res.status === 204) return null;
    return res.json();
  }

  async deleteTask(sourceId: string): Promise<void> {
    const { listId, taskId, checklistItemId } = parseSourceId(sourceId);
    const path = checklistItemId
      ? graphTodoChecklistItemPath(listId, taskId, checklistItemId)
      : graphTodoTaskPath(listId, taskId);
    if (!checklistItemId) {
      const exists = await this.assertRemoteRecurrenceWriteAllowed(
        listId,
        taskId,
        'delete-series',
      );
      if (!exists) return;
    }
    const res = await this.client.graphFetch(path, { method: 'DELETE' });
    if (res.status === 404) return; // Task already deleted remotely — treat as success
    if (!res.ok) throw new Error(`Failed to delete task: ${res.status}`);
  }

  // ─── Attachment Methods ─────────────────────────────────────────────────

  async uploadAttachment(sourceId: string, file: { name: string; contentType: string; contentBase64: string }): Promise<{ id: string; name: string; size: number }> {
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    const sizeBytes = Math.ceil(file.contentBase64.length * 3 / 4);

    // Use direct POST for files < 3MB, upload session for larger
    if (sizeBytes < 3 * 1024 * 1024) {
      const body = {
        '@odata.type': '#microsoft.graph.taskFileAttachment',
        name: file.name,
        contentType: file.contentType,
        contentBytes: file.contentBase64,
      };
      const res = await this.client.graphFetch(
        `${graphTodoTaskPath(listId, taskId)}/attachments`,
        { method: 'POST', body: JSON.stringify(body) },
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Failed to upload attachment: ${res.status} ${errText}`);
      }
      const data = await res.json();
      return { id: data.id, name: data.name || file.name, size: data.size || sizeBytes };
    }

    // Large file: create upload session
    const sessionBody = {
      attachmentInfo: {
        attachmentType: 'file',
        name: file.name,
        size: sizeBytes,
      },
    };
    const sessionRes = await this.client.graphFetch(
      `${graphTodoTaskPath(listId, taskId)}/attachments/createUploadSession`,
      { method: 'POST', body: JSON.stringify(sessionBody) },
    );
    if (!sessionRes.ok) throw new Error(`Failed to create upload session: ${sessionRes.status}`);
    const sessionData = await sessionRes.json();
    const uploadUrl = sessionData.uploadUrl;

    // Upload in 4MB chunks
    const binaryContent = Buffer.from(file.contentBase64, 'base64');
    const chunkSize = 4 * 1024 * 1024;
    let offset = 0;
    let lastResponse: { id?: string; name?: string; size?: number } = {};

    while (offset < binaryContent.length) {
      const end = Math.min(offset + chunkSize, binaryContent.length);
      const chunk = binaryContent.subarray(offset, end);
      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(chunk.length),
          'Content-Range': `bytes ${offset}-${end - 1}/${binaryContent.length}`,
        },
        body: chunk,
      });
      if (!putRes.ok && putRes.status !== 200 && putRes.status !== 201) {
        throw new Error(`Upload chunk failed: ${putRes.status}`);
      }
      if (putRes.status === 200 || putRes.status === 201) {
        lastResponse = await putRes.json();
      }
      offset = end;
    }

    return {
      id: lastResponse.id || '',
      name: lastResponse.name || file.name,
      size: lastResponse.size || sizeBytes,
    };
  }

  async listAttachments(sourceId: string): Promise<Array<{ id: string; name: string; contentType: string; size: number }>> {
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    const res = await this.client.graphFetch(
      `${graphTodoTaskPath(listId, taskId)}/attachments`,
    );
    if (!res.ok) throw new Error(`Failed to list attachments: ${res.status}`);
    const data = await res.json();
    const items = data.value || [];
    return items.map((att: { id: string; name: string; contentType?: string; size?: number }) => ({
      id: att.id,
      name: att.name || 'Unnamed',
      contentType: att.contentType || 'application/octet-stream',
      size: att.size || 0,
    }));
  }

  async deleteAttachment(sourceId: string, attachmentId: string): Promise<void> {
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    const res = await this.client.graphFetch(
      `${graphTodoTaskPath(listId, taskId)}/attachments/${encodeURIComponent(attachmentId)}`,
      { method: 'DELETE' },
    );
    if (res.status === 404) return;
    if (!res.ok) throw new Error(`Failed to delete attachment: ${res.status}`);
  }

  async getAttachmentContent(sourceId: string, attachmentId: string): Promise<{ contentBase64: string; contentType: string }> {
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    const res = await this.client.graphFetch(
      `${graphTodoTaskPath(listId, taskId)}/attachments/${encodeURIComponent(attachmentId)}`,
    );
    if (!res.ok) throw new Error(`Failed to get attachment content: ${res.status}`);
    const data = await res.json();
    return {
      contentBase64: data.contentBytes || '',
      contentType: data.contentType || 'application/octet-stream',
    };
  }

  /**
   * Add a cross-reference note to a Microsoft Todo task by appending it to the body.
   * MS Todo has no native comments, so we append a separator and the note to the task's body.
   */
  async addComment(sourceId: string, body: string): Promise<void> {
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    const getRes = await this.client.graphFetch(`${graphTodoTaskPath(listId, taskId)}?$select=body`);
    if (!getRes.ok) throw new Error(`Failed to fetch task body: ${getRes.status}`);
    const data = await getRes.json();
    const currentContent: string = data.body?.content || '';
    const currentType: string = data.body?.contentType || 'text';
    const separator = currentContent ? '\n\n---\n' : '';
    const updatedContent = `${currentContent}${separator}${body}`;
    const patchRes = await this.client.graphFetch(graphTodoTaskPath(listId, taskId), {
      method: 'PATCH',
      body: JSON.stringify({ body: { content: updatedContent, contentType: currentType } }),
    });
    if (!patchRes.ok) throw new Error(`Failed to append comment to task: ${patchRes.status}`);
  }

  async addTagToTask(sourceId: string, tagName: string): Promise<void> {
    await this.addTagsToTask(sourceId, [tagName]);
  }

  async addTagsToTask(sourceId: string, tagNames: string[]): Promise<void> {
    if (!tagNames.length) return;
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    const hashtags = tagNames.map(name => `#${name.replace(/\s+/g, '-')}`);
    const res = await this.client.graphFetch(graphTodoTaskPath(listId, taskId));
    if (!res.ok) throw new Error(`Failed to fetch task for tag write-back: ${res.status}`);
    const data = await res.json();
    const currentTitle: string = data.title || '';
    const existingHashtags = new Set((currentTitle.match(/(?:^|\s)#(\w[\w-]*)/g) || []).map(m => m.trim().toLowerCase()));
    const newHashtags = hashtags.filter(h => !existingHashtags.has(h.toLowerCase()));
    if (!newHashtags.length) return;
    const updatedTitle = `${currentTitle} ${newHashtags.join(' ')}`;
    const patchRes = await this.client.graphFetch(graphTodoTaskPath(listId, taskId), { method: 'PATCH', body: JSON.stringify({ title: updatedTitle }) });
    if (!patchRes.ok) throw new Error(`Failed to write tags to task title: ${patchRes.status}`);
  }

  async removeTagFromTask(sourceId: string, tagName: string): Promise<void> {
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    const res = await this.client.graphFetch(graphTodoTaskPath(listId, taskId));
    if (!res.ok) throw new Error(`Failed to fetch task for tag removal: ${res.status}`);
    const data = await res.json();
    const currentTitle: string = data.title || '';
    const updatedTitle = removeMicrosoftTodoTitleTag(currentTitle, tagName);
    if (updatedTitle === currentTitle) return;
    const patchRes = await this.client.graphFetch(graphTodoTaskPath(listId, taskId), { method: 'PATCH', body: JSON.stringify({ title: updatedTitle }) });
    if (!patchRes.ok) throw new Error(`Failed to remove tag from task title: ${patchRes.status}`);
  }

  async renameList(sourceId: string, newName: string): Promise<void> {
    const res = await this.client.graphFetch(graphTodoListPath(sourceId), { method: 'PATCH', body: JSON.stringify({ displayName: newName }) });
    if (!res.ok) { const text = await res.text().catch(() => ''); throw new Error(`Failed to rename list: ${res.status} ${text}`); }
  }

  async createList(name: string): Promise<{ id: string; displayName: string }> {
    const { startsWithUnsafeEmoji } = await import('@/lib/validation/emoji-safety');
    if (startsWithUnsafeEmoji(name)) {
      throw new Error(`Cannot create list "${name}": name starts with an SMP emoji (U+10000+) which will be invisible to the Graph API. Use a BMP emoji (✅⚡⭐⚙️) or no emoji.`);
    }
    const res = await this.client.graphFetch('/me/todo/lists', { method: 'POST', body: JSON.stringify({ displayName: name }) });
    if (!res.ok) { const text = await res.text().catch(() => ''); throw new Error(`Failed to create list: ${res.status} ${text}`); }
    const data = await res.json();
    return { id: data.id, displayName: data.displayName };
  }

  async deleteList(sourceId: string): Promise<void> {
    const res = await this.client.graphFetch(graphTodoListPath(sourceId), { method: 'DELETE' });
    if (!res.ok && res.status !== 204) { const text = await res.text().catch(() => ''); throw new Error(`Failed to delete list: ${res.status} ${text}`); }
  }

  async moveTaskToList(sourceId: string, targetListSourceId: string): Promise<string> {
    let sourceTaskPath: string;
    let taskData: GraphTodoTask;
    try {
      const { listId, taskId } = parseParentTaskSourceId(sourceId);
      sourceTaskPath = graphTodoTaskPath(listId, taskId);
      const getRes = await this.client.graphFetch(sourceTaskPath);
      if (!getRes.ok) throw new Error(`Failed to read task: ${getRes.status}`);
      taskData = await getRes.json() as GraphTodoTask;
      if (taskData.recurrence) {
        const ownership = getTaskRecurrenceOwnership(
          mapGraphTask(taskData, listId, '', this.type, this.id).metadata,
        );
        if (!ownership) {
          throw new Error('Microsoft To Do recurrence ownership is missing');
        }
        for (const operation of ['create-series', 'delete-series'] as const) {
          assertConnectorRecurrenceWriteAllowed({
            contract: MICROSOFT_TODO_RECURRENCE_CONTRACT,
            operation,
            ownership,
          });
        }
      }
    } catch (error) {
      throw new MicrosoftTodoMoveNotStartedError(
        error instanceof Error ? error.message : 'Failed to prepare the Microsoft To Do move',
      );
    }

    const newTaskBody: Record<string, unknown> = {};
    if (taskData.title) newTaskBody.title = taskData.title;
    if (taskData.body) newTaskBody.body = taskData.body;
    if (taskData.importance) newTaskBody.importance = taskData.importance;
    if (taskData.status) newTaskBody.status = taskData.status;
    if (taskData.dueDateTime) newTaskBody.dueDateTime = taskData.dueDateTime;
    if (taskData.reminderDateTime) newTaskBody.reminderDateTime = taskData.reminderDateTime;
    if (taskData.completedDateTime) newTaskBody.completedDateTime = taskData.completedDateTime;
    if (taskData.recurrence) newTaskBody.recurrence = taskData.recurrence;
    if (taskData.isReminderOn != null) newTaskBody.isReminderOn = taskData.isReminderOn;
    if (taskData.categories) newTaskBody.categories = taskData.categories;

    const createRes = await this.client.graphFetchOnce(graphTodoTasksPath(targetListSourceId), { method: 'POST', body: JSON.stringify(newTaskBody) });
    if (!createRes.ok) throw new Error(`Failed to create task in target: ${createRes.status}`);
    const created: unknown = await createRes.json();
    const createdId: unknown = created && typeof created === 'object'
      ? Reflect.get(created, 'id') : undefined;
    if (typeof createdId !== 'string' || !createdId) {
      throw new Error('Microsoft To Do did not return the created task identity');
    }

    const delRes = await this.client.graphFetchOnce(sourceTaskPath, { method: 'DELETE' });
    if (!delRes.ok) throw new Error(`Failed to delete task from source list after move: ${delRes.status}`);

    return `${targetListSourceId}:${createdId}`;
  }

  private async assertRemoteRecurrenceWriteAllowed(
    listId: string,
    taskId: string,
    operation: RecurrenceWriteOperation,
  ): Promise<boolean> {
    const taskPath = graphTodoTaskPath(listId, taskId);
    const currentRes = await this.client.graphFetch(taskPath);
    if (currentRes.status === 404) return false;
    if (!currentRes.ok) {
      throw new Error(`Failed to verify recurrence ownership: ${currentRes.status}`);
    }
    const taskData = await currentRes.json() as GraphTodoTask;
    if (taskData.recurrence) {
      assertTaskRecurrenceWriteAllowed({
        contract: MICROSOFT_TODO_RECURRENCE_CONTRACT,
        operation,
        metadata: mapGraphTask(taskData, listId, '', this.type, this.id).metadata,
      });
    }
    return true;
  }

  async setMyDay(sourceId: string, isInMyDay: boolean): Promise<void> {
    const { listId, taskId } = parseParentTaskSourceId(sourceId);
    const today = getLocalToday() + 'T00:00:00Z';

    try {
      const res = await this.client.substrateFetch(`/tasks/${encodeURIComponent(taskId)}`, { method: 'PATCH', body: JSON.stringify({ CommittedDay: isInMyDay ? today : null }) });
      if (res.ok) return;
    } catch (err) {
      connectorLogger.warn({ err }, 'Substrate setMyDay failed, falling back to Graph beta');
    }

    const res = await this.client.graphBetaFetch(graphTodoTaskPath(listId, taskId), { method: 'PATCH', body: JSON.stringify({ isInMyDay }) });
    if (!res.ok) throw new Error(`Failed to set My Day: ${res.status}`);
  }

  async fetchMyDayTasks(date?: string): Promise<SubstrateMyDayTask[]> {
    const queryDate = date || getLocalToday();
    const res = await this.client.substrateFetch(`/myDayFeed/sections/tasks?date=${queryDate}`);
    if (!res.ok) return [];
    const data = await res.json();
    return data.Value || data.value || [];
  }

  async fetchMyDaySuggestions(): Promise<SubstrateMyDayTask[]> {
    const res = await this.client.substrateFetch('/myDayFeed/sections/suggestedTasks');
    if (!res.ok) return [];
    const data = await res.json();
    return data.Value || [];
  }

  async getLastSyncToken(): Promise<string | null> { return this.deltaToken; }

  // ─── Private helpers ──────────────────────────────────────────────────

  private async getListsToSync(): Promise<GraphTodoList[]> {
    let allLists: GraphTodoList[] = [];
    let url = '/me/todo/lists?$top=100';
    while (url) {
      const res = await this.client.graphFetch(url);
      if (!res.ok) throw new Error(`Failed to fetch lists: ${res.status}`);
      const data = await res.json();
      allLists = allLists.concat(data.value || []);
      url = data['@odata.nextLink'] ? data['@odata.nextLink'].replace(GRAPH_BASE_URL, '') : '';
    }

    if (allLists.length === 0) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const retryRes = await this.client.graphFetch('/me/todo/lists?$top=100');
      if (retryRes.ok) { allLists = (await retryRes.json()).value || []; }
    }

    const syncedIds = this.config?.syncedLists || [];
    if (syncedIds.length === 0) return allLists;
    return allLists.filter((list: GraphTodoList) => syncedIds.includes(list.id));
  }

  private async getDefaultListId(): Promise<string> {
    const lists = await this.getListsToSync();
    return lists[0]?.id || 'defaultList';
  }

  private async *fetchTasksFromList(
    listId: string,
    listName: string,
    since?: Date,
    wellKnownListName?: string,
  ): AsyncGenerator<TaskItem[], void, unknown> {
    const checkpoint = since ? this.taskDeltaLinks.get(listId) : undefined;
    const initialUrl = checkpoint
      ? checkpoint.replace(GRAPH_BASE_URL, '')
      : `${graphTodoTasksPath(listId)}/delta`;
    const recurringTasks: TaskItem[] = [];
    let url = initialUrl;
    let restartedExpiredCheckpoint = false;

    while (url) {
      const requestedUrl = url;
      const res = await this.client.graphFetch(url);
      if (res.status === 410 && checkpoint && !restartedExpiredCheckpoint) {
        restartedExpiredCheckpoint = true;
        url = `${graphTodoTasksPath(listId)}/delta`;
        connectorLogger.info({ listId }, 'Microsoft Todo delta checkpoint expired; rebuilding list baseline');
        continue;
      }
      if (!res.ok) {
        throw new Error(`Failed to fetch task delta from list ${listId}: ${res.status}`);
      }
      const data = await res.json() as {
        value?: Array<GraphTodoTask | GraphRemovedTodoTask>;
        '@odata.nextLink'?: string;
        '@odata.deltaLink'?: string;
      };
      const pageTasks: TaskItem[] = [];
      const graphTasks = (data.value || []).filter(
        (task): task is GraphTodoTask => !('@removed' in task),
      );
      const enrichments = await this.fetchTaskEnrichments(
        listId,
        graphTasks,
        wellKnownListName === 'flaggedEmails',
      );
      this.todoMetrics.deltaPages++;
      this.todoMetrics.deltaTasksReceived += graphTasks.length;
      this.todoMetrics.deltaRemovalsReceived += (data.value || []).length - graphTasks.length;

      for (const graphTask of data.value || []) {
        if ('@removed' in graphTask) {
          this.deletedTaskSourceIds.add(`${listId}:${graphTask.id}`);
          continue;
        }
        const checklistItems = enrichments.checklists.get(graphTask.id) ?? [];
        const linkedResources = enrichments.linkedResources.get(graphTask.id);
        if (linkedResources) graphTask.linkedResources = linkedResources;

        const task = mapGraphTask(graphTask, listId, listName, this.type, this.id, wellKnownListName);
        const checklistTasks = checklistItems.map(item =>
          mapChecklistItem(
            item,
            listId,
            graphTask.id,
            task.id,
            this.type,
            this.id,
            graphTask.createdDateTime,
            graphTask.lastModifiedDateTime,
          )
        );

        if (!graphTask.recurrence) {
          pageTasks.push(task, ...checklistTasks);
          continue;
        }
        // Delta checkpoints acknowledge every source ID, so dropping a same-title
        // occurrence here could permanently hide its completion from local sync.
        recurringTasks.push(task, ...checklistTasks);
      }

      url = data['@odata.nextLink']?.replace(GRAPH_BASE_URL, '') || '';
      const deltaLink = data['@odata.deltaLink'];
      if (!url && !deltaLink) {
        throw new Error(`Microsoft Todo delta response for list ${listId} did not include a continuation checkpoint`);
      }
      if (deltaLink) {
        this.pendingTaskDeltaLinks.set(listId, deltaLink);
      }
      connectorLogger.debug(
        { listId, pageTaskCount: pageTasks.length, continued: Boolean(url), requestWasCheckpoint: requestedUrl === checkpoint },
        'Fetched Microsoft Todo delta page',
      );
      yield pageTasks;
    }

    if (recurringTasks.length > 0) {
      yield resetRecurringSuccessorSubtasks(recurringTasks);
    }
  }

  private async fetchChecklistItems(
    listId: string,
    taskId: string,
    expandedItems: GraphChecklistItem[] | undefined,
    startUrl?: string,
  ): Promise<GraphChecklistItem[]> {
    const items = [...(expandedItems ?? [])];
    if (items.length > 0 && !startUrl) return items;

    let url = startUrl ?? `${graphTodoTaskPath(listId, taskId)}/checklistItems`;
    while (url) {
      const response = await this.client.graphFetch(url);
      if (!response.ok) {
        throw new Error(
          `Failed to fetch Todo checklist items: ${response.status}`,
        );
      }

      const data = await response.json() as {
        value?: GraphChecklistItem[];
        '@odata.nextLink'?: string;
      };
      items.push(...(data.value ?? []));
      url = data['@odata.nextLink']?.replace(GRAPH_BASE_URL, '') ?? '';
    }

    return items;
  }

  private async fetchLinkedResources(
    listId: string,
    taskId: string,
    expandedResources: GraphLinkedResource[] | undefined,
    startUrl?: string,
  ): Promise<GraphLinkedResource[]> {
    const resources = [...(expandedResources ?? [])];
    if (resources.length > 0 && !startUrl) return resources;

    let url = startUrl ?? `${graphTodoTaskPath(listId, taskId)}/linkedResources`;

    while (url) {
      const response = await this.client.graphFetch(url);
      if (!response.ok) {
        throw new Error(
          `Failed to fetch Todo linked resources: ${response.status}`,
        );
      }

      const data = await response.json() as {
        value?: GraphLinkedResource[];
        '@odata.nextLink'?: string;
      };
      resources.push(...(data.value ?? []));
      url = data['@odata.nextLink']?.replace(GRAPH_BASE_URL, '') ?? '';
    }

    return resources;
  }

  private async fetchTaskEnrichments(
    listId: string,
    tasks: GraphTodoTask[],
    includeLinkedResources: boolean,
  ): Promise<{
    checklists: Map<string, GraphChecklistItem[]>;
    linkedResources: Map<string, GraphLinkedResource[]>;
  }> {
    const checklists = new Map<string, GraphChecklistItem[]>();
    const linkedResources = new Map<string, GraphLinkedResource[]>();
    const requests: Array<{
      id: string;
      taskId: string;
      kind: 'checklist' | 'linked';
      url: string;
    }> = [];

    for (const task of tasks) {
      if (task.checklistItems?.length) {
        checklists.set(task.id, [...task.checklistItems]);
      } else {
        requests.push({
          id: `checklist-${requests.length}`,
          taskId: task.id,
          kind: 'checklist',
          url: `${graphTodoTaskPath(listId, task.id)}/checklistItems`,
        });
        this.todoMetrics.checklistTasksRequested++;
      }
      if (!includeLinkedResources) continue;
      if (task.linkedResources?.length) {
        linkedResources.set(task.id, [...task.linkedResources]);
      } else {
        requests.push({
          id: `linked-${requests.length}`,
          taskId: task.id,
          kind: 'linked',
          url: `${graphTodoTaskPath(listId, task.id)}/linkedResources`,
        });
        this.todoMetrics.linkedResourceTasksRequested++;
      }
    }

    const chunks: typeof requests[] = [];
    for (let index = 0; index < requests.length; index += GRAPH_BATCH_SUBREQUEST_LIMIT) {
      chunks.push(requests.slice(index, index + GRAPH_BATCH_SUBREQUEST_LIMIT));
    }

    let nextChunk = 0;
    const workers = Array.from(
      { length: Math.min(GRAPH_BATCH_CONCURRENCY, chunks.length) },
      async () => {
        while (nextChunk < chunks.length) {
          const chunk = chunks[nextChunk++];
          if (chunk.some(request => request.kind === 'checklist')) {
            this.todoMetrics.checklistBatchRequests++;
          }
          if (chunk.some(request => request.kind === 'linked')) {
            this.todoMetrics.linkedResourceBatchRequests++;
          }
          let response: Response;
          try {
            response = await this.client.graphFetch('/$batch', {
              method: 'POST',
              body: JSON.stringify({
                requests: chunk.map(request => ({
                  id: request.id,
                  method: 'GET',
                  url: request.url,
                })),
              }),
            });
          } catch (error) {
            connectorLogger.warn(
              { err: error, subrequestCount: chunk.length },
              'Microsoft Todo enrichment batch failed; retrying subrequests directly',
            );
            await this.fetchEnrichmentFallbacks(listId, chunk, checklists, linkedResources);
            continue;
          }
          if (!response.ok) {
            await this.fetchEnrichmentFallbacks(listId, chunk, checklists, linkedResources);
            continue;
          }
          const data = await response.json() as TodoGraphBatchResponse;
          const responses = new Map((data.responses ?? []).map(item => [item.id, item]));
          for (const request of chunk) {
            const result = responses.get(request.id);
            if (!result || result.status < 200 || result.status >= 300) {
              await this.fetchEnrichmentFallbacks(
                listId,
                [request],
                checklists,
                linkedResources,
              );
              continue;
            }
            const nextLink = result.body?.['@odata.nextLink']?.replace(GRAPH_BASE_URL, '');
            if (request.kind === 'checklist') {
              const items = (result.body?.value ?? []) as GraphChecklistItem[];
              checklists.set(
                request.taskId,
                nextLink
                  ? await this.fetchChecklistItems(
                      listId,
                      request.taskId,
                      items,
                      nextLink,
                    )
                  : items,
              );
            } else {
              const items = (result.body?.value ?? []) as GraphLinkedResource[];
              linkedResources.set(
                request.taskId,
                nextLink
                  ? await this.fetchLinkedResources(
                      listId,
                      request.taskId,
                      items,
                      nextLink,
                    )
                  : items,
              );
            }
          }
        }
      },
    );
    await Promise.all(workers);
    return { checklists, linkedResources };
  }

  private async fetchEnrichmentFallbacks(
    listId: string,
    requests: Array<{
      taskId: string;
      kind: 'checklist' | 'linked';
    }>,
    checklists: Map<string, GraphChecklistItem[]>,
    linkedResources: Map<string, GraphLinkedResource[]>,
  ): Promise<void> {
    let nextRequest = 0;
    const workers = Array.from(
      { length: Math.min(GRAPH_FALLBACK_CONCURRENCY, requests.length) },
      async () => {
        while (nextRequest < requests.length) {
          const request = requests[nextRequest++];
          if (request.kind === 'checklist') {
            this.todoMetrics.checklistFallbackRequests++;
            checklists.set(
              request.taskId,
              await this.fetchChecklistItems(listId, request.taskId, undefined),
            );
          } else {
            linkedResources.set(
              request.taskId,
              await this.fetchLinkedResources(listId, request.taskId, undefined),
            );
          }
        }
      },
    );
    await Promise.all(workers);
  }

  private createTodoMetrics(): SyncTodoMetrics {
    return {
      deltaPages: 0,
      deltaTasksReceived: 0,
      deltaRemovalsReceived: 0,
      checklistTasksRequested: 0,
      checklistBatchRequests: 0,
      checklistFallbackRequests: 0,
      linkedResourceTasksRequested: 0,
      linkedResourceBatchRequests: 0,
      checkpointsCommitted: 0,
      checkpointsDeferred: 0,
    };
  }

  private resetSyncMetrics(): void {
    this.graphMetrics = {
      requests: 0,
      retries: 0,
      failures: 0,
      rateLimited: 0,
      durationMs: 0,
    };
    this.todoMetrics = this.createTodoMetrics();
    this.deferredTaskDeltaLinks.clear();
  }

  private async *fetchTasksFromHiddenLists(
    graphListIds: Set<string>,
    since?: Date,
  ): AsyncGenerator<TaskItem[], void, unknown> {
    const folderNameCache = new Map<string, string>();
    const substratePasses = ['/tasks?$top=500', "/tasks?$top=500&$filter=Status eq 'Completed'"];

    for (const startUrl of substratePasses) {
      let taskUrl: string | null = startUrl;
      let pages = 0;
      while (taskUrl && pages < 50) {
        pages++;
        const res = await this.client.substrateFetch(taskUrl);
        if (!res.ok) break;
        const data = await res.json();
        const tasks = data.value || data.Value || [];
        if (tasks.length === 0) break;
        const pageTasks: TaskItem[] = [];

        for (const subTask of tasks) {
          const folderId = subTask.ParentFolderId;
          if (!folderId || graphListIds.has(folderId)) continue;
          if (since && subTask.LastModifiedDateTime) {
            if (new Date(subTask.LastModifiedDateTime) < since) continue;
          }

          if (!folderNameCache.has(folderId)) {
            folderNameCache.set(folderId, await this.resolveHiddenFolderName(folderId));
          }

          pageTasks.push(mapSubstrateTask(subTask, folderId, folderNameCache.get(folderId) || '[Hidden List]', this.type, this.id));
        }

        const nextLink = data['@odata.nextLink'] || data['@nextLink'] || '';
        taskUrl = nextLink ? nextLink.replace(SUBSTRATE_BASE_URL, '') : '';
        yield pageTasks;
      }
    }
  }

  private async resolveHiddenFolderName(folderId: string): Promise<string> {
    try {
      const res = await this.client.substrateFetch(`/taskfolders/${encodeURIComponent(folderId)}`);
      if (res.ok) {
        const data = await res.json();
        return data.Name || data.name || data.DisplayName || data.displayName || '[Hidden List]';
      }
    } catch { /* ignore */ }
    return '[Hidden List]';
  }

  private buildRecurrencePattern(pattern: string, startDate?: string) {
    const start = startDate || getLocalToday();
    return buildMicrosoftRecurrencePattern(pattern, start);
  }
}

export function buildMicrosoftRecurrencePattern(pattern: string, start: string) {
    const base = { range: { type: 'noEnd', startDate: start } };
    const [year, month, day] = start.split('-').map(Number);
    const startDate = new Date(Date.UTC(year, month - 1, day));
    const getDayName = () => {
      const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
      return days[startDate.getUTCDay()];
    };
    switch (pattern) {
      case 'daily': return { ...base, pattern: { type: 'daily', interval: 1 } };
      case 'weekdays': return { ...base, pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] } };
      case 'weekly': return { ...base, pattern: { type: 'weekly', interval: 1, daysOfWeek: [getDayName()] } };
      case 'biweekly': return { ...base, pattern: { type: 'weekly', interval: 2, daysOfWeek: [getDayName()] } };
      case 'monthly': return { ...base, pattern: { type: 'absoluteMonthly', interval: 1, dayOfMonth: day } };
      case 'yearly': return { ...base, pattern: { type: 'absoluteYearly', interval: 1, dayOfMonth: day, month } };
      default: {
        const intervalMatch = pattern.match(/^every (\d+) (days?|weeks?|months?|years?)$/i);
        if (intervalMatch) {
          const interval = Number(intervalMatch[1]);
          const unit = intervalMatch[2].toLowerCase().replace(/s$/, '');
          if (unit === 'day') return { ...base, pattern: { type: 'daily', interval } };
          if (unit === 'week') {
            return {
              ...base,
              pattern: { type: 'weekly', interval, daysOfWeek: [getDayName()] },
            };
          }
          if (unit === 'month') {
            return {
              ...base,
              pattern: { type: 'absoluteMonthly', interval, dayOfMonth: day },
            };
          }
          return {
            ...base,
            pattern: {
              type: 'absoluteYearly',
              interval,
              dayOfMonth: day,
              month,
            },
          };
        }

        const weeklyDaysMatch = pattern.match(/^(?:weekly|every (\d+) weeks?) \(([^)]+)\)$/i);
        if (weeklyDaysMatch) {
          const interval = weeklyDaysMatch[1] ? Number(weeklyDaysMatch[1]) : 1;
          const daysOfWeek = weeklyDaysMatch[2]
            .split(',')
            .map((day) => day.trim().toLowerCase());
          return { ...base, pattern: { type: 'weekly', interval, daysOfWeek } };
        }

        return undefined;
      }
    }
}

// ─── Factory ─────────────────────────────────────────────────────────

export const microsoftTodoFactory: ConnectorFactory = {
  create: () => new MicrosoftTodoConnector(),
};
