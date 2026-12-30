import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwlActionTypesSettings } from '@/app/settings/components/OwlActionTypesSettings';

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OWL action type settings', () => {
  async function choose(label: string, option: string) {
    fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: option }));
  }

  it('opens the settings when reached from the Docs link', async () => {
    window.history.replaceState(null, '', '/settings/connectors?connector=owl-1&tab=advanced#owl-action-types');
    const scrollIntoView = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      new Response(String(input).startsWith('/api/tasks') ? JSON.stringify({ tasks: [] }) : '[]')));
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    try {
      render(<OwlActionTypesSettings />);
      expect(screen.getByText('OWL action types').closest('details')).toHaveAttribute('open');
      expect(scrollIntoView).toHaveBeenCalled();
      expect(await screen.findByLabelText('Label for pay')).toBeInTheDocument();
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it('persists renamed, colored, separated or grouped types and restores them on reload', async () => {
    let saved: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith('/api/tasks')) {
        return new Response(JSON.stringify({ tasks: [{ metadata: { actionType: 'renew' } }] }));
      }
      if (init?.method === 'PUT') saved = JSON.parse(String(init.body));
      return new Response(JSON.stringify(saved));
    });
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = render(<OwlActionTypesSettings />);
    fireEvent.click(screen.getByText('OWL action types'));

    expect(await screen.findByLabelText('Label for renew')).toHaveValue('Renew');
    expect(screen.getByLabelText('Docs filter for renew')).toHaveTextContent('Other');
    fireEvent.change(screen.getByLabelText('Label for renew'), { target: { value: 'Renewals' } });
    await choose('Color for renew', 'blue');
    await choose('Icon for renew', 'calendar');
    await choose('Docs filter for renew', 'Separate filter');
    await choose('Docs filter for pay', 'Other');
    fireEvent.click(screen.getByRole('button', { name: 'Save action types' }));
    expect(await screen.findByText('OWL action type settings saved.')).toBeInTheDocument();
    expect(saved).toContainEqual({ type: 'renew', label: 'Renewals', color: 'blue', icon: 'calendar', grouped: false });
    expect(saved).toContainEqual(expect.objectContaining({ type: 'pay', grouped: true }));
    unmount();

    render(<OwlActionTypesSettings />);
    fireEvent.click(screen.getByText('OWL action types'));
    expect(await screen.findByLabelText('Label for renew')).toHaveValue('Renewals');
    expect(screen.getByLabelText('Docs filter for renew')).toHaveTextContent('Separate filter');
    expect(screen.getByLabelText('Docs filter for pay')).toHaveTextContent('Other');
    await choose('Docs filter for pay', 'Separate filter');
    fireEvent.click(screen.getByRole('button', { name: 'Save action types' }));
    await waitFor(() => expect(saved).toContainEqual(expect.objectContaining({ type: 'pay', grouped: false })));
  });

  it('reports load failures instead of showing editable defaults', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      String(input).startsWith('/api/tasks')
        ? new Response(JSON.stringify({ tasks: [] }))
        : new Response('', { status: 500 })));
    render(<OwlActionTypesSettings />);
    fireEvent.click(screen.getByText('OWL action types'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load');
    expect(screen.queryByRole('button', { name: 'Save action types' })).not.toBeInTheDocument();
  });

  it('reports save failures instead of claiming success', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith('/api/tasks')) return new Response(JSON.stringify({ tasks: [] }));
      if (init?.method === 'PUT') return new Response('', { status: 500 });
      return new Response('[]');
    }));
    render(<OwlActionTypesSettings />);
    fireEvent.click(screen.getByText('OWL action types'));
    fireEvent.click(await screen.findByRole('button', { name: 'Save action types' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
    expect(screen.queryByText('OWL action type settings saved.')).not.toBeInTheDocument();
  });

  it('prevents edits while a save is in flight', async () => {
    let finishSave!: () => void;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith('/api/tasks')) return new Response(JSON.stringify({ tasks: [] }));
      if (init?.method === 'PUT') return new Promise<Response>((resolve) => {
        finishSave = () => resolve(new Response(String(init.body)));
      });
      return new Response('[]');
    }));
    render(<OwlActionTypesSettings />);
    fireEvent.click(screen.getByText('OWL action types'));
    const label = await screen.findByLabelText('Label for pay');
    fireEvent.click(screen.getByRole('button', { name: 'Save action types' }));
    expect(label).toBeDisabled();
    finishSave();
    await waitFor(() => expect(label).not.toBeDisabled());
  });
});
