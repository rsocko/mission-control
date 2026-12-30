import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: navigation.push }),
}));

vi.mock('motion/react', async () => {
  const ReactModule = await import('react');
  type MotionTestProps = {
    children?: React.ReactNode;
    [key: string]: unknown;
  };

  function createMotionComponent(tag: keyof React.JSX.IntrinsicElements) {
    return ReactModule.forwardRef<HTMLElement, MotionTestProps>(function MotionComponent(props, ref) {
      const { children } = props;
      const rest = Object.fromEntries(
        Object.entries(props).filter(([key]) =>
          !['children', 'variants', 'initial', 'animate', 'exit', 'transition', 'layout'].includes(key)),
      );

      return ReactModule.createElement(tag, { ref, ...rest }, children as React.ReactNode);
    });
  }

  return {
    motion: {
      button: createMotionComponent('button'),
      div: createMotionComponent('div'),
    },
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

vi.mock('@/components/task-detail/TaskDetailPanel', () => ({
  TaskDetailPanel: ({ taskId, onClose }: { taskId: string; onClose: () => void }) => (
    <aside aria-label={`Task preview ${taskId}`}>
      <button type="button" onClick={onClose}>Close preview</button>
    </aside>
  ),
}));

vi.mock('@/lib/toast', () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock('@/lib/client-logger', () => ({
  taskLogger: { error: vi.fn() },
}));

import { SearchCommand } from '@/components/search/SearchCommand';
import { toast } from '@/lib/toast';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function jsonResponse(payload: object, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function result(
  id: string,
  title: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    type: 'task',
    id,
    title,
    snippet: `${title} details`,
    score: 1,
    source: 'fts',
    href: `/tasks/${id}`,
    metadata: { status: 'Open', sourceListName: 'Work' },
    ...overrides,
  };
}

function openSearch() {
  fireEvent.click(screen.getByRole('button', { name: /search ctrl k/i }));
  return screen.getByRole('textbox', { name: 'Search Mission Control' });
}

function projectResponse() {
  return jsonResponse({ projects: [] });
}

function connectorResponse() {
  return jsonResponse({ connectors: [], sourceLists: [] });
}

describe('SearchCommand', () => {
  beforeEach(() => {
    navigation.push.mockReset();
    vi.mocked(toast.error).mockReset();
    vi.mocked(toast.success).mockReset();
    localStorage.clear();
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
  });

  it('creates a starred task and adds it to My Day', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url === '/api/tasks' && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ id: 'task-starred', editPolicy: { sourceModel: 'mc-owned' } }, 201));
      }
      if (url === '/api/my-day' && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ id: 'my-day-starred' }, 201));
      }
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: false,
          semanticAvailable: false,
          results: [],
        }));
      }
      if (url.includes('/api/ai/search')) return Promise.resolve(jsonResponse({ results: [] }));
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    fireEvent.change(openSearch(), { target: { value: 'Plan the day ~soon *' } });
    fireEvent.click(await screen.findByRole('button', { name: /create task.*plan the day/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/my-day', expect.objectContaining({
        method: 'POST',
      }));
    });
    const taskRequest = fetchSpy.mock.calls.find(([url]) => String(url) === '/api/tasks');
    expect(JSON.parse(String(taskRequest?.[1]?.body))).toMatchObject({
      title: 'Plan the day',
      planningHorizon: 'soon',
    });
    const myDayRequest = fetchSpy.mock.calls.find(([url]) => String(url) === '/api/my-day');
    expect(JSON.parse(String(myDayRequest?.[1]?.body))).toMatchObject({ taskId: 'task-starred' });
    expect(toast.success).toHaveBeenCalledWith('Created “Plan the day” · My Day');
  });

  it('reports partial success when My Day assignment fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url === '/api/tasks' && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ id: 'task-starred' }, 201));
      }
      if (url === '/api/my-day' && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ error: 'Unavailable' }, 503));
      }
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: false,
          semanticAvailable: false,
          results: [],
        }));
      }
      if (url.includes('/api/ai/search')) return Promise.resolve(jsonResponse({ results: [] }));
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    fireEvent.change(openSearch(), { target: { value: 'Plan the day *' } });
    fireEvent.click(await screen.findByRole('button', { name: /create task.*plan the day/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'Created “Plan the day”, but it could not be added to My Day.',
      );
    });
    expect(toast.success).not.toHaveBeenCalled();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders keyword results before semantic capability detection completes', async () => {
    const status = deferred<Response>();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) return status.promise;
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({
          results: [result('exact', 'Alpha exact')],
          durationMs: 12,
        }));
      }
      if (url.includes('mode=semantic')) return Promise.resolve(jsonResponse({ results: [] }));
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    fireEvent.change(openSearch(), { target: { value: 'alpha' } });

    expect(await screen.findByText('Alpha exact')).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('mode=semantic'))).toBe(false);

    status.resolve(jsonResponse({
      semanticEnabled: true,
      semanticAvailable: true,
      results: [],
    }));

    await waitFor(() => {
      expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('mode=semantic'))).toBe(true);
    });
  });

  it('opens a matching application destination without waiting for content search', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: false,
          semanticAvailable: false,
          results: [],
        }));
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({ results: [], durationMs: 2 }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    const input = openSearch();
    fireEvent.change(input, { target: { value: 'kanban' } });

    expect(screen.getByRole('option', { name: /kanban/i })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(navigation.push).toHaveBeenCalledWith('/kanban');
  });

  it('navigates to projects and source lists returned by local providers', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') {
        return Promise.resolve(jsonResponse({
          projects: [{
            id: 'project-one',
            name: 'Workshop plan',
            color: '#2563eb',
            appearance: null,
            icon: null,
            category: 'Home',
          }],
        }));
      }
      if (url === '/api/connectors') {
        return Promise.resolve(jsonResponse({
          connectors: [{
            id: 'todo-work',
            type: 'microsoft-todo',
            name: 'Microsoft To Do',
            enabled: true,
          }],
          sourceLists: [{
            id: 'list-one',
            sourceId: 'home/list',
            connectorInstanceId: 'todo-work',
            name: 'Home projects',
            taskCount: 9,
            groupId: null,
          }],
        }));
      }
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: false,
          semanticAvailable: false,
          results: [],
        }));
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({ results: [], durationMs: 2 }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    const input = openSearch();

    fireEvent.change(input, { target: { value: 'workshop' } });
    fireEvent.click(await screen.findByRole('option', { name: /workshop plan/i }));
    expect(navigation.push).toHaveBeenLastCalledWith('/projects/project-one');

    fireEvent.click(screen.getByRole('button', { name: /search ctrl k/i }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search Mission Control' }), {
      target: { value: 'home projects' },
    });
    fireEvent.click(await screen.findByRole('option', { name: /home projects/i }));
    expect(navigation.push).toHaveBeenLastCalledWith(
      '/all-tasks?source=microsoft-todo&listId=home%2Flist',
    );
  });

  it('navigates notification results to their detail deep link', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: false,
          semanticAvailable: false,
          results: [],
        }));
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({
          results: [result('notification-1', 'Review requested', {
            type: 'notification',
            href: '/notifications?id=notification-1',
            metadata: { category: 'development', connectorType: 'github-issues' },
          })],
          durationMs: 2,
        }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    fireEvent.change(openSearch(), { target: { value: 'review requested' } });
    fireEvent.click(await screen.findByRole('option', { name: /review requested/i }));

    expect(navigation.push).toHaveBeenCalledWith('/notifications?id=notification-1');
  });

  it('dims the workspace and returns from a narrow-screen task preview to search', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query === '(max-width: 767px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({ semanticEnabled: false, semanticAvailable: false, results: [] }));
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({ results: [result('exact', 'Alpha')], durationMs: 8 }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    const input = openSearch();
    const dialog = screen.getByRole('dialog');
    expect(screen.getByTestId('search-backdrop')).toHaveClass('mc-overlay-backdrop');
    expect(dialog).toHaveClass('max-w-[780px]');

    fireEvent.change(input, { target: { value: 'alpha' } });
    fireEvent.click(await screen.findByRole('option', { name: /alpha/i }));
    expect(dialog).toHaveClass('max-w-[1200px]');
    expect(screen.getByRole('button', { name: 'Back to search results' })).toHaveFocus();
    expect(screen.getByRole('complementary', { name: 'Task preview exact' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back to search results' }));
    expect(input).toHaveFocus();
    expect(input).toHaveValue('alpha');
    expect(dialog).toHaveClass('max-w-[780px]');

    fireEvent.click(screen.getByTestId('search-backdrop'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('appends semantic results without disturbing keyword order, selection, or preview', async () => {
    const semantic = deferred<Response>();
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: true,
          semanticAvailable: true,
          results: [],
        }));
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({
          results: [
            result('exact', 'Alpha'),
            result('second', 'Alpha follow-up'),
          ],
          durationMs: 8,
        }));
      }
      if (url.includes('mode=semantic')) return semantic.promise;
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    const input = openSearch();
    fireEvent.change(input, { target: { value: 'alpha' } });
    await screen.findByText('Alpha follow-up');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('complementary', { name: 'Task preview exact' })).toBeInTheDocument();
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));

    semantic.resolve(jsonResponse({
      results: [
        result('related', 'Related planning', {
          source: 'semantic',
          metadata: { status: 'Open', sourceListName: 'Work' },
        }),
      ],
      durationMs: 30,
    }));

    await screen.findByText('Related planning');
    expect(
      Array.from(document.querySelectorAll('[data-search-item]')).map((item) =>
        item.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      expect.stringContaining('Alpha'),
      expect.stringContaining('Alpha follow-up'),
      expect.stringContaining('Related planning'),
    ]);
    expect(screen.getByRole('complementary', { name: 'Task preview exact' })).toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'Task preview exact' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('prevents stale responses from replacing the latest query', async () => {
    const alpha = deferred<Response>();
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: false,
          semanticAvailable: false,
          results: [],
        }));
      }
      if (url.includes('q=alpha')) return alpha.promise;
      if (url.includes('q=beta')) {
        return Promise.resolve(jsonResponse({
          results: [result('beta', 'Beta latest')],
          durationMs: 4,
        }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    const input = openSearch();
    fireEvent.change(input, { target: { value: 'alpha' } });
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('q=alpha'),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    fireEvent.change(input, { target: { value: 'beta' } });
    expect(await screen.findByText('Beta latest')).toBeInTheDocument();

    await act(async () => {
      alpha.resolve(jsonResponse({
        results: [result('alpha', 'Alpha stale')],
        durationMs: 40,
      }));
    });

    expect(screen.queryByText('Alpha stale')).not.toBeInTheDocument();
    expect(screen.getByText('Beta latest')).toBeInTheDocument();
  });

  it('keeps keyword results usable when semantic enrichment fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: true,
          semanticAvailable: true,
          results: [],
        }));
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({
          results: [result('exact', 'Keyword survives')],
          durationMs: 6,
        }));
      }
      if (url.includes('mode=semantic')) {
        return Promise.resolve(new Response('Semantic unavailable', { status: 503 }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    const input = openSearch();
    fireEvent.change(input, { target: { value: 'survives' } });

    expect(await screen.findByText('Keyword survives')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Finding related…')).not.toBeInTheDocument());

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('complementary', { name: 'Task preview exact' })).toBeInTheDocument();
  });

  it('sends filter changes to the server and presents the filtered response', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: false,
          semanticAvailable: false,
          results: [],
        }));
      }
      if (url.includes('type=tasks')) {
        return Promise.resolve(jsonResponse({
          results: [result('task', 'Task only')],
          durationMs: 5,
        }));
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({
          results: [
            result('task', 'Task only'),
            result('notification', 'Notification result', {
              type: 'notification',
              href: '/notifications/notification',
              metadata: { category: 'Unread', connectorType: 'Teams' },
            }),
          ],
          durationMs: 5,
        }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    fireEvent.change(openSearch(), { target: { value: 'work' } });
    expect(await screen.findByText('Notification result')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /filters/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));

    await waitFor(() => {
      expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('type=tasks'))).toBe(true);
      expect(screen.queryByText('Notification result')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Task only')).toBeInTheDocument();
  });

  it('can include completed tasks directly from an empty search', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({ semanticEnabled: false, semanticAvailable: false, results: [] }));
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({
          results: url.includes('excludeDone=true')
            ? []
            : [result('completed', 'Completed quokka', { metadata: { status: 'done' } })],
        }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    fireEvent.change(openSearch(), { target: { value: 'quokka' } });
    expect(await screen.findByText('No matching results.')).toBeInTheDocument();
    const include = screen.getByRole('button', { name: 'Completed hidden · Include' });
    expect(include).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(include);

    expect(await screen.findByText('Completed quokka')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Completed included · Hide' })).toHaveAttribute('aria-pressed', 'true');
    expect(fetchSpy.mock.calls.some(([url]) => (
      String(url).includes('q=quokka')
      && String(url).includes('mode=keyword')
      && !String(url).includes('excludeDone=true')
    ))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Completed included · Hide' }));
    expect(await screen.findByText('No matching results.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Completed hidden · Include' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows and expands truncated search results', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: false,
          semanticAvailable: false,
          results: [],
        }));
      }
      if (url.includes('limit=50')) {
        return Promise.resolve(jsonResponse({
          results: [result('target', 'Get Laney phone paired to Rivian')],
          durationMs: 8,
          hasMore: false,
        }));
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(jsonResponse({
          results: [result('first', 'Rivian Pickup')],
          durationMs: 5,
          hasMore: true,
        }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    fireEvent.change(openSearch(), { target: { value: 'Rivian' } });

    expect(await screen.findByText('More matches are available.')).toBeInTheDocument();
    expect(screen.getByText(/1\+ result/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more results' }));

    expect(await screen.findByText('Get Laney phone paired to Rivian')).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('limit=50'))).toBe(true);
  });

  it('announces loading, empty, and keyword failure feedback', async () => {
    const firstSearch = deferred<Response>();
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === '/api/hub-projects') return Promise.resolve(projectResponse());
      if (url === '/api/connectors') return Promise.resolve(connectorResponse());
      if (url.includes('__status_check__')) {
        return Promise.resolve(jsonResponse({
          semanticEnabled: false,
          semanticAvailable: false,
          results: [],
        }));
      }
      if (url.includes('q=alpha')) return firstSearch.promise;
      if (url.includes('q=broken')) {
        return Promise.resolve(new Response('Search service unavailable', { status: 503 }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<SearchCommand />);
    const input = openSearch();
    fireEvent.change(input, { target: { value: 'alpha' } });

    expect((await screen.findByText('Searching...')).closest('[role="status"]')).not.toBeNull();

    firstSearch.resolve(jsonResponse({ results: [], durationMs: 3 }));
    expect((await screen.findByText('No matching results.')).closest('[role="status"]')).not.toBeNull();

    fireEvent.change(input, { target: { value: 'broken' } });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Search unavailable.');
    expect(alert).toHaveTextContent('Search service unavailable');
  });
});
