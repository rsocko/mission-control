import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MobileSuggestions } from '@/components/today/MobileSuggestions';
import type { SuggestionGroups, SuggestionTask } from '@/components/today/types';
import { editableTaskPolicy } from '../fixtures/task-edit-policy';

vi.mock('motion/react', async () => {
  const React = await import('react');

  const MotionDiv = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    function MotionDiv({ children, ...props }, ref) {
      return <div {...props} ref={ref}>{children}</div>;
    },
  );
  const MotionSpan = React.forwardRef<HTMLSpanElement, React.HTMLAttributes<HTMLSpanElement>>(
    function MotionSpan({ children, ...props }, ref) {
      return <span {...props} ref={ref}>{children}</span>;
    },
  );

  return {
    AnimatePresence: ({ children }: React.PropsWithChildren) => children,
    motion: { div: MotionDiv, span: MotionSpan },
    useReducedMotion: () => true,
  };
});

vi.mock('@/components/ui/Tooltip', () => ({
  Tooltip: ({ children, content, placement }: React.PropsWithChildren<{ content: string; placement?: string }>) =>
    <span data-tooltip={content} data-placement={placement}>{children}</span>,
  TooltipProvider: ({ children }: React.PropsWithChildren) => children,
}));

function suggestion(index: number): SuggestionTask {
  return {
    id: `task-${index}`,
    title: `Overdue task ${index}`,
    status: 'todo',
    priority: 'medium',
    dueDate: `2026-08-${String(index).padStart(2, '0')}`,
    connectorType: 'local',
    connectorInstanceId: 'local',
    sourceListName: 'Inbox',
    localDisposition: 'active',
    taskSourceModel: 'mc-owned',
    editPolicy: editableTaskPolicy,
  };
}

function suggestionGroups(overdue: SuggestionTask[]): SuggestionGroups {
  return {
    needsAttention: [],
    planningSignals: [],
    planningNext: [],
    yesterday: [],
    recentlyDue: [],
    overdue,
    dueToday: [],
    dueThisWeek: [],
    highPriority: [],
    aiRecommended: [],
    recentlyAdded: [],
    carriedForward: [],
    repeatedlyRescheduled: [],
  };
}

function replanningGroups(): SuggestionGroups {
  return {
    ...suggestionGroups([]),
    needsAttention: [{
      ...suggestion(1),
      attentionReasons: ['2 recent planning friction signals', 'Rescheduled 3 times'],
      attentionIndicators: { planningSignals: 2, rescheduled: 3, myDayAppearancesAtLeast: 3 },
    }],
  };
}

describe('MobileSuggestions pagination', () => {
  it('provides the full title to the tooltip for grouped suggestions', () => {
    const title = 'A very long suggested task title that may be truncated';
    render(<MobileSuggestions suggestions={suggestionGroups([{ ...suggestion(1), title }])}
      onAddToDay={vi.fn()} onCompleteTask={vi.fn()} onSelectTask={vi.fn()}
      completingIds={new Set()} initialExpanded />);
    fireEvent.click(screen.getByRole('button', { name: 'Overdue (1)' }));

    expect(screen.getByText(title).closest('button')?.parentElement).toHaveAttribute('data-tooltip', title);
    expect(screen.getByText(title).closest('button')?.parentElement).toHaveAttribute('data-placement', 'top');
  });

  it('filters and sorts attention suggestions on mobile and shows snoozed items separately', () => {
    const groups = {
      ...suggestionGroups([]),
      needsAttention: [
        { ...suggestion(1), attentionIndicators: { planningSignals: 1, rescheduled: 4 } },
        { ...suggestion(2), attentionIndicators: { planningSignals: 3 } },
        { ...suggestion(3), attentionIndicators: { rescheduled: 8 }, attentionSnooze: { untilAt: null } },
      ],
    };
    render(<MobileSuggestions suggestions={groups} onAddToDay={vi.fn()} onCompleteTask={vi.fn()}
      onSelectTask={vi.fn()} completingIds={new Set()} initialExpanded />);
    fireEvent.click(screen.getByRole('button', { name: 'Needs Attention (2)' }));
    expect(screen.getByText('Overdue task 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Filter and sort by Moved' }));
    expect(screen.getByText('Overdue task 1')).toBeInTheDocument();
    expect(screen.queryByText('Overdue task 2')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show snoozed suggestions' }));
    expect(screen.getByRole('button', { name: 'Restore "Overdue task 3" to needs attention' })).toBeInTheDocument();
  });

  it('uses a neutral style for adjacent same-color visible groups', () => {
    const groups = {
      ...suggestionGroups([]),
      yesterday: [suggestion(1)],
      recentlyDue: [suggestion(2)],
    };
    const view = render(
      <MobileSuggestions
        suggestions={groups}
        onAddToDay={vi.fn()}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
        initialExpanded
      />,
    );

    expect(screen.getByRole('button', { name: "Yesterday's Incomplete (1)" }).className).toContain('bg-amber-900/20');
    expect(screen.getByRole('button', { name: 'Recently Due (1)' }).className).toContain('bg-[var(--surface-2)]');
    view.rerender(
      <MobileSuggestions
        suggestions={{ ...groups, yesterday: [] }}
        onAddToDay={vi.fn()}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
        initialExpanded
      />,
    );
    expect(screen.getByRole('button', { name: 'Recently Due (1)' }).className).toContain('bg-amber-900/20');
  });

  it('labels the rolling due-date group as Next 7 Days', () => {
    render(
      <MobileSuggestions
        suggestions={{
          ...suggestionGroups([]),
          dueThisWeek: [suggestion(1)],
        }}
        onAddToDay={vi.fn()}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
        initialExpanded
      />,
    );

    expect(screen.getByRole('button', { name: 'Next 7 Days (1)' })).toBeTruthy();
  });

  it('keeps top suggestions visible without opening the accordion', () => {
    render(
      <MobileSuggestions
        suggestions={{
          ...suggestionGroups([]),
          aiRecommended: [suggestion(1)],
        }}
        onAddToDay={vi.fn()}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Suggested for Today' })).toBeTruthy();
    expect(screen.getByText('Overdue task 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Suggestions \(/ })).toBeNull();
  });

  it('refills the five-item shortlist after a suggestion is added', () => {
    const candidates = [1, 2, 3, 4, 5, 6].map(suggestion);
    const view = render(
      <MobileSuggestions
        suggestions={{
          ...suggestionGroups([]),
          aiRecommended: candidates,
        }}
        onAddToDay={vi.fn()}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
      />,
    );

    expect(screen.getByText('Overdue task 1')).toBeTruthy();
    expect(screen.getByText('Overdue task 3')).toBeTruthy();
    expect(screen.getByText('Overdue task 5')).toBeTruthy();
    expect(screen.queryByText('Overdue task 6')).toBeNull();

    view.rerender(
      <MobileSuggestions
        suggestions={{
          ...suggestionGroups([]),
          aiRecommended: candidates.slice(1),
        }}
        onAddToDay={vi.fn()}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
      />,
    );

    expect(screen.queryByText('Overdue task 1')).toBeNull();
    expect(screen.getByText('Overdue task 6')).toBeTruthy();
  });

  it('offers Not today for shortlist items', () => {
    const onNotToday = vi.fn();
    render(
      <MobileSuggestions
        suggestions={{
          ...suggestionGroups([]),
          aiRecommended: [suggestion(1)],
        }}
        onAddToDay={vi.fn()}
        onNotToday={onNotToday}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
      />,
    );

    fireEvent.click(screen.getByRole('button', {
      name: 'Hide "Overdue task 1" from today\'s suggestions',
    }));
    expect(onNotToday).toHaveBeenCalledWith('task-1');
  });

  it('shows recently due tasks without an explanatory header', () => {
    render(
      <MobileSuggestions
        suggestions={{
          ...suggestionGroups([]),
          recentlyDue: [suggestion(2)],
        }}
        onAddToDay={vi.fn()}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
        initialExpanded
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Recently Due \(1\)/ }));
    expect(screen.queryByText(/due in the last 3 days/i)).toBeNull();
    expect(screen.getByText('Overdue task 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Due date:/ })).toBeTruthy();
  });

  it('keeps the current page when adding a suggestion changes the task list', () => {
    const onAddToDay = vi.fn();
    const overdue = Array.from({ length: 11 }, (_, index) => suggestion(index + 1));
    const view = render(
      <MobileSuggestions
        suggestions={suggestionGroups(overdue)}
        onAddToDay={onAddToDay}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
        initialExpanded
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Overdue (11)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('2 / 3')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Add "Overdue task 6" to My Day' }));
    expect(onAddToDay).toHaveBeenCalledWith('task-6');

    view.rerender(
      <MobileSuggestions
        suggestions={suggestionGroups(overdue.filter((task) => task.id !== 'task-6'))}
        onAddToDay={onAddToDay}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
        initialExpanded
      />,
    );

    expect(screen.getByText('2 / 2')).toBeTruthy();
    expect(screen.getByText('Overdue task 5')).toBeTruthy();
    expect(screen.queryByText('Overdue task 11')).toBeNull();
  });

  it('shows the most recently overdue tasks first and keeps the sort toggle', () => {
    render(
      <MobileSuggestions
        suggestions={suggestionGroups([suggestion(1), suggestion(3), suggestion(2)])}
        onAddToDay={vi.fn()}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
        initialExpanded
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Overdue (3)' }));
    expect(screen.getByText('Due date: newest first')).toBeTruthy();

    const taskTitles = screen.getAllByText(/Overdue task \d/).map((node) => node.textContent);
    expect(taskTitles).toEqual(['Overdue task 3', 'Overdue task 2', 'Overdue task 1']);

    fireEvent.click(screen.getByRole('button', { name: 'Due date: newest first' }));
    expect(screen.getByText('Due date: oldest first')).toBeTruthy();
  });

  it('shows attention indicators and an icon toolbar with Insights, without a description', () => {
    render(
      <MobileSuggestions
        suggestions={replanningGroups()}
        onAddToDay={vi.fn()}
        onCompleteTask={vi.fn()}
        onSelectTask={vi.fn()}
        completingIds={new Set()}
        initialExpanded
      />,
    );

    const heading = screen.getByRole('button', { name: 'Needs Attention (1)' });
    expect(heading.className).toContain('bg-orange-900/20');
    fireEvent.click(heading);

    expect(screen.getByRole('button', { name: 'Filter and sort by Signals' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filter and sort by Moved' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filter and sort by My Day' })).toBeTruthy();
    expect(screen.getByRole('img', { name: '2 recent planning friction signals' })).toHaveTextContent('2');
    expect(screen.getByRole('img', { name: 'Rescheduled 3 times' })).toHaveTextContent('3');
    expect(screen.getByRole('img', { name: 'On My Day at least 3 times' })).toHaveTextContent('3+');
    expect(screen.queryByText(/Tasks with recent planning friction/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Repeatedly Rescheduled|Carried Forward|May Need Replanning/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'View planning friction insights' })).toHaveAttribute('href', '/insights#planning-friction');
    expect(screen.getByRole('group', { name: 'Needs attention filters' }))
      .toContainElement(screen.getByRole('link', { name: 'View planning friction insights' }));
    expect(screen.queryByText('Planning signals and repeat activity.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add "Overdue task 1" to My Day' })).toBeVisible();
  });
});
