import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TriageSourceIcon } from '@/components/triage/TriageSourceIcon';
import { OWL_COMPACT_ICON_PATH, OWL_ICON_PATH } from '@/lib/constants/colors';

describe('TriageSourceIcon', () => {
  it('labels informative brand images and hides decorative brand images', () => {
    const { container, rerender } = render(<TriageSourceIcon source="github" />);

    expect(screen.getByRole('img', { name: 'GitHub' })).toBeInTheDocument();

    rerender(<TriageSourceIcon source="github" decorative />);

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(container.querySelector('img')).toHaveAttribute('alt', '');
  });

  it('uses the compact OWL mark below 24px and the full mark from 24px upward', () => {
    const { container, rerender } = render(
      <TriageSourceIcon source="document-intelligence" size={10} />,
    );

    expect(container.querySelector('img')).toHaveAttribute('src', OWL_COMPACT_ICON_PATH);

    rerender(<TriageSourceIcon source="document-intelligence" size={24} />);

    expect(container.querySelector('img')).toHaveAttribute('src', OWL_ICON_PATH);
  });

  it('labels informative fallback icons and hides decorative fallback icons', () => {
    const { container, rerender } = render(<TriageSourceIcon source="ios_share" />);

    expect(screen.getByRole('img', { name: 'iOS Share' })).toBeInTheDocument();

    rerender(<TriageSourceIcon source="ios_share" decorative />);

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
