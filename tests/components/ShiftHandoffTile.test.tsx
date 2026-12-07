import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import ShiftHandoffTile from '@/components/dashboard/live/ShiftHandoffTile';
import type { SquireCatchUp } from '@/lib/intelligence/squire/catch-up';

function makeCatchUp(overrides: Partial<SquireCatchUp> = {}): SquireCatchUp {
  return {
    since: new Date(Date.now() - 3_600_000).toISOString(),
    until: new Date().toISOString(),
    basis: 'default',
    capped: false,
    counts: { opened: 4, resolved: 2, active: 9 },
    stillOpenHighUrgency: [],
    assignedToMe: Array.from({ length: 5 }, (_, i) => ({
      id: `inc-${i}`,
      title: `Incident ${i}`,
      status: 'OPEN',
      urgency: 'HIGH',
      serviceName: 'API',
      assignedToMe: true,
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    })),
    opened: [],
    resolved: [],
    pagedMe: [],
    notesMentioningMe: [],
    onCallNow: { scheduleId: 'sc1', scheduleName: 'Primary', until: new Date().toISOString() },
    nextShift: null,
    lastShift: null,
    noTeams: false,
    truncated: true,
    ...overrides,
  };
}

describe('ShiftHandoffTile', () => {
  it('renders exact assignedToMeCount when greater than the preview list size', () => {
    render(
      <ShiftHandoffTile
        catchUp={makeCatchUp({ assignedToMeCount: 12 })}
        squireEnabled={false}
        assistantName="Squire"
      />
    );
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('displays bounded 5+ fallback when assignedToMeCount is absent on a truncated catch-up', () => {
    render(
      <ShiftHandoffTile
        catchUp={makeCatchUp({ assignedToMeCount: undefined, truncated: true })}
        squireEnabled={false}
        assistantName="Squire"
      />
    );
    expect(screen.getByText('5+')).toBeInTheDocument();
  });
});
