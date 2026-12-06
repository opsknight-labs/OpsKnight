import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import SLAIndicator from '@/components/incident/SLAIndicator';
import SLABreachWarningBadge from '@/components/incident/SLABreachWarningBadge';
import IncidentSLABadges from '@/components/incident/detail/IncidentSLABadges';
import { projectIncidentSlaState } from '@/lib/incident-sla/state';

const base = {
  status: 'OPEN' as const,
  createdAt: new Date('2025-01-01T00:00:00.000Z'),
  acknowledgedAt: null,
  resolvedAt: null,
  slaAckTargetMs: 15 * 60_000,
  slaResolveTargetMs: 120 * 60_000,
  slaTargetSource: 'SERVICE_DEFAULT',
  slaTargetCapturedAt: new Date('2025-01-01T00:00:00.000Z'),
  slaPausedMs: 0,
  slaPauseStartedAt: null,
  slaAckElapsedMs: null,
  slaResolveElapsedMs: null,
};

describe('SLAIndicator & IncidentSLABadges', () => {
  it('renders compact SLA chips correctly when breached', () => {
    const state = projectIncidentSlaState(base, { now: new Date('2025-01-01T05:00:00.000Z') });
    render(<IncidentSLABadges sla={state} />);
    expect(screen.getByText('SLA')).toBeDefined();
    expect(screen.getByText('Ack')).toBeDefined();
    expect(screen.getByText('Resolve')).toBeDefined();
    expect(screen.getAllByText(/^· .+ overdue$/).length).toBe(2);
  });

  it('says how much time is left while a phase is still running', () => {
    const state = projectIncidentSlaState(base, { now: new Date('2025-01-01T00:01:00.000Z') });
    render(<IncidentSLABadges sla={state} />);
    expect(screen.getAllByText(/^· .+ left$/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/overdue/)).toBeNull();
  });

  it('does not call an incident resolved before acknowledgement "overdue"', () => {
    const state = projectIncidentSlaState(
      {
        ...base,
        status: 'RESOLVED' as const,
        resolvedAt: new Date('2025-01-01T00:09:00.000Z'),
      },
      { now: new Date('2025-01-01T01:00:00.000Z') }
    );
    const { unmount } = render(<IncidentSLABadges sla={state} />);
    expect(screen.getByText('· Resolved without acknowledgement')).toBeDefined();
    expect(screen.queryByText(/overdue/)).toBeNull();
    unmount();
    render(<IncidentSLABadges sla={state} compact />);
    expect(screen.getByText('· Not acked')).toBeDefined();
  });

  it('says a resolved incident missed its targets instead of calling them overdue', () => {
    const state = projectIncidentSlaState(
      {
        ...base,
        status: 'RESOLVED' as const,
        acknowledgedAt: new Date('2025-01-01T00:30:00.000Z'),
        resolvedAt: new Date('2025-01-01T03:00:00.000Z'),
      },
      { now: new Date('2025-01-02T00:00:00.000Z') }
    );
    render(<IncidentSLABadges sla={state} />);
    expect(screen.queryByText(/overdue/)).toBeNull();
    expect(screen.getAllByText(/^· Missed by /).length).toBe(2);
  });

  it('renders detailed card grid view when showDetails is true', () => {
    const state = projectIncidentSlaState(base, { now: new Date('2025-01-01T00:05:00.000Z') });
    render(<SLAIndicator sla={state} showDetails />);
    expect(screen.getByText('Acknowledgement SLA')).toBeDefined();
    expect(screen.getByText('Resolution SLA')).toBeDefined();
    expect(screen.getAllByRole('progressbar').length).toBe(2);
  });

  it('renders graceful fallback when sla is null', () => {
    render(<IncidentSLABadges sla={null} />);
    expect(screen.getByText('Evaluating SLA…')).toBeDefined();
  });

  it('shows only the primary breached phase in compact list mode while preserving both in full mode', () => {
    const state = projectIncidentSlaState(base, { now: new Date('2025-01-01T05:00:00.000Z') });
    const { rerender } = render(<SLABreachWarningBadge state={state} compact />);
    expect(screen.getByText('ACK breached')).toBeDefined();
    expect(screen.queryByText('RESOLVE breached')).toBeNull();

    rerender(<SLABreachWarningBadge state={state} />);
    expect(screen.getByText('ACK breached')).toBeDefined();
    expect(screen.getByText('RESOLVE breached')).toBeDefined();
  });
});
