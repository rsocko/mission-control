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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  toastError.mockClear();
});

function mountQuickAdd(createTask: (init?: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/tasks') return createTask(init);
    return new Response(JSON.stringify({
      tags: [], projects: [], templates: [], taskDestinations: [], sourceLists: [],
    }));
  }));
  return render(<TooltipProvider><QuickAddBar /></TooltipProvider>);
}

describe('Quick Add recovery', () => {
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
