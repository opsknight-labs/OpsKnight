'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Crown,
  Settings2,
  ShieldAlert,
  Users,
} from 'lucide-react';
import OnDemandExplain from '@/components/intelligence/OnDemandExplain';
import { toneClasses, type ToneKey } from '@/components/patterns/status-tone';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';
import { cn } from '@/lib/utils';

type TeamFinding = {
  id: string;
  tone: ToneKey;
  title: string;
  description: string;
  href?: string;
  actionLabel?: string;
  icon: typeof AlertTriangle;
};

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
    const items: TeamFinding[] = [];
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
        actionLabel: 'Manage members',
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
        actionLabel: 'Configure service',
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
  const badgeTone = toneClasses(overallTone);

  return (
    <section
      aria-labelledby="team-health-heading"
      className="overflow-hidden rounded-lg border border-border bg-card shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-3 sm:px-5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="team-health-heading" className="text-sm font-semibold text-foreground">
              Team readiness
            </h3>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-2xs font-medium tabular-nums',
                badgeTone.soft
              )}
            >
              {overallTone === 'ok' ? (
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              )}
              {overallTone === 'ok'
                ? 'Ready'
                : `${findings.length} ${findings.length === 1 ? 'check' : 'checks'}`}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Ownership depth, team lead coverage, and escalation routing across owned services.
          </p>
        </div>

        {squireEnabled && (
          <AskSquireQuestion
            assistantName={assistantName}
            question={`Summarize operational health, open incidents, and noisy services for team ${teamName}.`}
            subject={teamName}
          />
        )}
      </div>

      {findings.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs sm:px-5">
          <div className="flex items-center gap-2 text-foreground">
            <CheckCircle2 className={cn('h-4 w-4 shrink-0', toneClasses('ok').text)} aria-hidden="true" />
            <span className="tabular-nums">
              {memberCount} {memberCount === 1 ? 'member' : 'members'} with designated lead ·{' '}
              {services.length === 0
                ? 'no owned services yet'
                : `all ${services.length} owned ${services.length === 1 ? 'service has' : 'services have'} escalation policies`}
              .
            </span>
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {findings.map(finding => {
            const Icon = finding.icon;
            const itemTone = toneClasses(finding.tone);
            return (
              <li
                key={finding.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5"
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <Icon
                    className={cn('mt-0.5 h-4 w-4 shrink-0', itemTone.text)}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground">{finding.title}</p>
                    <p className="text-xs text-muted-foreground">{finding.description}</p>
                  </div>
                </div>
                {finding.href && finding.actionLabel && (
                  <Link
                    href={finding.href}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span>{finding.actionLabel}</span>
                    <ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/15 px-4 py-2.5 sm:px-5">
        {helpersOn ? (
          <div className="min-w-0 flex-1">
            <OnDemandExplain variant="inline" label="Explain team health" load={explainAction} />
          </div>
        ) : (
          <details className="min-w-0 flex-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none font-medium text-foreground/85 hover:text-foreground">
              Built-in readiness summary
            </summary>
            <ul className="mt-2 space-y-1 tabular-nums">
              <li>
                • {memberCount} active {memberCount === 1 ? 'member' : 'members'} (
                {hasTeamLead ? 'team lead assigned' : 'no team lead assigned'}).
              </li>
              <li>
                • {services.length} owned {services.length === 1 ? 'service' : 'services'}
                {unpoliciedCount > 0
                  ? ` (${unpoliciedCount} missing an escalation policy)`
                  : ' (all covered by escalation policies)'}
                .
              </li>
            </ul>
          </details>
        )}

        {!helpersOn && canManageAi && (
          <Link
            href="/settings/intelligence"
            className="inline-flex shrink-0 items-center gap-1.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
          >
            <Settings2 className="h-3 w-3" aria-hidden="true" />
            <span>Enable AI helpers</span>
          </Link>
        )}
      </div>
    </section>
  );
}
