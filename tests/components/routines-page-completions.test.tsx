import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import RoutinesPage from '@/app/routines/page';
import type { Routine } from '@/components/routines/types';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast: Object.assign(vi.fn(), { error: toastError }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/utils/client-date', () => ({ getLocalToday: () => '2026-07-29' }));
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
  motion: { div: ({ children }: { children: React.ReactNode }) => <div>{children}</div> },
}));
vi.mock('@/components/reset/ResetView', () => ({ default: () => null }));
vi.mock('@/components/routines/RoutineIcon', () => ({ RoutineIcon: () => null }));
vi.mock('@/components/routines', async () => {
  const { FlexibleRoutineCard } = await import('@/components/routines/FlexibleRoutineCard');
  return {
    FlexibleRoutineCard,
    BehaviorHeatmap: () => null,
    CadenceInsightsView: () => null,
    OverCompletionLog: () => null,
    RoutineForm: () => null,
    WeeklyGrid: () => null,
  };
});

const routine: Routine = {
  id: 'walk',
  name: 'Walk dogs',
  description: null,
  cadenceType: 'x_per_week',
  cadenceConfig: { target: 3 },
  icon: null,
  iconColor: null,
  sortOrder: 0,
  isActive: true,
  isArchived: false,
  streak: 0,
  weekCompletions: [{ id: 'today', date: '2026-07-29' }],
  weekSkips: [],
  intervalStatus: null,
  weeklyProgress: { done: 1, target: 3, isOver: false, bonus: 0 },
  createdAt: '2026-07-01',
  updatedAt: '2026-07-01',
};

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
  vi.clearAllMocks();
});

describe('weekly routine completion', () => {
  it('saves a missed day and refreshes the weekly total', async () => {
    let completions = [...routine.weekCompletions];
    global.fetch = vi.fn(async (input, init) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        completions = [...completions, { id: 'yesterday', date: body.date }];
        return new Response(null, { status: 201 });
      }
      return Response.json({
        routines: [{ ...routine, weekCompletions: completions, weeklyProgress: { ...routine.weeklyProgress, done: completions.length } }],
      });
    }) as typeof fetch;

    render(<RoutinesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Walk dogs 2026-07-28: not completed, click to complete' }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/routines/completions', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ routineId: 'walk', date: '2026-07-28' }),
    })));
    expect(await screen.findByRole('button', { name: 'Walk dogs 2026-07-28: completed, click to undo' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText('2/3').length).toBeGreaterThan(0);
  });

  it('reports a failed save without marking the day complete', async () => {
    global.fetch = vi.fn(async (_input, init) => init?.method === 'POST'
      ? new Response(null, { status: 500 })
      : Response.json({ routines: [routine] })) as typeof fetch;

    render(<RoutinesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Walk dogs 2026-07-28: not completed, click to complete' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Failed to toggle completion'));
    expect(screen.getByRole('button', { name: 'Walk dogs 2026-07-28: not completed, click to complete' })).toHaveAttribute('aria-pressed', 'false');
  });
});
