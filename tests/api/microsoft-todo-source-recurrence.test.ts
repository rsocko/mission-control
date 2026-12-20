import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskMutationRequest, TaskWriteContext } from '@/lib/tasks/core/contracts';
import {
  SourceRecurrenceWriteError,
  sourceRecurrenceFenceAllows,
} from '@/lib/recurrence/source-write-operation';
import { mapGraphTask } from '@/lib/connectors/microsoft-todo/task-transformer';
import type { GraphTodoTask } from '@/lib/connectors/microsoft-todo/types';

const mocks = vi.hoisted(() => ({
  getPersistence: vi.fn(),
  getConnector: vi.fn(),
  write: vi.fn(),
  read: vi.fn(),
}));

vi.mock('@/lib/tasks/core/runtime', () => ({ getTaskCorePersistence: mocks.getPersistence }));
vi.mock('@/lib/connectors/runtime', () => ({ getOrInitializeConnector: mocks.getConnector }));
vi.mock('@/lib/connectors/capabilities', () => ({
  getConnectorCapabilities: vi.fn(async () => ({ write: true })),
  isConnectorEnabled: vi.fn(async () => true),
}));
vi.mock('@/lib/connectors/microsoft-todo', () => ({
  MicrosoftTodoConnector: class {
    writeSourceRecurrence = mocks.write;
    readSourceRecurrence = mocks.read;
  },
}));

import { MicrosoftTodoConnector } from '@/lib/connectors/microsoft-todo';
import { GET } from '@/app/api/tasks/[id]/route';
import { POST } from '@/app/api/tasks/[id]/source-recurrence/route';

const original: GraphTodoTask = {
  id: 'remote-task',
  '@odata.etag': 'W/"1"',
  title: 'Water plants',
  status: 'notStarted',
  importance: 'normal',
  createdDateTime: '2026-03-01T14:00:00Z',
  lastModifiedDateTime: '2026-03-01T14:00:00Z',
  dueDateTime: { dateTime: '2026-03-02T09:00:00', timeZone: 'UTC' },
  recurrence: {
    pattern: { type: 'daily', interval: 1 },
    range: { type: 'noEnd', startDate: '2026-03-02' },
  },
};

function request(input: object) {
  return new Request('http://localhost/api/tasks/task/source-recurrence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

describe('Microsoft To Do source recurrence endpoint', () => {
  let context: TaskWriteContext;
  const params = { params: Promise.resolve({ id: 'task' }) };
  beforeEach(() => {
    vi.stubEnv('MC_ENABLE_MICROSOFT_TODO_SOURCE_RECURRENCE_WRITES', undefined);
    const mapped = mapGraphTask(original, 'list', 'Tasks', 'microsoft-todo', 'connector');
    context = {
      task: {
        ...mapped,
        id: 'task',
        dueDate: '2026-03-02',
        description: null,
        completedAt: null,
        localDisposition: 'active',
        planningHorizon: null,
        recurrenceGeneratedFromTaskId: null,
        parentId: null,
        sourceListId: 'list',
        sourceListName: 'Tasks',
        assignee: null,
        microStatus: null,
        statusReason: null,
        syncStatus: 'synced',
        lastSyncedAt: original.lastModifiedDateTime,
        pushCount: 0,
        pushRetryCount: 0,
        kanbanColumn: null,
        kanbanOrder: null,
        snoozedUntil: null,
        reminderAt: null,
        reminderRelative: null,
        reminderDueTime: null,
        effort: null,
        isBulkImport: false,
      },
      schedule: null,
      tagIds: [],
      tagNamesById: {},
      fieldStates: [],
      wasAutoCompletedByReconciliation: false,
    };
    mocks.getConnector.mockResolvedValue(new MicrosoftTodoConnector());
    mocks.getPersistence.mockResolvedValue({
      details: {
        getTaskDetail: async () => ({ task: context.task, schedule: null }),
      },
      mutations: {
        getTaskWriteContext: async () => context,
        mutateTask: async (input: TaskMutationRequest) => {
          if (context.task.updatedAt !== input.expectedUpdatedAt
            || !sourceRecurrenceFenceAllows(context.task, input.patch, input.sourceRecurrenceFence)) {
            return { kind: 'revision-conflict', currentUpdatedAt: context.task.updatedAt };
          }
          context = {
            ...context,
            task: { ...context.task, ...input.patch, updatedAt: input.now },
          };
          return { kind: 'committed', task: context.task, recurrenceNextTaskId: null };
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('offers editing for supported active tasks without an opt-in flag', async () => {
    delete context.task.metadata.graphLastModifiedDateTime;
    const getTask = () => GET(new Request('http://localhost/api/tasks/task'), params);
    const response = await getTask();
    expect(response.status).toBe(200);
    expect((await response.json()).task.sourceRecurrenceWrite.available).toBe(true);

    context = { ...context, task: { ...context.task, status: 'done' } };
    const completed = await getTask();
    expect((await completed.json()).task.sourceRecurrenceWrite.available).toBe(false);
  });

  it('keeps hidden-list tasks read-only without a Graph revision', async () => {
    context.task.metadata.isHiddenList = true;
    delete context.task.metadata.graphLastModifiedDateTime;
    const response = await GET(new Request('http://localhost/api/tasks/task'), params);
    expect((await response.json()).task.sourceRecurrenceWrite.available).toBe(false);
    const write = await POST(request({
      action: 'write', recurrence: null, expectedUpdatedAt: context.task.updatedAt,
    }), params);
    expect(write.status).toBe(403);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('writes an existing source rule without a stored Graph revision', async () => {
    delete context.task.metadata.graphLastModifiedDateTime;
    mocks.write.mockImplementation(async (_sourceId, input: {
      expectedModifiedAt: string | null;
      beforeDispatch: (task: GraphTodoTask) => Promise<boolean>;
    }) => {
      expect(input.expectedModifiedAt).toBeNull();
      expect(await input.beforeDispatch(original)).toBe(true);
      return { ...original, '@odata.etag': 'W/"2"', recurrence: null };
    });
    const response = await POST(request({
      action: 'write', recurrence: null, expectedUpdatedAt: context.task.updatedAt,
    }), params);
    expect(response.status).toBe(200);
    expect(mocks.write).toHaveBeenCalledOnce();
    expect(context.task.metadata.graphLastModifiedDateTime).toBe(original.lastModifiedDateTime);
    expect(context.task.syncStatus).toBe('synced');
  });

  it('does not dispatch a different occurrence when the stored revision is missing', async () => {
    delete context.task.metadata.graphLastModifiedDateTime;
    mocks.write.mockImplementation(async (_sourceId, input: {
      beforeDispatch: (task: GraphTodoTask) => Promise<boolean>;
    }) => {
      expect(await input.beforeDispatch({
        ...original,
        dueDateTime: { dateTime: '2026-03-03T09:00:00', timeZone: 'UTC' },
      })).toBe(false);
      throw new SourceRecurrenceWriteError('The source task changed', 'not-written');
    });
    const response = await POST(request({
      action: 'write', recurrence: null, expectedUpdatedAt: context.task.updatedAt,
    }), params);
    expect(response.status).toBe(400);
    expect(context.task.syncStatus).toBe('synced');
    expect(context.task.metadata.sourceRecurrenceWrite).toBeUndefined();
  });

  it('reserves, writes once, then stores the verified provider rule', async () => {
    mocks.write.mockImplementation(async (_sourceId, input: { beforeDispatch: (task: GraphTodoTask) => Promise<boolean> }) => {
      expect(context.task.syncStatus).toBe('source_recurrence_pending');
      expect(await input.beforeDispatch(original)).toBe(true);
      return {
        ...original,
        '@odata.etag': 'W/"2"',
        lastModifiedDateTime: '2026-03-01T15:00:00Z',
        recurrence: { ...original.recurrence!, pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday'] } },
      };
    });
    const response = await POST(request({
      action: 'write',
      recurrence: 'weekly',
      expectedUpdatedAt: context.task.updatedAt,
    }), params);
    expect(response.status).toBe(200);
    expect(mocks.write).toHaveBeenCalledOnce();
    expect(context.task.syncStatus).toBe('synced');
    expect(context.task.metadata.canonicalRecurrence?.source.owner).toBe('connector');
    expect(context.task.metadata.recurrence).toBe('weekly');
    expect(context.task.metadata.sourceRecurrenceWrite).toBeUndefined();
  });

  it('keeps an ambiguous write fenced and reconciles without replaying it', async () => {
    delete context.task.metadata.graphLastModifiedDateTime;
    mocks.write.mockImplementation(async (_sourceId, input: { beforeDispatch: (task: GraphTodoTask) => Promise<boolean> }) => {
      expect(await input.beforeDispatch(original)).toBe(true);
      throw new SourceRecurrenceWriteError('timeout', 'unknown');
    });
    const response = await POST(request({
      action: 'write',
      recurrence: null,
      expectedUpdatedAt: context.task.updatedAt,
    }), params);
    expect(response.status).toBe(409);
    expect(context.task.syncStatus).toBe('source_recurrence_pending');
    mocks.read.mockResolvedValue({ ...original, '@odata.etag': 'W/"2"', recurrence: null });
    const recovered = await POST(request({ action: 'reconcile' }), params);
    expect(recovered.status).toBe(200);
    expect(mocks.write).toHaveBeenCalledOnce();
    expect(context.task.syncStatus).toBe('synced');
    expect(context.task.metadata.canonicalRecurrence).toBeUndefined();
  });

  it('keeps the fence when the source does not prove the desired outcome', async () => {
    mocks.write.mockImplementation(async (_sourceId, input: { beforeDispatch: (task: GraphTodoTask) => Promise<boolean> }) => {
      expect(await input.beforeDispatch(original)).toBe(true);
      throw new Error('connection lost');
    });
    await POST(request({ action: 'write', recurrence: null, expectedUpdatedAt: context.task.updatedAt }), params);
    mocks.read.mockResolvedValue(original);
    expect((await POST(request({ action: 'reconcile' }), params)).status).toBe(409);
    expect(context.task.syncStatus).toBe('source_recurrence_pending');
    expect(mocks.write).toHaveBeenCalledOnce();
  });
});
