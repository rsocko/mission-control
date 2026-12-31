import { fireEvent, render, screen } from '@testing-library/react';
import { History } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { SuggestionGroup } from '@/components/today/SuggestionGroup';
import type { TaskContextMenuActions } from '@/components/task-list/TaskContextMenu';
import type { SuggestionTask } from '@/components/today/types';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { editableTaskPolicy } from '../fixtures/task-edit-policy';

vi.mock('@/lib/hooks/useIsMobile', () => ({
  useIsMobile: () => false,
}));

const task: SuggestionTask = {
  id: 'task-1',
  title: 'Suggested task',
  status: 'todo',
  priority: 'high',
  dueDate: '2026-08-04',
  connectorType: 'local',
  connectorInstanceId: 'local',
  sourceId: 'source-task-1',
  sourceListName: 'Inbox',
  metadata: null,
  localDisposition: 'active',
  taskSourceModel: 'mc-owned',
  editPolicy: editableTaskPolicy,
};

function renderGroup({
  onSelect = vi.fn<(taskId: string) => void>(),
  onComplete = vi.fn<() => void>(),
  onAdd = vi.fn<(taskId: string) => void>(),
  description,
  learnMoreHref,
  suggestion = task,
  suggestions,
  attentionLegend,
}: {
  onSelect?: (taskId: string) => void;
  onComplete?: () => void;
  onAdd?: (taskId: string) => void;
  description?: string;
  learnMoreHref?: string;
  suggestion?: SuggestionTask;
  suggestions?: SuggestionTask[];
  attentionLegend?: boolean;
} = {}) {
  const actions: TaskContextMenuActions = {
    onComplete,
    onSetPriority: vi.fn(),
    onSetStatus: vi.fn(),
    onAddToMyDay: vi.fn(),
    onDueToday: vi.fn(),
    onDueTomorrow: vi.fn(),
    onPickDate: vi.fn(),
    onDelete: vi.fn(),
  };

  render(
    <TooltipProvider>
      <SuggestionGroup
        title="Overdue"
        icon={<History size={12} />}
        tasks={suggestions ?? [suggestion]}
        color="red"
        onAdd={onAdd}
        onComplete={() => onComplete()}
        onSelect={onSelect}
        completingIds={new Set()}
        getContextMenuActions={() => actions}
        sourceLists={[]}
        listGroups={[]}
        projects={[]}
        description={description}
        learnMoreHref={learnMoreHref}
        attentionLegend={attentionLegend}
      />
    </TooltipProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: /Overdue/ }));
  return { onSelect, onComplete, onAdd };
}

describe('SuggestionGroup task interactions', () => {
  it('filters overlapping reasons, sorts across pages, and can reveal snoozed tasks', () => {
    const suggestions = Array.from({ length: 7 }, (_, index): SuggestionTask => ({
      ...task,
      id: `filter-${index}`,
      title: `Task ${index}`,
      dueDate: `2026-08-${String(7 - index).padStart(2, '0')}`,
      attentionIndicators: {
        planningSignals: index + 1,
        ...(index % 2 === 0 ? {
          rescheduled: 10 - index,
          myDayAppearancesAtLeast: 3,
          myDayAppearances: index + 3,
        } : {}),
      },
      attentionSnooze: index === 6 ? { untilAt: null } : null,
    }));
    renderGroup({ suggestions, attentionLegend: true, description: 'Planning signals' });
    expect(screen.getByText('Task 5')).toBeInTheDocument();
    expect(screen.queryByText('Task 6')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Filter and sort by Moved' }));
    expect(screen.getAllByText(/^Task [024]$/).map(node => node.textContent)).toEqual(['Task 0', 'Task 2', 'Task 4']);
    expect(screen.queryByText('Task 5')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Filter and sort by My Day' }));
    expect(screen.getAllByText(/^Task [024]$/).map(node => node.textContent)).toEqual(['Task 4', 'Task 2', 'Task 0']);
    fireEvent.click(screen.getByRole('button', { name: 'Show snoozed suggestions' }));
    expect(screen.getByText('Task 6')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore "Task 6" to needs attention' })).toBeInTheDocument();
  });

  it('opens task detail selection from a suggested row', () => {
    const { onSelect } = renderGroup();

    fireEvent.click(screen.getByText('Suggested task'));

    expect(onSelect).toHaveBeenCalledWith('task-1');
  });

  it.each([false, true])('reveals the full title on focus (attention: %s)', async (attentionLegend) => {
    const title = 'A very long suggested task title that may be truncated';
    renderGroup({ suggestion: { ...task, title }, attentionLegend });

    fireEvent.focus(screen.getByText(title).closest('button')!);

    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent(title);
    expect(tooltip.closest('[data-side]')).toHaveAttribute('data-side', 'top');
  });

  it('groups the snooze and add actions without reserving extra title space', () => {
    renderGroup({ attentionLegend: true });

    const snooze = screen.getByRole('combobox', { name: 'Snooze "Suggested task"' });
    const add = screen.getByRole('button', { name: 'Add "Suggested task" to My Day' });
    expect(snooze.parentElement?.parentElement).toBe(add.parentElement);
    expect(snooze.parentElement).not.toHaveClass('mr-2');
    expect(screen.getByText('Suggested task').closest('button')).toHaveClass('pr-0');
  });

  it('shows compact, accessible attention indicators on the desktop task row', () => {
    renderGroup({
      suggestion: {
        ...task,
        attentionReasons: ['1 recent planning friction signal', 'Rescheduled 3 times'],
        attentionIndicators: { planningSignals: 1, rescheduled: 3, myDayAppearancesAtLeast: 3 },
      },
    });

    expect(screen.getByRole('img', { name: '1 recent planning friction signal' })).toHaveTextContent('1');
    expect(screen.getByRole('img', { name: 'Rescheduled 3 times' })).toHaveTextContent('3');
    expect(screen.getByRole('img', { name: 'On My Day at least 3 times' })).toHaveTextContent('3+');
    expect(screen.queryByText(/recent planning friction signal ·/)).not.toBeInTheDocument();
  });

  it('uses a single spacing step between the status circle and connector icon', () => {
    renderGroup();

    expect(screen.getByRole('button', { name: /Suggested task due Aug 4/ })).toHaveClass('pl-0', 'pr-2');
  });

  it('marks the task complete from its status circle without opening details', () => {
    const { onComplete, onSelect } = renderGroup();

    fireEvent.click(screen.getByRole('button', { name: 'Mark "Suggested task" complete' }));

    expect(onComplete).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('exposes the standard task context menu', async () => {
    const { onComplete } = renderGroup();
    const row = screen.getByRole('button', { name: /Suggested task due Aug 4/ });

    expect(row).not.toBeNull();
    fireEvent.contextMenu(row!);
    fireEvent.click(await screen.findByText('Mark as completed'));

    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('keeps keyboard Add separate from opening task detail', () => {
    const { onAdd, onSelect } = renderGroup();

    const add = screen.getByRole('button', { name: 'Add "Suggested task" to My Day' });
    expect(add).not.toHaveClass('opacity-0');
    expect(add).not.toHaveClass('group-hover/item:opacity-100');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Add "Suggested task" to My Day' }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Add "Suggested task" to My Day' }));

    expect(onAdd).toHaveBeenCalledWith('task-1');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('places Insights in the icon toolbar without a description paragraph', () => {
    renderGroup({
      description: 'Planning signals and repeat activity.',
      learnMoreHref: '/insights#planning-friction',
      attentionLegend: true,
    });

    expect(screen.queryByText('Planning signals and repeat activity.')).not.toBeInTheDocument();
    const toolbar = screen.getByRole('group', { name: 'Needs attention filters' });
    expect(toolbar).toContainElement(screen.getByRole('link', { name: 'View planning friction insights' }));
    expect(toolbar).toContainElement(screen.getByRole('button', { name: 'Filter and sort by Signals' }));
  });

  it('explains algorithmic groups and links to their report', () => {
    renderGroup({
      description: 'Tasks with recent planning friction signals.',
      learnMoreHref: '/insights#planning-friction',
    });

    expect(screen.getByText('Tasks with recent planning friction signals.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View planning friction insights' })).toHaveAttribute('href', '/insights#planning-friction');
  });
});
