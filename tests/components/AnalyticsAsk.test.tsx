import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const push = vi.fn();
const interpretAnalyticsQueryAction = vi.fn();
const filterAnalyticsKeywordsAction = vi.fn();
const openSquire = vi.fn();
const squireAvailable = vi.fn(() => true);

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}));
vi.mock('@/app/(app)/insights/helper-actions', () => ({
  interpretAnalyticsQueryAction: (text: string) => interpretAnalyticsQueryAction(text),
  filterAnalyticsKeywordsAction: (text: string) => filterAnalyticsKeywordsAction(text),
}));
vi.mock('@/components/squire/squire-bus', () => ({
  openSquire: (payload: unknown) => openSquire(payload),
  squireAvailable: () => squireAvailable(),
}));

import AnalyticsAsk from '@/components/analytics/AnalyticsAsk';

describe('AnalyticsAsk compact bar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    interpretAnalyticsQueryAction.mockResolvedValue({
      href: '/reports?urgency=HIGH&window=30',
      filters: { urgency: 'HIGH', window: '30' },
      source: 'ai',
    });
    filterAnalyticsKeywordsAction.mockResolvedValue({
      href: '/reports?service=svc1&window=30',
      filters: { service: 'svc1', window: '30' },
      source: 'keywords',
    });
  });

  it('runs zero-token keyword filtering when helpers are off and shows admin setup hint', async () => {
    render(<AnalyticsAsk helpersOn={false} canManageAi squireEnabled={false} />);

    expect(screen.getByText('0-token filter')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Enable AI/i })).toHaveAttribute(
      'href',
      '/settings/intelligence'
    );

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'checkout last 30 days' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    });

    expect(filterAnalyticsKeywordsAction).toHaveBeenCalledWith('checkout last 30 days');
    expect(interpretAnalyticsQueryAction).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith('/reports?service=svc1&window=30');
  });

  it('hands unmatched questions to Squire when enabled', async () => {
    interpretAnalyticsQueryAction.mockResolvedValueOnce({
      href: '/reports',
      filters: {},
      source: 'keywords',
    });

    render(
      <AnalyticsAsk
        helpersOn
        squireEnabled
        assistantName="Squire"
        rightActions={<button type="button">Weekly brief</button>}
      />
    );

    expect(screen.getByRole('button', { name: 'Weekly brief' })).toBeInTheDocument();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'why did mttr spike yesterday' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    });

    expect(screen.getByText(/No matching filter found/i)).toBeInTheDocument();
    const askButtons = screen.getAllByRole('button', { name: /Ask Squire/i });
    fireEvent.click(askButtons[askButtons.length - 1]!);
    expect(openSquire).toHaveBeenCalledWith('why did mttr spike yesterday');
  });
});
