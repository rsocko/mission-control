import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get, set } = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('@/lib/persistence/runtime', () => ({
  getCorePersistenceRepositoriesForBackend: async () => ({ settings: { get, set } }),
}));

import { GET, PUT } from '@/app/api/settings/owl-action-types/route';

describe('OWL action type settings API', () => {
  beforeEach(() => { get.mockReset(); set.mockReset(); });

  it('persists valid settings and reloads them from the shared repository', async () => {
    const value = [{ type: 'renew', label: 'Renewals', color: 'blue', icon: 'calendar', grouped: false }];
    get.mockResolvedValue(value);
    expect(await (await PUT(new Request('http://localhost', {
      method: 'PUT', body: JSON.stringify(value),
    }))).json()).toEqual(value);
    expect(set).toHaveBeenCalledWith('owl.actionTypePreferences', value);
    expect(await (await GET()).json()).toEqual(value);
  });

  it('rejects duplicate types and invalid icons without changing saved preferences', async () => {
    const entry = { type: 'pay', label: 'Pay', color: 'blue', icon: 'file', grouped: false };
    for (const value of [[entry, entry], [{ ...entry, icon: 'invalid' }]]) {
      const response = await PUT(new Request('http://localhost', { method: 'PUT', body: JSON.stringify(value) }));
      expect(response.status).toBe(400);
    }
    expect(set).not.toHaveBeenCalled();
  });

  it('reports invalid stored settings instead of overwriting them', async () => {
    get.mockResolvedValue([{ type: 'renew' }]);
    expect((await GET()).status).toBe(500);
    expect(set).not.toHaveBeenCalled();
  });
});
