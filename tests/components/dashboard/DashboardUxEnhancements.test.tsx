import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { formatActivityMessage } from '@/components/dashboard/DashboardHistorySection';
import CompactTeamLoad from '@/components/dashboard/compact/CompactTeamLoad';
import LiveCommandStrip from '@/components/dashboard/live/LiveCommandStrip';
import { DEFAULT_LIVE_QUERY, type LiveSnapshot } from '@/lib/dashboard/live-incidents-shared';

const liveState = vi.hoisted(() => ({
  snapshot: null as Partial<LiveSnapshot> | null,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/components/dashboard/live/LiveDashboardProvider', () => ({
  useLiveDashboard: () => ({
    snapshot: liveState.snapshot,
    query: DEFAULT_LIVE_QUERY,
    setQuery: vi.fn(),
  }),
}));

describe('Dashboard UX enhancements', () => {
  it('formats scheduledAt tokens cleanly instead of exposing raw bracket markers', () => {
    const formatted = formatActivityMessage(
      'Next escalation step scheduled for [[scheduledAt=2026-11-29T07:15:22.339Z]] (15m)'
    );
    expect(formatted).not.toContain('[[scheduledAt=');
    expect(formatted).toMatch(/Next escalation step scheduled for .+ \(15m\)/);
  });

  it('scales CompactTeamLoad bars proportionally against the highest responder count and links to incidents', () => {
    const { container } = render(
      <CompactTeamLoad
        assigneeLoad={[
          { id: 'u1', name: 'Lead', count: 100 },
          { id: 'u2', name: 'Peer', count: 25 },
        ]}
      />
    );

    const bars = Array.from(container.querySelectorAll<HTMLElement>('[style*="width"]'));
    expect(bars.map(bar => bar.style.width)).toEqual(['100%', '25%']);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    const links = screen.getAllByRole('link');
    expect(links[0]).toHaveAttribute('href', '/incidents?filter=all_open&assignee=u1');
    expect(links[1]).toHaveAttribute('href', '/incidents?filter=all_open&assignee=u2');
  });

  it('surfaces SLA breached count when slaAtRisk is zero but breaches exist', () => {
    liveState.snapshot = {
      summary: {
        visibleActive: 588,
        active: 588,
        triggered: 506,
        acknowledged: 82,
        critical: 526,
        unassigned: 64,
        unassignedCritical: 34,
        slaBreached: 585,
        slaAtRisk: 0,
        slaDueSoon: 0,
        slaRecentlyBreached: 0,
        mine: 0,
      },
      trend: {
        created: [0, 0, 0, 0, 0, 0],
        createdCritical: [0, 0, 0, 0, 0, 0],
        acknowledged: [0, 0, 0, 0, 0, 0],
        resolved: [0, 0, 0, 0, 0, 0],
        createdLastHour: 0,
        createdCriticalLastHour: 0,
        acknowledgedLastHour: 0,
        resolved24h: 0,
        mtta24h: null,
        mttr24h: null,
      },
      rail: { myQueue: [], slaRisk: [], servicesAtRisk: [], activity: [], onCall: [] },
    };

    render(<LiveCommandStrip scopeMode="GLOBAL" timeZone="UTC" />);
    const slaCounter = screen.getByTestId('counter-sla');
    expect(slaCounter).toHaveTextContent('SLA breached');
    expect(slaCounter).toHaveTextContent('585');
  });
});
