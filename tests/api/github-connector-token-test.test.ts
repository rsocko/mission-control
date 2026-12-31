import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  recordTestResult: vi.fn(),
}));

vi.mock('@/lib/persistence/runtime', () => ({
  getCorePersistenceRepositories: () => ({
    connectors: { get: mocks.get, recordTestResult: mocks.recordTestResult },
  }),
}));
vi.mock('@/lib/mode', () => ({ isDemoMode: () => false }));

import { POST } from '@/app/api/connectors/[id]/test/route';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('GitHub connector connection test', () => {
  it('tests the replacement token instead of older credential aliases', async () => {
    mocks.get.mockResolvedValue({
      type: 'github-issues',
      credentials: { accessToken: 'stale-token', token: 'new-token' },
      settings: {},
    });
    mocks.recordTestResult.mockResolvedValue(undefined);
    const fetch = vi.fn(async () => new Response(JSON.stringify({ login: 'octocat' })));
    vi.stubGlobal('fetch', fetch);

    const response = await POST(new Request('http://localhost/api/connectors/github-1/test', {
      method: 'POST',
    }), { params: Promise.resolve({ id: 'github-1' }) });

    expect(await response.json()).toMatchObject({ success: true, details: 'Authenticated as octocat' });
    expect(fetch).toHaveBeenCalledWith('https://api.github.com/user', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer new-token' }),
    }));
  });

  it('continues to test an older access-token-only credential', async () => {
    mocks.get.mockResolvedValue({
      type: 'github-issues',
      credentials: { accessToken: 'legacy-token' },
      settings: {},
    });
    const fetch = vi.fn(async () => new Response(JSON.stringify({ login: 'octocat' })));
    vi.stubGlobal('fetch', fetch);

    const response = await POST(new Request('http://localhost/api/connectors/github-1/test', {
      method: 'POST',
    }), { params: Promise.resolve({ id: 'github-1' }) });

    expect(await response.json()).toMatchObject({ success: true });
    expect(fetch).toHaveBeenCalledWith('https://api.github.com/user', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer legacy-token' }),
    }));
  });
});
