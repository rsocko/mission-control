import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReminderPicker } from '@/components/ui/ReminderPicker';

describe('ReminderPicker', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets the user select today and a time before saving', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2099, 7, 21, 10, 0));
    const onChange = vi.fn(() => true);
    render(<ReminderPicker value={null} onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    fireEvent.click(screen.getByRole('button', { name: /Pick a date & time/i }));
    fireEvent.click(screen.getByRole('button', { name: /August 21/ }));
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Reminder time'), { target: { value: '14:30' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set reminder' }));
    expect(onChange).toHaveBeenCalledWith({
      reminderAt: new Date(2099, 7, 21, 14, 30).toISOString(),
    });
  });

  it('rejects a past or empty time without silently changing it', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2099, 7, 21, 10, 0));
    const onChange = vi.fn(() => true);
    render(<ReminderPicker value={null} onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    fireEvent.click(screen.getByRole('button', { name: /Pick a date & time/i }));
    fireEvent.click(screen.getByRole('button', { name: /August 21/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set reminder' }));
    expect(screen.getByRole('alert')).toHaveTextContent('in the future');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Reminder time'), { target: { value: '' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set reminder' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a time');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('opens the custom editor with the existing reminder date and time', () => {
    const reminder = new Date(2099, 7, 21, 14, 30);
    render(<ReminderPicker value={reminder.toISOString()} onChange={() => true} />);

    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    fireEvent.click(screen.getByRole('button', { name: /Pick a date & time/i }));
    expect(screen.getByLabelText('Reminder time')).toHaveValue('14:30');
    expect(screen.getByRole('button', { name: /August 21/ }).closest('td')).toHaveAttribute('data-selected', 'true');
  });

  it('keeps the custom editor open and shows a save failure', async () => {
    const reminder = new Date(2099, 7, 21, 14, 30);
    render(<ReminderPicker value={reminder.toISOString()} onChange={() => false} />);

    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    fireEvent.click(screen.getByRole('button', { name: /Pick a date & time/i }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set reminder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(screen.getByLabelText('Reminder time')).toHaveValue('14:30');
  });

  it('defaults date-only tasks to 9:00 AM and allows relative selection', () => {
    const onChange = vi.fn(() => true);
    render(
      <ReminderPicker
        value={null}
        dueDate="2099-08-21"
        dueTime={null}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));

    const relativeOption = screen.getByRole('button', { name: /1 hour before/i });
    expect(relativeOption).toBeEnabled();
    fireEvent.click(relativeOption);
    expect(screen.getByLabelText('Task due time for relative reminder')).toHaveValue('09:00');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set reminder' }));

    expect(onChange).toHaveBeenCalledWith({
      reminderRelative: '1_hour_before',
      reminderDueTime: '09:00',
    });
  });

  it('lets the user choose a relative reminder and confirm its time', () => {
    const onChange = vi.fn(() => true);
    render(
      <ReminderPicker value={null} dueDate="2099-08-21" timezone="America/New_York" onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    expect(screen.queryByLabelText('Task due time for relative reminder')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /1 hour before/i }));
    const preview = screen.getByText(/^Reminder:/).textContent;
    fireEvent.change(screen.getByLabelText('Task due time for relative reminder'), { target: { value: '11:00' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/^Reminder:/).textContent).not.toBe(preview);

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set reminder' }));
    expect(onChange).toHaveBeenCalledWith({
      reminderRelative: '1_hour_before',
      reminderDueTime: '11:00',
    });
  });

  it('allows editing a past relative reminder but rejects saving it', () => {
    const onChange = vi.fn(() => true);
    render(
      <ReminderPicker
        value={null}
        dueDate="2020-08-21"
        dueTime="09:00"
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));

    fireEvent.click(screen.getByRole('button', { name: /1 hour before/i }));
    expect(screen.getByText(/\(past\)/)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set reminder' }));
    expect(screen.getByRole('alert')).toHaveTextContent('in the past');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('explains when the due time does not exist in the configured time zone', () => {
    render(
      <ReminderPicker
        value={null}
        dueDate="2024-03-10"
        dueTime="02:30"
        timezone="America/New_York"
        onChange={() => true}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    fireEvent.click(screen.getByRole('button', { name: /1 hour before/i }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set reminder' }));
    expect(screen.getByRole('alert')).toHaveTextContent('does not exist in the configured timezone');
  });

  it('enables repeat-until-done with a five minute default', () => {
    const onChange = vi.fn(() => true);
    render(
      <ReminderPicker
        value="2099-08-21T15:00:00.000Z"
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Repeat until done' }));

    expect(onChange).toHaveBeenCalledWith({
      reminderNagInterval: 5,
      reminderNagStopAt: null,
    });
  });

  it('summarizes and edits an active persistent reminder', () => {
    const onChange = vi.fn(() => true);
    render(
      <ReminderPicker
        value="2099-08-21T15:00:00.000Z"
        nagInterval={5}
        onChange={onChange}
      />,
    );

    expect(screen.getByRole('button', { name: 'Set reminder' })).toHaveTextContent('every 5m');
    fireEvent.click(screen.getByRole('button', { name: 'Set reminder' }));
    fireEvent.click(screen.getByRole('button', { name: '15 min' }));

    expect(onChange).toHaveBeenCalledWith({ reminderNagInterval: 15 });
  });
});
