import { fireEvent, render, screen } from '@testing-library/react';
import { MyDayTaskGroup } from '@/components/today/MyDayTaskGroup';

describe('MyDayTaskGroup', () => {
  it('starts expanded and lets the user collapse and expand the group', () => {
    render(
      <MyDayTaskGroup label="High" count={2}>
        <div>Review connector retries</div>
      </MyDayTaskGroup>,
    );

    expect(screen.getByText('(2)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse High' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Review connector retries')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse High' }));

    expect(screen.getByRole('button', { name: 'Expand High' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Review connector retries')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand High' }));

    expect(screen.getByRole('button', { name: 'Collapse High' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Review connector retries')).toBeInTheDocument();
  });
});
