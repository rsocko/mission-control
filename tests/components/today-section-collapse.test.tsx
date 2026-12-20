import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTodaySectionCollapsed } from '@/components/today/useTodaySectionCollapsed';

function Sections() {
  const focus = useTodaySectionCollapsed('focus');
  const progress = useTodaySectionCollapsed('in-progress');
  const routines = useTodaySectionCollapsed('routines');
  return (
    <>
      <button onClick={() => focus.setCollapsed(!focus.collapsed)}>Focus: {String(focus.collapsed)}</button>
      <button onClick={() => progress.setCollapsed(!progress.collapsed)}>Progress: {String(progress.collapsed)}</button>
      <button onClick={() => routines.setCollapsed(!routines.collapsed)}>Routines: {String(routines.collapsed)}</button>
    </>
  );
}

describe('Today section preferences', () => {
  beforeEach(() => window.localStorage.clear());

  it('persists independent choices and restores expanded choices', () => {
    const { unmount } = render(<Sections />);
    fireEvent.click(screen.getByText('Focus: false'));
    fireEvent.click(screen.getByText('Routines: false'));
    fireEvent.click(screen.getByText('Progress: false'));
    fireEvent.click(screen.getByText('Progress: true'));
    unmount();

    render(<Sections />);
    expect(screen.getByText('Focus: true')).toBeInTheDocument();
    expect(screen.getByText('Progress: false')).toBeInTheDocument();
    expect(screen.getByText('Routines: true')).toBeInTheDocument();
  });

  it('keeps toggles usable when saving to storage fails', () => {
    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('Storage full');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<Sections />);
    fireEvent.click(screen.getByText('Focus: false'));
    expect(screen.getByText('Focus: true')).toBeInTheDocument();
    expect(warn).toHaveBeenCalled();
    setItem.mockRestore();
    fireEvent.click(screen.getByText('Focus: true'));
    expect(screen.getByText('Focus: false')).toBeInTheDocument();
    warn.mockRestore();
  });
});
