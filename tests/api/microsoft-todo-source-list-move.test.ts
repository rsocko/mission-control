import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskMutationRequest } from '@/lib/tasks/core/contracts';
import { sourceRecurrenceFenceAllows } from '@/lib/recurrence/source-write-operation';
import { MicrosoftTodoMoveNotStartedError } from '@/lib/connectors/microsoft-todo/source-list-move';

const mocks = vi.hoisted(() => ({
  getPersistence: vi.fn(),
  getConnector: vi.fn(),
  move: vi.fn(),
  getManagement: vi.fn(),
}));

vi.mock('@/lib/tasks/core/runtime', () => ({ getTaskCorePersistence: mocks.getPersistence }));
vi.mock('@/lib/connectors/runtime', () => ({ getOrInitializeConnector: mocks.getConnector }));
vi.mock('@/lib/connectors/management-service', () => ({ getConnectorManagementPersistence: mocks.getManagement }));
vi.mock('@/lib/connectors/capabilities', () => ({
  getConnectorCapabilities: vi.fn().mockResolvedValue({}),
  isConnectorEnabled: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/lib/tasks/edit-policy', () => ({
  resolveTaskEditPolicy: () => ({ sourceMoveSupported: true, sourceModel: 'source-owned' }),
}));
vi.mock('@/lib/mode', () => ({ isDemoMode: () => false }));
vi.mock('@/lib/connectors/source-list-selection', () => ({ isSourceListSelected: () => true }));

import { POST } from '@/app/api/tasks/[id]/move-to-list/route';

function request(body: object = { targetListId: 'target' }) {
  return new Request('http://localhost/api/tasks/task/move-to-list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('Microsoft To Do list move fencing', () => {
  let task: {
    id: string;
    sourceId: string;
    connectorType: string;
    connectorInstanceId: string;
    sourceListId: string;
    syncStatus: string;
    status: string;
    updatedAt: string;
    metadata: Record<string, unknown>;
  };
  let dispatchGate: Promise<void> | null;
  let dispatchWaiting: (() => void) | null;
  const params = { params: Promise.resolve({ id: 'task' }) };

  beforeEach(() => {
    vi.clearAllMocks();
    dispatchGate = null;
    dispatchWaiting = null;
    task = {
      id: 'task', sourceId: 'old:task', connectorType: 'microsoft-todo',
      connectorInstanceId: 'connector', sourceListId: 'old', syncStatus: 'synced',
      status: 'todo', updatedAt: '2026-03-01T14:00:00.000Z', metadata: {},
    };
    mocks.getConnector.mockResolvedValue({ moveTaskToList: mocks.move });
    mocks.getManagement.mockResolvedValue({
      getSourceList: async () => ({ sourceId: 'new', connectorInstanceId: 'connector' }),
      getConnector: async () => ({}),
      getConnectorListSnapshot: async () => ({ sourceLists: [{ id: 'previous', sourceId: 'old' }] }),
    });
    mocks.getPersistence.mockResolvedValue({
      organization: { getTaskMoveToListContext: async () => ({ ...task }) },
      mutations: {
        getTaskWriteContext: async () => ({ task: { ...task } }),
        mutateTask: async (input: TaskMutationRequest) => {
          if (input.sourceRecurrenceFence?.action === 'dispatch-move' && dispatchGate) {
            dispatchWaiting?.();
            await dispatchGate;
          }
          if (task.updatedAt !== input.expectedUpdatedAt
            || !sourceRecurrenceFenceAllows(task, input.patch, input.sourceRecurrenceFence)) {
            return { kind: 'revision-conflict', currentUpdatedAt: task.updatedAt };
          }
          task = { ...task, ...input.patch, sourceListId: input.patch.sourceListId ?? task.sourceListId, updatedAt: input.now };
          return { kind: 'committed', task: { ...task } };
        },
      },
    });
  });

  it('rejects a move while a source recurrence write is reserved', async () => {
    task.syncStatus = 'source_recurrence_pending';
    task.metadata = { sourceRecurrenceWrite: { token: 'rule', phase: 'reserved' } };
    expect((await POST(request(), params)).status).toBe(409);
    expect(mocks.move).not.toHaveBeenCalled();
  });

  it('reserves before remote dispatch and finalizes the identity atomically', async () => {
    let started!: () => void;
    let complete!: (value: string) => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    mocks.move.mockImplementationOnce(() => {
      started();
      return new Promise<string>((resolve) => { complete = resolve; });
    });
    const response = POST(request(), params);
    await entered;
    expect(task.syncStatus).toBe('source_recurrence_pending');
    expect(sourceRecurrenceFenceAllows(task, {
      syncStatus: 'source_recurrence_pending',
      metadata: { sourceRecurrenceWrite: { token: 'rule', phase: 'reserved' } },
    }, { action: 'reserve', token: 'rule' })).toBe(false);
    complete('new:task');
    expect((await response).status).toBe(200);
    expect(task).toMatchObject({ syncStatus: 'synced', sourceId: 'new:task', sourceListId: 'new', metadata: {} });
  });

  it('releases a move rejected before any remote mutation', async () => {
    mocks.move.mockRejectedValueOnce(new MicrosoftTodoMoveNotStartedError('Recurring source tasks cannot be moved'));
    expect((await POST(request(), params)).status).toBe(502);
    expect(task).toMatchObject({ syncStatus: 'synced', sourceId: 'old:task', metadata: {} });
  });

  it('retains the fence on an ambiguous remote outcome and never retries', async () => {
    mocks.move.mockRejectedValueOnce(new Error('connection lost'));
    const response = await POST(request(), params);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'SOURCE_LIST_MOVE_OUTCOME_UNKNOWN' });
    expect(task.syncStatus).toBe('source_recurrence_pending');
    expect(task.metadata.sourceListMoveWrite).toBeDefined();
    expect((await POST(request(), params)).status).toBe(409);
    expect(mocks.move).toHaveBeenCalledOnce();
    expect((await POST(request({ action: 'reconcile' }), params)).status).toBe(409);
    expect(task.syncStatus).toBe('source_recurrence_pending');
  });

  it('can safely release a reservation that never reached dispatch', async () => {
    task.syncStatus = 'source_recurrence_pending';
    task.metadata = {
      sourceListMoveWrite: { token: 'move', sourceId: 'old:task', phase: 'reserved' },
    };
    const response = await POST(request({ action: 'reconcile' }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'not-dispatched' });
    expect(task).toMatchObject({ syncStatus: 'synced', sourceId: 'old:task', metadata: {} });
    expect(mocks.move).not.toHaveBeenCalled();
  });

  it('does not dispatch if recovery releases the reservation first', async () => {
    let release!: () => void;
    const entered = new Promise<void>((resolve) => { dispatchWaiting = resolve; });
    dispatchGate = new Promise<void>((resolve) => { release = resolve; });
    const move = POST(request(), params);
    await entered;
    expect((await POST(request({ action: 'reconcile' }), params)).status).toBe(200);
    release();
    expect((await move).status).toBe(409);
    expect(task.syncStatus).toBe('synced');
    expect(mocks.move).not.toHaveBeenCalled();
  });
});
