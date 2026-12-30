import { describe, expect, it, vi } from 'vitest';

const { getTask } = vi.hoisted(() => ({ getTask: vi.fn() }));
vi.mock('@/lib/persistence/runtime', () => ({
  getCorePersistenceRepositories: () => ({ tasks: { get: getTask } }),
}));
vi.mock('@/lib/mode', () => ({
  isDemoMode: () => false,
  getTimezone: () => 'UTC',
}));
vi.mock('@/lib/rules', () => ({ evaluateRulesForTasks: vi.fn() }));
vi.mock('@/lib/external-agents/task-delegation', () => ({ listTaskDelegationSummaries: vi.fn() }));
vi.mock('@/lib/connectors/runtime', () => ({ getOrInitializeConnector: vi.fn() }));
vi.mock('@/lib/external-identities', () => ({
  executeFencedGitHubTaskMutation: vi.fn(),
  GitHubUnknownWriteOutcomeError: class extends Error {},
}));

describe('task creation replay', () => {
  it('returns a usable edit policy for a previously committed creation', async () => {
    const id = '81bdba25-d0b4-45d7-8cb1-a61230a30001';
    getTask.mockResolvedValue({
      id,
      sourceId: `local:${id}`,
      connectorType: 'local',
      connectorInstanceId: 'local',
      metadata: { creationIdempotencyKey: id },
    });
    const { POST } = await import('@/app/api/tasks/route');
    const response = await POST(new Request('http://localhost/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Saved task', connectorType: 'local', idempotencyKey: id }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id,
      replayed: true,
      editPolicy: { sourceModel: 'mc-owned', editableFields: expect.arrayContaining(['status']) },
    });
    expect(getTask).toHaveBeenCalledOnce();
  });
});
