import { canonicalJson } from '@/db/persistence/value-codecs';
import { SourceRecurrenceWriteError } from '@/lib/recurrence/source-write-operation';
import type { GraphTodoTask } from './types';
import type { GraphClient } from './graph-client';
import { graphTodoTaskPath } from './resource-paths';

type GraphRecurrence = NonNullable<GraphTodoTask['recurrence']>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function matchesMicrosoftSourceRecurrence(
  actual: GraphRecurrence | null | undefined,
  desired: GraphRecurrence | null,
): boolean {
  if (desired === null) return actual === null;
  if (!actual) return false;
  const expectedPattern = { ...desired.pattern, daysOfWeek: [...(desired.pattern.daysOfWeek ?? [])].sort() };
  const actualPattern = { ...actual.pattern, daysOfWeek: [...(actual.pattern.daysOfWeek ?? [])].sort() };
  return canonicalJson(expectedPattern) === canonicalJson(actualPattern)
    && canonicalJson(desired.range) === canonicalJson(actual.range);
}

/**
 * Writes only the source rule. A rejected or ambiguous write must never be
 * automatically replayed; the caller owns the durable operation fence.
 */
export async function writeMicrosoftSourceRecurrence(input: {
  client: Pick<GraphClient, 'graphFetch' | 'graphFetchOnce'>;
  listId: string;
  taskId: string;
  expectedRecurrence: unknown;
  expectedModifiedAt: string;
  desiredRecurrence: GraphRecurrence | null;
  beforeDispatch: (current: GraphTodoTask) => Promise<boolean>;
}): Promise<GraphTodoTask> {
  const path = graphTodoTaskPath(input.listId, input.taskId);
  let current: GraphTodoTask;
  try {
    const currentResponse = await input.client.graphFetch(path);
    if (!currentResponse.ok) {
      throw new Error(`Microsoft To Do returned ${currentResponse.status}`);
    }
    current = await currentResponse.json() as GraphTodoTask;
  } catch {
    throw new SourceRecurrenceWriteError(
      'Could not read the Microsoft To Do task before writing',
      'not-written',
    );
  }
  if (current.id !== input.taskId
    || current.status === 'completed'
    || current.lastModifiedDateTime !== input.expectedModifiedAt
    || !isRecord(input.expectedRecurrence)
    || canonicalJson(current.recurrence) !== canonicalJson(input.expectedRecurrence)) {
    throw new SourceRecurrenceWriteError(
      'The source task changed; refresh it before editing recurrence',
      'not-written',
    );
  }
  const etag = current['@odata.etag'];
  if (!etag) {
    throw new SourceRecurrenceWriteError(
      'Microsoft To Do did not provide a revision for this task',
      'not-written',
    );
  }

  if (!await input.beforeDispatch(current)) {
    throw new SourceRecurrenceWriteError(
      'The source recurrence reservation changed before the write',
      'not-written',
    );
  }

  let response: Response;
  try {
    response = await input.client.graphFetchOnce(path, {
      method: 'PATCH',
      headers: { 'If-Match': etag },
      body: JSON.stringify({ recurrence: input.desiredRecurrence }),
    });
  } catch {
    throw new SourceRecurrenceWriteError(
      'The source update may have succeeded. Refresh and reconcile before trying again',
      'unknown',
    );
  }
  if (!response.ok) {
    const definitelyRejected = response.status >= 400 && response.status < 500
      && response.status !== 408 && response.status !== 429;
    throw new SourceRecurrenceWriteError(
      definitelyRejected
        ? `Microsoft To Do rejected the recurrence update (${response.status})`
        : 'The source update may have succeeded. Refresh and reconcile before trying again',
      definitelyRejected ? 'not-written' : 'unknown',
    );
  }

  let refreshed: GraphTodoTask;
  try {
    const readback = await input.client.graphFetch(path);
    if (!readback.ok) throw new Error('readback failed');
    refreshed = await readback.json() as GraphTodoTask;
  } catch {
    throw new SourceRecurrenceWriteError(
      'The source update could not be verified. Refresh and reconcile before trying again',
      'unknown',
    );
  }
  if (refreshed.id !== input.taskId
    || refreshed.status === 'completed'
    || !refreshed['@odata.etag']
    || refreshed['@odata.etag'] === etag
    || refreshed.createdDateTime !== current.createdDateTime
    || canonicalJson(refreshed.dueDateTime ?? null) !== canonicalJson(current.dueDateTime ?? null)
    || !Object.prototype.hasOwnProperty.call(refreshed, 'recurrence')
    || !matchesMicrosoftSourceRecurrence(refreshed.recurrence, input.desiredRecurrence)) {
    throw new SourceRecurrenceWriteError(
      'The source returned a different task or rule. Refresh and reconcile before trying again',
      'unknown',
    );
  }
  return refreshed;
}
