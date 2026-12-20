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
}: {
  onSelect?: (taskId: string) => void;
  onComplete?: () => void;
  onAdd?: (taskId: string) => void;
  description?: string;
  learnMoreHref?: string;
  suggestion?: SuggestionTask;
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
        tasks={[suggestion]}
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
      />
    </TooltipProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: /Overdue/ }));
  return { onSelect, onComplete, onAdd };
}

describe('SuggestionGroup task interactions', () => {
  it('opens task detail selection from a suggested row', () => {
    const { onSelect } = renderGroup();

    fireEvent.click(screen.getByText('Suggested task'));

    expect(onSelect).toHaveBeenCalledWith('task-1');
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

    fireEvent.keyDown(screen.getByRole('button', { name: 'Add "Suggested task" to My Day' }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Add "Suggested task" to My Day' }));

    expect(onAdd).toHaveBeenCalledWith('task-1');
    expect(onSelect).not.toHaveBeenCalled();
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
