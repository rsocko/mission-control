import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Focus3Panel } from '@/components/today/Focus3Panel';
import { TooltipProvider } from '@/components/ui/Tooltip';

vi.mock('@/lib/hooks/useQuickAddDestinations', () => ({
  LOCAL_QUICK_ADD_DESTINATION: 'local',
  useQuickAddDestinations: () => ({ destinations: [] }),
}));

vi.mock('@/lib/hooks/useViewMode', () => ({
  useViewMode: () => ({ toggleCalm: vi.fn() }),
}));

describe('Focus 3 collapse', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      json: async () => ({ today: [], week: [] }),
    })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('toggles from the header, preserves scope controls, and restores after remount', async () => {
    const renderPanel = () => render(<TooltipProvider><Focus3Panel /></TooltipProvider>);
    const { unmount } = renderPanel();
    await screen.findAllByText(/Open slot/);
    fireEvent.click(screen.getByRole('button', { name: 'This Week' }));
    expect(screen.getByRole('button', { name: 'Focus 3' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Focus 3' }));
    await waitFor(() => expect(screen.queryAllByText(/Open slot/)).toHaveLength(0));
    unmount();

    renderPanel();
    expect(screen.getByRole('button', { name: 'Focus 3' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Focus 3' }));
    expect(await screen.findAllByText(/Open slot/)).toHaveLength(3);
  });
});
