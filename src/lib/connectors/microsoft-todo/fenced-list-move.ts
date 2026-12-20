import { randomUUID } from 'node:crypto';
import type { IConnector } from '@/lib/connectors';
import type { TaskCorePersistence } from '@/lib/tasks/core/contracts';
import logger from '@/lib/logger';
import { SOURCE_LIST_MOVE_OPERATION_KEY, SOURCE_RECURRENCE_PENDING } from '@/lib/recurrence/source-write-operation';
import { MicrosoftTodoMoveNotStartedError } from './source-list-move';

export function nextSourceMoveVersion(previous: string): string {
  const previousTime = Date.parse(previous);
  return new Date(Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0)).toISOString();
}

export type FencedListMoveResult =
  | { status: 'moved'; sourceId: string }
  | { status: 'busy' }
  | { status: 'rejected'; message: string }
  | { status: 'unknown' };

export async function moveMicrosoftTodoTaskWithFence(input: {
  persistence: TaskCorePersistence;
  connector: IConnector;
  taskId: string;
  sourceId: string;
  sourceListId: string | null;
  connectorInstanceId: string;
  targetListId: string;
}): Promise<FencedListMoveResult> {
  const { persistence, connector, taskId, sourceId, sourceListId, connectorInstanceId, targetListId } = input;
  if (!connector.moveTaskToList) return { status: 'rejected', message: 'The source cannot move tasks' };
  const context = await persistence.mutations.getTaskWriteContext(taskId);
  if (!context || context.task.connectorType !== 'microsoft-todo'
    || context.task.sourceId !== sourceId
    || context.task.connectorInstanceId !== connectorInstanceId
    || context.task.sourceListId !== sourceListId) return { status: 'busy' };

  const token = randomUUID();
  const reservedAt = nextSourceMoveVersion(context.task.updatedAt);
  const operation = { token, sourceId, targetListId, reservedAt, phase: 'reserved' };
  const metadata = { ...context.task.metadata, [SOURCE_LIST_MOVE_OPERATION_KEY]: operation };
  const reserved = await persistence.mutations.mutateTask({
    taskId,
    expectedUpdatedAt: context.task.updatedAt,
    expectedStatusForTerminalTransition: null,
    now: reservedAt,
    sourceRecurrenceFence: { action: 'reserve-move', token },
    patch: { syncStatus: SOURCE_RECURRENCE_PENDING, metadata },
  });
  if (reserved.kind !== 'committed') return { status: 'busy' };

  const dispatchMetadata = {
    ...metadata,
    [SOURCE_LIST_MOVE_OPERATION_KEY]: { ...operation, phase: 'dispatching' },
  };
  const dispatched = await persistence.mutations.mutateTask({
    taskId,
    expectedUpdatedAt: reserved.task.updatedAt,
    expectedStatusForTerminalTransition: null,
    now: nextSourceMoveVersion(reserved.task.updatedAt),
    sourceRecurrenceFence: { action: 'dispatch-move', token },
    patch: { syncStatus: SOURCE_RECURRENCE_PENDING, metadata: dispatchMetadata },
  });
  if (dispatched.kind !== 'committed') return { status: 'busy' };

  const finish = async (result?: string): Promise<boolean> => {
    const resolvedMetadata = { ...dispatched.task.metadata };
    delete resolvedMetadata[SOURCE_LIST_MOVE_OPERATION_KEY];
    const resolved = await persistence.mutations.mutateTask({
      taskId,
      expectedUpdatedAt: dispatched.task.updatedAt,
      expectedStatusForTerminalTransition: null,
      now: nextSourceMoveVersion(dispatched.task.updatedAt),
      sourceRecurrenceFence: { action: 'resolve-move', token },
      patch: {
        syncStatus: 'synced',
        metadata: resolvedMetadata,
        ...(result ? { sourceId: result, sourceListId: targetListId } : {}),
      },
    });
    return resolved.kind === 'committed';
  };
  try {
    const result = await connector.moveTaskToList(sourceId, targetListId);
    if (!result || !await finish(result)) throw new Error('The local move could not be confirmed');
    return { status: 'moved', sourceId: result };
  } catch (error) {
    logger.error({ err: error, taskId }, 'Microsoft To Do list move failed');
    if (error instanceof MicrosoftTodoMoveNotStartedError) {
      try {
        if (await finish()) return { status: 'rejected', message: error.message };
      } catch (releaseError) {
        logger.error({ err: releaseError, taskId }, 'Failed to release Microsoft To Do list move');
      }
    }
    return { status: 'unknown' };
  }
}
