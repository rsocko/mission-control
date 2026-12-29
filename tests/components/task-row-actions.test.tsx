import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskRowActions, type TaskRowActionsProps } from '@/components/task-row/TaskRowActions';
import { editableTaskPolicy, makeTaskEditPolicy } from '../fixtures/task-edit-policy';

vi.mock('@/components/ui/Tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/smart-score/SmartScoreBadge', () => ({
  SmartScoreBadge: ({ score }: { score: number }) => (
    <span role="group" aria-label={`Smart score: ${score} out of 100`}>{score}</span>
  ),
}));

const noop = vi.fn();

afterEach(() => {
  vi.useRealTimers();
});

function renderActions(overrides: Partial<TaskRowActionsProps> = {}) {
  const props: TaskRowActionsProps = {
    dueDate: null,
    hasDescription: false,
    isInMyDay: false,
    priority: 'none',
    status: 'todo',
    editPolicy: editableTaskPolicy,
    surface: 'dashboard',
    onSetDueDate: noop,
    onSetPriority: noop,
    onSetStatus: noop,
    onToggleMyDay: noop,
    onOpenNotes: noop,
    onSnoozeUntil: noop,
    ...overrides,
  };
  return render(<TaskRowActions {...props} />);
}

describe('TaskRowActions', () => {
  it('uses the overdue date value as the persistent trigger and clears it to null', async () => {
    const onSetDueDate = vi.fn();
    const { rerender } = renderActions();
    expect(screen.getByRole('button', { name: 'Add due date' })).toBeInTheDocument();

    rerender(
      <TaskRowActions
        dueDate="2020-08-01"
        hasDescription={false}
        isInMyDay={false}
        priority="none"
        status="todo"
        editPolicy={editableTaskPolicy}
        surface="dashboard"
        onSetDueDate={onSetDueDate}
        onSetPriority={noop}
        onSetStatus={noop}
        onToggleMyDay={noop}
        onOpenNotes={noop}
        onSnoozeUntil={noop}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Add due date' })).not.toBeInTheDocument();
    const dueDateButton = screen.getByRole('button', { name: /Change due date, currently/ });
    expect(dueDateButton).toHaveClass('text-red-400');
    fireEvent.click(dueDateButton);
    fireEvent.click(await screen.findByRole('button', { name: 'Clear due date' }));
    await waitFor(() => expect(onSetDueDate).toHaveBeenCalledWith(null));
  });

  it('places the recurrence indicator beneath the due date', () => {
    renderActions({ dueDate: '2026-08-08', recurrence: 'weekly' });

    const dueDateButton = screen.getByRole('button', { name: /^Change due date/ });
    const recurrence = screen.getByLabelText('Repeats: weekly');
    const dateColumn = dueDateButton.closest('.flex-col');

    expect(dateColumn).toHaveClass('flex-col');
    expect(dateColumn).toContainElement(dueDateButton);
    expect(dateColumn).toContainElement(recurrence);
    expect(dueDateButton.compareDocumentPosition(recurrence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('routes existing notes to read mode and missing notes to edit mode', () => {
    const onOpenNotes = vi.fn();
    const { rerender } = renderActions({ hasDescription: true, onOpenNotes });
    fireEvent.click(screen.getByRole('button', { name: 'Open notes' }));
    expect(onOpenNotes).toHaveBeenCalledWith('read');

    rerender(
      <TaskRowActions
        dueDate={null}
        hasDescription={false}
        isInMyDay={false}
        priority="none"
        status="todo"
        editPolicy={editableTaskPolicy}
        surface="dashboard"
        onSetDueDate={noop}
        onSetPriority={noop}
        onSetStatus={noop}
        onToggleMyDay={noop}
        onOpenNotes={onOpenNotes}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add notes' }));
    expect(onOpenNotes).toHaveBeenLastCalledWith('edit');
  });

  it('opens anchored mutation menus and applies a status selection', async () => {
    const onSetStatus = vi.fn();
    renderActions({ onSetStatus });
    fireEvent.click(screen.getByRole('button', { name: 'Status: To do' }));
    fireEvent.click(await screen.findByRole('button', { name: 'In progress' }));
    await waitFor(() => expect(onSetStatus).toHaveBeenCalledWith('in_progress'));
  });

  it('offers explicit filter commands without overloading property clicks', () => {
    const onFilterStatus = vi.fn();
    const onFilterPriority = vi.fn();
    renderActions({
      status: 'in_progress',
      priority: 'high',
      onFilterStatus,
      onFilterPriority,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Status: In progress' }));
    fireEvent.click(screen.getByRole('button', { name: 'Filter by In progress' }));
    expect(onFilterStatus).toHaveBeenCalledWith('in_progress');

    fireEvent.click(screen.getByRole('button', { name: 'Priority: High' }));
    fireEvent.click(screen.getByRole('button', { name: 'Filter by P1 · High' }));
    expect(onFilterPriority).toHaveBeenCalledWith('high');
  });

  it('uses semantic colors for actions and keeps their identity on hover', () => {
    renderActions({ priority: 'high', status: 'in_progress' });

    expect(screen.getByRole('button', { name: 'Add to My Day' })).toHaveClass(
      'text-[var(--text-muted)]',
      'hover:bg-amber-400/15',
      'hover:text-amber-300',
    );
    expect(screen.getByRole('button', { name: 'Add due date' })).toHaveClass(
      'text-sky-400',
      'hover:bg-sky-400/15',
      'hover:text-sky-300',
    );
    expect(screen.getByRole('button', { name: 'Add notes' })).toHaveClass(
      'text-violet-400',
      'hover:bg-violet-400/15',
      'hover:text-violet-300',
    );
    expect(screen.getByRole('button', { name: 'Snooze task' })).toHaveClass(
      'text-blue-400',
      'hover:bg-blue-400/15',
      'hover:text-blue-300',
    );
    expect(screen.getByRole('button', { name: 'Status: In progress' })).toHaveClass(
      'text-[var(--accent-400)]',
      'hover:text-[var(--accent-300)]',
    );
    expect(screen.getByRole('button', { name: 'Priority: High' })).toHaveClass(
      'text-orange-400',
      'bg-orange-900/30',
    );
  });

  it('keeps My Day amber when the task is already in My Day', () => {
    renderActions({ isInMyDay: true });

    expect(screen.getByRole('button', { name: 'Remove from My Day' })).toHaveClass(
      'text-amber-400',
      'hover:bg-amber-400/15',
      'hover:text-amber-300',
    );
  });

  it('distinguishes the hollow add action from the persistent filled My Day state', () => {
    const onToggleMyDay = vi.fn();
    const { rerender } = renderActions({ onToggleMyDay });
    const add = screen.getByRole('button', { name: 'Add to My Day' });

    expect(add.parentElement).toHaveClass('opacity-0', 'group-hover:opacity-100', 'group-focus-within:opacity-100');
    expect(add.querySelector('svg')).toHaveAttribute('fill', 'none');
    expect(add.querySelector('circle')).not.toHaveAttribute('fill', 'currentColor');
    fireEvent.click(add);
    expect(onToggleMyDay).toHaveBeenCalledOnce();

    rerender(
      <TaskRowActions
        dueDate={null}
        hasDescription={false}
        isInMyDay
        priority="none"
        status="todo"
        editPolicy={editableTaskPolicy}
        surface="dashboard"
        onSetDueDate={noop}
        onSetPriority={noop}
        onSetStatus={noop}
        onToggleMyDay={onToggleMyDay}
        onOpenNotes={noop}
      />,
    );
    const remove = screen.getByRole('button', { name: 'Remove from My Day' });
    expect(remove.parentElement).not.toHaveClass('opacity-0');
    expect(remove.querySelector('circle')).toHaveAttribute('r', '6');
    expect(remove.querySelector('circle')).toHaveAttribute('fill', 'currentColor');
    fireEvent.click(remove);
    expect(onToggleMyDay).toHaveBeenCalledTimes(2);
  });

  it('keeps compact property columns aligned and progressively reveals secondary affordances', () => {
    const { rerender } = renderActions();

    expect(screen.getByTestId('task-row-properties')).toHaveClass(
      'grid',
      'gap-0.5',
      'grid-cols-[32px_32px_32px]',
      '@min-[960px]:grid-cols-[var(--score-column-width)_32px_32px_var(--due-date-column-width)_32px_32px_32px]',
      '@min-[1280px]:grid-cols-[var(--score-column-width)_44px_32px_30px_32px_var(--due-date-column-width)_32px_32px_96px]',
    );
    expect(screen.getByTestId('task-row-properties')).toHaveStyle({
      '--due-date-column-width': '104px',
    });
    expect(screen.getByRole('button', { name: 'Add to My Day' }).parentElement).toHaveClass('hidden', '@min-[480px]:flex', 'opacity-0');
    expect(screen.getByRole('button', { name: 'Add due date' }).parentElement).toHaveClass('hidden', '@min-[640px]:flex', 'opacity-0');
    expect(screen.getByRole('button', { name: 'Add notes' }).parentElement).toHaveClass('hidden', '@min-[720px]:flex', 'opacity-0');
    expect(screen.getByRole('button', { name: 'Snooze task' }).closest('.hidden')).toHaveClass('@min-[1280px]:contents');
    expect(screen.getByRole('button', { name: 'Status: To do' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Priority: None' })).toBeVisible();

    rerender(
      <TaskRowActions
        dueDate="2026-08-08"
        hasDescription
        isInMyDay
        priority="none"
        status="todo"
        editPolicy={editableTaskPolicy}
        surface="dashboard"
        onSetDueDate={noop}
        onSetPriority={noop}
        onSetStatus={noop}
        onToggleMyDay={noop}
        onOpenNotes={noop}
        onSnoozeUntil={noop}
        snoozedUntil="2026-08-09T13:00:00.000Z"
      />,
    );

    expect(screen.getByRole('button', { name: 'Remove from My Day' }).parentElement).toHaveClass('@min-[480px]:flex');
    expect(screen.getByRole('button', { name: /^Change due date/ }).parentElement).toHaveClass('@min-[640px]:flex');
    expect(screen.getByRole('button', { name: 'Open notes' }).parentElement).toHaveClass('@min-[720px]:flex');
  });

  it('uses the same protected date track in dense Plan rows', () => {
    renderActions({ dense: true, dueDate: '2026-08-28' });

    expect(screen.getByTestId('task-row-properties')).toHaveClass(
      '@min-[640px]:grid-cols-[32px_32px_var(--due-date-column-width)_32px_32px]',
      '@min-[1280px]:grid-cols-[32px_30px_32px_var(--due-date-column-width)_32px_32px_96px]',
    );
    expect(screen.getByTestId('task-row-properties')).toHaveStyle({
      '--due-date-column-width': '104px',
    });
  });

  it('keeps Smart Score visible and defers My Day when the score controls ordering', () => {
    renderActions({
      smartScore: 82,
      activeSortField: 'smartScore',
      hasDescription: true,
      isInMyDay: true,
    });

    expect(screen.getByTestId('task-row-properties')).toHaveClass(
      'grid-cols-[var(--score-column-width)_32px_32px_32px]',
      '@min-[720px]:grid-cols-[var(--score-column-width)_32px_32px_var(--due-date-column-width)_32px_32px]',
      '@min-[960px]:grid-cols-[var(--score-column-width)_32px_32px_var(--due-date-column-width)_32px_32px_32px]',
    );
    expect(screen.getByRole('group', { name: 'Smart score: 82 out of 100' }).parentElement).toHaveClass('flex');
    expect(screen.getByRole('button', { name: 'Remove from My Day' }).parentElement).toHaveClass(
      'hidden',
      '@min-[960px]:flex',
    );
    expect(screen.getByRole('button', { name: 'Open notes' }).parentElement).toHaveClass(
      'hidden',
      '@min-[720px]:flex',
    );
  });

  it('marks a missing prioritized Smart Score as unavailable', () => {
    renderActions({ activeSortField: 'smartScore' });

    expect(screen.getByLabelText('Smart score unavailable')).toHaveTextContent('—');
  });

  it('forces dedicated sorted fields into their established columns', () => {
    const { rerender } = renderActions({
      activeSortField: 'planningHorizon',
      planningHorizon: 'next',
    });

    expect(screen.getByLabelText('Horizon: Next')).toBeInTheDocument();
    expect(screen.getByTestId('task-row-properties')).toHaveClass(
      'grid-cols-[44px_32px_32px_32px]',
    );

    rerender(
      <TaskRowActions
        activeSortField="effort"
        effort={4}
        dueDate={null}
        hasDescription={false}
        isInMyDay={false}
        priority="none"
        status="todo"
        editPolicy={editableTaskPolicy}
        surface="dashboard"
        onSetDueDate={noop}
        onSetPriority={noop}
        onSetStatus={noop}
        onToggleMyDay={noop}
        onOpenNotes={noop}
      />,
    );

    expect(screen.getByTitle('Effort: L')).toBeInTheDocument();
    expect(screen.getByTestId('task-row-properties')).toHaveClass(
      'grid-cols-[32px_30px_32px_32px]',
    );

    rerender(
      <TaskRowActions
        activeSortField="dueDate"
        dueDate={null}
        hasDescription={false}
        isInMyDay={false}
        priority="none"
        status="todo"
        editPolicy={editableTaskPolicy}
        surface="dashboard"
        onSetDueDate={noop}
        onSetPriority={noop}
        onSetStatus={noop}
        onToggleMyDay={noop}
        onOpenNotes={noop}
      />,
    );

    expect(screen.getByRole('button', { name: 'Add due date' }).parentElement).toHaveClass('flex');
    expect(screen.getByRole('button', { name: 'Add due date' }).parentElement).not.toHaveClass('opacity-0');
  });

  it('keeps active My Day status and priority controls visible at narrow widths', () => {
    renderActions({
      surface: 'my-day',
      status: 'in_progress',
      priority: 'high',
      onSnoozeUntil: undefined,
    });

    expect(screen.getByRole('button', { name: 'Status: In progress' }).parentElement).toHaveClass('flex');
    expect(screen.getByRole('button', { name: 'Priority: High' }).parentElement).toHaveClass('flex');
  });

  it('keeps actions in the same order when hover actions become persistent', () => {
    const { rerender } = renderActions();
    const actionNames = () => screen.getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'))
      .filter(Boolean);

    expect(actionNames()).toEqual([
      'Priority: None',
      'Status: To do',
      'Add due date',
      'Add to My Day',
      'Add notes',
      'Snooze task',
    ]);

    rerender(
      <TaskRowActions
        dueDate="2026-08-08"
        hasDescription
        isInMyDay
        priority="none"
        status="todo"
        editPolicy={editableTaskPolicy}
        surface="dashboard"
        onSetDueDate={noop}
        onSetPriority={noop}
        onSetStatus={noop}
        onToggleMyDay={noop}
        onOpenNotes={noop}
        onSnoozeUntil={noop}
      />,
    );

    expect(actionNames()).toEqual([
      'Priority: None',
      'Status: To do',
      expect.stringMatching(/^Change due date, currently/),
      'Remove from My Day',
      'Open notes',
      'Snooze task',
    ]);
  });

  it('opens the existing row context menu from the More action', () => {
    const { container } = renderActions({ showMoreActions: true });
    const onContextMenu = vi.fn((event: Event) => event.preventDefault());
    container.addEventListener('contextmenu', onContextMenu);

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

    expect(onContextMenu).toHaveBeenCalledOnce();
  });

  it('caps Later today at 11:59 PM when selected after 8 PM', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 1, 20, 30));
    const onSnoozeUntil = vi.fn();
    renderActions({ onSnoozeUntil });

    fireEvent.click(screen.getByRole('button', { name: 'Snooze task' }));
    fireEvent.click(screen.getByRole('button', { name: 'Later today' }));

    expect(onSnoozeUntil).toHaveBeenCalledWith(new Date(2026, 7, 1, 23, 59).toISOString());
  });

  it('keeps applicable My Day state visible while disabling connector mutations', () => {
    const onToggleMyDay = vi.fn();
    renderActions({
      isInMyDay: true,
      priority: 'high',
      status: 'in_progress',
      editPolicy: makeTaskEditPolicy({
        sourceModel: 'remote-mirror',
        reasons: {
          priority: 'Priority is controlled by the upstream task source',
          status: 'Status is controlled by the upstream task source',
          dueDate: 'Due date is controlled by the upstream task source',
        },
      }),
      surface: 'my-day',
      onToggleMyDay,
      onSnoozeUntil: undefined,
    });

    expect(screen.getByRole('button', { name: 'Remove from My Day' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Priority is controlled by the upstream task source' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Status is controlled by the upstream task source' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add notes' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Due date is controlled by the upstream task source' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Snooze task' })).not.toBeInTheDocument();
  });
});
