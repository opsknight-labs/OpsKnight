import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/UserAvatar', () => ({
  default: ({ name }: { name: string }) => <span data-testid="avatar">{name?.[0] ?? '?'}</span>,
}));

import ActivityTimeline from '@/components/ui/ActivityTimeline';
import TeamOverviewWorkspace from '@/components/teams/TeamOverviewWorkspace';

const RAW_STATUS_COLOUR =
  /\b(?:text|bg|border|ring|from|to|via|fill|stroke|outline|divide|decoration)-(?:red|green|emerald|amber|yellow|rose|orange|lime)-\d{2,3}\b/g;
const BLOCK_IN_PARAGRAPH = /<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?<(?:Badge|div|ul|ol)\b/g;

describe('TeamOverviewWorkspace', () => {
  it('renders operational pulse telemetry, escalation steps, fleet cards, and alert-aware roster', () => {
    render(
      <TeamOverviewWorkspace
        teamId="team-1"
        teamName="Core Platform"
        teamDescription="Owns edge routing and event ingestion pipelines."
        createdAtLabel="Jan 15, 2026"
        teamLead={{ id: 'u1', name: 'Alex Vance' }}
        memberCount={2}
        ownerCount={1}
        adminCount={0}
        memberOnlyCount={1}
        members={[
          {
            id: 'm1',
            userId: 'u1',
            role: 'OWNER',
            receiveTeamNotifications: true,
            user: { id: 'u1', name: 'Alex Vance' },
          },
          {
            id: 'm2',
            userId: 'u2',
            role: 'MEMBER',
            receiveTeamNotifications: false,
            user: { id: 'u2', name: 'Sarah Chen' },
          },
        ]}
        services={[
          {
            id: 'svc-1',
            name: 'Ingestion API',
            description: 'Receives webhook payloads.',
            status: 'DEGRADED',
            slaTier: 'TIER_1',
            policy: { id: 'pol-1', name: 'Platform Primary' },
            openIncidentCount: 2,
          },
          {
            id: 'svc-2',
            name: 'Webhook Dispatcher',
            description: null,
            status: 'OPERATIONAL',
            slaTier: null,
            policy: null,
            openIncidentCount: 0,
          },
        ]}
        policies={[
          {
            id: 'pol-1',
            name: 'Platform Primary',
            services: [{ id: 'svc-1', name: 'Ingestion API' }],
            steps: [
              {
                id: 'step-1',
                stepOrder: 1,
                delayMinutes: 0,
                targetType: 'SCHEDULE',
                targetLabel: 'Core Rotation',
                hasLiveShift: true,
              },
              {
                id: 'step-2',
                stepOrder: 2,
                delayMinutes: 15,
                targetType: 'TEAM',
                targetLabel: 'Core Platform Lead',
              },
            ],
          },
        ]}
        activeIncidents={[
          {
            id: 'inc-1',
            title: 'Kafka consumer lag above SLA',
            status: 'OPEN',
            urgency: 'HIGH',
            createdAtLabel: '8m ago',
            service: { id: 'svc-1', name: 'Ingestion API' },
            assignee: null,
          },
        ]}
        incidentMetrics={{
          activeCount: 2,
          openCount: 1,
          acknowledgedCount: 1,
          highUrgencyCount: 1,
          mediumUrgencyCount: 1,
          lowUrgencyCount: 0,
          unassignedCount: 1,
          resolvedLast7dCount: 9,
        }}
        onCallShifts={[
          {
            id: 'shift-1',
            userId: 'u1',
            userName: 'Alex Vance',
            scheduleId: 'sched-1',
            scheduleName: 'Core Rotation',
            untilLabel: 'Today, 6:00 PM',
          },
        ]}
        recentActivity={[
          {
            id: 'act-1',
            action: 'team.member.added',
            createdAtLabel: '2h ago',
            actorId: 'u1',
            actorName: 'Alex Vance',
          },
        ]}
        readinessGaps={[
          {
            key: 'policy',
            label: '1 service without escalation policy',
            cta: 'Review services',
            href: '/teams/team-1?tab=services',
          },
        ]}
        canUpdateTeam
      />
    );

    expect(screen.getByRole('region', { name: 'Team readiness checks' })).toBeInTheDocument();
    expect(screen.getByText('1 open · 1 ack')).toBeInTheDocument();
    expect(screen.getByText('1 unassigned')).toBeInTheDocument();
    expect(screen.getByText('Live shift')).toBeInTheDocument();
    expect(screen.getAllByText('Core Rotation').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Until Today, 6:00 PM')).toBeInTheDocument();
    expect(screen.getByText('Kafka consumer lag above SLA')).toBeInTheDocument();
    expect(screen.getByText('Degraded')).toBeInTheDocument();
    expect(screen.getByText('No policy')).toBeInTheDocument();
    expect(screen.getByText('+15m')).toBeInTheDocument();
    expect(screen.getByText('Core Platform Lead')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Roster' })).toBeInTheDocument();
    expect(screen.getByLabelText('Alex Vance receives team alerts')).toBeInTheDocument();
    expect(screen.getByLabelText('Sarah Chen has team alerts muted')).toBeInTheDocument();
    expect(screen.getByText('Added team member')).toBeInTheDocument();
  });

  it('renders calm healthy strip and unscheduled guidance when a team is quiet', () => {
    render(
      <TeamOverviewWorkspace
        teamId="team-2"
        teamName="Payments"
        teamDescription={null}
        createdAtLabel="Feb 2, 2026"
        teamLead={null}
        memberCount={0}
        ownerCount={0}
        adminCount={0}
        memberOnlyCount={0}
        members={[]}
        services={[]}
        policies={[]}
        activeIncidents={[]}
        incidentMetrics={{
          activeCount: 0,
          openCount: 0,
          acknowledgedCount: 0,
          highUrgencyCount: 0,
          mediumUrgencyCount: 0,
          lowUrgencyCount: 0,
          unassignedCount: 0,
          resolvedLast7dCount: 4,
        }}
        onCallShifts={[]}
        recentActivity={[]}
        readinessGaps={[]}
        canUpdateTeam={false}
      />
    );

    expect(screen.getByText('All clear')).toBeInTheDocument();
    expect(screen.getByText('All clear across Payments')).toBeInTheDocument();
    expect(screen.getByText(/4 incidents resolved in the last 7 days/)).toBeInTheDocument();
    expect(screen.getByText('No schedules linked')).toBeInTheDocument();
    expect(screen.getByText('No team lead assigned')).toBeInTheDocument();
  });

  it('uses status-* semantic tokens and keeps blocks out of paragraph tags', () => {
    const files = [
      'src/components/teams/TeamOverviewPulseCards.tsx',
      'src/components/teams/TeamOverviewWorkspace.tsx',
      'src/components/ui/ActivityTimeline.tsx',
    ];
    for (const file of files) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed list above
      const source = readFileSync(join(process.cwd(), file), 'utf8');
      expect(source.match(RAW_STATUS_COLOUR) ?? [], file).toEqual([]);
      expect(source.match(BLOCK_IN_PARAGRAPH) ?? [], file).toEqual([]);
    }
  });

  it('renders ActivityTimeline as compact rows with inline payload toggle', () => {
    render(
      <ActivityTimeline
        items={[
          {
            id: 'log-1',
            action: 'team.member.added',
            createdAt: '2026-09-23T13:17:00.000Z',
            actor: { id: 'u1', name: 'OpsKnight Admin' },
            details: { role: 'OWNER', receiveTeamNotifications: true },
          },
        ]}
      />
    );

    expect(screen.getByText('OpsKnight Admin')).toBeInTheDocument();
    expect(screen.getByText('Added team member')).toBeInTheDocument();
    expect(screen.getByText('Role: OWNER · Alerts enabled')).toBeInTheDocument();

    const payloadBtn = screen.getByRole('button', { name: 'Payload' });
    expect(payloadBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(payloadBtn);
    expect(payloadBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/"receiveTeamNotifications": true/)).toBeInTheDocument();
  });
});
