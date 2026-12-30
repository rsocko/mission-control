import { describe, expect, it, vi } from 'vitest';
import { matchesMicrosoftSourceRecurrence, writeMicrosoftSourceRecurrence } from '@/lib/connectors/microsoft-todo/source-recurrence-write';
import { SourceRecurrenceWriteError } from '@/lib/recurrence/source-write-operation';
import type { GraphClient } from '@/lib/connectors/microsoft-todo/graph-client';
import type { GraphTodoTask } from '@/lib/connectors/microsoft-todo/types';

const original = {
  pattern: { type: 'daily', interval: 1 },
  range: { type: 'noEnd', startDate: '2026-12-20' },
};
const updated = {
  pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday'] },
  range: { type: 'noEnd', startDate: '2026-12-20' },
};
const task: GraphTodoTask = {
  id: 'task-1',
  '@odata.etag': 'W/"revision-1"',
  title: 'Test',
  status: 'notStarted',
  importance: 'normal',
  createdDateTime: '2026-12-20T00:00:00Z',
  lastModifiedDateTime: '2026-12-20T00:00:00Z',
  recurrence: original,
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status });
}

function request(graphFetch: GraphClient['graphFetch'], desired = updated) {
  return writeMicrosoftSourceRecurrence({
    client: { graphFetch, graphFetchOnce: graphFetch },
    listId: 'list-1',
    taskId: 'task-1',
    expectedRecurrence: original,
    expectedModifiedAt: task.lastModifiedDateTime,
    desiredRecurrence: desired,
    beforeDispatch: async () => true,
  });
}

describe('Microsoft source recurrence writes', () => {
  it('accepts Graph default pattern fields but rejects changed rule semantics', () => {
    const graphPattern = {
      ...updated.pattern,
      index: 'first',
      month: 0,
      dayOfMonth: 0,
      firstDayOfWeek: 'sunday',
    };
    expect(matchesMicrosoftSourceRecurrence({ ...updated, pattern: graphPattern }, updated)).toBe(true);
    expect(matchesMicrosoftSourceRecurrence({
      ...updated, pattern: { ...graphPattern, daysOfWeek: ['tuesday'] },
    }, updated)).toBe(false);
    expect(matchesMicrosoftSourceRecurrence({
      ...updated, pattern: { ...graphPattern, firstDayOfWeek: 'monday' },
    }, updated)).toBe(false);
    const extendedPattern = { ...graphPattern, providerExtension: true };
    expect(matchesMicrosoftSourceRecurrence({ ...updated, pattern: extendedPattern }, updated)).toBe(false);
  });

  it('checks the live rule and ETag when the local revision is missing', async () => {
    const graphFetch = vi.fn<GraphClient['graphFetch']>()
      .mockResolvedValueOnce(json(task))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ ...task, '@odata.etag': 'W/"revision-2"', recurrence: updated }));
    await expect(writeMicrosoftSourceRecurrence({
      client: { graphFetch, graphFetchOnce: graphFetch },
      listId: 'list-1',
      taskId: 'task-1',
      expectedRecurrence: original,
      expectedModifiedAt: null,
      desiredRecurrence: updated,
      beforeDispatch: async () => true,
    })).resolves.toMatchObject({ recurrence: updated });
    expect(graphFetch.mock.calls[1][1]).toMatchObject({
      method: 'PATCH',
      headers: { 'If-Match': 'W/"revision-1"' },
    });
  });

  it('does not write a changed live rule when the local revision is missing', async () => {
    const graphFetch = vi.fn<GraphClient['graphFetch']>().mockResolvedValue(json({ ...task, recurrence: updated }));
    const graphFetchOnce = vi.fn<GraphClient['graphFetchOnce']>();
    await expect(writeMicrosoftSourceRecurrence({
      client: { graphFetch, graphFetchOnce },
      listId: 'list-1',
      taskId: 'task-1',
      expectedRecurrence: original,
      expectedModifiedAt: null,
      desiredRecurrence: updated,
      beforeDispatch: async () => true,
    })).rejects.toMatchObject({ outcome: 'not-written' });
    expect(graphFetchOnce).not.toHaveBeenCalled();
  });

  it('uses the source revision and verifies the returned rule', async () => {
    const graphFetch = vi.fn<GraphClient['graphFetch']>()
      .mockResolvedValueOnce(json(task))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ ...task, '@odata.etag': 'W/"revision-2"', recurrence: updated }));

    await expect(request(graphFetch)).resolves.toMatchObject({ recurrence: updated });
    expect(graphFetch).toHaveBeenCalledTimes(3);
    expect(graphFetch.mock.calls[1][1]).toMatchObject({
      method: 'PATCH',
      headers: { 'If-Match': 'W/"revision-1"' },
      body: JSON.stringify({ recurrence: updated }),
    });
  });

  it('confirms a write when Graph returns its default pattern fields', async () => {
    const graphFetch = vi.fn<GraphClient['graphFetch']>()
      .mockResolvedValueOnce(json(task))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({
        ...task,
        '@odata.etag': 'W/"revision-2"',
        recurrence: {
          ...updated,
          pattern: {
            ...updated.pattern,
            firstDayOfWeek: 'sunday',
            index: 'first',
            dayOfMonth: 0,
            month: 0,
          },
        },
      }));
    await expect(request(graphFetch)).resolves.toMatchObject({
      '@odata.etag': 'W/"revision-2"',
    });
  });

  it('requires a live ETag even when the local revision is missing', async () => {
    const graphFetch = vi.fn<GraphClient['graphFetch']>().mockResolvedValue(json({
      ...task, '@odata.etag': undefined,
    }));
    const graphFetchOnce = vi.fn<GraphClient['graphFetchOnce']>();
    await expect(writeMicrosoftSourceRecurrence({
      client: { graphFetch, graphFetchOnce },
      listId: 'list-1',
      taskId: 'task-1',
      expectedRecurrence: original,
      expectedModifiedAt: null,
      desiredRecurrence: updated,
      beforeDispatch: async () => true,
    })).rejects.toMatchObject({ outcome: 'not-written' });
    expect(graphFetchOnce).not.toHaveBeenCalled();
  });

  it('clears only after confirming the source returns null', async () => {
    const graphFetch = vi.fn<GraphClient['graphFetch']>()
      .mockResolvedValueOnce(json(task))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ ...task, '@odata.etag': 'W/"revision-2"', recurrence: null }));
    await expect(writeMicrosoftSourceRecurrence({
      client: { graphFetch, graphFetchOnce: graphFetch },
      listId: 'list-1',
      taskId: 'task-1',
      expectedRecurrence: original,
      expectedModifiedAt: task.lastModifiedDateTime,
      desiredRecurrence: null,
      beforeDispatch: async () => true,
    })).resolves.toMatchObject({ recurrence: null });
  });

  it('rejects a stale source without issuing a write', async () => {
    const graphFetch = vi.fn<GraphClient['graphFetch']>().mockResolvedValue(json({ ...task, recurrence: updated }));
    await expect(request(graphFetch)).rejects.toMatchObject({ outcome: 'not-written' });
    expect(graphFetch).toHaveBeenCalledTimes(1);
  });

  it('does not dispatch after its durable reservation was released', async () => {
    const graphFetch = vi.fn<GraphClient['graphFetch']>().mockResolvedValue(json(task));
    const graphFetchOnce = vi.fn<GraphClient['graphFetchOnce']>();
    await expect(writeMicrosoftSourceRecurrence({
      client: { graphFetch, graphFetchOnce },
      listId: 'list-1',
      taskId: 'task-1',
      expectedRecurrence: original,
      expectedModifiedAt: task.lastModifiedDateTime,
      desiredRecurrence: updated,
      beforeDispatch: async () => false,
    })).rejects.toMatchObject({ outcome: 'not-written' });
    expect(graphFetchOnce).not.toHaveBeenCalled();
  });

  it('does not retry an uncertain write', async () => {
    const graphFetch = vi.fn<GraphClient['graphFetch']>()
      .mockResolvedValueOnce(json(task))
      .mockRejectedValueOnce(new Error('timeout'));
    await expect(request(graphFetch)).rejects.toMatchObject({
      name: 'SourceRecurrenceWriteError',
      outcome: 'unknown',
    } satisfies Partial<SourceRecurrenceWriteError>);
    expect(graphFetch).toHaveBeenCalledTimes(2);
  });

  it('treats a missing clear readback as unknown', async () => {
    const withoutRecurrence = { ...task };
    delete withoutRecurrence.recurrence;
    const graphFetch = vi.fn<GraphClient['graphFetch']>()
      .mockResolvedValueOnce(json(task))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json(withoutRecurrence));
    await expect(writeMicrosoftSourceRecurrence({
      client: { graphFetch, graphFetchOnce: graphFetch },
      listId: 'list-1',
      taskId: 'task-1',
      expectedRecurrence: original,
      expectedModifiedAt: task.lastModifiedDateTime,
      desiredRecurrence: null,
      beforeDispatch: async () => true,
    })).rejects.toMatchObject({ outcome: 'unknown' });
  });

  it('does not confirm a changed occurrence or an unchanged source revision', async () => {
    for (const readback of [
      { ...task, recurrence: updated },
      { ...task, '@odata.etag': 'W/"revision-2"', recurrence: updated, dueDateTime: {
        dateTime: '2026-12-21T09:00:00', timeZone: 'UTC',
      } },
    ]) {
      const graphFetch = vi.fn<GraphClient['graphFetch']>()
        .mockResolvedValueOnce(json(task))
        .mockResolvedValueOnce(json({}))
        .mockResolvedValueOnce(json(readback));
      await expect(request(graphFetch)).rejects.toMatchObject({ outcome: 'unknown' });
    }
  });
});
