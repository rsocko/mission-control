import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { ApiErrors } from '@/lib/api-error';
import { getOrInitializeConnector } from '@/lib/connectors/runtime';
import { MicrosoftTodoConnector } from '@/lib/connectors/microsoft-todo';
import { buildSourceRecurrencePattern } from '@/lib/connectors/microsoft-todo/source-recurrence-pattern';
import { matchesMicrosoftSourceRecurrence } from '@/lib/connectors/microsoft-todo/source-recurrence-write';
import { mapGraphTask, parseSourceId } from '@/lib/connectors/microsoft-todo/task-transformer';
import type { GraphTodoTask } from '@/lib/connectors/microsoft-todo/types';
import { readRecurrenceMetadata, writeRecurrenceMetadata } from '@/lib/recurrence/canonical';
import { canonicalJson } from '@/db/persistence/value-codecs';
import { mapMicrosoftTodoRecurrence } from '@/lib/connectors/microsoft-todo/recurrence-mapper';
import {
  executeSourceRecurrenceWrite,
  SOURCE_RECURRENCE_OPERATION_KEY,
  SOURCE_RECURRENCE_PENDING,
} from '@/lib/recurrence/source-write-operation';
import { getTaskCorePersistence } from '@/lib/tasks/core/runtime';
import type { TaskWriteContext } from '@/lib/tasks/core/contracts';
import logger from '@/lib/logger';

type Operation = {
  token: string;
  requested: string | null;
  expectedModifiedAt: string;
  sourceId: string;
  createdAt: string;
  dueDate: string | null;
} & ({ phase: 'reserved' } | { phase: 'dispatching'; expectedEtag: string });

function readOperation(metadata: Record<string, unknown>): Operation | null {
  const value = metadata[SOURCE_RECURRENCE_OPERATION_KEY];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const token = Reflect.get(value, 'token');
  const requested = Reflect.get(value, 'requested');
  const expectedModifiedAt = Reflect.get(value, 'expectedModifiedAt');
  const sourceId = Reflect.get(value, 'sourceId');
  const createdAt = Reflect.get(value, 'createdAt');
  const dueDate = Reflect.get(value, 'dueDate');
  const phase = Reflect.get(value, 'phase');
  const expectedEtag = Reflect.get(value, 'expectedEtag');
  if (typeof token !== 'string'
    || (typeof requested !== 'string' && requested !== null)
    || typeof expectedModifiedAt !== 'string'
    || typeof sourceId !== 'string'
    || typeof createdAt !== 'string'
    || (typeof dueDate !== 'string' && dueDate !== null)) return null;
  const common = { token, requested, expectedModifiedAt, sourceId, createdAt, dueDate };
  if (phase === 'reserved') return { ...common, phase };
  if (phase === 'dispatching' && typeof expectedEtag === 'string' && expectedEtag) {
    return { ...common, phase, expectedEtag };
  }
  return null;
}

function nextVersion(previous: string): string {
  const previousTime = Date.parse(previous);
  return new Date(Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0))
    .toISOString();
}

async function resolveOperation(
  context: TaskWriteContext,
  operation: Operation,
  source: GraphTodoTask | null,
): Promise<boolean> {
  const persistence = await getTaskCorePersistence();
  const metadata = { ...context.task.metadata };
  delete metadata[SOURCE_RECURRENCE_OPERATION_KEY];
  let schedulePatch: { scheduledDate: string; recurrence: string | null; recurrenceMode: 'schedule' } | undefined;
  if (source) {
    const { listId } = parseSourceId(operation.sourceId);
    const mapped = mapGraphTask(
      source,
      listId,
      context.task.sourceListName ?? '',
      context.task.connectorType,
      context.task.connectorInstanceId,
    );
    metadata.recurrence = mapped.metadata.recurrence ?? null;
    metadata.recurrenceIdentity = mapped.metadata.recurrenceIdentity ?? null;
    metadata.graphLastModifiedDateTime = source.lastModifiedDateTime;
    Object.assign(metadata, writeRecurrenceMetadata(metadata, mapped.metadata.canonicalRecurrence ?? null));
    if (!mapped.metadata.canonicalRecurrence) delete metadata.canonicalRecurrence;
    if (context.schedule) {
      schedulePatch = {
        scheduledDate: context.schedule.scheduledDate,
        recurrence: mapped.metadata.recurrence ?? null,
        recurrenceMode: 'schedule',
      };
    }
  }
  const result = await persistence.mutations.mutateTask({
    taskId: context.task.id,
    expectedUpdatedAt: context.task.updatedAt,
    expectedStatusForTerminalTransition: null,
    sourceRecurrenceFence: { action: 'resolve', token: operation.token },
    now: nextVersion(context.task.updatedAt),
    patch: { syncStatus: 'synced', metadata },
    schedulePatch,
  });
  return result.kind === 'committed';
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const input: unknown = await request.json();
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return ApiErrors.badRequest('Invalid source recurrence request');
    }
    const action = Reflect.get(input, 'action');
    if (action !== 'write' && action !== 'reconcile') {
      return ApiErrors.badRequest('Invalid source recurrence action');
    }
    if (action === 'write'
      && process.env.MC_ENABLE_MICROSOFT_TODO_SOURCE_RECURRENCE_WRITES !== 'true') {
      return ApiErrors.forbidden('Microsoft To Do source recurrence editing is disabled');
    }
    const { id } = await params;
    const persistence = await getTaskCorePersistence();
    const context = await persistence.mutations.getTaskWriteContext(id);
    if (!context) return ApiErrors.notFound('Task');
    const task = context.task;
    if (task.connectorType !== 'microsoft-todo' || task.isChecklistItem
      || task.sourceId.startsWith('local:')) {
      return ApiErrors.forbidden('This task does not support Microsoft To Do source recurrence editing');
    }
    const parsed = readRecurrenceMetadata(task.metadata);
    if (parsed.status !== 'canonical' || !parsed.rule || parsed.rule.source.owner !== 'connector') {
      return ApiErrors.forbidden('This task does not have a supported source recurrence');
    }
    const connector = await getOrInitializeConnector(task.connectorInstanceId);
    if (!(connector instanceof MicrosoftTodoConnector)) {
      return ApiErrors.forbidden('The Microsoft To Do connector is unavailable');
    }

    if (action === 'reconcile') {
      const operation = readOperation(task.metadata);
      if (task.syncStatus !== SOURCE_RECURRENCE_PENDING || !operation
        || operation.sourceId !== task.sourceId) {
        return ApiErrors.badRequest('There is no source recurrence write to reconcile');
      }
      if (operation.phase === 'reserved') {
        if (!await resolveOperation(context, operation, null)) {
          return NextResponse.json({ error: 'Task changed during reconciliation', code: 'TASK_REVISION_CONFLICT' }, { status: 409 });
        }
        return NextResponse.json({ status: 'not-dispatched' });
      }
      const desired = buildSourceRecurrencePattern(parsed.rule, operation.requested);
      const observed = await connector.readSourceRecurrence(operation.sourceId);
      const { taskId } = parseSourceId(operation.sourceId);
      if (observed.id !== taskId || observed.status === 'completed'
        || !observed['@odata.etag']
        || observed['@odata.etag'] === operation.expectedEtag
        || observed.createdDateTime !== operation.createdAt
        || (observed.dueDateTime?.dateTime?.slice(0, 10) ?? null) !== operation.dueDate
        || !Object.prototype.hasOwnProperty.call(observed, 'recurrence')
        || !matchesMicrosoftSourceRecurrence(observed.recurrence, desired)) {
        return NextResponse.json({
          error: 'The source does not confirm the requested rule. The operation remains locked; do not retry the write.',
          code: 'SOURCE_RECURRENCE_OUTCOME_UNKNOWN',
        }, { status: 409 });
      }
      if (!await resolveOperation(context, operation, observed)) {
        return NextResponse.json({ error: 'Task changed during reconciliation', code: 'TASK_REVISION_CONFLICT' }, { status: 409 });
      }
      return NextResponse.json({ status: 'committed' });
    }

    const requested = Reflect.get(input, 'recurrence');
    const expectedUpdatedAt = Reflect.get(input, 'expectedUpdatedAt');
    if ((typeof requested !== 'string' && requested !== null)
      || typeof expectedUpdatedAt !== 'string') {
      return ApiErrors.badRequest('A recurrence and task revision are required');
    }
    if (task.updatedAt !== expectedUpdatedAt) {
      return NextResponse.json({ error: 'Task changed; refresh it before editing', code: 'TASK_REVISION_CONFLICT' }, { status: 409 });
    }
    const expectedModifiedAt = task.metadata.graphLastModifiedDateTime;
    if (typeof expectedModifiedAt !== 'string') {
      return ApiErrors.badRequest('Refresh this task from Microsoft To Do before editing');
    }
    let desired: NonNullable<GraphTodoTask['recurrence']> | null;
    try {
      desired = buildSourceRecurrencePattern(parsed.rule, requested);
    } catch (error) {
      return ApiErrors.badRequest(error instanceof Error ? error.message : 'Invalid recurrence');
    }
    if (desired) {
      const desiredRule = mapMicrosoftTodoRecurrence({
        recurrence: desired,
        connectorType: task.connectorType,
        connectorInstanceId: task.connectorInstanceId,
        providerTaskId: parseSourceId(task.sourceId).taskId,
        dueDate: task.dueDate ?? undefined,
        createdAt: task.createdAt,
        timezone: parsed.rule.semantics.timezone.id,
        legacyLabel: requested!,
      });
      if (canonicalJson(desiredRule.semantics.pattern)
        === canonicalJson(parsed.rule.semantics.pattern)) {
        return ApiErrors.badRequest('Choose a different source recurrence');
      }
    }
    const operation: Operation = {
      token: randomUUID(), requested, expectedModifiedAt, sourceId: task.sourceId,
      createdAt: task.createdAt, dueDate: task.dueDate?.slice(0, 10) ?? null,
      phase: 'reserved',
    };
    const reservedAt = nextVersion(task.updatedAt);
    const reservedMetadata = { ...task.metadata, [SOURCE_RECURRENCE_OPERATION_KEY]: operation };
    let reservedContext: TaskWriteContext = {
      ...context,
      task: { ...task, updatedAt: reservedAt, syncStatus: SOURCE_RECURRENCE_PENDING, metadata: reservedMetadata },
    };
    const result = await executeSourceRecurrenceWrite({
      async reserve() {
        const reserved = await persistence.mutations.mutateTask({
          taskId: id,
          expectedUpdatedAt: task.updatedAt,
          expectedStatusForTerminalTransition: null,
          now: reservedAt,
          sourceRecurrenceFence: { action: 'reserve', token: operation.token },
          patch: { syncStatus: SOURCE_RECURRENCE_PENDING, metadata: reservedMetadata },
        });
        return reserved.kind === 'committed';
      },
      async releaseRejected() {
        return resolveOperation(reservedContext, operation, null);
      },
      async commit(source) {
        return resolveOperation(reservedContext, operation, source);
      },
    }, () => connector.writeSourceRecurrence(task.sourceId, {
      expectedRecurrence: parsed.rule!.source.owner === 'connector' ? parsed.rule!.source.raw : null,
      expectedModifiedAt,
      desiredRecurrence: desired,
      async beforeDispatch(current) {
        const etag = current['@odata.etag'];
        if (!etag || current.createdDateTime !== operation.createdAt
          || (current.dueDateTime?.dateTime?.slice(0, 10) ?? null) !== operation.dueDate) return false;
        const dispatched: Operation = { ...operation, phase: 'dispatching', expectedEtag: etag };
        const metadata = { ...reservedContext.task.metadata, [SOURCE_RECURRENCE_OPERATION_KEY]: dispatched };
        const now = nextVersion(reservedContext.task.updatedAt);
        const updated = await persistence.mutations.mutateTask({
          taskId: id,
          expectedUpdatedAt: reservedContext.task.updatedAt,
          expectedStatusForTerminalTransition: null,
          now,
          sourceRecurrenceFence: { action: 'dispatch', token: operation.token },
          patch: { syncStatus: SOURCE_RECURRENCE_PENDING, metadata },
        });
        if (updated.kind !== 'committed') return false;
        reservedContext = { ...reservedContext, task: updated.task };
        return true;
      },
    }));
    if (result.status === 'committed') return NextResponse.json(result);
    return NextResponse.json(result, { status: result.status === 'rejected' ? 400 : 409 });
  } catch (error) {
    logger.error({ err: error }, 'Microsoft To Do source recurrence operation failed');
    return NextResponse.json({
      error: 'The source recurrence operation could not be completed. Refresh the task before retrying.',
    }, { status: 500 });
  }
}
