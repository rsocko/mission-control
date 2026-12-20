import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { KeyboardEventHandler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuickAddBar } from '@/components/add-task/QuickAddBar';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { editableTaskPolicy } from '../fixtures/task-edit-policy';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('@/lib/toast', () => ({
  toast: { error: toastError, info: vi.fn() },
}));
vi.mock('@/lib/hooks/useListAnimate', () => ({
  useListAnimate: () => [null],
}));
vi.mock('next/dynamic', () => ({
  default: () => function TestInput(props: {
    value: string;
    onChange: (value: string) => void;
    onKeyDown: KeyboardEventHandler<HTMLInputElement>;
  }) {
    return <input
      aria-label="Quick Add"
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
      onKeyDown={props.onKeyDown}
    />;
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  toastError.mockClear();
});

function mountQuickAdd(
  createTask: (init?: RequestInit) => Promise<Response>,
  getSuggestions?: (url: string) => Promise<Response>,
  updateTask?: () => Promise<Response>,
) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/tasks') return createTask(init);
    if (init?.method === 'PATCH' && updateTask) return updateTask();
    if (url.startsWith('/api/tasks/quick-sort/suggestions?') && getSuggestions) {
      return getSuggestions(url);
    }
    return new Response(JSON.stringify({
      tags: [], projects: [], templates: [], taskDestinations: [], sourceLists: [],
    }));
  }));
  return render(<TooltipProvider><QuickAddBar /></TooltipProvider>);
}

describe('Quick Add recovery', () => {
  it('dismisses the saved task and its suggestions when typing a new task', async () => {
    mountQuickAdd(
      async () => new Response(JSON.stringify({ id: 'saved-task', editPolicy: editableTaskPolicy })),
      async () => new Response(JSON.stringify({
        suggestions: {
          'saved-task': {
            priority: { value: 'high', confidence: 0.9, reason: 'Urgent' },
            effort: null,
            tags: [],
            projects: [],
          },
        },
      })),
    );
    const input = screen.getByRole('textbox', { name: 'Quick Add' });
    fireEvent.change(input, { target: { value: 'First task' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByRole('button', { name: 'Apply selected' });

    fireEvent.change(input, { target: { value: 'Next task' } });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Apply selected' }))
      .not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(input).toHaveValue('Next task');
  });

  it('does not let a late suggestion response replace the next task review', async () => {
    let finishFirst!: (response: Response) => void;
    const firstSuggestion = new Promise<Response>((resolve) => { finishFirst = resolve; });
    let created = 0;
    mountQuickAdd(
      async () => new Response(JSON.stringify({
        id: `saved-${++created}`, editPolicy: editableTaskPolicy,
      })),
      async (url) => url.endsWith('saved-1')
        ? firstSuggestion
        : new Response(JSON.stringify({
          suggestions: {
            'saved-2': {
              priority: { value: 'high', confidence: 0.9, reason: 'Urgent' },
              effort: null,
              tags: [],
              projects: [],
            },
          },
        })),
    );
    const input = screen.getByRole('textbox', { name: 'Quick Add' });
    fireEvent.change(input, { target: { value: 'First task' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('Checking for suggestions…');
    fireEvent.change(input, { target: { value: 'Second task' } });
    await waitFor(() => expect(screen.queryByText('Checking for suggestions…')).not.toBeInTheDocument());
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByRole('button', { name: 'Apply selected' });

    vi.useFakeTimers();
    await act(async () => finishFirst(new Response(JSON.stringify({ suggestions: {} }))));
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(screen.getByRole('button', { name: 'Apply selected' })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('does not apply an earlier review state to a newer task after an update finishes', async () => {
    let finishUpdate!: (response: Response) => void;
    const update = new Promise<Response>((resolve) => { finishUpdate = resolve; });
    let created = 0;
    mountQuickAdd(
      async () => new Response(JSON.stringify({
        id: `saved-${++created}`, editPolicy: editableTaskPolicy,
      })),
      async (url) => {
        const id = url.split('=').pop()!;
        return new Response(JSON.stringify({
          suggestions: {
            [id]: {
              priority: { value: 'high', confidence: 0.9, reason: 'Urgent' },
              effort: null,
              tags: [],
              projects: [],
            },
          },
        }));
      },
      () => update,
    );
    const input = screen.getByRole('textbox', { name: 'Quick Add' });
    fireEvent.change(input, { target: { value: 'First task' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Apply selected' }));

    fireEvent.change(input, { target: { value: 'Second task' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByRole('button', { name: 'Apply selected' });
    await act(async () => finishUpdate(new Response('{}')));

    expect(screen.getByRole('button', { name: 'Apply selected' })).toBeInTheDocument();
    expect(screen.queryByText('Applied')).not.toBeInTheDocument();
  });

  it('accepts Enter only once before React rerenders and shows the pending save', async () => {
    let finish!: (response: Response) => void;
    const request = new Promise<Response>((resolve) => { finish = resolve; });
    const createTask = vi.fn(() => request);
    mountQuickAdd(createTask);
    const input = screen.getByRole('textbox', { name: 'Quick Add' });
    fireEvent.change(input, { target: { value: 'Save once' } });
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(createTask).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Add task' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add task' })).toHaveTextContent('Saving...');
    await act(async () => finish(new Response(JSON.stringify({
      id: 'saved-task', editPolicy: editableTaskPolicy,
    }))));
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('surfaces failures and keeps the original creation ID on retry chips', async () => {
    const bodies: Array<{ idempotencyKey: string }> = [];
    const createTask = vi.fn(async (init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return bodies.length === 1
        ? new Response(JSON.stringify({ error: 'Connection interrupted; retry saving.' }), { status: 503 })
        : new Response(JSON.stringify({ id: 'saved-task', editPolicy: editableTaskPolicy }));
    });
    mountQuickAdd(createTask);
    const input = screen.getByRole('textbox', { name: 'Quick Add' });
    fireEvent.change(input, { target: { value: 'Keep my task' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(
      'Connection interrupted; retry saving.',
    ));
    expect(screen.getByRole('button', { name: 'Remove pending task Keep my task' })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(2));
    expect(bodies[0].idempotencyKey).toBe(bodies[1].idempotencyKey);
    await waitFor(() => expect(screen.queryByRole('button', {
      name: 'Remove pending task Keep my task',
    })).not.toBeInTheDocument());
  });
});
