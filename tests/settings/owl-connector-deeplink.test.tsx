import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SettingsPage from '@/app/settings/[[...section]]/page';

const owl = {
  id: 'owl-1', type: 'document-intelligence', name: 'OWL', enabled: false,
  syncMode: 'poll', pollIntervalMinutes: 15, capabilities: {}, credentials: {},
  settings: {}, syncedLists: [], createdAt: '2026-01-01', updatedAt: '2026-01-01', deletedAt: null,
};
const mocks = vi.hoisted(() => ({ missing: false, error: vi.fn() }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ section: ['connectors'] }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/app/settings/useSettingsAdministration', () => ({
  useSettingsAdministration: () => {
    const [selectedConnector, setSelectedConnector] = useState<string | null>(null);
    return {
      connectors: mocks.missing ? [] : [owl], sourceLists: [], listGroups: [], classificationDefaults: {}, loading: false,
      showAddModal: false, setShowAddModal: vi.fn(), selectedConnector, setSelectedConnector,
      syncingConnectorIds: new Set(), queuedSyncConnectorIds: new Set(),
      fetchData: vi.fn(), toggleConnector: vi.fn(), deleteConnector: vi.fn(), restoreConnector: vi.fn(),
      permanentlyDeleteConnector: vi.fn(), updateConnector: vi.fn(), purgeRetainedSourceList: vi.fn(),
      handleRenameList: vi.fn(), triggerSync: vi.fn(), createListGroup: vi.fn(), updateListGroup: vi.fn(),
      deleteListGroup: vi.fn(), assignSourceListToGroup: vi.fn(), updateSourceListAppearance: vi.fn(),
    };
  },
}));
vi.mock('@/app/settings/components/useConnectorHealth', () => ({
  useConnectorHealth: () => ({ getHealthState: () => undefined, refreshHealth: vi.fn() }),
}));
vi.mock('@/app/settings/components/SyncHealthBanner', () => ({ SyncHealthBanner: () => null }));
vi.mock('@/lib/toast', () => ({ toast: { error: mocks.error, success: vi.fn() } }));

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  mocks.missing = false;
  mocks.error.mockClear();
});

describe('OWL action types deep link', () => {
  it('opens the OWL Advanced dialog and the action types section', async () => {
    window.history.replaceState(null, '', '/settings/connectors?connectorType=document-intelligence&tab=advanced#owl-action-types');
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      new Response(String(input).startsWith('/api/tasks') ? '{"tasks":[]}' : '[]')));
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = vi.fn();
    try {
      render(<SettingsPage />);
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Advanced' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('heading', { name: 'OWL action types' }).closest('details')).toHaveAttribute('open');
      expect(await screen.findByLabelText('Label for pay')).toBeInTheDocument();
      await waitFor(() => expect(window.location.search).toContain('connector=owl-1'));
      fireEvent.click(screen.getByRole('button', { name: 'Close connector settings' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(window.location.hash).toBe('');
      window.history.replaceState(null, '', '/settings/connectors?connector=owl-1&tab=advanced#owl-action-types');
      fireEvent.popState(window);
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Advanced' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it('explains when no OWL connector is available', async () => {
    mocks.missing = true;
    window.history.replaceState(null, '', '/settings/connectors?connectorType=document-intelligence&tab=advanced#owl-action-types');
    render(<SettingsPage />);
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(
      'OWL connector unavailable. Check your connection, or add or restore one in Connectors.',
    ));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.location.search).toBe('');
  });
});
