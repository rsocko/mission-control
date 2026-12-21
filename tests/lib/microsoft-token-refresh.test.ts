import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getConnector = vi.fn();
const updateCredentials = vi.fn();

vi.mock('@/lib/persistence/runtime', () => ({
  getCorePersistenceRepositoriesForBackend: async () => ({
    connectors: { get: getConnector, updateCredentials },
  }),
}));

vi.mock('@/lib/auth/certificate', () => ({
  resolveCertificateCredentials: () => null,
  buildCertificateAuthParams: vi.fn(),
}));

vi.mock('@/lib/auth/pkce', () => ({
  isPkceEnabled: () => false,
  generatePkceChallenge: vi.fn(),
  storePkceVerifier: vi.fn(),
  consumePkceVerifier: vi.fn(),
}));

import { getValidToken } from '@/lib/auth';

describe('Microsoft connector token refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['outlook-email', 'https://graph.microsoft.com/Mail.Read'],
    ['outlook-calendar', 'https://graph.microsoft.com/Calendars.Read'],
    ['microsoft-todo', 'https://graph.microsoft.com/Tasks.ReadWrite'],
  ])('requests the correct scopes for %s', async (type, expectedScope) => {
    getConnector.mockResolvedValue({
      type,
      settings: { clientId: 'original-client', clientSecret: 'original-secret' },
      credentials: {
        accessToken: 'expired-token',
        refreshToken: 'refresh-token',
        expiresAt: 0,
        scope: 'https://graph.microsoft.com/Tasks.ReadWrite',
        accountType: 'work',
        tenantId: 'tenant',
      },
    });
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({
      access_token: 'new-access-token',
      refresh_token: 'new-refresh-token',
      expires_in: 3600,
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getValidToken('connector-1')).resolves.toBe('new-access-token');

    const requestBody = fetchMock.mock.calls[0][1]?.body;
    if (typeof requestBody !== 'string') throw new Error('Expected a form-encoded refresh request');
    const body = new URLSearchParams(requestBody);
    const scopes = body.get('scope')?.split(' ') ?? [];
    expect(scopes).toContain(expectedScope);
    expect(scopes).toContain('https://graph.microsoft.com/User.Read');
    expect(scopes).toContain('offline_access');
    expect(body.get('client_id')).toBe('original-client');
    expect(body.get('client_secret')).toBe('original-secret');
    if (type !== 'microsoft-todo') {
      expect(scopes.some(scope => scope.includes('/Tasks.'))).toBe(false);
    } else {
      expect(scopes).toContain('https://graph.microsoft.com/Tasks.ReadWrite.Shared');
    }
    expect(updateCredentials).toHaveBeenCalledWith(
      'connector-1',
      expect.objectContaining({
        accessToken: 'new-access-token',
        refreshToken: 'new-refresh-token',
        scope: body.get('scope'),
      }),
    );
  });

  it('surfaces rejected refreshes without overwriting stored tokens', async () => {
    getConnector.mockResolvedValue({
      type: 'outlook-email',
      settings: { clientId: 'original-client', clientSecret: 'original-secret' },
      credentials: {
        accessToken: 'expired-token',
        refreshToken: 'refresh-token',
        expiresAt: 0,
        accountType: 'work',
        tenantId: 'tenant',
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('invalid_grant', { status: 400 })));

    await expect(getValidToken('connector-1')).rejects.toThrow('re-authentication required');
    expect(updateCredentials).not.toHaveBeenCalled();
  });
});
