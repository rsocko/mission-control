import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SuggestedForToday } from '@/components/today/SuggestedForToday';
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

describe('SuggestedForToday task interactions', () => {
  it('reveals the full task title on focus', async () => {
    const title = 'A very long suggested task title that may be truncated';
    render(
      <TooltipProvider>
        <SuggestedForToday
          tasks={[{ ...task, title }]}
          onAdd={vi.fn()}
          onComplete={vi.fn()}
          onSelect={vi.fn()}
          completingIds={new Set()}
        />
      </TooltipProvider>,
    );

    fireEvent.focus(screen.getByText(title).closest('button')!);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent(title);
    expect(tooltip.closest('[data-side]')).toHaveAttribute('data-side', 'top');
  });

  it('shows five suggestions, explains their signals, and expands the list', () => {
    const tasks = Array.from({ length: 7 }, (_, index) => ({
      ...task,
      id: `suggestion-${index}`,
      title: `Suggestion ${index}`,
      priority: index === 0 ? 'critical' : 'high',
      planningHorizon: index === 0 ? 'next' as const : null,
      dueDate: '2000-01-01',
    }));
    render(
      <TooltipProvider>
        <SuggestedForToday
          tasks={tasks}
          onAdd={vi.fn()}
          onComplete={vi.fn()}
          onSelect={vi.fn()}
          completingIds={new Set()}
        />
      </TooltipProvider>,
    );

    expect(screen.queryByText(/Critical priority · \d+ days overdue · Planned for Next/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Why "Suggestion 0" is suggested' }));
    expect(screen.getByText(/Critical priority · \d+ days overdue · Planned for Next/)).toBeTruthy();
    expect(screen.getByText('Suggestion 4')).toBeTruthy();
    expect(screen.queryByText('Suggestion 5')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('Suggestion 6')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(screen.queryByText('Suggestion 5')).toBeNull();
  });

  it('reveals suggestion reasons without selecting or changing the task', () => {
    const onSelect = vi.fn();
    const onAdd = vi.fn();
    const onNotToday = vi.fn();
    render(
      <TooltipProvider>
        <SuggestedForToday
          tasks={[{ ...task, status: 'blocked' }]}
          onAdd={onAdd}
          onNotToday={onNotToday}
          onComplete={vi.fn()}
          onSelect={onSelect}
          completingIds={new Set()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByRole('button', { name: /Suggested task\s*, Blocked/ })).toBeTruthy();
    const help = screen.getByRole('button', { name: 'Why "Suggested task" is suggested' });
    expect(help.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(help);
    expect(help.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/High priority/)).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
    expect(onNotToday).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(help.getAttribute('aria-expanded')).toBe('false');
  });

  it('reveals the reason when the help control receives keyboard focus', async () => {
    render(
      <TooltipProvider>
        <SuggestedForToday
          tasks={[task]}
          onAdd={vi.fn()}
          onComplete={vi.fn()}
          onSelect={vi.fn()}
          completingIds={new Set()}
        />
      </TooltipProvider>,
    );

    fireEvent.focus(screen.getByRole('button', { name: 'Why "Suggested task" is suggested' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('High priority');
  });

  it('marks the task complete without opening details', () => {
    const onComplete = vi.fn();
    const onSelect = vi.fn();

    render(
      <TooltipProvider>
        <SuggestedForToday
          tasks={[task]}
          onAdd={vi.fn()}
          onNotToday={vi.fn()}
          onComplete={onComplete}
          onSelect={onSelect}
          completingIds={new Set()}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Mark "Suggested task" complete' }));

    expect(onComplete).toHaveBeenCalledWith(task);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('exposes the standard task context menu', async () => {
    const onComplete = vi.fn();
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
        <SuggestedForToday
          tasks={[task]}
          onAdd={vi.fn()}
          onNotToday={vi.fn()}
          onComplete={vi.fn()}
          onSelect={vi.fn()}
          completingIds={new Set()}
          getContextMenuActions={() => actions}
        />
      </TooltipProvider>,
    );

    fireEvent.contextMenu(screen.getByText('Suggested task').closest('button')!);
    fireEvent.click(await screen.findByText('Mark as completed'));

    expect(onComplete).toHaveBeenCalledOnce();
  });
});
