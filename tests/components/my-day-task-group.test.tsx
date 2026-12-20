import { fireEvent, render, screen } from '@testing-library/react';
import { MyDayTaskGroup } from '@/components/today/MyDayTaskGroup';

describe('MyDayTaskGroup', () => {
  it('starts expanded and lets the user collapse and expand the group', () => {
    render(
      <MyDayTaskGroup label="Buy for Beach/Cape" count={2}>
        <div>Review connector retries</div>
      </MyDayTaskGroup>,
    );

    expect(screen.getByText('(2)')).toBeInTheDocument();
    expect(screen.getByText('Buy for Beach/Cape')).toHaveClass('font-semibold', 'text-[var(--text-primary)]');
    expect(screen.getByText('Buy for Beach/Cape')).not.toHaveClass('uppercase');
    expect(screen.getByRole('button', { name: 'Collapse Buy for Beach/Cape' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Review connector retries')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse Buy for Beach/Cape' }));

    expect(screen.getByRole('button', { name: 'Expand Buy for Beach/Cape' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Review connector retries')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand Buy for Beach/Cape' }));

    expect(screen.getByRole('button', { name: 'Collapse Buy for Beach/Cape' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Review connector retries')).toBeInTheDocument();
  });
});
