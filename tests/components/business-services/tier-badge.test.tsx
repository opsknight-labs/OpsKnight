import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import TierBadge from '@/components/business-service/TierBadge';

describe('TierBadge', () => {
  it('renders readable tier labels with rank-hint tooltips and signal bars', () => {
    const { container, rerender } = render(<TierBadge tier="TIER_0" size="xs" />);
    const t0 = screen.getByText('Tier 0');
    expect(t0).toHaveAttribute('title', 'Tier 0 · Mission critical');
    expect(t0).toHaveClass('sg-tier-badge', 'bg-foreground/[0.08]', 'text-foreground');
    expect(t0).not.toHaveClass('bg-foreground', 'text-background');

    const rects0 = container.querySelectorAll('svg rect');
    expect(rects0).toHaveLength(3);
    expect([...rects0].map(r => r.getAttribute('opacity'))).toEqual(['1', '1', '1']);

    rerender(<TierBadge tier="TIER_1" size="xs" />);
    const t1 = screen.getByText('Tier 1');
    expect(t1).toHaveAttribute('title', 'Tier 1 · Business critical');
    expect([...container.querySelectorAll('svg rect')].map(r => r.getAttribute('opacity'))).toEqual(
      ['1', '1', '0.25']
    );

    rerender(<TierBadge tier="TIER_2" size="xs" />);
    expect([...container.querySelectorAll('svg rect')].map(r => r.getAttribute('opacity'))).toEqual(
      ['1', '0.25', '0.25']
    );

    rerender(<TierBadge tier="TIER_3" size="xs" />);
    expect([...container.querySelectorAll('svg rect')].map(r => r.getAttribute('opacity'))).toEqual(
      ['0.25', '0.25', '0.25']
    );
  });

  it('renders full tier hint inline when showHint is enabled', () => {
    render(<TierBadge tier="TIER_0" size="sm" showHint />);
    const badge = screen.getByText('Tier 0 · Mission critical');
    expect(badge).toBeInTheDocument();
    expect(badge).not.toHaveAttribute('title');
  });
});
