/**
 * Tests for the cross-source task move/copy APIs:
 * - POST /api/tasks/move/preview
 * - POST /api/tasks/move/execute
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { NextResponse } from 'next/server';
import {
  clearTaskCorePersistence,
  registerTaskCorePersistence,
} from '@/lib/tasks/core/runtime';
import type {
  TaskCorePersistence,
  TaskCoreTaskRow,
  TaskMovePreviewSnapshot,
} from '@/lib/tasks/core/contracts';

// ─── Chainable mock helper ───────────────────────────────────────────────────

type ChainableProxy = Record<PropertyKey, unknown>;

function chainable<T>(terminal: T): ChainableProxy {
  const chain: ChainableProxy = new Proxy({}, {
    get(_, prop: string | symbol) {
      if (prop === 'then') return (resolve: (value: T) => unknown) => resolve(terminal);
      if (prop === Symbol.iterator) {
        return () => (Array.isArray(terminal) ? terminal : [])[Symbol.iterator]();
      }
      return vi.fn(() => chain);
    },
  });
  return chain;
}

// ─── DB mock ─────────────────────────────────────────────────────────────────

const selectResults: unknown[][] = [];
let selectCallIndex = 0;

const mockDb = {
  select: vi.fn(() => {
    const result = selectResults[selectCallIndex] ?? [];
    selectCallIndex++;
    return chainable(result);
  }),
  insert: vi.fn(() => chainable([])),
  update: vi.fn(() => chainable(undefined)),
  delete: vi.fn(() => chainable(undefined)),
};

const mockTxDelete = vi.fn();
const mockTxValues = vi.fn();
const mockTxUpdates = vi.fn();
const mockTxRun = vi.fn(() => ({ changes: 0 }));
const mockTxUpdateRun = vi.fn(() => ({ changes: 1 }));
const txSelectResults: unknown[][] = [];
let txSelectCallIndex = 0;
const mockRunTransaction = vi.fn((fn: (tx: unknown) => unknown) => {
  const tx = {
    all: vi.fn(() => []),
    run: mockTxRun,
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          all: vi.fn(() => txSelectResults[txSelectCallIndex++] ?? []),
        })),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn((values: unknown) => {
        mockTxValues(values);
        return { run: vi.fn() };
      }),
    })),
    update: vi.fn(() => ({
      set: vi.fn((values: unknown) => {
        mockTxUpdates(values);
        return { where: vi.fn(() => ({ run: mockTxUpdateRun })) };
      }),
    })),
    delete: vi.fn((table: unknown) => {
      mockTxDelete(table);
      return { where: vi.fn(() => ({ run: vi.fn() })) };
    }),
  };
  return fn(tx);
});

vi.mock('@/db', () => ({
  default: mockDb,
  runTransaction: mockRunTransaction,
}));

// ─── Task-core write-through move fake ───────────────────────────────────────
//
// The write-through move is backend-neutral since L04: it reads and writes
// through narrow `WriteThroughTaskMoveRepository` operations instead of a
// Drizzle handle. The fake below consumes `selectResults` in exactly the order
// the move performs its reads, so these route tests keep seeding the same
// fixtures, and it records each atomic operation's *request* so the tests can
// assert on what the move asked the adapter to do. What each adapter then does
// with that request (transaction boundaries, tag/project/schedule copying,
// reference repointing, optimistic guards) is proven against real SQLite and
// PostgreSQL databases by `tests/contracts/task-core.contract.ts`.

interface RecordedTask {
  sourceId: string;
  metadata: Record<string, unknown>;
  [key: string]: unknown;
}

interface RecordedAttachment {
  name: string;
  taskId: string;
  contentBase64?: string | null;
  [key: string]: unknown;
}

interface RecordedMaterialization {
  task: RecordedTask;
  tagIds: string[];
  copyProjectsFromTaskId: string | null;
  schedule: unknown;
  attachments: RecordedAttachment[];
  subtaskCopies: Array<{
    copyFromTaskId: string;
    task: RecordedTask;
    attachments: RecordedAttachment[];
  }>;
}

interface RecordedFinalization {
  sourceTaskId: string;
  successorTaskId: string;
  claimToken: string;
  attachmentSnapshot: unknown[];
  subtaskRepoints: Array<Record<string, unknown>>;
  sourceDisposition: { kind: string; [key: string]: unknown };
}

const moveClaim = vi.fn((_request: Record<string, unknown>) => {});
const moveRelease = vi.fn((_request: Record<string, unknown>) => {});
const moveDiscard = vi.fn((_taskId: string) => {});
const moveMaterialize = vi.fn((_request: RecordedMaterialization) => {});
const moveFinalize = vi.fn((_request: RecordedFinalization) => {});
const moveSyncIntent = vi.fn((_request: Record<string, unknown>) => {});
const moveCopyProvenance = vi.fn((_request: Record<string, unknown>) => {});
let claimGranted = true;
let finalizeOutcome: 'finalized' | 'source-changed' = 'finalized';

function nextSelectRows(): Array<Record<string, unknown>> {
  const rows = (selectResults[selectCallIndex] ?? []) as Array<Record<string, unknown>>;
  selectCallIndex++;
  return rows;
}

function nextSelectRow(): Record<string, unknown> | null {
  return nextSelectRows()[0] ?? null;
}

const writeThroughMovesFake = {
  getTask: async () => {
    const row = nextSelectRow();
    return row ? { ...row, metadata: row.metadata ?? {} } : null;
  },
  findTargetListBySourceId: async () => nextSelectRow(),
  findDefaultTargetList: async () => nextSelectRow(),
  listTaskTagRefs: async () => nextSelectRows(),
  listChildTasks: async () => nextSelectRows().map((row) => ({
    ...row,
    metadata: row.metadata ?? {},
  })),
  listAttachmentMetadata: async () => nextSelectRows(),
  getTaskSchedule: async () => nextSelectRow(),
  listAttachmentContents: async () => nextSelectRows(),
  claimTaskMove: async (request: Record<string, unknown>) => {
    moveClaim(request);
    return claimGranted;
  },
  releaseTaskMoveClaim: async (request: Record<string, unknown>) => {
    moveRelease(request);
  },
  discardMaterializedDestination: async (taskId: string) => {
    moveDiscard(taskId);
  },
  materializeDestination: async (request: RecordedMaterialization) => {
    moveMaterialize(request);
  },
  finalizeMove: async (request: RecordedFinalization) => {
    moveFinalize(request);
    return { kind: finalizeOutcome };
  },
  recordSourceSyncIntent: async (request: Record<string, unknown>) => {
    moveSyncIntent(request);
  },
  recordSourceCopyProvenance: async (request: Record<string, unknown>) => {
    moveCopyProvenance(request);
  },
};

vi.mock('@/lib/persistence/runtime', () => {
  const repositories = {
    // The move resolves the destination connector (and, when the registry has
    // no live instance, the source connector) through the portable connector
    // repository, which is the next seeded `selectResults` slot.
    connectors: { get: async () => nextSelectRow() },
  };
  return {
    registerCorePersistenceRepositories: vi.fn(),
    getCorePersistenceRepositories: () => repositories,
    getCorePersistenceRepositoriesForBackend: async () => repositories,
  };
});

// ─── Move-preview organization doubles ───────────────────────────────────────
//
// `/api/tasks/move/preview` reads the selected task-core runtime's narrow
// `organization.getTaskMovePreviewSnapshot` and the connector-management
// persistence instead of assembling its own SQLite joins. These doubles stand
// in for those two seams; the SQL each backend runs to build the same snapshot
// is proven by `tests/contracts/task-organization-repository.contract.ts`.

let previewSnapshot: TaskMovePreviewSnapshot | null = null;
let previewConnector: PreviewConnectorRecord | null = null;
let previewSourceLists: PreviewSourceList[] = [];

interface PreviewConnectorRecord {
  id: string;
  type: string;
  name: string;
  capabilities: Record<string, unknown>;
  settings: Record<string, unknown>;
  syncedLists: string[];
  deletedAt: string | null;
}

interface PreviewSourceList {
  id: string;
  name: string;
  sourceId: string;
  groupId: string | null;
  hidden: boolean;
}

const previewGetConnector = vi.fn(async (id: string) =>
  previewConnector && previewConnector.id === id ? previewConnector : null);
const previewGetConnectorListSnapshot = vi.fn(async () => ({
  connector: previewConnector,
  sourceLists: previewSourceLists,
  openTaskCounts: [],
  groups: [],
}));

vi.mock('@/lib/connectors/management-service', () => ({
  getConnectorManagementPersistence: async () => ({
    getConnector: previewGetConnector,
    getConnectorListSnapshot: previewGetConnectorListSnapshot,
  }),
}));

vi.mock('@/lib/connectors/runtime', () => ({
  getOrInitializeConnector: vi.fn(async (id: string) =>
    (id === 'local'
      ? null
      : {
          ...mockConnector,
          refreshTransferIdentity: mockConnectorRefreshSupported
            ? mockRefreshTransferIdentity
            : undefined,
        })),
}));

const organizationFake = {
  getTaskMovePreviewSnapshot: vi.fn(
    async (_taskId: string): Promise<TaskMovePreviewSnapshot | null> => previewSnapshot,
  ),
};

/** Builds the snapshot the preview route consumes, with move-relevant fields. */
function previewTask(
  overrides: Partial<TaskCoreTaskRow> & Pick<TaskCoreTaskRow, 'id'>,
): TaskCoreTaskRow {
  return {
    sourceId: `local:${overrides.id}`,
    connectorType: 'local',
    connectorInstanceId: 'local',
    title: 'Test',
    description: null,
    status: 'todo',
    localDisposition: 'active',
    priority: 'medium',
    planningHorizon: null,
    dueDate: null,
    pushCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    completedAt: null,
    recurrenceGeneratedFromTaskId: null,
    parentId: null,
    depth: 0,
    isChecklistItem: false,
    sourceListId: null,
    sourceListName: null,
    assignee: null,
    microStatus: null,
    statusReason: null,
    metadata: {},
    syncStatus: 'synced',
    lastSyncedAt: '2026-01-01T00:00:00.000Z',
    pushRetryCount: 0,
    kanbanColumn: null,
    kanbanOrder: null,
    snoozedUntil: null,
    reminderAt: null,
    reminderRelative: null,
    reminderDueTime: null,
    effort: null,
    isBulkImport: false,
    ...overrides,
  };
}

function seedPreview(input: {
  task?: Partial<TaskCoreTaskRow> & Pick<TaskCoreTaskRow, 'id'>;
  tags?: Array<{ name: string; slug: string }>;
  subtaskCount?: number;
  schedule?: TaskMovePreviewSnapshot['schedule'];
  storedAttachmentCount?: number;
  storedAttachmentSourceIds?: string[];
  projectCount?: number;
  connector?: Partial<PreviewConnectorRecord> & Pick<PreviewConnectorRecord, 'id' | 'type'>;
  sourceLists?: Array<Partial<PreviewSourceList> & Pick<PreviewSourceList, 'sourceId'>>;
}) {
  previewSnapshot = input.task
    ? {
        task: previewTask(input.task),
        tags: input.tags ?? [],
        subtaskCount: input.subtaskCount ?? 0,
        schedule: input.schedule ?? null,
        storedAttachmentCount: input.storedAttachmentCount ?? 0,
        storedAttachmentSourceIds: input.storedAttachmentSourceIds ?? [],
        projectCount: input.projectCount ?? 0,
      }
    : null;
  previewConnector = input.connector
    ? {
        name: input.connector.name ?? 'Target',
        capabilities: input.connector.capabilities ?? { read: true, write: true },
        settings: input.connector.settings ?? {},
        syncedLists: input.connector.syncedLists ?? [],
        deletedAt: input.connector.deletedAt ?? null,
        ...input.connector,
      }
    : null;
  previewSourceLists = (input.sourceLists ?? []).map((list) => ({
    id: list.id ?? list.sourceId,
    name: list.name ?? list.sourceId,
    groupId: list.groupId ?? null,
    hidden: list.hidden ?? false,
    sourceId: list.sourceId,
  }));
}

vi.mock('@/db/schema', () => ({
  tasks: { id: 'id', parentId: 'parent_id', connectorType: 'connector_type', connectorInstanceId: 'connector_instance_id', sourceListId: 'source_list_id' },
  taskTags: { taskId: 'task_id', tagId: 'tag_id' },
  taskProjects: { taskId: 'task_id', projectId: 'project_id' },
  projectAutoIncludeExclusions: { taskId: 'task_id' },
  taskAttachments: {
    id: 'attachment_id',
    taskId: 'task_id',
    name: 'attachment_name',
    contentType: 'content_type',
    size: 'attachment_size',
    contentBase64: 'content_base64',
    sourceAttachmentId: 'source_attachment_id',
    createdAt: 'attachment_created_at',
  },
  taskLinkedSources: { taskId: 'task_id' },
  taskDependencies: { taskId: 'task_id', dependsOnTaskId: 'depends_on_task_id' },
  tags: { id: 'id', name: 'name', slug: 'slug', type: 'type', color: 'color' },
  myDayItems: { taskId: 'task_id' },
  myDayExclusions: { taskId: 'task_id' },
  focusItems: { taskId: 'task_id' },
  taskSchedules: { taskId: 'task_id', estimatedDuration: 'estimated_duration', recurrence: 'recurrence' },
  prioritySyncLog: { taskId: 'task_id' },
  quickSortLog: { taskId: 'task_id' },
  quickSortOperations: { taskId: 'task_id' },
  projectPhaseItems: { taskId: 'task_id' },
  weeklyOneThing: { taskId: 'task_id' },
  connectorConfigs: { id: 'id', type: 'type', deletedAt: 'deleted_at' },
  sourceLists: { id: 'id', name: 'name', sourceId: 'source_id', connectorInstanceId: 'connector_instance_id', hidden: 'hidden', sortOrder: 'sort_order' },
  listGroups: { id: 'id', name: 'name' },
}));

vi.mock('drizzle-orm', () => ({
  eq: vi.fn(() => 'eq-condition'),
  and: vi.fn((...args: unknown[]) => args),
  isNull: vi.fn(() => 'is-null-condition'),
  inArray: vi.fn(() => 'in-array-condition'),
  count: vi.fn(() => 'count-fn'),
  sql: vi.fn(() => 'sql-query'),
}));

// ─── Connector mock ──────────────────────────────────────────────────────────

const mockCreateTask = vi.fn(async (task: { sourceListId?: string }) => {
  if (task.sourceListId?.includes('/')) {
    return {
      sourceId: `${task.sourceListId}:123`,
      title: 'Test',
      metadata: {
        issueNumber: 123,
        nodeId: 'I_created',
        url: `https://github.com/${task.sourceListId}/issues/123`,
      },
    };
  }
  return { sourceId: 'new-source-123', title: 'Test' };
});
const mockDeleteTask = vi.fn(async () => {});
const mockCompleteTask = vi.fn(async () => {});
const mockAddComment = vi.fn(async () => {});
const mockAddTagToTask = vi.fn(async () => {});
const mockTransferTask = vi.fn(async () => ({
  newSourceId: 'acme/repo-b:42',
  identityVerified: true as const,
}));
const mockCanTransferTask = vi.fn(() => true);
const mockRefreshTransferIdentity = vi.fn();
const mockReconcileTransferIdentity = vi.fn();
const mockPersistCreatedTaskIdentity = vi.fn(async () => {});
const mockCreateSubTask = vi.fn(async (parentSourceId: string) => {
  if (!parentSourceId.includes('/')) return { sourceId: 'sub-1', title: 'Sub' };
  const issueNumber = 123 + mockCreateSubTask.mock.calls.length;
  return {
    sourceId: `acme/repo:${issueNumber}`,
    title: 'Sub',
    metadata: { issueNumber },
    externalIdentity: {
      entity: {
        identity: { stableId: `I_created_subtask_${issueNumber}` },
        locator: { webUrl: `https://github.com/acme/repo/issues/${issueNumber}` },
      },
    },
  };
});
const mockListAttachments = vi.fn(async (): Promise<Array<{
  id: string;
  name: string;
  contentType: string;
  size: number;
}>> => []);
const mockGetAttachmentContent = vi.fn(async () => ({
  contentBase64: 'cmVtb3RlIGNvbnRlbnQ=',
  contentType: 'text/plain',
}));
const mockUploadAttachment = vi.fn(async (_sourceId: string, attachment: { name: string }) => ({
  id: 'uploaded-attachment-1',
  name: attachment.name,
  size: 14,
}));

const mockConnector = {
  createTask: mockCreateTask,
  deleteTask: mockDeleteTask,
  completeTask: mockCompleteTask,
  addComment: mockAddComment,
  addTagToTask: mockAddTagToTask,
  transferTask: mockTransferTask,
  canTransferTask: mockCanTransferTask,
  createSubTask: mockCreateSubTask,
  listAttachments: mockListAttachments,
  getAttachmentContent: mockGetAttachmentContent,
  uploadAttachment: mockUploadAttachment,
};
let mockConnectorDeleteSupported = true;
let mockConnectorRefreshSupported = false;

vi.mock('@/lib/connectors', () => ({
  connectorRegistry: {
    getConnector: vi.fn((id: string) => id === 'local'
      ? undefined
      : {
          ...mockConnector,
          deleteTask: mockConnectorDeleteSupported ? mockDeleteTask : undefined,
          refreshTransferIdentity: mockConnectorRefreshSupported
            ? mockRefreshTransferIdentity
            : undefined,
        }),
  },
}));

vi.mock('@/lib/connectors/transfer-identity', () => ({
  persistCreatedTaskIdentity: mockPersistCreatedTaskIdentity,
  reconcileTransferIdentity: mockReconcileTransferIdentity,
}));

vi.mock('@/lib/sync', () => ({
  syncScheduler: {
    initializeConnectorFromDb: vi.fn(async () => null),
  },
}));

const mockMoveLogInfo = vi.fn();
const mockMoveLogWarn = vi.fn();
const mockMoveLogError = vi.fn();

vi.mock('@/lib/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  dbLogger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
  connectorLogger: {
    info: mockMoveLogInfo,
    warn: mockMoveLogWarn,
    error: mockMoveLogError,
  },
  requestContext: { getStore: vi.fn(() => undefined) },
}));

vi.mock('@/lib/api-error', () => ({
  apiError: vi.fn((error: string, code: string, status: number) => (
    NextResponse.json({ error, code }, { status })
  )),
  ApiErrors: {
    internal: vi.fn((msg: string, error?: unknown, traceId?: string) => {
      return NextResponse.json({
        error: msg,
        detail: error instanceof Error ? error.message : undefined,
        code: 'INTERNAL_ERROR',
        ...(traceId ? { traceId } : {}),
      }, { status: 500 });
    }),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  registerTaskCorePersistence({
    writeThroughMoves: writeThroughMovesFake,
    organization: organizationFake,
  } as unknown as TaskCorePersistence);
  previewSnapshot = null;
  previewConnector = null;
  previewSourceLists = [];
  claimGranted = true;
  finalizeOutcome = 'finalized';
  mockGetAttachmentContent.mockReset();
  mockGetAttachmentContent.mockResolvedValue({
    contentBase64: 'cmVtb3RlIGNvbnRlbnQ=',
    contentType: 'text/plain',
  });
  selectCallIndex = 0;
  selectResults.length = 0;
  txSelectCallIndex = 0;
  txSelectResults.length = 0;
  mockConnectorDeleteSupported = true;
  mockConnectorRefreshSupported = false;
});

afterAll(() => {
  // The registry slot lives on `globalThis` so it survives module resets;
  // clear it so this file's fake cannot leak into another test file.
  clearTaskCorePersistence();
});

const BASE = 'http://localhost:3099';

/** The destination task the move asked the adapter to materialize. */
function materializedTask(sourceId: string): RecordedTask {
  const task = moveMaterialize.mock.calls
    .map(([request]) => request.task)
    .find((candidate) => candidate.sourceId === sourceId);
  if (!task) throw new Error(`No destination materialized with sourceId ${sourceId}`);
  return task;
}

// ═══════════════════════════════════════════════════════════════════════════════
// PREVIEW ENDPOINT
// ═══════════════════════════════════════════════════════════════════════════════

describe('POST /api/tasks/move/preview', () => {
  it('returns 400 when taskId is missing', async () => {
    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const request = new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({ targetConnectorInstanceId: 'inst-1' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('required');
  });

  it('returns 400 when targetConnectorInstanceId is missing', async () => {
    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const request = new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'task-1' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
  });

  it('returns 404 when task does not exist', async () => {
    seedPreview({}); // no snapshot for the requested task
    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const request = new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'missing-task', targetConnectorInstanceId: 'inst-1' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(404);
  });

  it('returns 404 when target connector does not exist', async () => {
    seedPreview({
      task: {
        id: 'task-1',
        title: 'Test',
        connectorType: 'microsoft-todo',
        connectorInstanceId: 'inst-1',
        sourceId: 'inst-1:task-1',
      },
    });
    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const request = new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'task-1', targetConnectorInstanceId: 'missing-conn' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(404);
  });

  it('returns 400 when target connector has no write capability', async () => {
    seedPreview({
      task: {
        id: 'task-1',
        title: 'Test',
        connectorType: 'microsoft-todo',
        connectorInstanceId: 'inst-1',
        sourceId: 'inst-1:task-1',
      },
      connector: {
        id: 'inst-2',
        type: 'outlook-email',
        capabilities: { read: true, write: false },
      },
    });
    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const request = new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'task-1', targetConnectorInstanceId: 'inst-2' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('write');
  });

  it('rejects the task current source as the preview destination', async () => {
    seedPreview({
      task: {
        id: 'task-1',
        title: 'Already here',
        connectorType: 'github-issues',
        connectorInstanceId: 'github-1',
        sourceId: 'rsocko/mission-control:1',
        sourceListId: 'rsocko/mission-control',
      },
      connector: {
        id: 'github-1',
        type: 'github-issues',
        name: 'GitHub',
        capabilities: { write: true, taskCreate: true },
      },
    });

    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'github-1',
        targetSourceListId: 'rsocko/mission-control',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: 'This task is already in the selected destination',
      code: 'SAME_SOURCE_DESTINATION',
    });
  });

  it('returns valid preview with field mappings', async () => {
    mockListAttachments.mockResolvedValueOnce([{
      id: 'remote-attachment-1',
      name: 'remote.txt',
      contentType: 'text/plain',
      size: 14,
    }]);
    seedPreview({
      task: {
        id: 'task-1',
        title: 'Fix login',
        description: 'Broken auth',
        connectorType: 'microsoft-todo',
        connectorInstanceId: 'inst-1',
        sourceListId: 'list-a',
        priority: 'high',
        sourceId: 'list-a:task-1',
        dueDate: '2026-08-01',
        assignee: 'user@example.com',
        planningHorizon: 'soon',
        effort: 3,
      },
      tags: [{ name: 'bug', slug: 'bug' }],
      subtaskCount: 2,
      schedule: {
        estimatedDuration: 60,
        recurrence: null,
        scheduledDate: '2026-08-01',
        scheduledTime: null,
        isTimeBlocked: false,
      },
      projectCount: 1,
      connector: {
        id: 'inst-2',
        type: 'github-issues',
        name: 'GitHub - Acme',
        capabilities: { read: true, write: true },
      },
      sourceLists: [{ id: 'list-1', name: 'acme/repo', sourceId: 'acme/repo' }],
    });

    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const request = new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'task-1', targetConnectorInstanceId: 'inst-2' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    const data = await res.json();
    expect(res.status, data.detail).toBe(200);

    expect(data.task.id).toBe('task-1');
    expect(data.targetConnector.type).toBe('github-issues');
    expect(data.fieldMappings.length).toBeGreaterThan(0);
    expect(data.sourceActions).toHaveLength(2);
    expect(data.hasLossyFields).toBe(false);
    expect(data.subtasks).not.toBeNull();
    expect(data.subtasks.count).toBe(2);
    expect(data.fieldMappings).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'effort', targetValue: 'label: effort:3' }),
      expect.objectContaining({ field: 'planningHorizon', targetValue: '(kept in Mission Control)' }),
      expect.objectContaining({ field: 'estimatedDuration', targetValue: '(kept in Mission Control)' }),
      expect.objectContaining({ field: 'projects', targetValue: '(preserved in Mission Control)' }),
      expect.objectContaining({ field: 'attachments', sourceValue: '1 attachment' }),
    ]));
  });

  it('detects GitHub native transfer when same owner and safety bindings are ready', async () => {
    seedPreview({
      task: {
        id: 'task-1',
        title: 'Move me',
        connectorType: 'github-issues',
        connectorInstanceId: 'inst-2',
        sourceListId: 'acme/repo-a',
        sourceId: 'acme/repo-a:1',
      },
      connector: {
        id: 'inst-2',
        type: 'github-issues',
        name: 'GitHub - Acme B',
        capabilities: { read: true, write: true },
      },
      sourceLists: [{ id: 'list-1', name: 'acme/repo-b', sourceId: 'acme/repo-b' }],
    });

    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const request = new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'task-1', targetConnectorInstanceId: 'inst-2', targetSourceListId: 'acme/repo-b' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    const data = await res.json();
    expect(res.status, data.detail).toBe(200);
    expect(data.isNativeTransfer).toBe(true);
    expect(data.nativeTransferNote).toContain('GitHub');
  });

  it('does not advertise native transfer without bindings or targeted refresh support', async () => {
    mockCanTransferTask.mockReturnValueOnce(false);
    seedPreview({
      task: {
        id: 'task-1',
        title: 'Fresh issue',
        connectorType: 'github-issues',
        connectorInstanceId: 'inst-2',
        sourceListId: 'acme/repo-a',
        sourceId: 'acme/repo-a:1',
      },
      connector: {
        id: 'inst-2',
        type: 'github-issues',
        name: 'GitHub',
        capabilities: { read: true, write: true },
      },
      sourceLists: [{ id: 'list-1', name: 'acme/repo-b', sourceId: 'acme/repo-b' }],
    });

    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo-b',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));
    const data = await res.json();

    expect(res.status, data.detail).toBe(200);
    expect(data.isNativeTransfer).toBe(false);
    expect(data.nativeTransferNote).toBeNull();
  });

  it('advertises native transfer when targeted identity refresh can prepare the bindings', async () => {
    mockCanTransferTask.mockReturnValueOnce(false);
    mockConnectorRefreshSupported = true;
    seedPreview({
      task: {
        id: 'task-1',
        title: 'Fresh issue',
        connectorType: 'github-issues',
        connectorInstanceId: 'inst-2',
        sourceListId: 'acme/repo-a',
        sourceId: 'acme/repo-a:1',
      },
      connector: {
        id: 'inst-2',
        type: 'github-issues',
        name: 'GitHub',
        capabilities: { read: true, write: true },
      },
      sourceLists: [{ id: 'list-1', name: 'acme/repo-b', sourceId: 'acme/repo-b' }],
    });

    const { POST } = await import('@/app/api/tasks/move/preview/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/preview`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo-b',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));
    const data = await res.json();

    expect(res.status, data.detail).toBe(200);
    expect(data.isNativeTransfer).toBe(true);
    expect(data.sourceActions[0].description).toContain('history intact');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// EXECUTE ENDPOINT
// ═══════════════════════════════════════════════════════════════════════════════

describe('POST /api/tasks/move/execute', () => {
  it('rejects the task current source before creating a destination task', async () => {
    selectResults.push([{
      id: 'task-1',
      title: 'Already here',
      connectorType: 'github-issues',
      connectorInstanceId: 'github-1',
      sourceListId: 'rsocko/mission-control',
      sourceId: 'rsocko/mission-control:1',
    }]);

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'github-1',
        targetSourceListId: 'rsocko/mission-control',
        sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: 'This task is already in the selected destination',
      code: 'SAME_SOURCE_DESTINATION',
    });
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('rejects excessive subtasks before creating a destination task', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Oversized parent', connectorType: 'local',
      connectorInstanceId: 'local', sourceId: 'local:task-1',
      status: 'todo', priority: 'none',
    }]);
    selectResults.push([{
      id: 'inst-2', type: 'github-issues', name: 'GitHub',
      capabilities: { read: true, write: true, taskCreate: true },
    }]);
    selectResults.push([{ name: 'acme/repo', sourceId: 'acme/repo' }]);
    selectResults.push([]);
    selectResults.push(Array.from({ length: 101 }, (_, index) => ({
      id: `sub-${index}`,
      title: `Subtask ${index}`,
      parentId: 'task-1',
    })));

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const response = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo',
        sourceAction: 'move',
      }),
    }));

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      code: 'TASK_MOVE_BUDGET_EXCEEDED',
    });
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('returns 400 when required fields are missing', async () => {
    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'task-1' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('required');
  });

  it('returns 400 when sourceAction is invalid', async () => {
    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 't-1', targetConnectorInstanceId: 'inst-2', targetSourceListId: 'list-1', sourceAction: 'teleport' }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(request);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('sourceAction');
  });

  it('rejects a subtask drop strategy', async () => {
    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 't-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'list-1',
        sourceAction: 'move',
        subtaskStrategy: 'drop',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(res.status).toBe(400);
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('returns 404 when source task does not exist', async () => {
    selectResults.push([]); // task not found
    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'missing', targetConnectorInstanceId: 'inst-2', targetSourceListId: 'list-1', sourceAction: 'move' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(404);
  });

  it('rejects a source task whose connector identity changed before execution', async () => {
    selectResults.push([{
      id: 'task-1',
      title: 'Test',
      connectorType: 'microsoft-todo',
      connectorInstanceId: 'source-other',
      sourceId: 'remote-1',
      sourceListId: 'list-a',
      status: 'todo',
      syncStatus: 'synced',
      metadata: {},
    }]);
    const { executeTaskMove } = await import('@/lib/tasks/task-move-service');

    const result = await executeTaskMove({
      strategy: 'write-through',
      input: {
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'list-1',
        sourceAction: 'move',
        expectedSourceConnectorInstanceId: 'source-1',
      },
    });

    expect(result).toEqual({
      status: 404,
      body: { error: 'Task not found for this connector' },
    });
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('returns 404 when target connector does not exist', async () => {
    selectResults.push([{ id: 'task-1', title: 'Test', connectorType: 'microsoft-todo', connectorInstanceId: 'inst-1', sourceListId: 'list-a' }]); // task found
    selectResults.push([]); // target connector not found
    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'task-1', targetConnectorInstanceId: 'missing', targetSourceListId: 'list-1', sourceAction: 'move' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(404);
  });

  it('returns 400 when target connector has no write capability', async () => {
    selectResults.push([{ id: 'task-1', title: 'Test', connectorType: 'microsoft-todo', connectorInstanceId: 'inst-1', sourceListId: 'list-a' }]);
    selectResults.push([{ id: 'inst-2', type: 'outlook-email', capabilities: { write: false } }]);
    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({ taskId: 'task-1', targetConnectorInstanceId: 'inst-2', targetSourceListId: 'list-1', sourceAction: 'copy' }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
  });

  it('rejects an oversized remote attachment before creating the destination', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Large attachment', description: null,
      connectorType: 'microsoft-todo', connectorInstanceId: 'inst-1',
      sourceListId: 'list-a', sourceId: 'ms-source-1', status: 'todo',
      priority: 'none', metadata: null,
    }]);
    selectResults.push([{
      id: 'inst-2', type: 'github-issues', name: 'GitHub',
      capabilities: { read: true, write: true, attachments: true },
    }]);
    selectResults.push([{ name: 'acme/repo', sourceId: 'acme/repo' }]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    mockListAttachments.mockResolvedValueOnce([{
      id: 'remote-large',
      name: 'large.bin',
      contentType: 'application/octet-stream',
      size: 10 * 1024 * 1024 + 1,
    }]);

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const response = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo',
        sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(response.status).toBe(413);
    expect(mockGetAttachmentContent).not.toHaveBeenCalled();
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('accepts the exact attachment count limit', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Attachment count boundary', description: null,
      connectorType: 'microsoft-todo', connectorInstanceId: 'inst-1',
      sourceListId: 'list-a', sourceId: 'ms-source-1', status: 'todo',
      priority: 'none', metadata: null,
    }]);
    selectResults.push([{
      id: 'inst-2', type: 'github-issues', name: 'GitHub',
      capabilities: { read: true, write: true, taskCreate: true, attachments: true },
    }]);
    selectResults.push([{ id: 'target-list-row', name: 'acme/repo', sourceId: 'acme/repo' }]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    mockListAttachments.mockResolvedValueOnce(Array.from({ length: 50 }, (_, index) => ({
      id: `remote-${index}`,
      name: `attachment-${index}.txt`,
      contentType: 'text/plain',
      size: 0,
    })));
    mockGetAttachmentContent.mockResolvedValue({
      contentBase64: '',
      contentType: 'text/plain',
    });

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const response = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo',
        sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(response.status).toBe(201);
    expect(mockGetAttachmentContent).toHaveBeenCalledTimes(50);
    expect(mockCreateTask).toHaveBeenCalledTimes(1);
  });

  it('accepts the exact declared aggregate attachment byte limit', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Attachment byte boundary', description: null,
      connectorType: 'microsoft-todo', connectorInstanceId: 'inst-1',
      sourceListId: 'list-a', sourceId: 'ms-source-1', status: 'todo',
      priority: 'none', metadata: null,
    }]);
    selectResults.push([{
      id: 'inst-2', type: 'github-issues', name: 'GitHub',
      capabilities: { read: true, write: true, taskCreate: true, attachments: true },
    }]);
    selectResults.push([{ id: 'target-list-row', name: 'acme/repo', sourceId: 'acme/repo' }]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    mockListAttachments.mockResolvedValueOnce([
      { id: 'remote-1', name: 'one.bin', contentType: 'application/octet-stream', size: 10 * 1024 * 1024 },
      { id: 'remote-2', name: 'two.bin', contentType: 'application/octet-stream', size: 10 * 1024 * 1024 },
      { id: 'remote-3', name: 'three.bin', contentType: 'application/octet-stream', size: 5 * 1024 * 1024 },
    ]);
    mockGetAttachmentContent.mockResolvedValue({
      contentBase64: '',
      contentType: 'application/octet-stream',
    });

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const response = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo',
        sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(response.status).toBe(201);
    expect(mockCreateTask).toHaveBeenCalledTimes(1);
  });

  it('rejects materialized content above the aggregate byte limit before destination creation', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Materialized attachment boundary', description: null,
      connectorType: 'microsoft-todo', connectorInstanceId: 'inst-1',
      sourceListId: 'list-a', sourceId: 'ms-source-1', status: 'todo',
      priority: 'none', metadata: null,
    }]);
    selectResults.push([{
      id: 'inst-2', type: 'github-issues', name: 'GitHub',
      capabilities: { read: true, write: true, taskCreate: true, attachments: true },
    }]);
    selectResults.push([{ id: 'target-list-row', name: 'acme/repo', sourceId: 'acme/repo' }]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    mockListAttachments.mockResolvedValueOnce([
      { id: 'remote-1', name: 'one.bin', contentType: 'application/octet-stream', size: 0 },
      { id: 'remote-2', name: 'two.bin', contentType: 'application/octet-stream', size: 0 },
      { id: 'remote-3', name: 'three.bin', contentType: 'application/octet-stream', size: 0 },
    ]);
    const tenMiB = Buffer.alloc(10 * 1024 * 1024).toString('base64');
    const fiveMiBAndOne = Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64');
    mockGetAttachmentContent
      .mockResolvedValueOnce({ contentBase64: tenMiB, contentType: 'application/octet-stream' })
      .mockResolvedValueOnce({ contentBase64: tenMiB, contentType: 'application/octet-stream' })
      .mockResolvedValueOnce({ contentBase64: fiveMiBAndOne, contentType: 'application/octet-stream' });

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const response = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo',
        sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(response.status).toBe(413);
    expect(mockGetAttachmentContent).toHaveBeenCalledTimes(3);
    expect(mockCreateTask).not.toHaveBeenCalled();
  });

  it('executes a move (generic cross-source) and returns 201', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Test Task', description: 'desc', connectorType: 'microsoft-todo',
      connectorInstanceId: 'inst-1', sourceListId: 'list-a', sourceListName: 'My List',
      status: 'in_progress', priority: 'high', dueDate: '2026-08-01', assignee: 'user',
      localDisposition: 'active', planningHorizon: 'soon', pushCount: 2,
      effort: 4, microStatus: 'blocked_external', reminderAt: '2026-08-01T12:00:00Z',
      reminderRelative: 'P1D', reminderDueTime: '09:30', snoozedUntil: '2026-08-02T12:00:00Z',
      sourceId: 'ms-source-1', metadata: null,
    }]); // source task
    selectResults.push([{ id: 'inst-2', type: 'github-issues', name: 'GitHub', capabilities: { read: true, write: true } }]); // target connector
    selectResults.push([{ name: 'acme/repo', sourceId: 'acme/repo' }]); // target list
    selectResults.push([]); // task tags
    selectResults.push([]); // subtasks
    selectResults.push([]); // attachments

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1', targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo', sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json', 'x-trace-id': 'aabbccdd' },
    });
    const res = await POST(request);
    expect(res.status).toBe(201);
    const data = await res.json();

    expect(data.newTaskId).toBeDefined();
    expect(data.newSourceId).toBe('acme/repo:123');
    expect(data.sourceAction).toBe('move');
    expect(mockCreateTask).toHaveBeenCalled();
    expect(mockCreateTask).toHaveBeenCalledWith(expect.objectContaining({
      planningHorizon: 'soon',
      effort: 4,
      status: 'in_progress',
      microStatus: 'blocked_external',
      snoozedUntil: '2026-08-02T12:00:00Z',
    }));
    const insertedTask = materializedTask('acme/repo:123');
    expect(insertedTask).toMatchObject({
      localDisposition: 'active',
      planningHorizon: 'soon',
      pushCount: 2,
      reminderAt: '2026-08-01T12:00:00Z',
      reminderRelative: 'P1D',
      reminderDueTime: '09:30',
      snoozedUntil: '2026-08-02T12:00:00Z',
    });
    expect(moveMaterialize).toHaveBeenCalled();
    expect(moveFinalize).toHaveBeenCalled();
    expect(mockMoveLogInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'task_move',
        phase: 'start',
        taskId: 'task-1',
        source_type: 'microsoft-todo',
        sourceConnectorType: 'microsoft-todo',
        sourceConnectorInstanceId: 'inst-1',
        destinationConnectorType: 'github-issues',
        destinationConnectorInstanceId: 'inst-2',
        destinationListId: 'acme/repo',
        traceId: 'aabbccdd',
        sourceAction: 'move',
        durationMs: 0,
      }),
      'Task move started',
    );
    const startFields = mockMoveLogInfo.mock.calls.find(([, message]) => message === 'Task move started')?.[0];
    expect(startFields).not.toHaveProperty('outcome');
    expect(mockMoveLogInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'task_move',
        outcome: 'success',
        source_type: 'microsoft-todo',
        traceId: 'aabbccdd',
        durationMs: expect.any(Number),
      }),
      'Task move succeeded',
    );
  });

  it('executes a copy and does not delete from source', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Test Task', description: null, connectorType: 'microsoft-todo',
      connectorInstanceId: 'inst-1', sourceListId: 'list-a', sourceListName: 'My List',
      status: 'todo', priority: 'medium', dueDate: null, assignee: null,
      sourceId: 'ms-source-1', metadata: null,
    }]); // source task
    selectResults.push([{ id: 'inst-2', type: 'github-issues', name: 'GitHub', capabilities: { read: true, write: true } }]); // target connector
    selectResults.push([{ name: 'acme/repo', sourceId: 'acme/repo' }]); // target list
    selectResults.push([]); // task tags
    selectResults.push([]); // subtasks
    selectResults.push([]); // attachments

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1', targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo', sourceAction: 'copy',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.sourceAction).toBe('copy');
    expect(mockDeleteTask).not.toHaveBeenCalled();
    expect(mockAddComment).toHaveBeenCalled(); // cross-reference
  });

  it('returns a redacted 502 when remote destination creation fails', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Sensitive title', description: null, connectorType: 'microsoft-todo',
      connectorInstanceId: 'inst-1', sourceListId: 'list-a', sourceListName: 'My List',
      status: 'todo', priority: 'medium', dueDate: null, assignee: null,
      sourceId: 'ms-source-1', metadata: null,
    }]);
    selectResults.push([{
      id: 'inst-2',
      type: 'microsoft-todo',
      name: 'Microsoft To Do',
      capabilities: { read: true, write: true, taskCreate: true },
    }]);
    selectResults.push([{ name: 'Tasks', sourceId: 'list-1' }]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    mockCreateTask.mockRejectedValueOnce(
      new Error('upstream payload contains Sensitive title'),
    );

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const response = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'list-1',
        sourceAction: 'copy',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: 'Failed to create in target. The external service returned an error.',
      code: 'TASK_MOVE_DESTINATION_CREATE_FAILED',
    });
  });

  it('passes schedule recurrence to target task creation', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Recurring Task', description: null, connectorType: 'local',
      connectorInstanceId: 'local', sourceListId: null, sourceListName: null,
      status: 'todo', priority: 'medium', dueDate: '2026-08-01', assignee: null,
      sourceId: 'local:task-1', metadata: { retained: true },
    }]);
    selectResults.push([{
      id: 'inst-2', type: 'microsoft-todo', name: 'Microsoft To Do',
      capabilities: { read: true, write: true, taskCreate: true },
    }]);
    selectResults.push([{ name: 'Tasks', sourceId: 'list-1' }]);
    selectResults.push([]); // task tags
    selectResults.push([]); // subtasks
    selectResults.push([]); // attachments
    selectResults.push([{
      taskId: 'task-1',
      scheduledDate: '2026-08-01',
      scheduledTime: null,
      estimatedDuration: 30,
      isTimeBlocked: false,
      recurrence: 'weekly',
    }]);

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'list-1',
        sourceAction: 'copy',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(res.status).toBe(201);
    expect(mockCreateTask).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({
        retained: true,
        recurrence: 'weekly',
      }),
    }));
  });

  it('removes the original local record after a move', async () => {
    selectResults.push([{
      id: 'task-local', title: 'Local Task', description: null, connectorType: 'local',
      connectorInstanceId: 'local', sourceListId: null, sourceListName: null,
      status: 'todo', priority: 'none', dueDate: null, assignee: null,
      sourceId: 'local:task-local', metadata: null, createdAt: '2026-07-30T12:00:00Z',
    }]);
    selectResults.push([{ id: 'inst-2', type: 'github-issues', name: 'GitHub', capabilities: { read: true, write: true } }]);
    selectResults.push([{ name: 'acme/repo', sourceId: 'acme/repo' }]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([{
      id: 'attachment-1',
      taskId: 'task-local',
      name: 'spec.txt',
      contentType: 'text/plain',
      size: 12,
      contentBase64: 'cHJlc2VydmUgbWU=',
      sourceAttachmentId: null,
      createdAt: '2026-07-30T12:00:00Z',
    }]); // attachments
    selectResults.push([]); // source schedule
    selectResults.push([{
      id: 'attachment-1',
      contentBase64: 'cHJlc2VydmUgbWU=',
    }]); // bounded attachment content load

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-local',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo',
        sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(res.status).toBe(201);
    expect(mockDeleteTask).not.toHaveBeenCalled();
    // A local source is deleted outright rather than kept as a tombstone, and
    // its stored attachment content is carried onto the successor.
    expect(moveFinalize).toHaveBeenCalledWith(expect.objectContaining({
      sourceTaskId: 'task-local',
      sourceDisposition: { kind: 'delete' },
    }));
    expect(moveMaterialize).toHaveBeenCalledWith(expect.objectContaining({
      attachments: expect.arrayContaining([
        expect.objectContaining({
          name: 'spec.txt',
          contentBase64: 'cHJlc2VydmUgbWU=',
        }),
      ]),
    }));
    // The local source never reaches the deferred sync-intent write-back.
    expect(moveSyncIntent).not.toHaveBeenCalled();
  });

  it('uses native transfer for same-owner GitHub→GitHub move', async () => {
    selectResults.push([{
      id: 'task-1', title: 'GH Issue', description: 'body', connectorType: 'github-issues',
      connectorInstanceId: 'inst-1', sourceListId: 'acme/repo-a', sourceListName: 'acme/repo-a',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'acme/repo-a:10', metadata: null,
    }]); // source task
    selectResults.push([{ id: 'inst-1', type: 'github-issues', name: 'GitHub', capabilities: { read: true, write: true } }]); // same connector
    selectResults.push([{ name: 'acme/repo-b', sourceId: 'acme/repo-b' }]); // target list
    selectResults.push([]); // task tags
    selectResults.push([]); // subtasks
    selectResults.push([]); // attachments

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1', targetConnectorInstanceId: 'inst-1',
        targetSourceListId: 'acme/repo-b', sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.nativeTransfer).toBe(true);
    expect(data.newSourceId).toBe('acme/repo-b:42');
    expect(mockTransferTask).toHaveBeenCalledWith('acme/repo-a:10', 'acme/repo-b');
  });

  it('returns the GitHub reason when native transfer is rejected', async () => {
    const { GitHubIssueTransferError } = await import(
      '@/lib/connectors/github-issues/transfer-error'
    );
    mockTransferTask.mockRejectedValueOnce(new GitHubIssueTransferError(
      'Old issue cannot be transferred from private repository to public repository',
    ));
    selectResults.push([{
      id: 'task-1', title: 'GH Issue', description: 'body', connectorType: 'github-issues',
      connectorInstanceId: 'inst-1', sourceListId: 'acme/repo-a', sourceListName: 'acme/repo-a',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'acme/repo-a:10', metadata: null,
    }]);
    selectResults.push([{
      id: 'inst-1', type: 'github-issues', name: 'GitHub',
      capabilities: { read: true, write: true },
    }]);
    selectResults.push([{ name: 'acme/repo-b', sourceId: 'acme/repo-b' }]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-1',
        targetSourceListId: 'acme/repo-b',
        sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));
    const data = await res.json();

    expect(res.status).toBe(422);
    expect(data).toMatchObject({
      code: 'GITHUB_NATIVE_TRANSFER_REJECTED',
      error: 'GitHub could not transfer this issue: Old issue cannot be transferred from private repository to public repository',
    });
    expect(moveMaterialize).not.toHaveBeenCalled();
    expect(mockCompleteTask).not.toHaveBeenCalled();
  });

  it('refreshes only the selected GitHub issue before native transfer', async () => {
    mockCanTransferTask.mockReturnValueOnce(false).mockReturnValueOnce(true);
    mockConnectorRefreshSupported = true;
    const sourceTask = {
      id: 'task-1', title: 'Fresh issue', description: 'old body', connectorType: 'github-issues',
      connectorInstanceId: 'inst-1', sourceListId: 'acme/repo-a', sourceListName: 'acme/repo-a',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'acme/repo-a:10', metadata: null,
    };
    const refreshedTask = { ...sourceTask, description: 'current body' };
    const refresh = {
      task: refreshedTask,
      sourceLists: [],
    };
    mockRefreshTransferIdentity.mockResolvedValueOnce(refresh);
    selectResults.push([sourceTask]);
    selectResults.push([{
      id: 'inst-1', type: 'github-issues', name: 'GitHub',
      capabilities: { read: true, write: true, taskCreate: true },
    }]);
    selectResults.push([{ name: 'acme/repo-b', sourceId: 'acme/repo-b' }]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([refreshedTask]);

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-1',
        targetSourceListId: 'acme/repo-b',
        sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));
    const data = await res.json();

    expect(res.status, data.detail).toBe(200);
    expect(data.nativeTransfer).toBe(true);
    expect(mockRefreshTransferIdentity).toHaveBeenCalledWith(
      'acme/repo-a:10',
      'acme/repo-b',
    );
    expect(mockReconcileTransferIdentity).toHaveBeenCalledWith(
      'task-1',
      'inst-1',
      refresh,
    );
    expect(mockTransferTask).toHaveBeenCalledWith('acme/repo-a:10', 'acme/repo-b');
  });

  it('fails closed instead of creating and closing when native transfer cannot be prepared', async () => {
    mockCanTransferTask.mockReturnValueOnce(false);
    mockConnectorDeleteSupported = false;
    mockCreateTask.mockResolvedValueOnce({
      sourceId: 'acme/repo-b:42',
      title: 'Fresh issue',
      metadata: {
        issueNumber: 42,
        nodeId: 'I_destination',
        url: 'https://github.com/acme/repo-b/issues/42',
      },
    });
    selectResults.push([{
      id: 'task-1', title: 'Fresh issue', description: 'body', connectorType: 'github-issues',
      connectorInstanceId: 'inst-1', sourceListId: 'acme/repo-a', sourceListName: 'acme/repo-a',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'acme/repo-a:10',
      metadata: {
        issueNumber: 10,
        nodeId: 'I_source',
        url: 'https://github.com/acme/repo-a/issues/10',
        retained: true,
      },
    }]);
    selectResults.push([{
      id: 'inst-1', type: 'github-issues', name: 'GitHub',
      capabilities: { read: true, write: true, taskCreate: true },
    }]);
    selectResults.push([{ name: 'acme/repo-b', sourceId: 'acme/repo-b' }]);
    selectResults.push([{
      id: 'tag-1', name: 'bug', slug: 'bug', type: 'source', color: null,
    }, {
      id: 'tag-2', name: 'bug', slug: 'bug', type: 'hub', color: null,
    }]);
    selectResults.push([]);
    selectResults.push([]);
    selectResults.push([]);

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-1',
        targetSourceListId: 'acme/repo-b',
        sourceAction: 'move',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));
    const data = await res.json();

    expect(res.status, data.detail).toBe(409);
    expect(data.code).toBe('GITHUB_NATIVE_TRANSFER_UNAVAILABLE');
    expect(mockTransferTask).not.toHaveBeenCalled();
    expect(mockCreateTask).not.toHaveBeenCalled();
    expect(mockAddTagToTask).not.toHaveBeenCalled();
    expect(mockCompleteTask).not.toHaveBeenCalled();
  });

  it('does NOT use native transfer when sourceAction is copy (even if same owner)', async () => {
    selectResults.push([{
      id: 'task-1', title: 'GH Issue', description: 'body', connectorType: 'github-issues',
      connectorInstanceId: 'inst-1', sourceListId: 'acme/repo-a', sourceListName: 'acme/repo-a',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'acme/repo-a#10', metadata: null,
    }]);
    selectResults.push([{ id: 'inst-2', type: 'github-issues', name: 'GitHub B', capabilities: { read: true, write: true } }]);
    selectResults.push([{ name: 'acme/repo-b', sourceId: 'acme/repo-b' }]);
    selectResults.push([]); // task tags
    selectResults.push([]); // subtasks
    selectResults.push([]); // attachments

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1', targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo-b', sourceAction: 'copy',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.nativeTransfer).toBeUndefined();
    expect(mockTransferTask).not.toHaveBeenCalled();
    expect(mockCreateTask).toHaveBeenCalled();
    expect(moveMaterialize).toHaveBeenCalled();
    expect(moveCopyProvenance).toHaveBeenCalledWith(expect.objectContaining({
      taskId: 'task-1',
    }));
    expect(moveFinalize).not.toHaveBeenCalled();
  });

  it('moves subtasks when strategy is move-as-subtasks', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Parent', description: null, connectorType: 'microsoft-todo',
      connectorInstanceId: 'inst-1', sourceListId: 'list-a', sourceListName: 'My List',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'ms-1', metadata: null,
    }]);
    selectResults.push([{ id: 'inst-2', type: 'github-issues', name: 'GitHub', capabilities: { read: true, write: true } }]);
    selectResults.push([{ name: 'acme/repo', sourceId: 'acme/repo' }]);
    selectResults.push([]); // task tags
    selectResults.push([
      { id: 'sub-1', title: 'Subtask 1', status: 'todo', parentId: 'task-1', isChecklistItem: true },
      { id: 'sub-2', title: 'Subtask 2', status: 'done', parentId: 'task-1', isChecklistItem: true },
    ]); // subtasks
    selectResults.push([]); // attachments

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1', targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo', sourceAction: 'move',
        subtaskStrategy: 'move-as-subtasks',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.subtasksMoved).toBe(2);
    expect(mockCreateSubTask).toHaveBeenCalledTimes(2);
    expect(mockListAttachments).toHaveBeenCalledTimes(1);
    expect(moveFinalize).toHaveBeenCalledWith(expect.objectContaining({
      subtaskRepoints: expect.arrayContaining([
        expect.objectContaining({
          taskId: 'sub-1',
          sourceId: 'acme/repo:124',
          connectorType: 'github-issues',
          parentId: expect.any(String),
          metadata: expect.objectContaining({
            issueNumber: 124,
            nodeId: 'I_created_subtask_124',
          }),
        }),
      ]),
    }));
  });

  it('creates Microsoft To Do steps and preserves GitHub subtask details in notes', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Parent', description: 'Parent notes', connectorType: 'github-issues',
      connectorInstanceId: 'inst-1', sourceListId: 'acme/repo', sourceListName: 'acme/repo',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'acme/repo#1', metadata: null,
    }]);
    selectResults.push([{ id: 'inst-2', type: 'microsoft-todo', name: 'Microsoft To Do', capabilities: { read: true, write: true } }]);
    selectResults.push([{ name: 'Tasks', sourceId: 'list-b' }]);
    selectResults.push([]); // task tags
    selectResults.push([
      { id: 'sub-1', title: 'Subtask 1', description: 'Important details', status: 'todo', parentId: 'task-1' },
      { id: 'sub-2', title: 'Subtask 2', description: null, status: 'done', parentId: 'task-1' },
    ]); // subtasks
    selectResults.push([]); // attachments

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1', targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'list-b', sourceAction: 'move',
        subtaskStrategy: 'preserve-details-and-steps',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);

    expect(res.status).toBe(201);
    expect(mockCreateTask).toHaveBeenCalledWith(expect.objectContaining({
      description: expect.stringContaining('**Subtasks:**'),
    }));
    expect(mockCreateTask).toHaveBeenCalledWith(expect.objectContaining({
      description: expect.stringContaining('Important details'),
    }));
    expect(mockCreateSubTask).toHaveBeenCalledTimes(2);
    expect((await res.json()).subtasksMoved).toBe(2);
  });

  it('copies transferable subtask relations without duplicating linked-source identity', async () => {
    selectResults.push([{
      id: 'task-1', title: 'Parent', description: null, connectorType: 'microsoft-todo',
      connectorInstanceId: 'inst-1', sourceListId: 'list-a', sourceListName: 'My List',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'ms-1', metadata: null, depth: 0,
    }]);
    selectResults.push([{
      id: 'inst-2', type: 'github-issues', name: 'GitHub',
      capabilities: { read: true, write: true },
    }]);
    selectResults.push([{ name: 'acme/repo', sourceId: 'acme/repo' }]);
    selectResults.push([]); // parent task tags
    selectResults.push([{
      id: 'sub-1', title: 'Subtask', status: 'todo', parentId: 'task-1',
      connectorType: 'microsoft-todo', connectorInstanceId: 'inst-1',
      sourceId: 'ms-sub-1', metadata: null, depth: 1,
    }]);
    selectResults.push([{
      id: 'attachment-1', taskId: 'sub-1', name: 'notes.txt',
      contentType: 'text/plain', size: 5, contentBase64: 'aGVsbG8=',
      sourceAttachmentId: null, createdAt: '2026-08-01T12:00:00Z',
    }]); // batched parent/subtask attachment metadata
    selectResults.push([]); // parent schedule
    selectResults.push([{
      id: 'attachment-1',
      contentBase64: 'aGVsbG8=',
    }]); // bounded attachment content load

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo',
        sourceAction: 'copy',
        subtaskStrategy: 'move-as-subtasks',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(res.status).toBe(201);
    expect(mockCreateSubTask).toHaveBeenCalledTimes(1);
    const materialization = moveMaterialize.mock.calls[0][0];
    expect(materialization.copyProjectsFromTaskId).toBe('task-1');
    expect(materialization.subtaskCopies).toHaveLength(1);
    const [subtaskCopy] = materialization.subtaskCopies;
    // Tag, project and schedule rows are copied from the source subtask by the
    // adapter inside the same transaction; the move only names the row to copy
    // from, so a transferable relation can never be half-copied.
    expect(subtaskCopy.copyFromTaskId).toBe('sub-1');
    expect(subtaskCopy.task).toMatchObject({
      title: 'Subtask',
      parentId: expect.any(String),
      sourceId: 'acme/repo:124',
      metadata: expect.objectContaining({
        issueNumber: 124,
        nodeId: 'I_created_subtask_124',
      }),
    });
    expect(subtaskCopy.attachments).toEqual([
      expect.objectContaining({
        name: 'notes.txt',
        contentBase64: 'aGVsbG8=',
        taskId: expect.any(String),
      }),
    ]);
    // Linked-source identity is never re-materialized onto the copy.
    expect(JSON.stringify(materialization)).not.toContain('acme/other#1');
  });

  it('downloads and uploads remote subtask attachments before deleting the source', async () => {
    mockListAttachments
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        id: 'remote-attachment-1',
        name: 'remote.txt',
        contentType: 'text/plain',
        size: 14,
      }]);

    selectResults.push([{
      id: 'task-1', title: 'Parent', description: null, connectorType: 'microsoft-todo',
      connectorInstanceId: 'inst-1', sourceListId: 'list-a', sourceListName: 'My List',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'ms-1', metadata: null, depth: 0,
    }]);
    selectResults.push([{
      id: 'inst-2', type: 'microsoft-todo', name: 'Microsoft To Do',
      capabilities: { read: true, write: true, attachments: true },
    }]);
    selectResults.push([{ name: 'Tasks', sourceId: 'list-b' }]);
    selectResults.push([]); // parent task tags
    selectResults.push([{
      id: 'sub-1', title: 'Subtask', status: 'todo', parentId: 'task-1',
      connectorType: 'microsoft-todo', connectorInstanceId: 'inst-1',
      sourceId: 'ms-sub-1', metadata: null, depth: 1,
    }]);
    selectResults.push([]); // parent attachments
    selectResults.push([]); // parent schedule
    selectResults.push([]); // stored subtask attachments

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'list-b',
        sourceAction: 'move',
        subtaskStrategy: 'move-as-subtasks',
      }),
      headers: { 'Content-Type': 'application/json' },
    }));

    expect(res.status).toBe(201);
    expect(mockGetAttachmentContent).toHaveBeenCalledWith(
      'ms-sub-1',
      'remote-attachment-1',
    );
    expect(mockUploadAttachment).toHaveBeenCalledWith(
      'sub-1',
      expect.objectContaining({
        name: 'remote.txt',
        contentBase64: 'cmVtb3RlIGNvbnRlbnQ=',
      }),
    );
    expect(mockDeleteTask).toHaveBeenCalledWith('ms-1');
  });

  it('stops the move when a subtask cannot be preserved', async () => {
    mockCreateSubTask.mockRejectedValueOnce(new Error('API error'));

    selectResults.push([{
      id: 'task-1', title: 'Parent', description: null, connectorType: 'microsoft-todo',
      connectorInstanceId: 'inst-1', sourceListId: 'list-a', sourceListName: 'My List',
      status: 'todo', priority: null, dueDate: null, assignee: null,
      sourceId: 'ms-1', metadata: null,
    }]);
    selectResults.push([{ id: 'inst-2', type: 'github-issues', name: 'GitHub', capabilities: { read: true, write: true } }]);
    selectResults.push([{ name: 'acme/repo', sourceId: 'acme/repo' }]);
    selectResults.push([]); // task tags
    selectResults.push([
      { id: 'sub-1', title: 'Failing Sub', status: 'todo', parentId: 'task-1' },
      { id: 'sub-2', title: 'Good Sub', status: 'done', parentId: 'task-1' },
    ]); // subtasks
    selectResults.push([]); // attachments

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const request = new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1', targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'acme/repo', sourceAction: 'move',
        subtaskStrategy: 'move-as-subtasks',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(request);
    expect(res.status).toBe(500);
    expect(mockDeleteTask).toHaveBeenCalledWith('acme/repo:123');
  });

  it('emits one terminal failure when tag write-back and compensation fail', async () => {
    mockAddTagToTask.mockRejectedValueOnce(new Error('upstream payload with private task title'));
    mockDeleteTask.mockRejectedValueOnce(new Error('cleanup payload with private task title'));
    selectResults.push([{
      id: 'task-1', title: 'Private task title', description: 'Private task body',
      connectorType: 'local', connectorInstanceId: 'local', sourceListId: null,
      sourceListName: null, status: 'todo', priority: 'none', dueDate: null,
      assignee: null, sourceId: 'local:task-1', metadata: null,
    }]);
    selectResults.push([{
      id: 'inst-2', type: 'microsoft-todo', name: 'Microsoft To Do',
      capabilities: { read: true, write: true, taskCreate: true },
    }]);
    selectResults.push([{ name: 'Tasks', sourceId: 'list-1' }]);
    selectResults.push([{
      id: 'tag-1', name: 'important', slug: 'important', type: 'hub', color: null,
    }]);
    selectResults.push([]);
    selectResults.push([]);

    const { POST } = await import('@/app/api/tasks/move/execute/route');
    const res = await POST(new Request(`${BASE}/api/tasks/move/execute`, {
      method: 'POST',
      body: JSON.stringify({
        taskId: 'task-1',
        targetConnectorInstanceId: 'inst-2',
        targetSourceListId: 'list-1',
        sourceAction: 'move',
      }),
      headers: {
        'Content-Type': 'application/json',
        'x-trace-id': 'deadbeef',
      },
    }));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: 'Failed to execute task move',
      code: 'INTERNAL_ERROR',
      traceId: 'deadbeef',
    });
    expect(mockDeleteTask).toHaveBeenCalledWith('new-source-123');
    expect(moveClaim).toHaveBeenCalledTimes(1);
    expect(moveDiscard).toHaveBeenCalledTimes(1);
    expect(moveRelease).toHaveBeenCalledTimes(1);
    expect(moveMaterialize).not.toHaveBeenCalled();
    expect(moveFinalize).not.toHaveBeenCalled();
    expect(mockMoveLogError).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'task_move',
        outcome: 'failure',
        source_type: 'local',
        traceId: 'deadbeef',
        failureCode: 'internal_error_compensation_failed',
        exceptionType: 'Error',
        durationMs: expect.any(Number),
      }),
      'Task move failed',
    );
    expect(mockMoveLogError).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'task_move',
        phase: 'compensation',
        compensationStatus: 'failure',
        source_type: 'local',
      }),
      'Task move compensation failed',
    );
    const terminalOutcomes = mockMoveLogError.mock.calls
      .map(([fields]) => fields as { outcome?: string })
      .filter((fields) => fields.outcome);
    expect(terminalOutcomes).toHaveLength(1);
    expect(terminalOutcomes[0].outcome).toBe('failure');
    const loggedFields = mockMoveLogError.mock.calls.map(([fields]) => JSON.stringify(fields)).join(' ');
    expect(loggedFields).not.toContain('Private task title');
    expect(loggedFields).not.toContain('Private task body');
    expect(loggedFields).not.toContain('upstream payload');
  });
});
