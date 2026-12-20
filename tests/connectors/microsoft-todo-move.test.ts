import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectorConfig } from '@/types';

vi.mock('@/db', () => ({
  default: {
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(),
      })),
    })),
  },
}));

vi.mock('@/db/schema', () => ({
  connectorConfigs: { id: 'id' },
}));

vi.mock('@/lib/auth', () => ({
  getValidToken: vi.fn(async () => 'test-token'),
  getSubstrateToken: vi.fn(async () => 'test-token'),
  invalidateToken: vi.fn(),
}));

const config = {
  id: 'todo-test',
  type: 'microsoft-todo',
  name: 'Microsoft Todo',
  enabled: true,
  syncMode: 'poll',
  pollIntervalMinutes: 5,
  capabilities: {
    read: true,
    write: true,
    delete: true,
    sync: true,
    subtasks: true,
    lists: true,
    tags: true,
    tagWriteBack: true,
  },
  credentials: {},
  settings: {},
  syncedLists: [],
} satisfies ConnectorConfig;

describe('Microsoft To Do list moves', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('preserves and URL-encodes opaque list and task IDs', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = input.toString();
      calls.push({ url, init });

      if (init?.method === 'POST') {
        return Response.json({ id: 'created/task-id' }, { status: 201 });
      }
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return Response.json({
        title: 'Move me',
        status: 'notStarted',
        importance: 'normal',
      });
    }));

    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    const newSourceId = await connector.moveTaskToList(
      'AQMk/source+=:AAMk/task+=',
      'AQMk/target+=',
    );

    expect(calls.map(({ url }) => url)).toEqual([
      'https://graph.microsoft.com/v1.0/me/todo/lists/AQMk%2Fsource%2B%3D/tasks/AAMk%2Ftask%2B%3D',
      'https://graph.microsoft.com/v1.0/me/todo/lists/AQMk%2Ftarget%2B%3D/tasks',
      'https://graph.microsoft.com/v1.0/me/todo/lists/AQMk%2Fsource%2B%3D/tasks/AAMk%2Ftask%2B%3D',
    ]);
    expect(newSourceId).toBe('AQMk/target+=:created/task-id');
  });

  it('does not retry a possibly successful task creation', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') throw new Error('connection lost');
      return Response.json({ title: 'Move me', status: 'notStarted', importance: 'normal' });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await expect(connector.moveTaskToList('old:task', 'new')).rejects.toThrow('connection lost');
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(0);
  });

  it('reports an unconfirmed move when source deletion fails', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') return Response.json({ id: 'copy' }, { status: 201 });
      if (init?.method === 'DELETE') return new Response(null, { status: 500 });
      return Response.json({ title: 'Move me', status: 'notStarted', importance: 'normal' });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await expect(connector.moveTaskToList('old:task', 'new')).rejects.toThrow('Failed to delete task');
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1);
  });

  it('rejects moving a provider-owned recurring task before any mutation', async () => {
    const fetchMock = vi.fn(async () => Response.json({
      id: 'task', title: 'Recurring', status: 'notStarted', importance: 'normal',
      createdDateTime: '2026-03-01T00:00:00Z', lastModifiedDateTime: '2026-03-01T00:00:00Z',
      recurrence: { pattern: { type: 'daily', interval: 1 }, range: { type: 'noEnd', startDate: '2026-03-01' } },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const { MicrosoftTodoMoveNotStartedError } = await import('@/lib/connectors/microsoft-todo/source-list-move');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await expect(connector.moveTaskToList('old:task', 'new')).rejects.toBeInstanceOf(MicrosoftTodoMoveNotStartedError);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('uses the same encoded identity for attachments', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      calls.push(input.toString());
      return Response.json({ value: [] });
    }));

    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await expect(connector.listAttachments(
      'AQMk/source+=:AAMk/task+=',
    )).resolves.toEqual([]);
    expect(calls).toEqual([
      'https://graph.microsoft.com/v1.0/me/todo/lists/AQMk%2Fsource%2B%3D/tasks/AAMk%2Ftask%2B%3D/attachments',
    ]);
  });

  it('encodes the task identity in both My Day write paths', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = input.toString();
      calls.push({ url, init });
      return new Response(null, {
        status: url.startsWith('https://substrate.office.com') ? 400 : 200,
      });
    }));

    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await connector.setMyDay('AQMk/source+=:AAMk/task+=', true);

    expect(calls.map(({ url }) => url)).toEqual([
      'https://substrate.office.com/todob2/api/v1/tasks/AAMk%2Ftask%2B%3D',
      'https://graph.microsoft.com/beta/me/todo/lists/AQMk%2Fsource%2B%3D/tasks/AAMk%2Ftask%2B%3D',
    ]);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      CommittedDay: expect.stringMatching(/T00:00:00Z$/),
    });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ isInMyDay: true });
  });

  it('keeps checklist-item IDs out of parent task paths', async () => {
    const { parseSourceId } = await import(
      '@/lib/connectors/microsoft-todo/task-transformer'
    );

    expect(parseSourceId('list-id:task-id:checklist/item')).toEqual({
      listId: 'list-id',
      taskId: 'task-id',
      checklistItemId: 'checklist/item',
    });
    expect(() => parseSourceId('missing-separator')).toThrow(
      'Invalid Microsoft To Do task source ID',
    );
    expect(() => parseSourceId('list-only:')).toThrow(
      'Invalid Microsoft To Do task source ID',
    );
  });

  it('deletes checklist items without deleting their parent task', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: input.toString(), init });
      return new Response(null, { status: 204 });
    }));

    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await connector.deleteTask('AQMk/source+=:AAMk/task+=:check/item+=');

    expect(calls).toEqual([{
      url: 'https://graph.microsoft.com/v1.0/me/todo/lists/AQMk%2Fsource%2B%3D/tasks/AAMk%2Ftask%2B%3D/checklistItems/check%2Fitem%2B%3D',
      init: expect.objectContaining({ method: 'DELETE' }),
    }]);
  });

  it('routes promoted checklist updates through the checklist endpoint', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: input.toString(), init });
      return Response.json({
        id: 'check/item+=',
        displayName: 'Promoted item',
        isChecked: false,
      });
    }));

    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await expect(connector.updateTask(
      'AQMk/source+=:AAMk/task+=:check/item+=',
      { title: 'Promoted item', status: 'todo', priority: 'high' },
    )).resolves.toMatchObject({
      sourceId: 'AQMk/source+=:AAMk/task+=:check/item+=',
      title: 'Promoted item',
      isChecklistItem: true,
    });
    expect(calls).toEqual([{
      url: 'https://graph.microsoft.com/v1.0/me/todo/lists/AQMk%2Fsource%2B%3D/tasks/AAMk%2Ftask%2B%3D/checklistItems/check%2Fitem%2B%3D',
      init: expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ displayName: 'Promoted item', isChecked: false }),
      }),
    }]);
  });

  it('routes promoted checklist completion through the checklist endpoint', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: input.toString(), init });
      return Response.json({
        id: 'check/item+=',
        displayName: 'Promoted item',
        isChecked: true,
      });
    }));

    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await connector.completeTask('AQMk/source+=:AAMk/task+=:check/item+=');

    expect(calls).toEqual([{
      url: 'https://graph.microsoft.com/v1.0/me/todo/lists/AQMk%2Fsource%2B%3D/tasks/AAMk%2Ftask%2B%3D/checklistItems/check%2Fitem%2B%3D',
      init: expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ isChecked: true }),
      }),
    }]);
  });

  it('rejects checklist identities in parent-only operations', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await expect(connector.listAttachments(
      'AQMk/source+=:AAMk/task+=:check/item+=',
    )).rejects.toThrow(
      'Microsoft To Do checklist item ID cannot be used as a parent task ID',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('denies provider-owned recurrence create and update writes but allows deletion', async () => {
    const providerTask = {
      id: 'provider-task',
      title: 'Provider series',
      status: 'notStarted',
      importance: 'normal',
      createdDateTime: '2026-09-01T00:00:00Z',
      lastModifiedDateTime: '2026-09-01T00:00:00Z',
      recurrence: {
        pattern: { type: 'daily', interval: 1 },
        range: { type: 'noEnd', startDate: '2026-09-01' },
      },
    };
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: input.toString(), init });
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return Response.json(providerTask);
    }));
    const { mapGraphTask } = await import(
      '@/lib/connectors/microsoft-todo/task-transformer'
    );
    const metadata = mapGraphTask(
      providerTask,
      'list-1',
      'Tasks',
      'microsoft-todo',
      config.id,
    ).metadata;
    const { MicrosoftTodoConnector } = await import('@/lib/connectors/microsoft-todo');
    const connector = new MicrosoftTodoConnector();
    await connector.initialize(config);

    await expect(connector.createTask({
      title: providerTask.title,
      sourceListId: 'list-1',
      metadata,
    })).rejects.toThrow('denied for provider-owned series');
    await expect(connector.updateTask('list-1:provider-task', {
      metadata,
    })).rejects.toThrow('denied for provider-owned series');
    await expect(connector.deleteTask('list-1:provider-task')).resolves.toBeUndefined();

    expect(calls).toHaveLength(2);
    expect(calls[0].init?.method).toBeUndefined();
    expect(calls[1]).toEqual({
      url: 'https://graph.microsoft.com/v1.0/me/todo/lists/list-1/tasks/provider-task',
      init: expect.objectContaining({ method: 'DELETE' }),
    });
  });
});
