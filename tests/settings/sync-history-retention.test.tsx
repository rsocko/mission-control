import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncHistorySection } from '@/app/settings/components/SyncHistorySection';

vi.mock('@/components/ui/ConfirmDialog', () => ({
  ConfirmDialog: ({
    open,
    message,
    confirmLabel,
    onConfirm,
  }: {
    open: boolean;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) => open ? (
    <div role="alertdialog">
      <p>{message}</p>
      <button onClick={onConfirm}>{confirmLabel}</button>
    </div>
  ) : null,
}));

describe('Sync History retained items', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/settings/sync-history');
  });

  it('shows OWL action IDs without labeling local or other connector IDs as OWL actions', async () => {    const makeEntry = (connectorId: string, details: object[]) => ({
      id: `log-${connectorId}`,
      connectorId,
      success: true,
      tasksAdded: details.length,
      tasksUpdated: 0,
      tasksRemoved: 0,
      tasksPushed: 0,
      localOnlyProtected: 0,
      notificationsAdded: 0,
      errors: [],
      details,
      syncedAt: '2026-08-03T20:00:00.000Z',
      durationMs: 120,
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [
        makeEntry('doc-1', [
          { action: 'added', taskTitle: 'Invoice', taskSourceId: 'act-123' },
          { action: 'added', taskTitle: 'Statement', taskSourceId: '731' },
          { action: 'added', taskTitle: 'Local item', taskSourceId: 'local:123' },
          { action: 'added', taskTitle: 'Legacy item', taskSourceId: '' },
        ]),
        makeEntry('github-1', [
          { action: 'added', taskTitle: 'Issue', taskSourceId: 'owner/repo:42' },
        ]),
      ],
      hasMore: false,
    }), { status: 200 }));
    const connector = {
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    };
    render(<SyncHistorySection connectors={[
      {
        ...connector,
        id: 'doc-1',
        type: 'document-intelligence',
        name: 'OWL',
        settings: { baseUrl: 'https://owl.example/' },
      },
      { ...connector, id: 'github-1', type: 'github-issues', name: 'GitHub' },
    ]} />);

    fireEvent.click(await screen.findByRole('button', { name: /OWL/i }));
    fireEvent.click(screen.getByRole('button', { name: /GitHub/i }));

    expect(screen.getByRole('link', { name: 'Open OWL action 731 (new tab)' }))
      .toHaveAttribute('href', 'https://owl.example/#/actions/731');
    // IDs that OWL cannot route stay as plain text.
    expect(screen.getByText('act-123').closest('a')).toBeNull();
    expect(screen.getAllByText(/OWL action ID:/)).toHaveLength(2);
    expect(screen.queryByText('local:123')).not.toBeInTheDocument();
    expect(screen.queryByText('owner/repo:42')).not.toBeInTheDocument();
  });

  it('loads deep-linked source filters and combines them with result filters', async () => {
    window.history.replaceState({}, '', '/settings/sync-history?source=doc-1');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'doc-1',
      type: 'document-intelligence',
      name: 'Document Intelligence',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }, {
      id: 'email-1',
      type: 'outlook-email',
      name: 'Email',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0][0])).toContain('source=doc-1');
    expect(screen.getByRole('button', { name: /OWL/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /OWL/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Email' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: /All results/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Errors' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const filteredUrl = String(fetchMock.mock.calls[2][0]);
    expect(filteredUrl).toContain('source=doc-1');
    expect(filteredUrl).toContain('source=email-1');
    expect(filteredUrl).toContain('result=errors');
    expect(window.location.search).toContain('source=doc-1');
    expect(window.location.search).toContain('source=email-1');
    expect(window.location.search).toContain('result=errors');
    expect(await screen.findByText('No sync runs match these filters.')).toBeInTheDocument();
  });

  it('does not call a notification-producing run "No changes"', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-notifications',
        connectorId: 'finance-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 0,
        notificationsAdded: 3,
        errors: [],
        details: [],
        syncedAt: '2026-08-12T00:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'finance-1',
      type: 'finance-manager',
      name: 'Tyrion',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, sync: true, notificationOnly: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    expect(await screen.findByText('3 new notifications')).toBeInTheDocument();
    expect(screen.queryByText('No changes')).not.toBeInTheDocument();
  });

  it('shows conflict-resolved audit rows when filtering the Updated total', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-conflict',
        connectorId: 'github-1',
        success: false,
        tasksAdded: 0,
        tasksUpdated: 1,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 0,
        notificationsAdded: 0,
        errors: ['A separate item was retained'],
        details: [{
          action: 'conflict_resolved',
          taskId: 'task-1',
          taskTitle: 'Cleanup Images in GHCR',
          taskSourceId: 'rsocko/homelab-config:714',
          reason: 'Concurrent task insert reconciled by source identity',
        }],
        syncedAt: '2026-10-13T02:19:28.841Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'github-1',
      type: 'github-issues',
      name: 'GitHub',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    fireEvent.click(await screen.findByRole('button', { name: /GitHub/i }));
    fireEvent.click(screen.getByRole('button', { name: /Updated\s+1/i }));

    expect(await screen.findByText('Updated items (1)')).toBeInTheDocument();
    expect(screen.getByText('Cleanup Images in GHCR')).toBeInTheDocument();
  });

  it('renders connector-supplied domain activity with zero task and notification deltas', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-domain-activity',
        connectorId: 'finance-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 0,
        notificationsAdded: 0,
        errors: [],
        details: [],
        activity: {
          version: 1,
          groups: [{
            key: 'transactions',
            label: 'Data synchronized',
            category: 'data',
            metrics: [{
              key: 'transactions-processed',
              label: 'transactions checked',
              value: 10,
              kind: 'processed',
            }],
          }, {
            key: 'attribution',
            label: 'Review activity',
            category: 'attention',
            metrics: [{
              key: 'attribution-evaluated',
              label: 'transactions checked for attribution',
              value: 10,
              kind: 'processed',
            }],
          }],
        },
        syncedAt: '2026-10-11T12:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'finance-1',
      type: 'finance-manager',
      name: 'Tyrion',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, sync: true, notificationOnly: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    expect(await screen.findByText('10 transactions checked')).toBeInTheDocument();
    expect(screen.getByText('10 transactions checked for attribution')).toBeInTheDocument();
    expect(screen.getByText('No changes')).toBeInTheDocument();
    expect(screen.queryByText('0 Tasks · 0 new notifications')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Tyrion/i }));
    expect(await screen.findByRole('region', { name: 'Connector activity' })).toBeInTheDocument();
    expect(screen.getByText('Data synchronized')).toBeInTheDocument();
    expect(screen.getByText('Review activity')).toBeInTheDocument();
  });

  it('keeps historical rows and snapshot-only totals in the true no-activity state', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-old',
        connectorId: 'finance-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 0,
        notificationsAdded: 0,
        errors: [],
        details: [],
        syncedAt: '2026-10-11T11:00:00.000Z',
        durationMs: 120,
      }, {
        id: 'log-snapshot',
        connectorId: 'finance-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 0,
        notificationsAdded: 0,
        errors: [],
        details: [],
        activity: {
          version: 1,
          groups: [{
            key: 'snapshot',
            label: 'Snapshot',
            category: 'data',
            metrics: [{
              key: 'total',
              label: 'transactions in snapshot',
              value: 42,
              kind: 'snapshot',
            }],
          }],
        },
        syncedAt: '2026-10-11T12:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'finance-1',
      type: 'finance-manager',
      name: 'Tyrion',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, sync: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    expect(await screen.findAllByText('No changes')).toHaveLength(2);
  });

  it('keeps partial connector activity visible alongside a run error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-partial',
        connectorId: 'finance-1',
        success: false,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 0,
        notificationsAdded: 0,
        errors: ['Reference data unavailable'],
        details: [],
        activity: {
          version: 1,
          status: 'partial',
          groups: [{
            key: 'transactions',
            label: 'Data synchronized',
            category: 'data',
            metrics: [{
              key: 'transactions-processed',
              label: 'transactions synchronized',
              value: 4,
              kind: 'processed',
            }],
          }],
        },
        syncedAt: '2026-10-11T12:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'finance-1',
      type: 'finance-manager',
      name: 'Tyrion',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, sync: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    expect(await screen.findByText('Partial activity')).toBeInTheDocument();
    expect(screen.getByText('4 transactions synchronized')).toBeInTheDocument();
    expect(screen.getByText('Reference data unavailable')).toBeInTheDocument();
    expect(screen.queryByText('No changes')).not.toBeInTheDocument();
  });

  it('labels manually triggered sync runs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-manual',
        connectorId: 'finance-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 0,
        notificationsAdded: 0,
        errors: [],
        details: [],
        trigger: 'manual',
        syncedAt: '2026-10-07T20:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'finance-1',
      type: 'finance-manager',
      name: 'Tyrion',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, sync: true, notificationOnly: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    expect(await screen.findByText('Manual')).toBeInTheDocument();
  });

  it('explains retained items and shows safe reason-specific actions', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-1',
        connectorId: 'doc-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 1,
        notificationsAdded: 0,
        errors: [],
        details: [{
          action: 'protected',
          taskId: 'task-1',
          taskTitle: 'Pay invoice',
          taskSourceId: '42',
          reason: 'Has pending local changes (push_error)',
        }],
        syncedAt: '2026-08-03T20:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'doc-1',
      type: 'document-intelligence',
      name: 'Document Intelligence',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    const row = await screen.findByRole('button', { name: /OWL/i });
    fireEvent.click(row);

    expect(await screen.findByText('Local changes pending')).toBeInTheDocument();
    expect(screen.getByText('Action recommended')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry push' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep as local task' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard local changes' })).toBeInTheDocument();
    expect(screen.queryByText(/^Protected$/i)).not.toBeInTheDocument();
  });

  it('links capability-blocked items to the exact connector settings panel', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-2',
        connectorId: 'email-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 1,
        notificationsAdded: 0,
        errors: [],
        details: [{
          action: 'protected',
          taskTitle: 'Email follow-up',
          taskSourceId: 'email-42',
          reason: 'Write disabled for connector',
        }],
        syncedAt: '2026-08-03T20:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'email-1',
      type: 'outlook-email',
      name: 'Email',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: false },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    fireEvent.click(await screen.findByRole('button', { name: /Email/i }));
    const link = await screen.findByRole('link', { name: 'Open write setting' });
    expect(link).toHaveAttribute('href', '/settings/connectors?setting=Capabilities&connector=email-1');
    await waitFor(() => expect(screen.getByText('Configuration required')).toBeInTheDocument());
  });

  it('replaces retry with the connector write setting when writes are currently disabled', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-current-capability',
        connectorId: 'doc-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 1,
        notificationsAdded: 0,
        errors: [],
        details: [{
          action: 'protected',
          taskId: 'task-1',
          taskTitle: 'Pending local edit',
          taskSourceId: 'source-1',
          reason: 'Has pending local changes (push_error)',
        }],
        syncedAt: '2026-08-03T20:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'doc-1',
      type: 'document-intelligence',
      name: 'Document Intelligence',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: false },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    fireEvent.click(await screen.findByRole('button', { name: /OWL/i }));

    expect(await screen.findByRole('link', { name: 'Open write setting' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry push' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep as local task' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard local changes' })).toBeInTheDocument();
  });

  it('uses task creation capability instead of write capability for local-task retries', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-create-only',
        connectorId: 'doc-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 1,
        notificationsAdded: 0,
        errors: [],
        details: [{
          action: 'protected',
          taskId: 'task-1',
          taskTitle: 'Create-only task',
          taskSourceId: 'local:task-1',
          reason: 'Local-only task not yet pushed to remote',
        }],
        syncedAt: '2026-08-03T20:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'doc-1',
      type: 'document-intelligence',
      name: 'Create-only connector',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: false, taskCreate: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    fireEvent.click(await screen.findByRole('button', { name: /Create-only connector/i }));

    expect(await screen.findByRole('button', { name: 'Retry push' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open task creation setting' })).not.toBeInTheDocument();
  });

  it('confirms reason-compatible bulk actions and applies partial results immediately', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        history: [{
          id: 'log-bulk',
          connectorId: 'doc-1',
          success: true,
          tasksAdded: 0,
          tasksUpdated: 0,
          tasksRemoved: 0,
          tasksPushed: 0,
          localOnlyProtected: 3,
          notificationsAdded: 0,
          errors: [],
          details: [
            {
              action: 'protected',
              taskId: 'task-1',
              taskTitle: 'Pending edit one',
              taskSourceId: 'source-1',
              reason: 'Has pending local changes (push_error)',
            },
            {
              action: 'protected',
              taskId: 'task-2',
              taskTitle: 'Pending edit two',
              taskSourceId: 'source-2',
              reason: 'Has pending local changes (pending_push)',
            },
            {
              action: 'protected',
              taskId: 'task-3',
              taskTitle: 'Closed history',
              taskSourceId: 'source-3',
              reason: 'Completed/cancelled task retained locally (status: done)',
            },
          ],
          syncedAt: '2026-08-03T20:00:00.000Z',
          durationMs: 120,
        }],
        hasMore: false,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        succeeded: 1,
        failed: 1,
        results: [
          {
            syncLogId: 'log-bulk',
            detailIndex: 0,
            resolution: 'discard_local_changes',
            success: true,
            resolutionStatus: 'succeeded',
            message: 'Discarded first task',
            syncStatus: 'deleted',
          },
          {
            syncLogId: 'log-bulk',
            detailIndex: 1,
            resolution: 'discard_local_changes',
            success: false,
            resolutionStatus: 'failed',
            message: 'Second task changed',
          },
        ],
      }), { status: 207 }));

    render(<SyncHistorySection connectors={[{
      id: 'doc-1',
      type: 'document-intelligence',
      name: 'Document Intelligence',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    fireEvent.click(await screen.findByRole('button', { name: /OWL/i }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Discard local changes' }))[0]);

    expect(await screen.findByText(/permanently delete these 2 tasks/i)).toBeInTheDocument();
    const confirmationButtons = screen.getAllByRole('button', { name: 'Discard local changes' });
    fireEvent.click(confirmationButtons[confirmationButtons.length - 1]);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const request = fetchMock.mock.calls[1][1] as RequestInit;
    expect(JSON.parse(String(request.body))).toMatchObject({
      items: [
        { detailIndex: 0, resolution: 'discard_local_changes', confirmed: true },
        { detailIndex: 1, resolution: 'discard_local_changes', confirmed: true },
      ],
    });
    expect(await screen.findByText(/Resolved: Discarded first task/i)).toBeInTheDocument();
    expect(screen.getByText(/Last attempt failed: Second task changed/i)).toBeInTheDocument();
  });

  it('does not offer retry when an interrupted create has an unknown outcome', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      history: [{
        id: 'log-3',
        connectorId: 'doc-1',
        success: true,
        tasksAdded: 0,
        tasksUpdated: 0,
        tasksRemoved: 0,
        tasksPushed: 0,
        localOnlyProtected: 1,
        notificationsAdded: 0,
        errors: [],
        details: [{
          action: 'protected',
          taskId: 'task-1',
          taskTitle: 'Create upstream task',
          taskSourceId: 'local:task-1',
          reason: 'Local-only task not yet pushed to remote',
          resolution: {
            action: 'retry_push',
            status: 'indeterminate',
            resolvedAt: '2026-08-03T20:00:00.000Z',
            message: 'The upstream outcome is unknown.',
          },
        }],
        syncedAt: '2026-08-03T20:00:00.000Z',
        durationMs: 120,
      }],
      hasMore: false,
    }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'doc-1',
      type: 'document-intelligence',
      name: 'Document Intelligence',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    fireEvent.click(await screen.findByRole('button', { name: /OWL/i }));

    expect(await screen.findByText(/upstream outcome is unknown/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry push' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep as local task' })).toBeInTheDocument();
  });

  it('refreshes when a sync history change event is emitted', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        history: [],
        hasMore: false,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        history: [{
          id: 'log-failed',
          connectorId: 'doc-1',
          success: false,
          tasksAdded: 0,
          tasksUpdated: 0,
          tasksRemoved: 0,
          tasksPushed: 0,
          localOnlyProtected: 0,
          notificationsAdded: 0,
          errors: ['HTTP 502'],
          details: [],
          syncedAt: '2026-08-03T22:30:00.000Z',
          durationMs: 250,
        }],
        hasMore: false,
      }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'doc-1',
      type: 'document-intelligence',
      name: 'Document Intelligence',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    expect(await screen.findByText('Sync history will appear here once you run your first sync.')).toBeInTheDocument();

    window.dispatchEvent(new CustomEvent('mission-control:sync-complete'));

    expect(await screen.findByText('Failed')).toBeInTheDocument();
    expect(screen.getByText('HTTP 502')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shows overdue schedule timing and an explicit sync action', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        history: [{
          id: 'log-scheduled',
          connectorId: 'doc-1',
          success: true,
          tasksAdded: 0,
          tasksUpdated: 0,
          tasksRemoved: 0,
          tasksPushed: 0,
          localOnlyProtected: 0,
          notificationsAdded: 0,
          errors: [],
          details: [],
          syncedAt: '2026-08-03T20:01:00.000Z',
          durationMs: 1000,
          jobId: 'job-1',
          trigger: 'schedule',
          scheduledFor: '2026-08-03T20:00:00.000Z',
          startedAt: '2026-08-03T20:00:30.000Z',
          attempt: 1,
          maxAttempts: 3,
        }, {
          id: 'log-canary',
          connectorId: 'doc-1',
          success: true,
          tasksAdded: 0,
          tasksUpdated: 0,
          tasksRemoved: 0,
          tasksPushed: 0,
          localOnlyProtected: 0,
          notificationsAdded: 0,
          errors: [],
          details: [],
          syncedAt: '2026-08-03T20:02:00.000Z',
          durationMs: 1000,
          jobId: 'job-canary',
          trigger: 'operator-canary',
          scheduledFor: '2026-08-03T20:01:00.000Z',
          startedAt: '2026-08-03T20:01:30.000Z',
          attempt: 1,
          maxAttempts: 1,
        }],
        scheduleHealth: {
          status: 'action_required',
          message: '1 connector schedule is overdue while the worker is online.',
          userAction: {
            type: 'sync_now',
            label: 'Sync overdue connectors now',
            detail: 'Run this sync now.',
          },
          worker: {
            available: true,
            startedAt: '2026-08-03T19:00:00.000Z',
            heartbeatAt: '2026-08-03T20:05:00.000Z',
          },
          schedules: [{
            connectorId: 'doc-1',
            intervalMinutes: 5,
            nextDueAt: '2026-08-03T20:05:00.000Z',
            lastEnqueuedAt: '2026-08-03T20:00:00.000Z',
            overdueMs: 300000,
            overdue: true,
          }],
        },
        hasMore: false,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ results: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        history: [],
        scheduleHealth: {
          status: 'healthy',
          message: 'Automatic sync schedules are on time.',
          userAction: null,
          worker: null,
          schedules: [],
        },
        hasMore: false,
      }), { status: 200 }));

    render(<SyncHistorySection connectors={[{
      id: 'doc-1',
      type: 'document-intelligence',
      name: 'Document Intelligence',
      enabled: true,
      syncMode: 'poll',
      pollIntervalMinutes: 5,
      capabilities: { read: true, write: true },
      credentials: {},
      settings: {},
      syncedLists: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    }]} />);

    expect(await screen.findByText('Action required')).toBeInTheDocument();
    expect(screen.getByText(/overdue 5m/i)).toBeInTheDocument();
    expect(screen.getByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByText('Operator canary')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(await screen.findByText('No action needed')).toBeInTheDocument();
  });
});
