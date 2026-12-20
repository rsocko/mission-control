import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeneralSettingsSection } from '@/app/settings/components/GeneralSettingsSection';

vi.mock('@/app/settings/components/BadgeSettingsCard', () => ({ BadgeSettingsCard: () => null }));
vi.mock('@/app/settings/components/NavBadgeSettingsCard', () => ({ NavBadgeSettingsCard: () => null }));
vi.mock('@/app/settings/components/SyncIconSettingsCard', () => ({ SyncIconSettingsCard: () => null }));
vi.mock('@/components/settings/ToastSettingsCard', () => ({ ToastSettingsCard: () => null }));
vi.mock('@/components/settings/CompletionSoundSettingsCard', () => ({ CompletionSoundSettingsCard: () => null }));
vi.mock('@/app/settings/components/CaptureSettingsSection', () => ({
  CaptureDestinationSection: () => null,
  InboxListsSection: () => null,
}));

const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const otherTimezone = browserTimezone === 'UTC' ? 'America/New_York' : 'UTC';

function response(data: object, ok = true, status = ok ? 200 : 409) {
  return { ok, status, json: async () => data };
}

function mockRequests(
  modeResponse: ReturnType<typeof response>,
  patch: () => Promise<ReturnType<typeof response>>,
) {
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === '/api/settings/mode') {
      return init?.method === 'PATCH' ? patch() : modeResponse;
    }
    return response({ enabled: false, threshold: 3, rewards: [] });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('general timezone settings', () => {
  it('shows the server default instead of implying the browser timezone is saved', async () => {
    const fetchMock = mockRequests(
      response({ effectiveTimezone: otherTimezone }),
      async () => response({ timezone: browserTimezone }),
    );
    render(<GeneralSettingsSection />);

    expect(await screen.findByRole('combobox', { name: 'Current timezone' })).toHaveTextContent(otherTimezone);
    expect(screen.getByText("Using the server's default timezone.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `Use browser timezone (${browserTimezone})` }));

    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Current timezone' })).toHaveTextContent(browserTimezone));
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    expect(screen.queryByText("Using the server's default timezone.")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/settings/mode', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ timezone: browserTimezone }),
    }));
  });

  it('keeps the existing timezone and reports a rejected change', async () => {
    mockRequests(
      response({ timezone: otherTimezone, effectiveTimezone: otherTimezone }),
      async () => response({ code: 'RELATIVE_REMINDER_TIMEZONE_CONFLICT' }, false),
    );
    render(<GeneralSettingsSection />);

    fireEvent.click(await screen.findByRole('button', { name: `Use browser timezone (${browserTimezone})` }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Some relative reminders would become invalid or past');
    expect(screen.getByRole('combobox', { name: 'Current timezone' })).toHaveTextContent(otherTimezone);
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('keeps the current value while a save is pending', async () => {
    let completeSave!: (value: ReturnType<typeof response>) => void;
    mockRequests(
      response({ timezone: otherTimezone, effectiveTimezone: otherTimezone }),
      () => new Promise(resolve => { completeSave = resolve; }),
    );
    render(<GeneralSettingsSection />);

    fireEvent.click(await screen.findByRole('button', { name: `Use browser timezone (${browserTimezone})` }));
    expect(screen.getByRole('combobox', { name: 'Current timezone' })).toHaveTextContent(otherTimezone);
    expect(screen.getByRole('combobox', { name: 'Current timezone' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Saving...');

    completeSave(response({ timezone: browserTimezone }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Current timezone' })).toHaveTextContent(browserTimezone));
  });

  it('does not claim a timezone when loading settings fails', async () => {
    mockRequests(response({}, false), async () => response({}));
    render(<GeneralSettingsSection />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the current timezone');
    expect(screen.getByRole('combobox', { name: 'Current timezone' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Use browser timezone/ })).not.toBeInTheDocument();
  });

  it('treats a network failure during save as unconfirmed', async () => {
    mockRequests(
      response({ timezone: otherTimezone, effectiveTimezone: otherTimezone }),
      async () => { throw new Error('Network failed'); },
    );
    render(<GeneralSettingsSection />);

    fireEvent.click(await screen.findByRole('button', { name: `Use browser timezone (${browserTimezone})` }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm the timezone change');
    expect(screen.getByRole('combobox', { name: 'Current timezone' })).toBeDisabled();
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('treats server errors as unconfirmed rather than displaying a possibly stale timezone', async () => {
    mockRequests(
      response({ timezone: otherTimezone, effectiveTimezone: otherTimezone }),
      async () => response({}, false, 500),
    );
    render(<GeneralSettingsSection />);

    fireEvent.click(await screen.findByRole('button', { name: `Use browser timezone (${browserTimezone})` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm the timezone change');
    expect(screen.getByRole('combobox', { name: 'Current timezone' })).toBeDisabled();
  });
});
