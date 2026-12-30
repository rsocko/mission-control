import { NextResponse } from 'next/server';
import { getOrInitializeConnector } from '@/lib/connectors/runtime';
import logger from '@/lib/logger';
import { getConnectorCapabilities, isConnectorEnabled } from '@/lib/connectors/capabilities';
import { ApiErrors } from '@/lib/api-error';
import { resolveTaskEditPolicy } from '@/lib/tasks/edit-policy';
import { isDemoMode } from '@/lib/mode';
import { isSourceListSelected } from '@/lib/connectors/source-list-selection';
import { getConnectorManagementPersistence } from '@/lib/connectors/management-service';
import { getTaskCorePersistence } from '@/lib/tasks/core/runtime';
import { moveMicrosoftTodoTaskWithFence, nextSourceMoveVersion } from '@/lib/connectors/microsoft-todo/fenced-list-move';
import { SOURCE_LIST_MOVE_OPERATION_KEY, SOURCE_RECURRENCE_PENDING } from '@/lib/recurrence/source-write-operation';

/** Reads one field off a decoded JSON body without widening it to `any`. */
function readField(body: unknown, key: string): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  return Object.getOwnPropertyDescriptor(body, key)?.value;
}

/**
 * POST /api/tasks/[id]/move-to-list — Move a task to a different list within the same connector.
 *
 * Body: { targetListId: string }
 *
 * Every validating read runs first, then at most one remote move happens, and
 * only then is the local row finalized — so a failed remote move never leaves
 * a task pointing at a list it was never moved to.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const body: unknown = await request.json();
    const action = readField(body, 'action');
    if (action === 'reconcile') {
      const persistence = await getTaskCorePersistence();
      const context = await persistence.mutations.getTaskWriteContext(id);
      if (!context) return ApiErrors.notFound('Task');
      const operation = context.task.metadata[SOURCE_LIST_MOVE_OPERATION_KEY];
      const token = readField(operation, 'token');
      if (context.task.connectorType !== 'microsoft-todo'
        || context.task.syncStatus !== SOURCE_RECURRENCE_PENDING
        || readField(operation, 'sourceId') !== context.task.sourceId
        || typeof token !== 'string') {
        return ApiErrors.badRequest('There is no Microsoft To Do list move to reconcile');
      }
      if (readField(operation, 'phase') !== 'reserved') {
        return NextResponse.json({
          error: 'The move may have reached Microsoft To Do. Check both lists; it cannot be retried or unlocked automatically.',
          code: 'SOURCE_LIST_MOVE_OUTCOME_UNKNOWN',
        }, { status: 409 });
      }
      const metadata = { ...context.task.metadata };
      delete metadata[SOURCE_LIST_MOVE_OPERATION_KEY];
      const resolved = await persistence.mutations.mutateTask({
        taskId: id,
        expectedUpdatedAt: context.task.updatedAt,
        expectedStatusForTerminalTransition: null,
        now: nextSourceMoveVersion(context.task.updatedAt),
        sourceRecurrenceFence: { action: 'resolve-move', token },
        patch: { syncStatus: 'synced', metadata },
      });
      if (resolved.kind !== 'committed') {
        return NextResponse.json({ error: 'Task changed during reconciliation' }, { status: 409 });
      }
      return NextResponse.json({ status: 'not-dispatched', updatedAt: resolved.task.updatedAt });
    }
    if (action !== undefined && action !== 'move') {
      return ApiErrors.badRequest('Invalid move action');
    }
    const targetListId = readField(body, 'targetListId');

    if (typeof targetListId !== 'string' || !targetListId) {
      return NextResponse.json(
        { error: 'targetListId is required' },
        { status: 400 }
      );
    }

    // Fetch the task
    const persistence = await getTaskCorePersistence();
    const task = await persistence.organization.getTaskMoveToListContext(id);
    if (!task) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    const localIdentity = task.sourceId.startsWith('local:') || task.connectorType === 'local';
    const [caps, connectorEnabled] = localIdentity
      ? [null, true] as const
      : await Promise.all([
          getConnectorCapabilities(task.connectorInstanceId),
          isConnectorEnabled(task.connectorInstanceId),
        ]);
    const editPolicy = resolveTaskEditPolicy({
      sourceId: task.sourceId,
      connectorType: task.connectorType,
      connectorEnabled,
      forceLocal: isDemoMode(),
    }, caps);
    if (!editPolicy.sourceMoveSupported) {
      return ApiErrors.forbidden(editPolicy.sourceMoveReason ?? 'This task cannot be moved within its source');
    }

    // Fetch the target list to get its sourceId (the remote list ID)
    const management = await getConnectorManagementPersistence();
    const targetList = await management.getSourceList(targetListId);
    if (!targetList) {
      return NextResponse.json({ error: 'Target list not found' }, { status: 404 });
    }
    if (targetList.connectorInstanceId !== task.connectorInstanceId) {
      return ApiErrors.badRequest('Target list must belong to the task source');
    }
    if (task.connectorType === 'microsoft-todo' && targetList.sourceId === task.sourceListId) {
      return ApiErrors.badRequest('Task is already in this list');
    }
    const targetConnector = await management.getConnector(targetList.connectorInstanceId);
    if (!targetConnector || !isSourceListSelected(targetConnector, targetList)) {
      return ApiErrors.badRequest('Target list is not selected for sync');
    }

    const previousSourceListId = task.sourceListId;
    let previousListId: string | null = null;
    if (previousSourceListId) {
      const snapshot = await management.getConnectorListSnapshot(task.connectorInstanceId);
      previousListId = snapshot.sourceLists
        .find((list) => list.sourceId === previousSourceListId)?.id ?? null;
    }

    let newSourceId: string | undefined;
    if (editPolicy.sourceModel !== 'mc-owned') {
      const connector = await getOrInitializeConnector(task.connectorInstanceId);
      if (!connector?.moveTaskToList) {
        return ApiErrors.forbidden('The upstream source does not support moving this task');
      }
      if (task.connectorType === 'microsoft-todo') {
        const result = await moveMicrosoftTodoTaskWithFence({
          persistence,
          connector,
          taskId: id,
          sourceId: task.sourceId,
          sourceListId: task.sourceListId,
          connectorInstanceId: task.connectorInstanceId,
          targetListId: targetList.sourceId,
        });
        if (result.status === 'moved') {
          return NextResponse.json({ success: true, newSourceId: result.sourceId, previousListId });
        }
        if (result.status === 'busy') {
          return NextResponse.json({ error: 'Task has an ongoing change; refresh it before moving' }, { status: 409 });
        }
        if (result.status === 'rejected') {
          return NextResponse.json({ error: result.message }, { status: 502 });
        }
        return NextResponse.json({
          error: 'The Microsoft To Do move could not be confirmed. Do not retry; check both lists. The task remains locked for investigation.',
          code: 'SOURCE_LIST_MOVE_OUTCOME_UNKNOWN',
        }, { status: 409 });
      }
      try {
        const result = await connector.moveTaskToList(task.sourceId, targetList.sourceId);
        if (result) {
          newSourceId = result;
        }
      } catch (remoteErr) {
        logger.error({ err: remoteErr, taskId: id }, 'Remote task move failed');
        return NextResponse.json({ error: 'Failed to move task at its source' }, { status: 502 });
      }
    }

    // Update local DB — sourceListId stores the remote list ID (sourceId), not DB id
    await persistence.organization.finalizeTaskMoveToList({
      taskId: id,
      sourceListId: targetList.sourceId,
      sourceId: newSourceId ?? null,
      updatedAt: new Date().toISOString(),
    });

    return NextResponse.json({ success: true, newSourceId, previousListId });
  } catch (error) {
    logger.error({ err: error, taskId: id }, 'Failed to move task to list');
    return ApiErrors.internal('Failed to move task', error);
  }
}
