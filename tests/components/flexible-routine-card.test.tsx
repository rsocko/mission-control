import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { FlexibleRoutineCard } from '@/components/routines/FlexibleRoutineCard';
import type { Routine } from '@/components/routines/types';

vi.mock('@/components/routines/RoutineIcon', () => ({ RoutineIcon: () => null }));

const weekDates = [
  '2026-07-27', '2026-07-28', '2026-07-29', '2026-07-30',
  '2026-07-31', '2026-08-01', '2026-08-02',
];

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

function renderCard(overrides: Partial<Routine> = {}, today = '2026-07-29') {
  const onToggle = vi.fn();
  render(
    <FlexibleRoutineCard
      routine={{ ...routine, ...overrides }}
      today={today}
      weekDates={weekDates}
      onToggle={onToggle}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
  return onToggle;
}

describe('FlexibleRoutineCard', () => {
  it('records an earlier day and can undo an existing completion', () => {
    const onToggle = renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Walk dogs 2026-07-28: not completed, click to complete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Walk dogs 2026-07-29: completed, click to undo' }));
    expect(onToggle).toHaveBeenNthCalledWith(1, 'walk', '2026-07-28', false);
    expect(onToggle).toHaveBeenNthCalledWith(2, 'walk', '2026-07-29', true);
    expect(screen.getByRole('button', { name: 'Walk dogs 2026-07-30: future day' })).toBeDisabled();
  });

  it('uses the selected historical week without offering a misleading today action', () => {
    const onToggle = renderCard({}, '2026-08-05');
    expect(screen.queryByRole('button', { name: /today’s/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Walk dogs 2026-08-02: not completed, click to complete' }));
    expect(onToggle).toHaveBeenCalledWith('walk', '2026-08-02', false);
  });

  it('keeps the existing quick action for other flexible cadences', () => {
    const onToggle = renderCard({ cadenceType: 'weekly', weeklyProgress: null });
    expect(screen.queryByRole('group', { name: /completions for this week/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo today’s completion for Walk dogs' }));
    expect(onToggle).toHaveBeenCalledWith('walk', '2026-07-29', true);
  });
});
