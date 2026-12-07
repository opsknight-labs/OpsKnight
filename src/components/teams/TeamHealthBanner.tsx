'use client';

import { useMemo } from 'react';
import { Crown, ShieldAlert, Users } from 'lucide-react';
import CompactHealthStrip, { type CompactFinding } from '@/components/patterns/CompactHealthStrip';
import type { ToneKey } from '@/components/patterns/status-tone';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

type TeamHealthBannerProps = {
  teamId: string;
  teamName: string;
  hasTeamLead: boolean;
  memberCount: number;
  services: Array<{ id: string; name: string; escalationPolicyId: string | null }>;
  helpersOn: boolean;
  squireEnabled: boolean;
  assistantName: string;
  canManageAi: boolean;
  explainAction: () => Promise<OnDemandDetail | null>;
};

export default function TeamHealthBanner({
  teamId,
  teamName,
  hasTeamLead,
  memberCount,
  services,
  helpersOn,
  squireEnabled,
  assistantName,
  canManageAi,
  explainAction,
}: TeamHealthBannerProps) {
  const { findings, unpoliciedCount } = useMemo(() => {
    const items: CompactFinding[] = [];
    const withoutPolicy = services.filter(service => !service.escalationPolicyId);

    if (memberCount === 0) {
      items.push({
        id: 'no-members',
        tone: 'critical',
        title: 'Team has no members',
        description: 'Add responders so escalations and team ownership have assignees.',
        href: `/teams/${teamId}?tab=members`,
        actionLabel: 'Add members',
        icon: Users,
      });
    } else if (memberCount === 1) {
      items.push({
        id: 'single-member',
        tone: 'elevated',
        title: 'Only 1 member on this team',
        description: 'Consider adding a second responder for coverage redundancy.',
        href: `/teams/${teamId}?tab=members`,
        actionLabel: 'Manage',
        icon: Users,
      });
    }

    if (!hasTeamLead && memberCount > 0) {
      items.push({
        id: 'no-lead',
        tone: 'elevated',
        title: 'No team lead designated',
        description: 'Designating a team lead clarifies operational ownership during incidents.',
        href: `/teams/${teamId}?tab=members`,
        actionLabel: 'Assign lead',
        icon: Crown,
      });
    }

    if (withoutPolicy.length > 0) {
      items.push({
        id: 'missing-policy',
        tone: 'critical',
        title: `${withoutPolicy.length} owned ${withoutPolicy.length === 1 ? 'service has' : 'services have'} no escalation policy`,
        description: `Missing routing on ${withoutPolicy.slice(0, 2).map(s => s.name).join(', ')}${withoutPolicy.length > 2 ? '…' : ''}.`,
        href: `/services/${withoutPolicy[0].id}`,
        actionLabel: 'Configure',
        icon: ShieldAlert,
      });
    }

    return { findings: items, unpoliciedCount: withoutPolicy.length };
  }, [hasTeamLead, memberCount, services, teamId]);

  const overallTone: ToneKey = findings.some(item => item.tone === 'critical')
    ? 'critical'
    : findings.some(item => item.tone === 'elevated')
      ? 'elevated'
      : 'ok';

  return (
    <CompactHealthStrip
      headingId="team-health-heading"
      title="Team readiness"
      statusLabel={
        overallTone === 'ok'
          ? 'Ready'
          : `${findings.length} ${findings.length === 1 ? 'check' : 'checks'}`
      }
      overallTone={overallTone}
      healthySummary={
        <>
          {memberCount} {memberCount === 1 ? 'member' : 'members'} · Lead assigned ·{' '}
          {services.length === 0
            ? 'no owned services yet'
            : `${services.length}/${services.length} services covered`}
        </>
      }
      findings={findings}
      factsSummaryLabel="Built-in readiness summary"
      facts={[
        <span key="members">
          {memberCount} active {memberCount === 1 ? 'member' : 'members'} (
          {hasTeamLead ? 'team lead assigned' : 'no team lead assigned'}).
        </span>,
        <span key="services">
          {services.length} owned {services.length === 1 ? 'service' : 'services'}
          {unpoliciedCount > 0
            ? ` (${unpoliciedCount} missing an escalation policy)`
            : ' (all covered by escalation policies)'}
          .
        </span>,
      ]}
      helpersOn={helpersOn}
      explainLabel="Explain team health"
      explainAction={explainAction}
      squireEnabled={squireEnabled}
      assistantName={assistantName}
      squireQuestion={`Summarize operational health, open incidents, and noisy services for team ${teamName}.`}
      squireSubject={teamName}
      canManageAi={canManageAi}
    />
  );
}
