import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSyncStreamConnection } from '@/lib/hooks/useSyncStream';
import { dashboardKeys, useDashboardQueries } from '@/lib/hooks/useDashboardQueries';
import { EMPTY_TASK_RESPONSE } from '@/types/dashboard';

const { toastMock, toastError, toastSuccess, toastDismiss } = vi.hoisted(() => ({
  toastMock: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastDismiss: vi.fn(),
}));
vi.mock('@/lib/toast', () => ({
  toast: Object.assign(toastMock, { error: toastError, success: toastSuccess, dismiss: toastDismiss }),
}));

class MockEventSource {
  static instances: MockEventSource[] = [];

  private listeners = new Map<string, EventListener>();
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();

  constructor() {
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener) {
    this.listeners.set(type, listener);
  }

  emit(type: string, data: unknown) {
    this.listeners.get(type)?.(new MessageEvent(type, { data: JSON.stringify(data) }));
  }

}

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  MockEventSource.instances = [];
  toastMock.mockClear();
  toastError.mockClear();
  toastSuccess.mockClear();
  toastDismiss.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function createQueryWrapper(queryClient = new QueryClient()) {
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('useSyncStreamConnection history refresh', () => {
  it('requests an incremental sync for the selected connector', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ results: [{ connectorId: 'github-1', success: true }] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });

    act(() => {
      result.current.triggerSync('github-1');
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectorId: 'github-1' }),
      });
    });
    expect(result.current.progress).toMatchObject({
      isSyncing: true,
      connectorId: 'github-1',
    });
    unmount();
  });

  it('passes full sync requests through the shared sync lifecycle', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ results: [{ connectorId: 'github-1', success: true }] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });

    act(() => {
      result.current.triggerSync(undefined, { full: true });
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full: true }),
      });
    });
    expect(result.current.progress.isSyncing).toBe(true);
    unmount();
  });

  it('queues a different connector while a sync is already active', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    const pendingResponse = new Promise<never>(() => {});
    const fetchMock = vi.fn(() => pendingResponse);
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });

    act(() => {
      MockEventSource.instances[0].emit('sync:start', {
        type: 'sync:start',
        connectorId: 'github-1',
        connectorName: 'GitHub',
        phase: 'tasks',
      });
      result.current.triggerSync('todo-1');
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectorId: 'todo-1' }),
      });
      expect(result.current.queuedConnectorIds).toEqual(['todo-1']);
    });

    act(() => {
      result.current.triggerSync('todo-1');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    act(() => {
      MockEventSource.instances[0].emit('sync:start', {
        type: 'sync:start',
        connectorId: 'todo-1',
        connectorName: 'Microsoft To Do',
        phase: 'tasks',
      });
    });
    expect(result.current.queuedConnectorIds).toEqual([]);
    unmount();
  });

  it('does not poll sync status while the SSE connection is healthy', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', MockEventSource);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });

    act(() => {
      MockEventSource.instances[0].onopen?.();
    });
    await act(() => vi.advanceTimersByTimeAsync(90_000));

    expect(fetchMock).not.toHaveBeenCalled();
    unmount();
  });

  it('uses one low-frequency poll after stream failure and stops it after reconnect', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', MockEventSource);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ isSyncing: false }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = new QueryClient();
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(queryClient),
    });

    act(() => {
      MockEventSource.instances[0].onerror?.();
    });
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(MockEventSource.instances).toHaveLength(2);

    act(() => {
      MockEventSource.instances[1].onopen?.();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(invalidateQueries).toHaveBeenCalledWith({ refetchType: 'active' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('cleans up reconnect and fallback timers and window listeners on unmount', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', MockEventSource);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ isSyncing: false }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });

    act(() => {
      MockEventSource.instances[0].onerror?.();
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    unmount();
    toastDismiss.mockClear();
    act(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await act(() => vi.advanceTimersByTimeAsync(90_000));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(MockEventSource.instances).toHaveLength(1);
    expect(toastDismiss).not.toHaveBeenCalled();
  });

  it('refreshes when the stream fails during a known sync and fallback reports idle', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ isSyncing: false }),
    }));
    const queryClient = new QueryClient();
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(queryClient),
    });

    act(() => {
      MockEventSource.instances[0].emit('sync:start', {
        type: 'sync:start',
        connectorId: 'todo-1',
        connectorName: 'Microsoft To Do',
        phase: 'tasks',
      });
      MockEventSource.instances[0].onerror?.();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
    });

    expect(invalidateQueries).toHaveBeenCalledWith({ refetchType: 'active' });
    unmount();
  });

  it('attributes sync failures to the executing worker runtime', () => {
    vi.stubGlobal('EventSource', MockEventSource);
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });
    const eventSource = MockEventSource.instances[0];
    act(() => vi.advanceTimersByTime(3_000));

    act(() => {
      eventSource.emit('sync:start', {
        type: 'sync:start',
        connectorId: 'finance-1',
        connectorName: 'Tyrion',
        phase: 'tasks',
      });
      eventSource.emit('sync:error', {
        type: 'sync:error',
        connectorId: 'finance-1',
        queueRemaining: 0,
        error: 'invented failure',
        runtimeRelease: 'sha-fff0872',
      });
    });

    render(toastError.mock.calls[0][0]);
    expect(screen.getByText(/invented failure \[runtime sha-fff0872\]/)).toBeInTheDocument();
    unmount();
  });

  it('tracks concurrent connector progress independently', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', MockEventSource);
    const { result, unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });
    const eventSource = MockEventSource.instances[0];

    act(() => {
      eventSource.emit('sync:start', {
        type: 'sync:start',
        connectorId: 'todo-1',
        connectorName: 'Microsoft To Do',
        phase: 'tasks',
      });
      eventSource.emit('sync:list-progress', {
        type: 'sync:list-progress',
        connectorId: 'todo-1',
        listName: 'Work',
        listIndex: 60,
        totalLists: 96,
        tasksInList: 10,
      });
      eventSource.emit('sync:start', {
        type: 'sync:start',
        connectorId: 'paperclip-1',
        connectorName: 'Paperclip',
        phase: 'tasks',
      });
      eventSource.emit('sync:list-progress', {
        type: 'sync:list-progress',
        connectorId: 'paperclip-1',
        listName: 'All companies',
        listIndex: 2,
        totalLists: 4,
        tasksInList: 3,
      });
    });
    await act(() => vi.advanceTimersByTimeAsync(300));

    expect(result.current.activeProgresses).toEqual(expect.arrayContaining([
      expect.objectContaining({
        connectorId: 'todo-1',
        connectorName: 'Microsoft To Do',
        currentList: 'Work',
        listIndex: 60,
        totalLists: 96,
      }),
      expect.objectContaining({
        connectorId: 'paperclip-1',
        connectorName: 'Paperclip',
        currentList: 'All companies',
        listIndex: 2,
        totalLists: 4,
      }),
    ]));

    act(() => {
      eventSource.emit('sync:complete', {
        type: 'sync:complete',
        connectorId: 'todo-1',
        queueRemaining: 1,
        result: {
          tasksAdded: 0,
          tasksUpdated: 0,
          tasksRemoved: 0,
          tasksPushed: 0,
          localOnlyProtected: 0,
          notificationsAdded: 0,
          totalLists: 96,
          durationMs: 100,
        },
      });
    });

    expect(result.current.activeProgresses).toEqual([
      expect.objectContaining({
        connectorId: 'paperclip-1',
        connectorName: 'Paperclip',
        currentList: 'All companies',
      }),
    ]);
    expect(result.current.progress).toMatchObject({
      isSyncing: true,
      connectorId: 'paperclip-1',
      connectorName: 'Paperclip',
      currentList: 'All companies',
    });
    unmount();
  });

  it('discards buffered background events and refreshes once on return', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    let visibilityState: DocumentVisibilityState = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState);
    const queryClient = new QueryClient();
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const { result, unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(queryClient),
    });
    const eventSource = MockEventSource.instances[0];

    act(() => {
      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(eventSource.close).toHaveBeenCalledOnce();
    act(() => {
      eventSource.emit('sync:complete', {
        type: 'sync:complete',
        connectorId: 'todo-1',
        queueRemaining: 1,
        result: {
          tasksAdded: 1,
          tasksUpdated: 0,
          tasksRemoved: 0,
          tasksPushed: 0,
          localOnlyProtected: 0,
          totalLists: 1,
          durationMs: 100,
        },
      });
      eventSource.emit('sync:complete', {
        type: 'sync:complete',
        connectorId: 'todo-1',
        queueRemaining: 1,
        result: {
          tasksAdded: 0,
          tasksUpdated: 1,
          tasksRemoved: 0,
          tasksPushed: 0,
          localOnlyProtected: 0,
          totalLists: 1,
          durationMs: 100,
        },
      });
      eventSource.emit('sync:error', {
        type: 'sync:error',
        connectorId: 'doc-1',
        queueRemaining: 0,
        error: 'HTTP 502',
      });
    });

    expect(toastMock).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();

    act(() => {
      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(MockEventSource.instances).toHaveLength(2);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ isSyncing: false }),
    }));
    await act(async () => {
      // Some browsers deliver old callbacks only after visibility changes.
      eventSource.emit('sync:lists-discovered', { connectorId: 'todo-1', listCount: 20 });
      eventSource.emit('sync:error', { connectorId: 'todo-1', queueRemaining: 0, error: 'stale' });
      eventSource.onopen?.();
      eventSource.onerror?.();
      MockEventSource.instances[1].onopen?.();
    });
    expect(invalidateQueries).toHaveBeenCalledTimes(1);
    expect(result.current.progress.refetchKey).toBe(1);
    expect(toastMock).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    unmount();
  });

  it('does not open a stream or reconnect in a background PWA', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(MockEventSource.instances).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    unmount();
  });

  it('discards sync popups when a visible PWA loses focus without replaying on return', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ isSyncing: false }),
    }));
    const queryClient = new QueryClient();
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(queryClient),
    });
    const oldStream = MockEventSource.instances[0];
    const completion = {
      connectorId: 'todo-1',
      queueRemaining: 0,
      result: {
        tasksAdded: 1,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 0,
        totalLists: 1,
        durationMs: 100,
      },
    };
    const failure = { connectorId: 'todo-1', queueRemaining: 0, error: 'HTTP 502' };

    act(() => vi.advanceTimersByTime(3_000));
    await act(async () => {
      oldStream.emit('sync:lists-discovered', { connectorId: 'todo-1', listCount: 20 });
      oldStream.emit('sync:complete', completion);
      oldStream.emit('sync:error', failure);
    });
    expect(toastMock).toHaveBeenCalledOnce();
    expect(toastSuccess).toHaveBeenCalledOnce();
    expect(toastError).toHaveBeenCalledOnce();
    const successId = toastSuccess.mock.calls[0][1].id;
    invalidateQueries.mockClear();
    toastMock.mockClear();
    toastSuccess.mockClear();
    toastError.mockClear();

    act(() => {
      hasFocus.mockReturnValue(false);
      window.dispatchEvent(new Event('blur'));
    });
    expect(oldStream.close).toHaveBeenCalledOnce();
    expect(toastDismiss.mock.calls).toEqual([
      ['mc-sync-message'], ['mc-sync-success'], ['mc-sync-error'],
    ]);

    act(() => {
      oldStream.emit('sync:lists-discovered', { connectorId: 'todo-1', listCount: 20 });
      oldStream.emit('sync:complete', completion);
      oldStream.emit('sync:error', failure);
      window.dispatchEvent(new Event('online'));
    });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(MockEventSource.instances).toHaveLength(1);

    act(() => {
      hasFocus.mockReturnValue(true);
      window.dispatchEvent(new Event('focus'));
    });
    expect(MockEventSource.instances).toHaveLength(2);
    await act(async () => {
      // Old callbacks may be delivered only after the window regains focus.
      oldStream.emit('sync:lists-discovered', { connectorId: 'todo-1', listCount: 20 });
      oldStream.emit('sync:complete', completion);
      oldStream.emit('sync:error', failure);
      oldStream.onopen?.();
      oldStream.onerror?.();
      MockEventSource.instances[1].onopen?.();
    });
    expect(invalidateQueries).toHaveBeenCalledOnce();
    expect(toastMock).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    act(() => MockEventSource.instances[1].emit('sync:complete', completion));
    expect(toastSuccess).toHaveBeenCalledOnce();
    expect(toastSuccess.mock.calls[0][1].id).toBe(successId);
    unmount();
  });

  it('waits for focus before connecting a visible but inactive PWA', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });
    act(() => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(MockEventSource.instances).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    act(() => {
      hasFocus.mockReturnValue(true);
      window.dispatchEvent(new Event('focus'));
    });
    expect(MockEventSource.instances).toHaveLength(1);
    unmount();
  });

  it('does not queue a manual sync failure after the user switches windows', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    let rejectRequest!: (error: Error) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((_resolve, reject) => {
      rejectRequest = reject;
    })));
    const { result, unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });
    act(() => {
      result.current.triggerSync('todo-1');
      hasFocus.mockReturnValue(false);
      window.dispatchEvent(new Event('blur'));
    });
    await act(async () => {
      rejectRequest(new Error('network unavailable'));
    });
    expect(result.current.progress.isSyncing).toBe(false);
    expect(toastError).not.toHaveBeenCalled();
    unmount();
  });

  it('replaces a stale stream after sleep even if visibility never changed', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ isSyncing: false }),
    }));
    const queryClient = new QueryClient();
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(queryClient),
    });
    const oldStream = MockEventSource.instances[0];
    vi.setSystemTime(Date.now() + 10 * 60_000);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(oldStream.close).toHaveBeenCalledOnce();
    expect(MockEventSource.instances).toHaveLength(2);
    await act(async () => MockEventSource.instances[1].onopen?.());
    expect(invalidateQueries).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('notifies Sync History after the terminal sync failure', () => {
    vi.stubGlobal('EventSource', MockEventSource);
    const refreshListener = vi.fn();
    window.addEventListener('mission-control:sync-complete', refreshListener);
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(),
    });
    const eventSource = MockEventSource.instances[0];

    act(() => {
      eventSource.emit('sync:error', {
        type: 'sync:error',
        connectorId: 'doc-1',
        queueRemaining: 1,
        error: 'HTTP 502',
      });
    });
    expect(refreshListener).not.toHaveBeenCalled();

    act(() => {
      eventSource.emit('sync:error', {
        type: 'sync:error',
        connectorId: 'doc-1',
        queueRemaining: 0,
        error: 'HTTP 502',
      });
    });
    expect(refreshListener).toHaveBeenCalledTimes(1);

    unmount();
    window.removeEventListener('mission-control:sync-complete', refreshListener);
  });

  it('invalidates active query data after the terminal sync completes', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    const queryClient = new QueryClient();
    const cancelQueries = vi.spyOn(queryClient, 'cancelQueries');
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const { unmount } = renderHook(() => useSyncStreamConnection(), {
      wrapper: createQueryWrapper(queryClient),
    });

    act(() => {
      MockEventSource.instances[0].emit('sync:complete', {
        type: 'sync:complete',
        connectorId: 'todo-1',
        queueRemaining: 0,
        result: {
          tasksAdded: 1,
          tasksUpdated: 0,
          tasksRemoved: 0,
          tasksPushed: 0,
          localOnlyProtected: 0,
          totalLists: 1,
          durationMs: 100,
        },
      });
    });

    await waitFor(() => {
      expect(cancelQueries).toHaveBeenCalledWith({ type: 'active' }, { silent: true });
      expect(invalidateQueries).toHaveBeenCalledWith({ refetchType: 'active' });
    });
    unmount();
  });

  it('restarts an initial query that was in flight when sync completed', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const queryFn = vi.fn(({ signal }: { signal: AbortSignal }) => {
      if (queryFn.mock.calls.length > 1) return Promise.resolve('fresh');
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new DOMException('Cancelled', 'AbortError'));
        }, { once: true });
      });
    });
    const { result, unmount } = renderHook(() => {
      useSyncStreamConnection();
      return useQuery({ queryKey: ['sync-race'], queryFn });
    }, {
      wrapper: createQueryWrapper(queryClient),
    });
    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));

    act(() => {
      MockEventSource.instances[0].emit('sync:complete', {
        type: 'sync:complete',
        connectorId: 'todo-1',
        queueRemaining: 0,
        result: {
          tasksAdded: 1,
          tasksUpdated: 0,
          tasksRemoved: 0,
          tasksPushed: 0,
          localOnlyProtected: 0,
          totalLists: 1,
          durationMs: 100,
        },
      });
    });

    await waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
      expect(result.current.data).toBe('fresh');
    });
    unmount();
  });

  it('aborts a real dashboard request on resume so a stale response cannot hide new items', async () => {
    vi.stubGlobal('EventSource', MockEventSource);
    let visibility: DocumentVisibilityState = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    let staleSignal: AbortSignal | undefined;
    let taskRequests = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/tasks?') && !url.includes('countsOnly')) {
        taskRequests++;
        if (taskRequests === 1) {
          staleSignal = init?.signal ?? undefined;
          return new Promise<Response>((_resolve, reject) => {
            staleSignal?.addEventListener('abort', () => reject(
              new DOMException('Aborted', 'AbortError'),
            ), { once: true });
          });
        }
        return new Response(JSON.stringify({
          ...EMPTY_TASK_RESPONSE,
          tasks: [{ id: 'just-created', title: 'New task' }],
        }));
      }
      return new Response(JSON.stringify({ items: [], isSyncing: false }));
    }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, unmount } = renderHook(() => {
      useSyncStreamConnection();
      return useDashboardQueries('limit=50').tasksQuery;
    }, { wrapper: createQueryWrapper(queryClient) });
    await waitFor(() => expect(taskRequests).toBe(1));
    act(() => {
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      MockEventSource.instances[1].onopen?.();
    });
    await waitFor(() => {
      expect(staleSignal?.aborted).toBe(true);
      expect(result.current.data?.pages[0].tasks[0].id).toBe('just-created');
    });
    expect(queryClient.getQueryData(dashboardKeys.tasks('limit=50'))).toBeDefined();
    unmount();
  });
});
