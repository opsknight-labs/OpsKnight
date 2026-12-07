import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PolicyHealthBanner from '@/components/policies/PolicyHealthBanner';

const explain = vi.fn(async () => ({ detail: 'Policy checked.', phrasing: null }));

describe('PolicyHealthBanner', () => {
  it('flags SLA exceedance and single-person backup gaps compactly and expands details on click', () => {
    render(
      <PolicyHealthBanner
        policyId="pol1"
        policyName="Checkout Critical"
        repeatCount={0}
        steps={[{ id: 's1', delayMinutes: 20, targetType: 'USER', targetUserId: 'u1' }]}
        services={[{ id: 'svc1', name: 'Checkout API', targetAckMinutes: 15 }]}
        totalDurationMinutes={20}
        helpersOn={false}
        squireEnabled={false}
        assistantName="Squire"
        canManageAi
        explainAction={explain}
      />
    );

    expect(screen.getByText('Single-person escalation with no backup')).toBeInTheDocument();
    expect(
      screen.getByText('Cycle time (~20m) exceeds Checkout API ack target (15m)')
    ).toBeInTheDocument();
    expect(screen.getByText('Built-in policy summary')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Enable AI helpers/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /\+1 more/i }));
    expect(screen.getByText('Policy stops after 1 pass without repeating')).toBeInTheDocument();
  });

  it('shows ready state and embeds AI controls when enabled', () => {
    render(
      <PolicyHealthBanner
        policyId="pol1"
        policyName="Checkout Critical"
        repeatCount={1}
        steps={[
          { id: 's1', delayMinutes: 5, targetType: 'SCHEDULE', targetScheduleId: 'sc1' },
          { id: 's2', delayMinutes: 5, targetType: 'TEAM', targetTeamId: 't1' },
        ]}
        services={[{ id: 'svc1', name: 'Checkout API', targetAckMinutes: 15 }]}
        totalDurationMinutes={10}
        helpersOn
        squireEnabled
        assistantName="Squire"
        canManageAi={false}
        explainAction={explain}
      />
    );

    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review this policy' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask Squire about Checkout Critical' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Enable AI helpers/i })).toBeNull();
  });
});
