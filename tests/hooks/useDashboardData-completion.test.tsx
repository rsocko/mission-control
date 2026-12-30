import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EMPTY_TASK_RESPONSE } from '@/types/dashboard';

vi.mock('@/lib/hooks/useSyncStream', () => ({
  useSyncStream: () => ({ progress: { isSyncing: false, refetchKey: 0 } }),
}));

const quickAddContext = vi.hoisted(() => ({
  setQuickAddFilter: vi.fn(),
  clearQuickAddFilter: vi.fn(),
}));
vi.mock('@/lib/hooks/useQuickAddContext', () => ({
  useQuickAddContext: () => quickAddContext,
}));

const task = {
  id: 'task-1',
  title: 'Task',
  status: 'todo',
  connectorType: 'microsoft-todo',
  connectorInstanceId: 'todo-1',
  sourceId: 'list-1:task-1',
  tags: [],
  editPolicy: { fields: { status: { mutation: 'write-through' } } },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it('does not restore a completed task when an older list refresh finishes later', async () => {
  vi.stubGlobal('localStorage', {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  const { useDashboardData } = await import('@/lib/hooks/useDashboardData');
  let resolveStale!: (response: Response) => void;
  let taskRequests = 0;
  const taskResponse = (tasks: unknown[]) => new Response(JSON.stringify({
    ...EMPTY_TASK_RESPONSE,
    tasks,
    total: tasks.length,
  }));
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/tasks/task-1' && init?.method === 'PATCH') {
      return new Response('{}');
    }
    if (url.startsWith('/api/tasks?') && !url.includes('countsOnly=true')) {
      taskRequests++;
      if (taskRequests === 1) return taskResponse([task]);
      if (taskRequests === 2) {
        return new Promise<Response>((resolve) => { resolveStale = resolve; });
      }
      return taskResponse([]);
    }
    if (url.startsWith('/api/tasks?')) return new Response(JSON.stringify({ sourceCounts: {} }));
    if (url.startsWith('/api/my-day?')) return new Response(JSON.stringify({ items: [] }));
    if (url === '/api/tasks/filter-options') return new Response(JSON.stringify({ assignees: [] }));
    if (url === '/api/hub-projects?includePhases=true') return new Response(JSON.stringify({ projects: [] }));
    if (url === '/api/connectors') return new Response(JSON.stringify({ connectors: [], sourceLists: [] }));
    if (url === '/api/features') return new Response(JSON.stringify({ enabledSources: [] }));
    if (url === '/api/list-groups') return new Response(JSON.stringify({ groups: [] }));
    if (url.startsWith('/api/tags')) return new Response(JSON.stringify({ tags: [] }));
    throw new Error(`Unexpected request: ${url}`);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useDashboardData(), { wrapper });

  await waitFor(() => expect(result.current.state.taskResponse.tasks).toHaveLength(1));
  let oldRefresh!: Promise<void>;
  act(() => {
    oldRefresh = result.current.actions.fetchData(false, true, true);
  });
  await waitFor(() => expect(taskRequests).toBe(2));

  await act(async () => {
    await result.current.actions.completeTask('task-1');
  });
  await waitFor(() => expect(taskRequests).toBeGreaterThanOrEqual(3));
  await waitFor(() => expect(result.current.state.taskResponse.tasks).toHaveLength(0));

  await act(async () => {
    resolveStale(taskResponse([task]));
    await oldRefresh;
  });
  expect(result.current.state.taskResponse.tasks).toHaveLength(0);
  unmount();
  client.clear();
});
