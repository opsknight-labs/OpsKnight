import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import IncidentsListTable, { bulkResultToast } from '@/components/incident/IncidentsListTable';
import type { IncidentListItem } from '@/types/incident-list';
import { updateIncidentStatus } from '@/app/(app)/incidents/actions';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/contexts/TimezoneContext', () => ({
  useTimezone: () => ({
    userTimeZone: 'UTC',
  }),
}));

vi.mock('@/components/ToastProvider', () => ({
  useToast: () => ({
    showToast: vi.fn(),
  }),
}));

vi.mock('@/hooks/useRealtime', () => ({
  useRealtime: () => ({
    recentIncidents: [],
    isConnected: true,
  }),
}));

vi.mock('@/app/(app)/incidents/actions', () => ({
  updateIncidentStatus: vi.fn().mockResolvedValue({ replayed: false }),
  updateIncidentPriority: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/app/(app)/incidents/bulk-actions', () => ({
  bulkAcknowledge: vi.fn().mockResolvedValue({ success: true, count: 1 }),
  bulkResolve: vi.fn().mockResolvedValue({ success: true, count: 1 }),
  bulkReassign: vi.fn().mockResolvedValue({ success: true, count: 1 }),
  bulkUpdatePriority: vi.fn().mockResolvedValue({ success: true, count: 1 }),
  bulkSnooze: vi.fn().mockResolvedValue({ success: true, count: 1 }),
  bulkUnsnooze: vi.fn().mockResolvedValue({ success: true, count: 1 }),
  bulkSuppress: vi.fn().mockResolvedValue({ success: true, count: 1 }),
  bulkUnsuppress: vi.fn().mockResolvedValue({ success: true, count: 1 }),
  bulkUpdateUrgency: vi.fn().mockResolvedValue({ success: true, count: 1 }),
  bulkUpdateStatus: vi.fn().mockResolvedValue({ success: true, count: 1 }),
}));

describe('IncidentsListTable', () => {
  it('renders bulk action labels without icon glyphs', () => {
    const incidents: IncidentListItem[] = [
      {
        id: 'inc-1',
        title: 'API latency spike',
        status: 'OPEN',
        escalationStatus: null,
        currentEscalationStep: null,
        nextEscalationAt: null,
        priority: 'P2',
        urgency: 'HIGH',
        createdAt: new Date('2024-01-01T10:00:00Z'),
        slaPausedMs: 0,
        slaAckTargetMs: 900000,
        slaResolveTargetMs: 3600000,
        slaTargetSource: 'SERVICE_DEFAULT',
        slaTargetCapturedAt: new Date('2024-01-01T10:00:00Z'),
        slaPauseStartedAt: null,
        slaAckElapsedMs: null,
        slaResolveElapsedMs: null,
        assigneeId: null,
        teamId: null,
        service: {
          id: 'svc-1',
          name: 'API Gateway',
        },
        team: null,
        assignee: null,
      },
    ];

    render(
      <IncidentsListTable
        incidents={incidents}
        users={[{ id: 'user-1', name: 'Alex Doe', email: 'alex@example.com' }]}
        canManageIncidents
      />
    );

    const checkbox = screen.getByRole('checkbox', { name: /select incident/i });
    fireEvent.click(checkbox);

    expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Resolve' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'More' })).toBeDefined();
  });

  it('renders quick action buttons visible for OPEN incidents and relative time with tooltip', () => {
    const incidents: IncidentListItem[] = [
      {
        id: 'inc-open-1',
        title: 'Database connection issue',
        status: 'OPEN',
        escalationStatus: null,
        currentEscalationStep: null,
        nextEscalationAt: null,
        priority: 'P1',
        urgency: 'HIGH',
        createdAt: new Date(Date.now() - 5 * 60 * 1000), // 5 minutes ago
        slaPausedMs: 0,
        slaAckTargetMs: 900000,
        slaResolveTargetMs: 3600000,
        slaTargetSource: 'SERVICE_DEFAULT',
        slaTargetCapturedAt: new Date(),
        slaPauseStartedAt: null,
        slaAckElapsedMs: null,
        slaResolveElapsedMs: null,
        assigneeId: null,
        teamId: null,
        service: {
          id: 'svc-1',
          name: 'PostgreSQL Primary',
        },
        team: null,
        assignee: null,
      },
    ];

    render(
      <IncidentsListTable
        incidents={incidents}
        users={[{ id: 'user-1', name: 'Alex Doe', email: 'alex@example.com' }]}
        canManageIncidents
      />
    );

    // Ack button is visible for OPEN incident and uses the elevated amber token
    const ackBtn = screen.getByTitle('Acknowledge Incident');
    expect(ackBtn).toBeDefined();
    expect(ackBtn.className).toContain('bg-status-elevated-soft');
    expect(ackBtn.className).not.toContain('border-blue-');

    // Relative timestamp is rendered with the absolute time on hover
    const created = screen.getByText('5m ago');
    expect(created.tagName).toBe('TIME');
    expect(created.getAttribute('title')).toMatch(/UTC/);

    // Keyboard shortcuts guide is rendered
    expect(screen.getByText('Shortcuts:')).toBeDefined();
  });

  it('supports keyboard navigation via J and selection via X', () => {
    const incidents: IncidentListItem[] = [
      {
        id: 'inc-nav-1',
        title: 'Incident Nav 1',
        status: 'OPEN',
        escalationStatus: null,
        currentEscalationStep: null,
        nextEscalationAt: null,
        priority: 'P2',
        urgency: 'LOW',
        createdAt: new Date(),
        slaPausedMs: 0,
        slaAckTargetMs: 900000,
        slaResolveTargetMs: 3600000,
        slaTargetSource: 'SERVICE_DEFAULT',
        slaTargetCapturedAt: new Date(),
        slaPauseStartedAt: null,
        slaAckElapsedMs: null,
        slaResolveElapsedMs: null,
        assigneeId: null,
        teamId: null,
        service: { id: 'svc-1', name: 'Service 1' },
        team: null,
        assignee: null,
      },
      {
        id: 'inc-nav-2',
        title: 'Incident Nav 2',
        status: 'OPEN',
        escalationStatus: null,
        currentEscalationStep: null,
        nextEscalationAt: null,
        priority: 'P3',
        urgency: 'LOW',
        createdAt: new Date(),
        slaPausedMs: 0,
        slaAckTargetMs: 900000,
        slaResolveTargetMs: 3600000,
        slaTargetSource: 'SERVICE_DEFAULT',
        slaTargetCapturedAt: new Date(),
        slaPauseStartedAt: null,
        slaAckElapsedMs: null,
        slaResolveElapsedMs: null,
        assigneeId: null,
        teamId: null,
        service: { id: 'svc-2', name: 'Service 2' },
        team: null,
        assignee: null,
      },
    ];

    render(<IncidentsListTable incidents={incidents} users={[]} canManageIncidents />);

    // Press 'j' to focus first incident
    fireEvent.keyDown(window, { key: 'j' });
    // Press 'x' to select focused incident
    fireEvent.keyDown(window, { key: 'x' });

    // One incident should now be selected, showing bulk action toolbar
    expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeDefined();

    // Press 'Escape' to deselect
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
  });

  it('renders in readOnly mode without selection checkboxes, shortcuts guide, or triage actions', () => {
    const incidents: IncidentListItem[] = [
      {
        id: 'inc-ro-1',
        title: 'Incident ReadOnly 1',
        status: 'OPEN',
        escalationStatus: null,
        currentEscalationStep: null,
        nextEscalationAt: null,
        priority: 'P1',
        urgency: 'HIGH',
        createdAt: new Date(),
        slaPausedMs: 0,
        slaAckTargetMs: 900000,
        slaResolveTargetMs: 3600000,
        slaTargetSource: 'SERVICE_DEFAULT',
        slaTargetCapturedAt: new Date(),
        slaPauseStartedAt: null,
        slaAckElapsedMs: null,
        slaResolveElapsedMs: null,
        assigneeId: null,
        teamId: null,
        service: { id: 'svc-1', name: 'Service 1' },
        team: null,
        assignee: null,
      },
    ];

    render(
      <IncidentsListTable
        incidents={incidents}
        users={[]}
        canManageIncidents={true}
        readOnly={true}
      />
    );

    // No selection checkboxes
    expect(screen.queryByRole('checkbox', { name: /select incident/i })).toBeNull();

    // No shortcuts legend
    expect(screen.queryByText('Shortcuts:')).toBeNull();

    // No select page button
    expect(screen.queryByRole('button', { name: /select all incidents/i })).toBeNull();

    // No quick Ack button
    expect(screen.queryByTitle('Acknowledge Incident')).toBeNull();

    // Key presses have no effect in readOnly mode
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'x' });
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
  });

  function makeIncident(id: string, status: IncidentListItem['status'] = 'OPEN'): IncidentListItem {
    return {
      id,
      title: `Incident ${id}`,
      status,
      escalationStatus: null,
      currentEscalationStep: null,
      nextEscalationAt: null,
      priority: 'P2',
      urgency: 'HIGH',
      createdAt: new Date(),
      slaPausedMs: 0,
      slaAckTargetMs: null,
      slaResolveTargetMs: null,
      slaTargetSource: null,
      slaTargetCapturedAt: null,
      slaPauseStartedAt: null,
      slaAckElapsedMs: null,
      slaResolveElapsedMs: null,
      assigneeId: null,
      teamId: null,
      service: { id: 'svc-1', name: 'API Gateway' },
      team: null,
      assignee: null,
    };
  }

  it('clears selections that leave the list when the page changes', () => {
    const { rerender } = render(
      <IncidentsListTable incidents={[makeIncident('page1-a')]} users={[]} canManageIncidents />
    );
    fireEvent.click(screen.getByRole('checkbox', { name: /select incident/i }));
    expect(screen.getByRole('button', { name: 'Resolve' })).toBeDefined();

    rerender(
      <IncidentsListTable incidents={[makeIncident('page2-a')]} users={[]} canManageIncidents />
    );

    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();
  });

  it('sends the displayed status as expectedStatus for row status changes', async () => {
    render(
      <IncidentsListTable
        incidents={[makeIncident('inc-row', 'OPEN')]}
        users={[]}
        canManageIncidents
      />
    );
    fireEvent.click(screen.getByTitle('Acknowledge Incident'));

    await waitFor(() =>
      expect(updateIncidentStatus).toHaveBeenCalledWith('inc-row', 'ACKNOWLEDGED', 'OPEN')
    );
  });

  it('says "No incidents" for an empty list, and words bulk results by the action', () => {
    render(<IncidentsListTable incidents={[]} users={[]} canManageIncidents />);
    expect(screen.getByText('No incidents')).toBeDefined();
    expect(screen.queryByText(/0-0/)).toBeNull();

    expect(bulkResultToast('acknowledge', 2)).toBe('2 incidents acknowledged');
    expect(bulkResultToast('resolve', 1)).toBe('1 incident resolved');
    expect(bulkResultToast('priority', 3)).toBe('3 incidents updated');
  });

  it('shows the final acknowledgement window from the policy size, not a step past it', () => {
    const incident: IncidentListItem = {
      id: 'inc-esc',
      title: 'Parked escalation',
      status: 'OPEN',
      escalationStatus: 'ESCALATING',
      currentEscalationStep: 1,
      nextEscalationAt: null,
      priority: null,
      urgency: 'HIGH',
      createdAt: new Date('2024-01-01T10:00:00Z'),
      slaPausedMs: 0,
      assigneeId: null,
      teamId: null,
      service: { id: 'svc-1', name: 'API', policy: { _count: { steps: 1 } } },
      team: null,
      assignee: null,
    };
    const { container } = render(
      <IncidentsListTable incidents={[incident]} users={[]} canManageIncidents />
    );
    const badge = container.querySelector('[title^="Escalating"]');
    expect(badge?.getAttribute('title')).toBe('Escalating - Awaiting acknowledgement');
  });

  it('opens the Quick Inspect slide-over drawer via Inspect button and o key', () => {
    const incident = makeIncident('inc-inspect', 'OPEN');
    render(
      <IncidentsListTable
        incidents={[incident]}
        users={[{ id: 'user-1', name: 'Alex Doe', email: 'alex@example.com' }]}
        canManageIncidents
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Inspect incident Incident inc-inspect' }));
    expect(screen.getByText('Quick Triage Actions')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Acknowledge' }).className).toContain(
      'bg-status-elevated-soft'
    );
    expect(screen.getByRole('link', { name: /View full incident/i })).toHaveAttribute(
      'href',
      '/incidents/inc-inspect'
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('Quick Triage Actions')).toBeNull();

    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'o' });
    expect(screen.getByText('Quick Triage Actions')).toBeInTheDocument();
  });
});
