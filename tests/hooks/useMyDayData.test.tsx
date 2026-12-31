import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const itemsQuery = vi.hoisted(() => ({ data: undefined as unknown }));

vi.mock('@/lib/hooks/useDashboardQueries', () => ({
  useMyDayQueries: () => ({
    itemsQuery: { data: itemsQuery.data },
    scheduleQuery: { data: undefined },
    calendarQuery: { data: undefined },
    connectorsQuery: { data: undefined },
    energyQuery: { data: undefined },
  }),
}));

import { useMyDayData } from '@/lib/hooks/useMyDayData';
import { useTodayActions } from '@/lib/hooks/useTodayActions';
import { editableTaskPolicy } from '../fixtures/task-edit-policy';

describe('useMyDayData refreshes', () => {
  afterEach(() => {
    itemsQuery.data = undefined;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps a pending add when a response predating it arrives', async () => {
    const staleResponse = () => ({
      items: [],
      suggestions: { overdue: [{
        id: 'task-1', title: 'Task', status: 'todo', priority: 'none',
        connectorType: 'local', connectorInstanceId: 'local', editPolicy: editableTaskPolicy,
      }] },
    });
    let resolveAdd!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => {
      resolveAdd = resolve;
    })));
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    itemsQuery.data = staleResponse();
    const { result, rerender } = renderHook(() => {
      const data = useMyDayData('2026-10-18');
      const actions = useTodayActions({ ...data, todayISO: '2026-10-18' });
      return { data, actions };
    }, { wrapper });

    let request!: Promise<void>;
    act(() => { request = result.current.actions.addToDay('task-1'); });
    itemsQuery.data = staleResponse();
    rerender();

    expect(result.current.data.suggestions.overdue).toEqual([]);
    expect(result.current.data.items).toMatchObject([{ taskId: 'task-1' }]);

    await act(async () => {
      resolveAdd(new Response(JSON.stringify({ id: 'md-1' }), { status: 201 }));
      await request;
    });
    // Once settled, the server is authoritative again.
    itemsQuery.data = staleResponse();
    rerender();

    expect(result.current.data.suggestions.overdue).toHaveLength(1);
    expect(result.current.data.items).toEqual([]);
  });

  it('cancels stale My Day requests before syncing and refetching', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const cancelQueries = vi.spyOn(queryClient, 'cancelQueries');
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ synced: 1 })));
    vi.stubGlobal('fetch', fetchMock);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useMyDayData('2026-10-18'), { wrapper });

    await act(async () => {
      await result.current.fetchData();
    });

    expect(cancelQueries).toHaveBeenCalledWith(
      { queryKey: ['myDay'], type: 'active' },
      { silent: true },
    );
    expect(fetchMock).toHaveBeenCalledWith('/api/my-day/sync', expect.any(Object));
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['myDay'] });
    expect(cancelQueries.mock.invocationCallOrder[0]).toBeLessThan(
      fetchMock.mock.invocationCallOrder[0],
    );
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(
      invalidateQueries.mock.invocationCallOrder[0],
    );
  });
});
