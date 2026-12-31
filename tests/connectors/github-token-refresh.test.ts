import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  getConnector: vi.fn(),
  createConnector: vi.fn(),
  replaceConnector: vi.fn(),
}));

vi.mock('@/lib/persistence/runtime', () => ({
  getCorePersistenceRepositoriesForBackend: async () => ({ connectors: { get: mocks.get } }),
}));
vi.mock('@/lib/connectors/registry-runtime', () => ({
  getConnectorRegistry: () => ({
    getConnector: mocks.getConnector,
    createConnector: mocks.createConnector,
    replaceConnector: mocks.replaceConnector,
  }),
}));

import { getOrInitializeConnector } from '@/lib/connectors/runtime';

describe('GitHub connector credential refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reinitializes a cached GitHub connector with the latest persisted token', async () => {
    const config = { id: 'github-1', type: 'github-issues', enabled: true, credentials: { token: 'new-token' } };
    const refreshed = { id: 'refreshed' };
    mocks.get.mockResolvedValue(config);
    mocks.getConnector.mockReturnValue({ id: 'old' });
    mocks.replaceConnector.mockResolvedValue(refreshed);

    await expect(getOrInitializeConnector('github-1')).resolves.toBe(refreshed);
    expect(mocks.replaceConnector).toHaveBeenCalledWith(config);
  });

  it('continues to reuse other cached connectors', async () => {
    const existing = { id: 'todo-1' };
    mocks.get.mockResolvedValue({ id: 'todo-1', type: 'microsoft-todo', enabled: true });
    mocks.getConnector.mockReturnValue(existing);

    await expect(getOrInitializeConnector('todo-1')).resolves.toBe(existing);
    expect(mocks.replaceConnector).not.toHaveBeenCalled();
  });
});
