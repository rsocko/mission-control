import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ContextChips, type CaptureContext } from '@/components/capture/ContextChips';

describe('ContextChips', () => {
  it('offers My Day and priority controls without the energy field', () => {
    const value: CaptureContext = {
      priority: 'none',
      addToMyDay: false,
      needsTriage: true,
    };

    render(<ContextChips value={value} onChange={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Add to My Day' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('combobox', { name: 'Task priority' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /energy/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Project' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Task attributes' })).toHaveClass('grid-cols-2');
  });

  it('toggles My Day in the capture attributes', () => {
    const value: CaptureContext = {
      priority: 'high',
      addToMyDay: false,
      needsTriage: true,
    };
    const onChange = vi.fn();

    render(<ContextChips value={value} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add to My Day' }));

    expect(onChange).toHaveBeenCalledWith({ ...value, addToMyDay: true });
  });

  it('changes priority from the mobile attribute selector', async () => {
    const value: CaptureContext = {
      priority: 'none',
      addToMyDay: false,
      needsTriage: true,
    };
    const onChange = vi.fn();

    render(<ContextChips value={value} onChange={onChange} />);
    fireEvent.pointerDown(screen.getByRole('combobox', { name: 'Task priority' }), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('option', { name: 'P1 · High' }));

    expect(onChange).toHaveBeenCalledWith({ ...value, priority: 'high' });
  });
});
