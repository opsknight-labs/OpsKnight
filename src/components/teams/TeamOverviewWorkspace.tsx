import { type ReactNode } from 'react';
import Link from 'next/link';
import UserAvatar from '@/components/UserAvatar';
import StatusBadge from '@/components/incident/StatusBadge';
import { SeverityBadge, toneClasses } from '@/components/patterns';
import { Button } from '@/components/ui/shadcn/button';
import { cn } from '@/lib/utils';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bell,
  BellOff,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Flame,
  Network,
  Server,
  ShieldAlert,
  ShieldCheck,
  User,
  Users,
  UserX,
} from 'lucide-react';
import { TeamOverviewPulseCards, TeamReadinessStrip } from './TeamOverviewPulseCards';
import {
  formatStepDelay,
  formatTeamActivitySummary,
  formatTeamRole,
  serviceHealthDisplay,
  type TeamOverviewActivityItem,
  type TeamOverviewEscalationStep,
  type TeamOverviewGap,
  type TeamOverviewIncident,
  type TeamOverviewIncidentMetrics,
  type TeamOverviewMember,
  type TeamOverviewOnCallShift,
  type TeamOverviewPolicy,
  type TeamOverviewService,
} from './team-overview-types';

type TeamOverviewWorkspaceProps = {
  teamId: string;
  teamName: string;
  teamDescription: string | null;
  createdAtLabel: string;
  teamLead: {
    id: string;
    name: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  memberCount: number;
  ownerCount: number;
  adminCount: number;
  memberOnlyCount: number;
  members: TeamOverviewMember[];
  services: TeamOverviewService[];
  policies: TeamOverviewPolicy[];
  activeIncidents: TeamOverviewIncident[];
  incidentMetrics: TeamOverviewIncidentMetrics;
  onCallShifts: TeamOverviewOnCallShift[];
  recentActivity: TeamOverviewActivityItem[];
  readinessGaps: TeamOverviewGap[];
  canUpdateTeam: boolean;
  addMemberModal?: ReactNode;
  assignServicesModal?: ReactNode;
  intelligenceSection?: ReactNode;
};

function plural(count: number, word: string, pluralWord = `${word}s`) {
  return `${count} ${count === 1 ? word : pluralWord}`;
}

function stepTargetIcon(targetType: TeamOverviewEscalationStep['targetType']) {
  switch (targetType) {
    case 'SCHEDULE':
      return Calendar;
    case 'TEAM':
      return Users;
    case 'USER':
    default:
      return User;
  }
}

/** Purpose-built operational SaaS Overview workspace for a team detail page. */
export default function TeamOverviewWorkspace({
  teamId,
  teamName,
  teamDescription,
  createdAtLabel,
  teamLead,
  memberCount,
  ownerCount,
  adminCount,
  memberOnlyCount,
  members,
  services,
  policies,
  activeIncidents,
  incidentMetrics,
  onCallShifts,
  recentActivity,
  readinessGaps,
  canUpdateTeam,
  addMemberModal,
  assignServicesModal,
  intelligenceSection,
}: TeamOverviewWorkspaceProps) {
  const alertsEnabledCount = members.filter(member => member.receiveTeamNotifications).length;
  const visibleMembers = members.slice(0, 6);
  const remainingMembers = Math.max(0, memberCount - visibleMembers.length);

  return (
    <div className="space-y-6 pb-8">
      <TeamReadinessStrip gaps={readinessGaps} />

      <TeamOverviewPulseCards
        teamId={teamId}
        incidentMetrics={incidentMetrics}
        services={services}
        policies={policies}
        onCallShifts={onCallShifts}
        memberCount={memberCount}
        alertsEnabledCount={alertsEnabledCount}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_352px] lg:items-start xl:grid-cols-[minmax(0,1fr)_372px]">
        {/* Left column: Operational queues & service topology */}
        <div className="min-w-0 space-y-5">
          {/* Active Incident Queue */}
          <section
            aria-labelledby="team-active-incidents-heading"
            className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                {incidentMetrics.activeCount > 0 ? (
                  <Flame className="h-4 w-4 text-status-critical" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-4 w-4 text-status-ok" aria-hidden="true" />
                )}
                <h2
                  id="team-active-incidents-heading"
                  className="text-sm font-semibold text-foreground"
                >
                  Active incidents
                </h2>
                <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-foreground tabular-nums">
                  {incidentMetrics.activeCount}
                </span>
                {incidentMetrics.highUrgencyCount > 0 && (
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                      toneClasses('critical').soft
                    )}
                  >
                    {incidentMetrics.highUrgencyCount} high urgency
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button asChild variant="ghost" size="sm" className="h-8 gap-1 px-2.5 text-xs">
                  <Link href={`/teams/${teamId}?tab=incidents`} scroll={false}>
                    <span>View tab</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
                  <Link href={`/incidents?teamId=${teamId}`}>
                    <span>Triage</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </div>

            {activeIncidents.length > 0 ? (
              <>
                <ul className="divide-y divide-border/70">
                  {activeIncidents.map(incident => (
                    <li key={incident.id}>
                      <Link
                        href={`/incidents/${incident.id}`}
                        className="group flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-hidden sm:px-5"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <SeverityBadge
                              urgency={incident.urgency}
                              size="xs"
                              abbreviate
                              className="shrink-0"
                            />
                            <span className="truncate text-sm font-medium text-foreground group-hover:underline">
                              {incident.title}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1 font-medium text-foreground/80">
                              <Server
                                className="h-3 w-3 text-muted-foreground"
                                aria-hidden="true"
                              />
                              {incident.service.name}
                            </span>
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              {incident.createdAtLabel}
                            </span>
                            {incident.assignee ? (
                              <span className="inline-flex items-center gap-1.5">
                                <UserAvatar
                                  userId={incident.assignee.id}
                                  avatarUrl={incident.assignee.avatarUrl}
                                  gender={incident.assignee.gender}
                                  name={incident.assignee.name}
                                  size="xs"
                                  className="h-4 w-4"
                                  aria-hidden
                                />
                                <span>{incident.assignee.name}</span>
                              </span>
                            ) : (
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 font-medium',
                                  toneClasses('elevated').text
                                )}
                              >
                                <UserX className="h-3 w-3" aria-hidden="true" />
                                Unassigned
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <StatusBadge status={incident.status} size="xs" showDot />
                          <ChevronRight
                            className="hidden h-4 w-4 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 sm:block"
                            aria-hidden="true"
                          />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>

                {incidentMetrics.activeCount > activeIncidents.length && (
                  <div className="flex items-center justify-between border-t border-border/70 bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
                    <span className="tabular-nums">
                      Showing {activeIncidents.length} of {incidentMetrics.activeCount} active
                      incidents
                    </span>
                    <Link
                      href={`/incidents?teamId=${teamId}`}
                      className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
                    >
                      Open full queue
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
                <div className="flex items-center gap-3">
                  <div
                    className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border',
                      toneClasses('ok').soft
                    )}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      All clear across {teamName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      No open or acknowledged incidents on owned services.
                      {incidentMetrics.resolvedLast7dCount > 0 &&
                        ` ${plural(incidentMetrics.resolvedLast7dCount, 'incident')} resolved in the last 7 days.`}
                    </p>
                  </div>
                </div>
                <Link
                  href={`/teams/${teamId}?tab=incidents`}
                  scroll={false}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
                >
                  Incident history
                </Link>
              </div>
            )}
          </section>

          {intelligenceSection}

          {/* Owned Service Fleet */}
          <section
            aria-labelledby="team-service-fleet-heading"
            className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h2
                  id="team-service-fleet-heading"
                  className="text-sm font-semibold text-foreground"
                >
                  Service fleet
                </h2>
                <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-foreground tabular-nums">
                  {services.length}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {assignServicesModal}
                {services.length > 0 && (
                  <Button asChild variant="ghost" size="sm" className="h-8 gap-1 px-2.5 text-xs">
                    <Link href={`/teams/${teamId}?tab=services`} scroll={false}>
                      <span>Manage</span>
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                )}
              </div>
            </div>

            {services.length > 0 ? (
              <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
                {services.map(service => {
                  const health = serviceHealthDisplay(service.status);
                  const tone = toneClasses(health.tone);

                  return (
                    <div
                      key={service.id}
                      className="flex flex-col justify-between gap-3 rounded-lg border border-border/80 bg-background/40 p-3.5 transition-colors hover:border-foreground/20 hover:bg-muted/25"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={cn(
                              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                              tone.soft
                            )}
                          >
                            <span className={cn('h-1.5 w-1.5 rounded-full', tone.solid)} />
                            {health.label}
                          </span>

                          <span
                            className={cn(
                              'shrink-0 text-[11px] font-medium tabular-nums',
                              service.openIncidentCount > 0
                                ? toneClasses('critical').text
                                : 'text-muted-foreground'
                            )}
                          >
                            {service.openIncidentCount} open
                          </span>
                        </div>

                        <div className="space-y-1">
                          <Link
                            href={`/services/${service.id}`}
                            className="group inline-flex max-w-full items-start gap-1 text-sm font-semibold leading-snug text-foreground hover:underline"
                          >
                            <span className="line-clamp-2 break-words">{service.name}</span>
                            <ArrowUpRight
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                              aria-hidden="true"
                            />
                          </Link>

                          {service.description && (
                            <p className="line-clamp-1 text-xs text-muted-foreground">
                              {service.description}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5 text-xs">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          {service.policy ? (
                            <Link
                              href={`/policies/${service.policy.id}`}
                              className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted/80"
                            >
                              <Network className="h-3 w-3 shrink-0 text-muted-foreground" />
                              <span className="truncate">{service.policy.name}</span>
                            </Link>
                          ) : (
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium',
                                toneClasses('elevated').soft
                              )}
                            >
                              <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                              No policy
                            </span>
                          )}
                        </div>

                        {service.slaTier && (
                          <span className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            {service.slaTier}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
                <div>
                  <p className="text-sm font-medium text-foreground">No services owned yet</p>
                  <p className="text-xs text-muted-foreground">
                    Assign services so incidents and escalation policies route directly to{' '}
                    {teamName}.
                  </p>
                </div>
                {assignServicesModal}
              </div>
            )}
          </section>

          {/* Escalation Routing & Step Pipeline */}
          <section
            aria-labelledby="team-escalation-routing-heading"
            className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2">
                <Network className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h2
                  id="team-escalation-routing-heading"
                  className="text-sm font-semibold text-foreground"
                >
                  Escalation routing
                </h2>
                <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-foreground tabular-nums">
                  {policies.length}
                </span>
              </div>
              <Button asChild variant="ghost" size="sm" className="h-8 gap-1 px-2.5 text-xs">
                <Link href="/policies">
                  <span>All policies</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </Button>
            </div>

            {policies.length > 0 ? (
              <div className="divide-y divide-border/70">
                {policies.map(policy => {
                  const previewSteps = policy.steps.slice(0, 4);
                  const hiddenStepsCount = Math.max(0, policy.steps.length - previewSteps.length);

                  return (
                    <div key={policy.id} className="space-y-3 p-4 sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <Link
                            href={`/policies/${policy.id}`}
                            className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground hover:underline"
                          >
                            <span>{policy.name}</span>
                            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
                          </Link>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            · {plural(policy.steps.length, 'step')}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-muted-foreground">Covers</span>
                          {policy.services.slice(0, 3).map(svc => (
                            <Link
                              key={svc.id}
                              href={`/services/${svc.id}`}
                              className="inline-flex max-w-[220px] items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                            >
                              <Server
                                className="h-2.5 w-2.5 shrink-0 opacity-70"
                                aria-hidden="true"
                              />
                              <span className="truncate">{svc.name}</span>
                            </Link>
                          ))}
                          {policy.services.length > 3 && (
                            <span className="text-[11px] text-muted-foreground tabular-nums">
                              +{policy.services.length - 3}
                            </span>
                          )}
                        </div>
                      </div>

                      {previewSteps.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {previewSteps.map((step, index) => {
                            const TargetIcon = stepTargetIcon(step.targetType);
                            return (
                              <div key={step.id} className="flex items-center gap-1.5">
                                {index > 0 && (
                                  <ArrowRight
                                    className="h-3 w-3 shrink-0 text-muted-foreground/60"
                                    aria-hidden="true"
                                  />
                                )}
                                <div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/35 px-2.5 py-1 text-xs">
                                  <span className="rounded bg-background px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground tabular-nums">
                                    {formatStepDelay(step.delayMinutes)}
                                  </span>
                                  <TargetIcon
                                    className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                                    aria-hidden="true"
                                  />
                                  <span className="font-medium text-foreground">
                                    {step.targetLabel}
                                  </span>
                                  {step.hasLiveShift && (
                                    <span
                                      title="Schedule currently has an active responder"
                                      className="h-1.5 w-1.5 rounded-full bg-status-ok"
                                    />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                          {hiddenStepsCount > 0 && (
                            <Link
                              href={`/policies/${policy.id}`}
                              className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                            >
                              +{hiddenStepsCount} more {hiddenStepsCount === 1 ? 'step' : 'steps'}
                            </Link>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          No escalation steps configured in this policy yet.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
                <p className="text-xs text-muted-foreground">
                  No escalation policies linked yet. Assign policies from the Service configuration
                  page.
                </p>
                <Link
                  href={`/teams/${teamId}?tab=services`}
                  scroll={false}
                  className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
                >
                  Review services
                </Link>
              </div>
            )}
          </section>
        </div>

        {/* Right rail: Roster readiness, compact activity, team profile */}
        <aside aria-label="Roster, activity, and team profile" className="min-w-0 space-y-5">
          {/* Roster & Lead */}
          <section
            aria-labelledby="team-roster-heading"
            className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <Users className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <h3
                  id="team-roster-heading"
                  className="truncate text-sm font-semibold text-foreground"
                >
                  Roster
                </h3>
                <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-foreground tabular-nums">
                  {memberCount}
                </span>
              </div>
              <div className="shrink-0">{addMemberModal}</div>
            </div>

            <div className="space-y-4 p-4">
              {/* Team Lead Spotlight */}
              <div className="rounded-lg border border-border/80 bg-muted/30 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Team lead
                  </span>
                  {canUpdateTeam && (
                    <Link
                      href={`/teams/${teamId}?tab=settings`}
                      scroll={false}
                      className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {teamLead ? 'Change' : 'Assign'}
                    </Link>
                  )}
                </div>

                {teamLead ? (
                  <div className="mt-2 flex items-center gap-2.5">
                    <UserAvatar
                      userId={teamLead.id}
                      avatarUrl={teamLead.avatarUrl}
                      gender={teamLead.gender}
                      name={teamLead.name}
                      size="sm"
                      className="h-7 w-7 shrink-0"
                      aria-hidden
                    />
                    <span className="truncate text-sm font-semibold text-foreground">
                      {teamLead.name}
                    </span>
                  </div>
                ) : (
                  <p
                    className={cn(
                      'mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium',
                      toneClasses('elevated').text
                    )}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    No team lead assigned
                  </p>
                )}
              </div>

              {/* Member Roster List */}
              {visibleMembers.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-muted-foreground">
                      Members · {alertsEnabledCount}/{memberCount} alerts
                    </span>
                    <Link
                      href={`/teams/${teamId}?tab=members`}
                      scroll={false}
                      className="font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      Manage
                    </Link>
                  </div>

                  <ul className="divide-y divide-border/60">
                    {visibleMembers.map(member => (
                      <li
                        key={member.id}
                        className="flex items-center justify-between gap-2 py-2 first:pt-1 last:pb-0"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <UserAvatar
                            userId={member.user.id || member.userId}
                            avatarUrl={member.user.avatarUrl}
                            gender={member.user.gender}
                            name={member.user.name}
                            size="xs"
                            className="h-6 w-6 shrink-0"
                            aria-hidden
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-foreground">
                              {member.user.name}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-[11px] text-muted-foreground">
                            {formatTeamRole(member.role)}
                          </span>
                          {member.receiveTeamNotifications ? (
                            <span
                              title="Receiving team alerts"
                              aria-label={`${member.user.name} receives team alerts`}
                              className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-muted/60 text-status-ok"
                            >
                              <Bell className="h-3 w-3" aria-hidden="true" />
                            </span>
                          ) : (
                            <span
                              title="Team alerts muted"
                              aria-label={`${member.user.name} has team alerts muted`}
                              className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-muted/40 text-muted-foreground/60"
                            >
                              <BellOff className="h-3 w-3" aria-hidden="true" />
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>

                  {remainingMembers > 0 && (
                    <Link
                      href={`/teams/${teamId}?tab=members`}
                      scroll={false}
                      className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      +{remainingMembers} more in roster
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No members assigned yet.</p>
              )}

              <dl className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border/70 pt-3 text-[11px] text-muted-foreground tabular-nums">
                <span>{plural(ownerCount, 'owner')}</span>
                <span aria-hidden="true">·</span>
                <span>{plural(adminCount, 'admin')}</span>
                <span aria-hidden="true">·</span>
                <span>{plural(memberOnlyCount, 'member')}</span>
              </dl>
            </div>
          </section>

          {/* Compact Recent Activity Feed */}
          <section
            aria-labelledby="team-recent-activity-heading"
            className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3.5">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h3
                  id="team-recent-activity-heading"
                  className="text-sm font-semibold text-foreground"
                >
                  Recent activity
                </h3>
              </div>
              {recentActivity.length > 0 && (
                <Link
                  href={`/teams/${teamId}?tab=activity`}
                  scroll={false}
                  className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  Full history
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>

            {recentActivity.length > 0 ? (
              <ul className="divide-y divide-border/60 px-4 py-0.5">
                {recentActivity.map(item => {
                  const summary = formatTeamActivitySummary(item.action);
                  return (
                    <li key={item.id} className="flex items-center gap-2.5 py-2">
                      {item.actorId ? (
                        <UserAvatar
                          userId={item.actorId}
                          avatarUrl={item.actorAvatarUrl}
                          gender={item.actorGender}
                          name={item.actorName}
                          size="xs"
                          className="h-5 w-5 shrink-0"
                          aria-hidden
                        />
                      ) : (
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                          <Activity className="h-3 w-3" aria-hidden="true" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="truncate text-xs font-medium text-foreground">
                            {summary.label}
                          </p>
                          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                            {item.createdAtLabel}
                          </span>
                        </div>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {item.actorName}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="px-4 py-4 text-xs text-muted-foreground">
                No recent membership or ownership changes recorded.
              </p>
            )}
          </section>

          {/* Team Profile & Shortcuts */}
          <section
            aria-labelledby="team-profile-heading"
            className="rounded-xl border border-border bg-card p-4 shadow-2xs"
          >
            <h3
              id="team-profile-heading"
              className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
            >
              Team profile
            </h3>

            <p className="mt-2 text-xs leading-relaxed text-foreground">
              {teamDescription || 'No description configured for this team.'}
            </p>

            <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-3 text-xs">
              <span className="text-muted-foreground">Created</span>
              <span className="font-medium text-foreground tabular-nums">{createdAtLabel}</span>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border/60 pt-3">
              <Link
                href="/services/graph"
                className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/30 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
              >
                <Network className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                Dependency graph
              </Link>
              <Link
                href={`/incidents?teamId=${teamId}`}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/30 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
              >
                <Flame className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                Incidents
              </Link>
              {canUpdateTeam && (
                <Link
                  href={`/teams/${teamId}?tab=settings`}
                  scroll={false}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/30 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                >
                  Settings
                </Link>
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
