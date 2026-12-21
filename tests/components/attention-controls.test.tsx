import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttentionControls, AttentionSnoozeControl, selectAttentionTasks } from '@/components/today/AttentionControls';
import type { SuggestionTask } from '@/components/today/types';
import { toast } from '@/lib/toast';
import { editableTaskPolicy } from '../fixtures/task-edit-policy';

vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/tasks/task-refresh-events', () => ({ requestTaskRefresh: vi.fn() }));

const task: SuggestionTask = {
  id: 'task-1',
  title: 'Plan',
  status: 'todo',
  priority: 'medium',
  dueDate: null,
  connectorType: 'local',
  connectorInstanceId: 'local',
  sourceListName: 'Inbox',
  localDisposition: 'active',
  taskSourceModel: 'mc-owned',
  editPolicy: editableTaskPolicy,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('attention triage', () => {
  it('shows only icons and toggles each filter off to restore all suggestions', () => {
    const onFilterChange = vi.fn();
    const onSortChange = vi.fn();
    const view = render(<AttentionControls tasks={[task]} filter="all"
      onFilterChange={onFilterChange} onSortChange={onSortChange} />);
    expect(screen.getByRole('group', { name: 'Needs attention filters' }).textContent).toBe('');
    expect(screen.getAllByRole('button')).toHaveLength(4);
    for (const [label, filter] of [['Signals', 'signals'], ['Moved', 'moved'], ['My Day', 'myDay']] as const) {
      view.rerender(<AttentionControls tasks={[task]} filter="all"
        onFilterChange={onFilterChange} onSortChange={onSortChange} />);
      const button = screen.getByRole('button', { name: `Filter and sort by ${label}` });
      expect(button.textContent).toBe('');
      expect(button.querySelector('svg')).not.toBeNull();
      fireEvent.click(button);
      expect(onFilterChange).toHaveBeenLastCalledWith(filter);
      expect(onSortChange).toHaveBeenLastCalledWith(filter);
      view.rerender(<AttentionControls tasks={[task]} filter={filter}
        onFilterChange={onFilterChange} onSortChange={onSortChange} />);
      expect(button).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(button);
      expect(onFilterChange).toHaveBeenLastCalledWith('all');
      expect(onSortChange).toHaveBeenLastCalledWith('signals');
    }
    view.rerender(<AttentionControls tasks={[task]} filter="snoozed"
      onFilterChange={onFilterChange} onSortChange={onSortChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show snoozed suggestions' }));
    expect(onFilterChange).toHaveBeenLastCalledWith('all');
    expect(onSortChange).toHaveBeenLastCalledWith('signals');
  });

  it('sorts the entire result set and allows overlapping reasons', () => {
    const tasks = Array.from({ length: 205 }, (_, i): SuggestionTask => ({
      ...task,
      id: `${i}`,
      title: `Task ${i}`,
      dueDate: i === 204 ? '2026-01-01' : null,
      attentionIndicators: {
        planningSignals: i + 1,
        rescheduled: 205 - i,
        myDayAppearancesAtLeast: 3,
        myDayAppearances: i + 3,
      },
    }));
    expect(selectAttentionTasks(tasks, 'signals', 'signals')).toHaveLength(205);
    expect(selectAttentionTasks(tasks, 'moved', 'signals')[0].id).toBe('204');
    expect(selectAttentionTasks(tasks, 'myDay', 'myDay')[0].id).toBe('204');
    expect(selectAttentionTasks(tasks, 'all', 'due')[0].id).toBe('204');
    expect(selectAttentionTasks(tasks, 'all', 'due').at(-1)?.dueDate).toBeNull();
  });

  it('snoozes until a signal and restores a snoozed task', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    const view = render(<AttentionSnoozeControl task={task} />);
    expect(screen.getByRole('combobox', { name: 'Snooze "Plan"' })).toBeInTheDocument();
    expect(screen.queryByText('Snooze')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: 'Snooze "Plan"' }));
    fireEvent.click(screen.getByRole('option', { name: 'Until new signal' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/my-day/suggestions/attention-snooze',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ taskId: task.id, untilAt: null }) }),
    ));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Suggestion snoozed'));
    view.rerender(<AttentionSnoozeControl task={{ ...task, attentionSnooze: { untilAt: null } }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Restore "Plan" to needs attention' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/my-day/suggestions/attention-snooze?taskId=task-1', { method: 'DELETE' },
    ));
  });

  it('validates custom dates and surfaces failed snooze requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetchMock);
    render(<AttentionSnoozeControl task={task} />);
    fireEvent.click(screen.getByRole('combobox', { name: 'Snooze "Plan"' }));
    fireEvent.click(screen.getByRole('option', { name: 'Choose time' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save snooze' }));
    expect(toast.error).toHaveBeenCalledWith('Choose a future date and time.');
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Snooze "Plan" until'), { target: { value: '2099-01-01T12:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save snooze' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not update the suggestion. Please try again.'));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).untilAt).toBe(new Date('2099-01-01T12:00').toISOString());
  });
});
