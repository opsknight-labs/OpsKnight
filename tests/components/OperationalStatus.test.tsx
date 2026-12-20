import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import OperationalStatus from '@/components/OperationalStatus';

const mockRealtimeMetrics = vi.hoisted(() => ({
  current: null as {
    open: number;
    acknowledged: number;
    resolved24h: number;
    highUrgency: number;
    mediumUrgency?: number;
    lowUrgency?: number;
    active?: number;
  } | null,
}));

vi.mock('@/hooks/useRealtime', () => ({
  useRealtime: () => ({
    isConnected: true,
    metrics: mockRealtimeMetrics.current,
    recentIncidents: [],
    error: null,
  }),
  useOptionalRealtime: () => ({
    isConnected: true,
    metrics: mockRealtimeMetrics.current,
    recentIncidents: [],
    error: null,
  }),
}));

describe('OperationalStatus', () => {
  beforeEach(() => {
    mockRealtimeMetrics.current = null;
    vi.clearAllMocks();
  });

  it('renders synchronously with initial props on SSR/first paint without returning null', () => {
    render(
      <OperationalStatus
        tone="danger"
        label="Red Alert"
        detail="2 critical incidents active"
        criticalCount={2}
        mediumCount={1}
        lowCount={0}
      />
    );

    // Should render the label immediately without mounting delay
    expect(screen.getByText('Red Alert')).toBeInTheDocument();
    expect(screen.getByText(/H 2 · M 1 · L 0/i)).toBeInTheDocument();
  });

  it('renders green corridor when counts are zero', () => {
    render(
      <OperationalStatus
        tone="ok"
        label="Green Corridor"
        detail="All systems fully operational"
        criticalCount={0}
        mediumCount={0}
        lowCount={0}
      />
    );

    expect(screen.getByText('Green Corridor')).toBeInTheDocument();
    expect(screen.getByText(/H 0 · M 0 · L 0/i)).toBeInTheDocument();
  });

  describe('after a server render that could not read incident counts', () => {
    const critical = {
      open: 3,
      acknowledged: 0,
      resolved24h: 0,
      highUrgency: 2,
      mediumUrgency: 0,
      lowUrgency: 1,
      active: 3,
    };

    it('switches from Metrics Unavailable to the live status', () => {
      mockRealtimeMetrics.current = critical;
      render(
        <OperationalStatus
          tone="neutral"
          label="Metrics Unavailable"
          detail="Operational status temporarily unavailable"
          countsUnavailable
        />
      );
      expect(screen.getByText('Critical Alert')).toBeInTheDocument();
      expect(screen.queryByText('Metrics Unavailable')).not.toBeInTheDocument();
    });

    it('stays neutral for a user with no operational scope', () => {
      mockRealtimeMetrics.current = critical;
      render(
        <OperationalStatus
          tone="neutral"
          label="No operational scope"
          detail="Join a team or receive an incident assignment to see operational status"
        />
      );
      expect(screen.getByText('No operational scope')).toBeInTheDocument();
    });
  });

  it('updates dynamically from RealtimeProvider metrics without HTTP polling', () => {
    mockRealtimeMetrics.current = {
      open: 5,
      acknowledged: 2,
      resolved24h: 10,
      highUrgency: 3,
      mediumUrgency: 4,
      lowUrgency: 1,
      active: 8,
    };

    render(
      <OperationalStatus
        tone="ok"
        label="Green Corridor"
        detail="All systems fully operational"
        criticalCount={0}
        mediumCount={0}
        lowCount={0}
      />
    );

    expect(screen.getByText(/H 3 · M 4 · L 1/i)).toBeInTheDocument();
    expect(screen.getByText('Critical Alert')).toBeInTheDocument();
  });
  it('keeps scope wording when live counts clear for a scoped user', () => {
    mockRealtimeMetrics.current = {
      open: 0,
      acknowledged: 0,
      resolved24h: 4,
      highUrgency: 0,
      mediumUrgency: 0,
      lowUrgency: 0,
      active: 0,
    };

    render(
      <OperationalStatus
        tone="ok"
        label="Your scope is clear"
        detail="No active incidents in your operational scope"
        criticalCount={0}
        scoped
      />
    );

    expect(screen.getByText('Your scope is clear')).toBeInTheDocument();
    expect(screen.queryByText('Green Corridor')).toBeNull();
  });

  it('opens an interactive status popover on click with filtered urgency links', () => {
    render(
      <OperationalStatus
        tone="danger"
        label="Critical Alert"
        detail="2 critical incidents active"
        criticalCount={2}
        mediumCount={1}
        lowCount={3}
      />
    );

    const trigger = screen.getByRole('button', { name: /Critical Alert/i });
    fireEvent.click(trigger);

    expect(screen.getByRole('link', { name: /High/i })).toHaveAttribute(
      'href',
      '/incidents?filter=all_open&urgency=HIGH'
    );
    expect(screen.getByRole('link', { name: /Medium/i })).toHaveAttribute(
      'href',
      '/incidents?filter=all_open&urgency=MEDIUM'
    );
    expect(screen.getByRole('link', { name: /Low/i })).toHaveAttribute(
      'href',
      '/incidents?filter=all_open&urgency=LOW'
    );
    expect(screen.getByRole('link', { name: /2 critical incidents active/i })).toHaveAttribute(
      'href',
      '/incidents?filter=all_open'
    );

    fireEvent.click(screen.getByRole('link', { name: /High/i }));
    expect(screen.queryByText(/Active counts exclude/i)).toBeNull();
  });

  it('keeps compact count on medium screens and shows detailed H/M/L breakdown at xl+', () => {
    render(
      <OperationalStatus
        tone="danger"
        label="Critical Alert"
        detail="526 critical incidents active"
        criticalCount={526}
        mediumCount={17}
        lowCount={45}
      />
    );

    const [compactCount, detailedCount] = screen.getAllByText('526');
    expect(compactCount.className).toContain('xl:hidden');
    expect(detailedCount.parentElement?.parentElement?.className).toContain(
      'hidden xl:inline-flex'
    );
  });

  it('shows checking state when no initial props or realtime metrics exist', () => {
    render(<OperationalStatus />);
    expect(screen.getByText('Checking')).toBeInTheDocument();
  });

  it('shows low-urgency detail instead of 0 warning signs when only low incidents are active', () => {
    render(<OperationalStatus criticalCount={0} mediumCount={0} lowCount={2} />);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('2 low-urgency incidents active')).toBeInTheDocument();
    expect(screen.queryByText(/0 warning signs/i)).toBeNull();
  });
});
