import { createRef } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TaskPlanningSection } from '@/components/task-detail/TaskPlanningSection';

vi.mock('@/components/ui/RecurrencePicker', () => ({
  default: ({ value, onChange, disabled }: {
    value: string;
    onChange: (value: string) => void;
    disabled: boolean;
  }) => (
    <select aria-label="Recurrence" value={value} disabled={disabled}
      onChange={(event) => onChange(event.target.value)}>
      <option value="daily">Daily</option>
      <option value="weekly">Weekly</option>
      <option value="none">None</option>
    </select>
  ),
}));
vi.mock('@/components/ui/ReminderPicker', () => ({ ReminderPicker: () => null }));

function renderPlanning(sourceRecurrenceWrite: { available: boolean; pending: boolean }) {
  const onSourceRecurrenceWrite = vi.fn().mockResolvedValue(null);
  render(
    <TaskPlanningSection
      mode="panel"
      sectionRef={createRef()}
      headingRef={createRef()}
      highlighted={false}
      reminderAt={null}
      reminderRelative={null}
      reminderDueTime={null}
      reminderNagInterval={null}
      reminderNagStopAt={null}
      reminderTimezone="UTC"
      dueDate="2026-03-02"
      reminderSaving={false}
      canEditReminder
      onReminderChange={vi.fn()}
      supportsRecurrence
      currentRecurrence="daily"
      recurrenceMode="schedule"
      completionModeAvailable={false}
      canEditRecurrence={false}
      recurrenceOptions={{ skipDates: [], catchUp: 'latest' }}
      recurrenceOptionsSaving={false}
      onRecurrenceChange={vi.fn()}
      onRecurrenceModeChange={vi.fn()}
      onRecurrenceOptionsChange={vi.fn()}
      sourceRecurrenceWrite={sourceRecurrenceWrite}
      sourceRecurrenceSaving={false}
      onSourceRecurrenceWrite={onSourceRecurrenceWrite}
      skipToCurrentDate={null}
      skippingToCurrent={false}
      canEditDueDate
      onSkipToCurrent={vi.fn()}
    />,
  );
  return onSourceRecurrenceWrite;
}

describe('Source recurrence controls', () => {
  it('requires explicit removal confirmation before writing', async () => {
    const write = renderPlanning({ available: true, pending: false });
    fireEvent.click(screen.getByRole('button', { name: 'Edit in Microsoft To Do' }));
    fireEvent.change(screen.getAllByLabelText('Recurrence')[1], { target: { value: 'none' } });
    const save = screen.getByRole('button', { name: 'Save to Microsoft To Do' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Remove this recurring rule/ }));
    fireEvent.click(save);
    await waitFor(() => expect(write).toHaveBeenCalledWith('write', null));
  });

  it('offers outcome checking instead of another write for a pending operation', async () => {
    const write = renderPlanning({ available: false, pending: true });
    expect(screen.queryByRole('button', { name: 'Edit in Microsoft To Do' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check source outcome' }));
    await waitFor(() => expect(write).toHaveBeenCalledWith('reconcile', 'daily'));
  });
});
