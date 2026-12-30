import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { after } from 'next/server';
import { importInitializedSqliteDatabase } from '../helpers/initialized-sqlite-database';

const { evaluateRules, getConnector, scheduleAfter } = vi.hoisted(() => ({
  evaluateRules: vi.fn(),
  getConnector: vi.fn(),
  scheduleAfter: vi.fn<(callback: () => void | Promise<void>) => void>(),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...await importOriginal<typeof import('next/server')>(),
  after: scheduleAfter,
}));
vi.mock('@/lib/rules', () => ({ evaluateRulesForTasks: evaluateRules }));
vi.mock('@/lib/connectors/runtime', () => ({ getOrInitializeConnector: getConnector }));
vi.mock('@/lib/external-agents/task-delegation', () => ({
  listTaskDelegationSummaries: vi.fn(),
}));
vi.mock('@/lib/external-identities', () => ({
  executeFencedGitHubTaskMutation: vi.fn(),
  GitHubUnknownWriteOutcomeError: class extends Error {},
}));

describe('POST /api/tasks source authority', () => {
  let db: typeof import('@/db').default;
  let sqlite: typeof import('@/db').sqlite;
  let schema: typeof import('@/db/schema');
  let createTask: typeof import('@/app/api/tasks/route').POST;

  beforeAll(async () => {
    process.env.MC_DB_PATH = ':memory:';
    process.env.MC_MODE = 'demo';
    vi.doUnmock('@/db');
    vi.doUnmock('drizzle-orm');
    vi.doUnmock('crypto');
    vi.resetModules();

    const [dbModule, schemaModule, routeModule] = await Promise.all([
      importInitializedSqliteDatabase(),
      import('@/db/schema'),
      import('@/app/api/tasks/route'),
    ]);
    db = dbModule.default;
    sqlite = dbModule.sqlite;
    schema = schemaModule;
    createTask = routeModule.POST;
  }, 120_000);

  beforeEach(async () => {
    vi.mocked(after).mockReset();
    evaluateRules.mockReset().mockResolvedValue(undefined);
    getConnector.mockReset();
    await db.delete(schema.taskTags);
    await db.delete(schema.taskProjects);
    await db.delete(schema.tasks);
    await db.delete(schema.connectorConfigs);
  });

  afterAll(() => {
    sqlite.close();
    delete process.env.MC_DB_PATH;
    delete process.env.MC_MODE;
  });

  async function insertConnector(
    id: string,
    type: string,
    capabilities: Record<string, unknown>,
    settings: Record<string, unknown>,
  ) {
    const now = new Date().toISOString();
    await db.insert(schema.connectorConfigs).values({
      id,
      type,
      name: id,
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 15,
      capabilities,
      credentials: {},
      settings,
      syncedLists: [],
      createdAt: now,
      updatedAt: now,
    });
  }

  function request(
    connectorType: string,
    connectorInstanceId?: string,
    subtasks?: string[],
  ) {
    return new Request('http://localhost/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Created task',
        connectorType,
        connectorInstanceId,
        subtasks,
      }),
    });
  }

  it('acknowledges the committed task without waiting for project rules held by sync', async () => {
    let releaseRules!: () => void;
    evaluateRules.mockImplementation(() => new Promise<void>((resolve) => {
      releaseRules = resolve;
    }));

    const response = await createTask(request('local'));
    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(await db.select().from(schema.tasks)).toEqual([
      expect.objectContaining({ id: payload.id, syncStatus: 'synced' }),
    ]);
    expect(evaluateRules).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledOnce();

    const evaluation = scheduleAfter.mock.calls[0][0]();
    expect(evaluateRules).toHaveBeenCalledWith([payload.id]);
    releaseRules();
    await evaluation;
  });

  it('defers Microsoft To Do writes independently and preserves failures for retry', async () => {
    await insertConnector('todo-instance', 'microsoft-todo', {}, {});
    let releaseWrite!: () => void;
    const remoteCreate = vi.fn(() => new Promise<never>((_resolve, reject) => {
      releaseWrite = () => reject(new Error('Microsoft To Do is rate limited'));
    }));
    getConnector.mockResolvedValue({
      type: 'microsoft-todo',
      createTask: remoteCreate,
    });

    process.env.MC_MODE = 'live';
    try {
      const response = await createTask(request('microsoft-todo', 'todo-instance'));
      expect(response.status).toBe(201);
      const payload = await response.json();
      expect(await db.select().from(schema.tasks)).toEqual([
        expect.objectContaining({ id: payload.id, syncStatus: 'pending_push' }),
      ]);
      expect(getConnector).not.toHaveBeenCalled();
      expect(evaluateRules).not.toHaveBeenCalled();
      expect(after).toHaveBeenCalledTimes(2);

      const write = scheduleAfter.mock.calls[0][0]();
      await vi.waitFor(() => expect(remoteCreate).toHaveBeenCalledOnce());
      try {
        await scheduleAfter.mock.calls[1][0]();
        expect(evaluateRules).toHaveBeenCalledWith([payload.id]);
      } finally {
        releaseWrite();
        await write;
      }
      expect(await db.select().from(schema.tasks)).toEqual([
        expect.objectContaining({ id: payload.id, syncStatus: 'pending_push' }),
      ]);
    } finally {
      process.env.MC_MODE = 'demo';
    }
  });

  it('keeps a saved task successful when post-response project evaluation fails', async () => {
    evaluateRules.mockRejectedValue(new Error('Project rule evaluation failed'));
    const response = await createTask(request('local'));
    const payload = await response.json();

    await expect(scheduleAfter.mock.calls[0][0]()).resolves.toBeUndefined();
    expect(response.status).toBe(201);
    expect(await db.select().from(schema.tasks)).toEqual([
      expect.objectContaining({ id: payload.id }),
    ]);
  });

  it('persists subtasks submitted with a new local task', async () => {
    const response = await createTask(request('local', undefined, [
      'First step',
      'Second step',
    ]));

    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.subtasks).toEqual([
      expect.objectContaining({ title: 'First step' }),
      expect.objectContaining({ title: 'Second step' }),
    ]);
    expect(await db.select().from(schema.tasks)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: payload.id,
        parentId: null,
        isChecklistItem: false,
      }),
      expect.objectContaining({
        title: 'First step',
        parentId: payload.id,
        isChecklistItem: true,
      }),
      expect.objectContaining({
        title: 'Second step',
        parentId: payload.id,
        isChecklistItem: true,
      }),
    ]));
  });

  it('accepts object-shaped subtasks from the shared task API client', async () => {
    const response = await createTask(new Request('http://localhost/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Created task',
        connectorType: 'local',
        subtasks: [{ title: 'Structured step' }],
      }),
    }));

    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(await db.select().from(schema.tasks)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        title: 'Structured step',
        parentId: payload.id,
        isChecklistItem: true,
      }),
    ]));
  });

  it('rejects invalid subtasks before creating the parent task', async () => {
    const response = await createTask(new Request('http://localhost/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Created task',
        connectorType: 'local',
        subtasks: ['Valid step', '   '],
      }),
    }));

    expect(response.status).toBe(400);
    expect(await db.select().from(schema.tasks)).toEqual([]);
  });

  it('allows create-only Custom REST destinations', async () => {
    await insertConnector(
      'custom-create-only',
      'custom-rest',
      { read: true, write: false, delete: false, sync: true },
      { createEndpoint: '/tasks' },
    );

    const response = await createTask(request('custom-rest'));

    expect(response.status).toBe(201);
    expect(await db.select().from(schema.tasks)).toHaveLength(1);
  });

  it('rejects subtasks for connectors that cannot persist them', async () => {
    await insertConnector(
      'custom-create-only',
      'custom-rest',
      { read: true, write: false, delete: false, sync: true },
      { createEndpoint: '/tasks' },
    );

    const response = await createTask(request(
      'custom-rest',
      'custom-create-only',
      ['Unsupported step'],
    ));

    expect(response.status).toBe(400);
    expect(await db.select().from(schema.tasks)).toEqual([]);
  });

  it.each([
    'finance',
    'finance-manager',
    'monarch-money',
  ])('blocks the %s Finance alias despite stale creation capabilities', async (type) => {
    await insertConnector(
      `${type}-stale-caps`,
      type,
      { read: true, write: true, taskCreate: true, delete: false, sync: true },
      {},
    );

    const response = await createTask(request(type));

    expect(response.status).toBe(403);
    expect(await db.select().from(schema.tasks)).toEqual([]);
  });

  it('blocks task-producing connectors without a create implementation', async () => {
    await insertConnector(
      'document-intelligence-no-create',
      'document-intelligence',
      { read: true, write: true, delete: false, sync: true },
      {},
    );

    const response = await createTask(request('document-intelligence'));

    expect(response.status).toBe(403);
    expect(await db.select().from(schema.tasks)).toEqual([]);
  });

  it('requires and honors an instance ID when a connector type has multiple instances', async () => {
    await insertConnector(
      'custom-create-a',
      'custom-rest',
      { read: true, write: false, delete: false, sync: true },
      { createEndpoint: '/tasks-a' },
    );
    await insertConnector(
      'custom-create-b',
      'custom-rest',
      { read: true, write: false, delete: false, sync: true },
      { createEndpoint: '/tasks-b' },
    );

    const ambiguous = await createTask(request('custom-rest'));
    expect(ambiguous.status).toBe(400);

    const selected = await createTask(request('custom-rest', 'custom-create-b'));
    expect(selected.status).toBe(201);
    expect(await db.select().from(schema.tasks)).toEqual([
      expect.objectContaining({
        connectorType: 'custom-rest',
        connectorInstanceId: 'custom-create-b',
      }),
    ]);
  });

  it('rejects an instance ID from a different connector type', async () => {
    await insertConnector(
      'github-instance',
      'github-issues',
      { read: true, write: true, taskCreate: true, delete: true, sync: true },
      {},
    );

    const response = await createTask(request('custom-rest', 'github-instance'));

    expect(response.status).toBe(400);
    expect(await db.select().from(schema.tasks)).toEqual([]);
  });
});
