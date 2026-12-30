export class SourceRecurrenceWriteError extends Error {
  constructor(
    message: string,
    readonly outcome: 'not-written' | 'unknown',
  ) {
    super(message);
    this.name = 'SourceRecurrenceWriteError';
  }
}

export const SOURCE_RECURRENCE_PENDING = 'source_recurrence_pending';
export const SOURCE_RECURRENCE_OPERATION_KEY = 'sourceRecurrenceWrite';
export const SOURCE_LIST_MOVE_OPERATION_KEY = 'sourceListMoveWrite';

export type SourceRecurrenceFence =
  | { readonly action: 'reserve'; readonly token: string }
  | { readonly action: 'dispatch'; readonly token: string }
  | { readonly action: 'resolve'; readonly token: string }
  | { readonly action: 'reserve-move'; readonly token: string }
  | { readonly action: 'dispatch-move'; readonly token: string }
  | { readonly action: 'resolve-move'; readonly token: string };

function operationToken(
  metadata: Record<string, unknown> | undefined,
  key = SOURCE_RECURRENCE_OPERATION_KEY,
): unknown {
  const operation = metadata?.[key];
  return operation && typeof operation === 'object' && !Array.isArray(operation)
    ? Reflect.get(operation, 'token')
    : undefined;
}

function operationPhase(
  metadata: Record<string, unknown> | undefined,
  key = SOURCE_RECURRENCE_OPERATION_KEY,
): unknown {
  const operation = metadata?.[key];
  return operation && typeof operation === 'object' && !Array.isArray(operation)
    ? Reflect.get(operation, 'phase')
    : undefined;
}

/**
 * Validate the durable transition inside the same transaction as the task
 * mutation. A reservation is never eligible for the generic push retry queue.
 */
export function sourceRecurrenceFenceAllows(
  current: { syncStatus: string; status: string; metadata: Record<string, unknown> },
  patch: { syncStatus?: string; metadata?: Record<string, unknown>; sourceId?: string; sourceListId?: string | null },
  fence?: SourceRecurrenceFence,
): boolean {
  if ((patch.sourceId !== undefined || patch.sourceListId !== undefined)
    && fence?.action !== 'resolve-move') return false;
  if (!fence) {
    return current.syncStatus !== SOURCE_RECURRENCE_PENDING
      && patch.syncStatus !== SOURCE_RECURRENCE_PENDING;
  }
  if (fence.action === 'reserve-move') {
    return current.syncStatus === 'synced'
      && operationToken(current.metadata) === undefined
      && current.metadata[SOURCE_LIST_MOVE_OPERATION_KEY] === undefined
      && patch.syncStatus === SOURCE_RECURRENCE_PENDING
      && operationToken(patch.metadata, SOURCE_LIST_MOVE_OPERATION_KEY) === fence.token
      && operationPhase(patch.metadata, SOURCE_LIST_MOVE_OPERATION_KEY) === 'reserved';
  }
  if (fence.action === 'dispatch-move') {
    return current.syncStatus === SOURCE_RECURRENCE_PENDING
      && operationToken(current.metadata, SOURCE_LIST_MOVE_OPERATION_KEY) === fence.token
      && operationPhase(current.metadata, SOURCE_LIST_MOVE_OPERATION_KEY) === 'reserved'
      && patch.syncStatus === SOURCE_RECURRENCE_PENDING
      && operationToken(patch.metadata, SOURCE_LIST_MOVE_OPERATION_KEY) === fence.token
      && operationPhase(patch.metadata, SOURCE_LIST_MOVE_OPERATION_KEY) === 'dispatching';
  }
  if (fence.action === 'resolve-move') {
    return current.syncStatus === SOURCE_RECURRENCE_PENDING
      && operationToken(current.metadata, SOURCE_LIST_MOVE_OPERATION_KEY) === fence.token
      && current.metadata[SOURCE_RECURRENCE_OPERATION_KEY] === undefined
      && patch.syncStatus === 'synced'
      && patch.metadata?.[SOURCE_LIST_MOVE_OPERATION_KEY] === undefined
      && patch.metadata?.[SOURCE_RECURRENCE_OPERATION_KEY] === undefined;
  }
  if (fence.action === 'reserve') {
    return current.syncStatus === 'synced'
      && current.status !== 'done'
      && current.status !== 'cancelled'
      && operationToken(current.metadata) === undefined
      && current.metadata[SOURCE_LIST_MOVE_OPERATION_KEY] === undefined
      && patch.syncStatus === SOURCE_RECURRENCE_PENDING
      && operationToken(patch.metadata) === fence.token
      && operationPhase(patch.metadata) === 'reserved';
  }
  if (fence.action === 'dispatch') {
    return current.syncStatus === SOURCE_RECURRENCE_PENDING
      && operationToken(current.metadata) === fence.token
      && current.metadata[SOURCE_LIST_MOVE_OPERATION_KEY] === undefined
      && operationPhase(current.metadata) === 'reserved'
      && patch.syncStatus === SOURCE_RECURRENCE_PENDING
      && operationToken(patch.metadata) === fence.token
      && operationPhase(patch.metadata) === 'dispatching';
  }
  return current.syncStatus === SOURCE_RECURRENCE_PENDING
    && operationToken(current.metadata) === fence.token
    && patch.syncStatus === 'synced'
    && operationToken(patch.metadata) === undefined;
}

/**
 * A reservation is durable before dispatch. A process crash, timeout, or
 * failed readback leaves it in place for reconciliation, never blind retry.
 */
export interface SourceRecurrenceWriteStore<TResult> {
  reserve(): Promise<boolean>;
  releaseRejected(): Promise<boolean>;
  commit(result: TResult): Promise<boolean>;
}

export type SourceRecurrenceWriteResult =
  | { status: 'committed' }
  | { status: 'busy' }
  | { status: 'rejected'; message: string }
  | { status: 'unknown'; message: string };

export async function executeSourceRecurrenceWrite<TResult>(
  store: SourceRecurrenceWriteStore<TResult>,
  write: () => Promise<TResult>,
): Promise<SourceRecurrenceWriteResult> {
  if (!await store.reserve()) return { status: 'busy' };

  let result: TResult;
  try {
    result = await write();
  } catch (error) {
    if (error instanceof SourceRecurrenceWriteError && error.outcome === 'not-written') {
      try {
        if (await store.releaseRejected()) return { status: 'rejected', message: error.message };
      } catch {
        // Do not report a safely released reservation if persistence failed.
      }
    }
    return {
      status: 'unknown',
      message: 'The source update could not be confirmed. Reconcile it before trying again.',
    };
  }
  try {
    if (await store.commit(result)) return { status: 'committed' };
  } catch {
    // The durable reservation intentionally remains if local persistence fails.
  }
  return {
    status: 'unknown',
    message: 'The source changed, but the local update could not be confirmed. Reconcile it before trying again.',
  };
}
