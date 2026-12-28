import React, { Activity, createContext, useContext } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import CapturePageInner from '@/app/capture/CapturePageInner';

const mockFetch = vi.fn();
const enqueue = vi.fn();
let configuredDestination: {
  connectorType: string;
  connectorInstanceId?: string;
  sourceListId?: string;
  sourceListName?: string;
};
let destinationLoadFails: boolean;
let sourceLists: Array<{ sourceId: string; name: string; groupId?: string | null; sortOrder?: number }>;
let listGroups: Array<{ id: string; name: string; sortOrder: number }>;
let listSelectionMode: 'optional' | 'required';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));

vi.mock('@/lib/hooks/useOfflineQueue', () => ({
  useOfflineQueue: () => ({
    enqueue,
    enqueueImage: vi.fn(),
    sync: vi.fn(),
  }),
}));

vi.mock('@/components/capture/VoiceButton', () => ({ VoiceButton: () => null }));
vi.mock('@/components/capture/ImageCaptureButton', () => ({ ImageCaptureButton: () => null }));
vi.mock('@/components/capture/ContextChips', () => ({ ContextChips: () => null }));
vi.mock('@/components/capture/RecentCaptures', () => ({ RecentCaptures: () => null }));
vi.mock('@/components/PendingSyncIndicator', () => ({ PendingSyncIndicator: () => null }));
vi.mock('@/components/ui/MobileSheet', () => ({ MobileSheet: () => null }));

vi.mock('@/components/ui/select', () => {
  const SelectContext = createContext<{
    value: string;
    onValueChange: (value: string) => void;
    disabled?: boolean;
  } | null>(null);

  return {
    Select: ({
      value,
      onValueChange,
      disabled,
      children,
    }: {
      value: string;
      onValueChange: (value: string) => void;
      disabled?: boolean;
      children: React.ReactNode;
    }) => (
      <SelectContext.Provider value={{ value, onValueChange, disabled }}>
        {children}
      </SelectContext.Provider>
    ),
    SelectTrigger: ({
      children,
      ...props
    }: React.ButtonHTMLAttributes<HTMLButtonElement>) => {
      const select = useContext(SelectContext);
      return (
        <button
          type="button"
          role="combobox"
          aria-controls="mock-select-options"
          aria-expanded="true"
          disabled={select?.disabled}
          {...props}
        >
          {select?.value}
          {children}
        </button>
      );
    },
    SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => {
      const select = useContext(SelectContext);
      return (
        <button
          type="button"
          role="option"
          aria-selected={select?.value === value}
          onClick={() => select?.onValueChange(value)}
        >
          {children}
        </button>
      );
    },
  };
});

beforeEach(() => {
  mockFetch.mockReset();
  enqueue.mockReset();
  vi.stubGlobal('fetch', mockFetch);
  vi.stubGlobal('navigator', { ...navigator, onLine: true });
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
  });
  configuredDestination = { connectorType: 'local' };
  destinationLoadFails = false;
  sourceLists = [{ sourceId: 'work-list', name: 'Work' }];
  listGroups = [];
  listSelectionMode = 'optional';

  mockFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/settings/capture-destination' && init?.method !== 'PUT') {
      if (destinationLoadFails) throw new Error('Offline');
      return new Response(JSON.stringify({ destination: configuredDestination }));
    }
    if (url === '/api/features') {
      return new Response(JSON.stringify({
        taskDestinations: [{
          id: 'todo-1',
          type: 'microsoft-todo',
          name: 'Microsoft To Do',
          listSelectionMode,
        }],
      }));
    }
    if (url === '/api/connectors/todo-1/lists') {
      return new Response(JSON.stringify({
        sourceLists,
        groups: listGroups,
      }));
    }
    if (url === '/api/triage/capture/image') {
      return new Response(JSON.stringify({ maxBytes: 10_000_000 }));
    }
    return new Response('{}', { status: init?.method === 'POST' ? 201 : 200 });
  });
});

describe('mobile capture destination picker', () => {
  it('shows recent lists, ordered groups, and searchable lists in the actual capture flow', async () => {
    sourceLists = [
      { sourceId: 'zebra', name: 'Zebra', groupId: 'work', sortOrder: 0 },
      { sourceId: 'other', name: 'Inbox', groupId: null },
      { sourceId: 'alpha', name: 'Alpha', groupId: 'work', sortOrder: 0 },
      { sourceId: 'home', name: 'Home', groupId: 'personal' },
    ];
    listGroups = [
      { id: 'personal', name: 'Personal', sortOrder: 2 },
      { id: 'work', name: 'Work projects', sortOrder: 1 },
    ];
    window.localStorage.setItem('mission-control:recent-move-targets', JSON.stringify(['home']));
    render(<CapturePageInner />);
    await screen.findByRole('combobox', { name: 'Destination source' });
    fireEvent.click(screen.getByRole('option', { name: 'Microsoft To Do' }));
    const trigger = await screen.findByRole('button', { name: /Destination list/ });
    await waitFor(() => expect(trigger).toBeEnabled());
    fireEvent.click(trigger);
    const picker = screen.getByRole('dialog', { name: 'Choose a destination list' });
    const search = within(picker).getByRole('searchbox', { name: 'Search lists' });
    expect(search).not.toHaveFocus();
    expect(within(picker).getAllByRole('region').map((region) => region.getAttribute('aria-label'))).toEqual([
      'Recent', 'Work projects', 'Personal', 'Other',
    ]);
    expect(within(picker).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Home', 'Alpha', 'Zebra', 'Home', 'Inbox', 'Source default',
    ]);
    fireEvent.change(search, { target: { value: 'work projects' } });
    expect(within(picker).getAllByRole('button').map((button) => button.textContent)).toEqual(['Alpha', 'Zebra']);
    fireEvent.change(search, { target: { value: 'alpha' } });
    fireEvent.click(within(picker).getByRole('button', { name: 'Alpha' }));
    expect(trigger).toHaveTextContent('Alpha');
    expect(JSON.parse(window.localStorage.getItem('mission-control:recent-move-targets') ?? '[]')).toEqual(['alpha', 'home']);
    fireEvent.click(trigger);
    expect(within(screen.getByRole('region', { name: 'Recent' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['Alpha', 'Home']);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search lists' }), { target: { value: 'not found' } });
    expect(screen.getByRole('status')).toHaveTextContent('No matching lists');
  });

  it('keeps an override for repeated captures, then resets it after leaving the page', async () => {
    const { rerender } = render(
      <Activity mode="visible">
        <CapturePageInner />
      </Activity>,
    );

    const sourcePicker = await screen.findByRole('combobox', { name: 'Destination source' });
    fireEvent.click(screen.getByRole('option', { name: 'Microsoft To Do' }));
    const listPicker = await screen.findByRole('button', { name: /Destination list/ });
    await waitFor(() => expect(listPicker).toBeEnabled());
    fireEvent.click(listPicker);
    fireEvent.click(await screen.findByRole('button', { name: 'Work' }));

    await waitFor(() => {
      const putRequests = mockFetch.mock.calls.filter(([, init]) => init?.method === 'PUT');
      expect(putRequests).toHaveLength(0);
    });
    expect(JSON.parse(
      window.localStorage.getItem('mission-control:configured-capture-destination:v1') ?? '{}',
    )).toEqual(expect.objectContaining({
      destination: { connectorType: 'local' },
    }));

    fireEvent.change(screen.getByLabelText('Task or note'), {
      target: { value: 'Review capture flow' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save to Work' }));

    await waitFor(() => {
      const postRequest = mockFetch.mock.calls.find(([, init]) => init?.method === 'POST');
      expect(postRequest).toBeDefined();
      expect(JSON.parse(String(postRequest?.[1]?.body))).toEqual(expect.objectContaining({
        title: 'Review capture flow',
        connectorType: 'microsoft-todo',
        connectorInstanceId: 'todo-1',
        sourceListId: 'work-list',
        sourceListName: 'Work',
      }));
    });

    expect(sourcePicker).toHaveTextContent('todo-1');
    expect(screen.getByRole('button', { name: /Destination list/ })).toHaveTextContent('Work');

    rerender(
      <Activity mode="hidden">
        <CapturePageInner />
      </Activity>,
    );
    rerender(
      <Activity mode="visible">
        <CapturePageInner />
      </Activity>,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Destination source' })).toHaveTextContent('local');
    });
  });

  it('keeps required-list validation and supports returning to the optional source default', async () => {
    listSelectionMode = 'required';
    const { unmount } = render(<CapturePageInner />);
    await screen.findByRole('combobox', { name: 'Destination source' });
    fireEvent.click(screen.getByRole('option', { name: 'Microsoft To Do' }));
    const trigger = await screen.findByRole('button', { name: /Destination list/ });
    await waitFor(() => expect(trigger).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Task or note'), { target: { value: 'Required-list capture' } });
    expect(screen.getByRole('button', { name: 'Save to Microsoft To Do' })).toBeDisabled();
    fireEvent.click(trigger);
    expect(screen.queryByRole('button', { name: 'Source default' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Work' }));
    expect(screen.getByRole('button', { name: 'Save to Work' })).toBeEnabled();
    unmount();

    listSelectionMode = 'optional';
    render(<CapturePageInner />);
    await screen.findByRole('combobox', { name: 'Destination source' });
    fireEvent.click(screen.getByRole('option', { name: 'Microsoft To Do' }));
    const optionalTrigger = await screen.findByRole('button', { name: /Destination list/ });
    await waitFor(() => expect(optionalTrigger).toBeEnabled());
    fireEvent.click(optionalTrigger);
    fireEvent.click(within(screen.getByRole('region', { name: 'Lists' })).getByRole('button', { name: 'Work' }));
    fireEvent.click(optionalTrigger);
    fireEvent.click(screen.getByRole('button', { name: 'Source default' }));
    expect(optionalTrigger).toHaveTextContent('Source default');
  });

  it('waits for a changed configured destination before submitting a preserved draft', async () => {
    const { rerender } = render(
      <Activity mode="visible">
        <CapturePageInner />
      </Activity>,
    );

    await screen.findByRole('combobox', { name: 'Destination source' });
    fireEvent.change(screen.getByLabelText('Task or note'), {
      target: { value: 'Preserved draft' },
    });

    rerender(
      <Activity mode="hidden">
        <CapturePageInner />
      </Activity>,
    );
    configuredDestination = {
      connectorType: 'microsoft-todo',
      connectorInstanceId: 'todo-1',
    };
    rerender(
      <Activity mode="visible">
        <CapturePageInner />
      </Activity>,
    );

    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeDisabled();

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Destination source' })).toHaveTextContent('todo-1');
    });
    expect(screen.getByRole('button', { name: 'Save to Microsoft To Do' })).toBeEnabled();
  });

  it('clears a destination error after a successful return to the page', async () => {
    destinationLoadFails = true;
    const { rerender } = render(
      <Activity mode="visible">
        <CapturePageInner />
      </Activity>,
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Destinations are temporarily unavailable. Captures will save locally.',
    );

    rerender(
      <Activity mode="hidden">
        <CapturePageInner />
      </Activity>,
    );
    destinationLoadFails = false;
    rerender(
      <Activity mode="visible">
        <CapturePageInner />
      </Activity>,
    );

    await waitFor(() => {
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
  });

  it('uses the cached configured destination during an offline cold start', async () => {
    window.localStorage.setItem('mission-control:configured-capture-destination:v1', JSON.stringify({
      destination: {
        connectorType: 'microsoft-todo',
        connectorInstanceId: 'todo-1',
        sourceListId: 'work-list',
        sourceListName: 'Work',
      },
      source: {
        id: 'todo-1',
        type: 'microsoft-todo',
        name: 'Microsoft To Do',
        listSelectionMode: 'optional',
      },
    }));
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    mockFetch.mockRejectedValue(new Error('Offline'));

    render(<CapturePageInner />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Using your saved destination while destination data is unavailable.',
    );
    fireEvent.change(screen.getByLabelText('Task or note'), {
      target: { value: 'Queue remote task' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save to Work' }));

    await waitFor(() => {
      expect(enqueue).toHaveBeenCalledWith('Queue remote task', undefined, {
        connectorType: 'microsoft-todo',
        connectorInstanceId: 'todo-1',
        sourceListId: 'work-list',
        sourceListName: 'Work',
      }, {
        priority: 'none',
        dueDate: undefined,
        tagSlugs: ['needs-triage'],
        addToMyDay: false,
        myDayDate: undefined,
      }, expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i));
    });
  });

  it('ignores a legacy sticky override and uses the configured default', async () => {
    window.localStorage.setItem('mission-control:capture-destination', JSON.stringify({
      destination: {
        connectorType: 'github',
        connectorInstanceId: 'github-1',
        sourceListId: 'rsocko/tyrion',
        sourceListName: 'rsocko/tyrion',
      },
      source: {
        id: 'github-1',
        type: 'github',
        name: 'GitHub',
        listSelectionMode: 'required',
      },
    }));

    render(<CapturePageInner />);

    const sourcePicker = await screen.findByRole('combobox', { name: 'Destination source' });
    expect(sourcePicker).toHaveTextContent('local');
    await waitFor(() => {
      expect(window.localStorage.getItem('mission-control:capture-destination')).toBeNull();
    });
  });
});
