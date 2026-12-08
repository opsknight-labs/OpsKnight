import Link from 'next/link';
import UserAvatar from '@/components/UserAvatar';
import { toneClasses } from '@/components/patterns';
import { cn } from '@/lib/utils';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronRight,
  Flame,
  Network,
  Radio,
  Server,
  ShieldCheck,
  UserX,
} from 'lucide-react';
import {
  normalizeServiceHealth,
  segmentPercent,
  type TeamOverviewGap,
  type TeamOverviewIncidentMetrics,
  type TeamOverviewOnCallShift,
  type TeamOverviewPolicy,
  type TeamOverviewService,
} from './team-overview-types';

type TeamReadinessStripProps = {
  gaps: TeamOverviewGap[];
};

/** Compact actionable strip surfaced only when team setup checks are incomplete. */
export function TeamReadinessStrip({ gaps }: TeamReadinessStripProps) {
  if (gaps.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Team readiness checks"
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs',
        toneClasses('elevated').soft
      )}
    >
      <div className="flex items-center gap-2 font-medium">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          {gaps.length} setup {gaps.length === 1 ? 'check' : 'checks'} remaining
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {gaps.map(gap => (
          <Link
            key={gap.key}
            href={gap.href}
            scroll={false}
            className="inline-flex items-center gap-1 rounded-md border border-current/20 bg-background/70 px-2.5 py-1 text-2xs font-medium text-foreground transition-colors hover:bg-background"
          >
            <span>{gap.label}:</span>
            <span className="font-semibold underline underline-offset-2">{gap.cta}</span>
            <ChevronRight className="h-3 w-3 opacity-75" aria-hidden="true" />
          </Link>
        ))}
      </div>
    </div>
  );
}

type TeamOverviewPulseCardsProps = {
  teamId: string;
  incidentMetrics: TeamOverviewIncidentMetrics;
  services: TeamOverviewService[];
  policies: TeamOverviewPolicy[];
  onCallShifts: TeamOverviewOnCallShift[];
  memberCount: number;
  alertsEnabledCount: number;
};

/** Top 3-column operational pulse strip summarizing incidents, service health, and live coverage. */
export function TeamOverviewPulseCards({
  teamId,
  incidentMetrics,
  services,
  policies,
  onCallShifts,
  memberCount,
  alertsEnabledCount,
}: TeamOverviewPulseCardsProps) {
  const {
    activeCount,
    openCount,
    acknowledgedCount,
    highUrgencyCount,
    mediumUrgencyCount,
    lowUrgencyCount,
    unassignedCount,
    resolvedLast7dCount,
  } = incidentMetrics;

  const urgencyTotal = highUrgencyCount + mediumUrgencyCount + lowUrgencyCount;

  const fleetCounts = services.reduce(
    (acc, service) => {
      const bucket = normalizeServiceHealth(service.status);
      if (bucket === 'operational') acc.operational += 1;
      else if (bucket === 'degraded') acc.degraded += 1;
      else if (bucket === 'critical') acc.critical += 1;
      else acc.maintenance += 1;
      if (!service.policy) acc.unprotected += 1;
      return acc;
    },
    { operational: 0, degraded: 0, critical: 0, maintenance: 0, unprotected: 0 }
  );

  const visibleShifts = onCallShifts.slice(0, 2);
  const extraShifts = Math.max(0, onCallShifts.length - visibleShifts.length);
  const hasDirectOrTeamTargets = policies.some(policy =>
    policy.steps.some(step => step.targetType === 'USER' || step.targetType === 'TEAM')
  );

  return (
    <section aria-label="Operational summary" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {/* Card 1: Incident Pulse */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-2xs">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              Incident pulse
            </span>
            {activeCount > 0 ? (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                  toneClasses(openCount > 0 ? 'critical' : 'elevated').soft
                )}
              >
                {openCount} open · {acknowledgedCount} ack
              </span>
            ) : (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                  toneClasses('ok').soft
                )}
              >
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                All clear
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {activeCount}
              </span>
              <span className="text-xs text-muted-foreground">active incidents</span>
            </div>

            {activeCount > 0 &&
              (unassignedCount > 0 ? (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium tabular-nums',
                    toneClasses('elevated').soft
                  )}
                >
                  <UserX className="h-3 w-3" aria-hidden="true" />
                  {unassignedCount} unassigned
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                  <ShieldCheck className="h-3.5 w-3.5 text-status-ok" aria-hidden="true" />
                  All assigned
                </span>
              ))}
          </div>

          <div className="space-y-1.5">
            <div
              className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
              aria-hidden="true"
            >
              {activeCount === 0 ? (
                <div className="h-full w-full bg-status-ok/45" />
              ) : (
                <>
                  {highUrgencyCount > 0 && (
                    <div
                      className="h-full bg-status-critical transition-all"
                      style={{ width: `${segmentPercent(highUrgencyCount, urgencyTotal)}%` }}
                    />
                  )}
                  {mediumUrgencyCount > 0 && (
                    <div
                      className="h-full bg-status-elevated transition-all"
                      style={{ width: `${segmentPercent(mediumUrgencyCount, urgencyTotal)}%` }}
                    />
                  )}
                  {lowUrgencyCount > 0 && (
                    <div
                      className="h-full bg-status-info transition-all"
                      style={{ width: `${segmentPercent(lowUrgencyCount, urgencyTotal)}%` }}
                    />
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
              {activeCount > 0 ? (
                <>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-status-critical" />
                    High {highUrgencyCount}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-status-elevated" />
                    Med {mediumUrgencyCount}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-status-info" />
                    Low {lowUrgencyCount}
                  </span>
                </>
              ) : (
                <span>No open or acknowledged alerts right now.</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-xs">
          <span className="text-muted-foreground tabular-nums">
            Resolved (7d):{' '}
            <strong className="font-semibold text-foreground">{resolvedLast7dCount}</strong>
          </span>
          <Link
            href={`/incidents?teamId=${teamId}`}
            className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
          >
            Triage queue
            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Card 2: Service Fleet Health */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-2xs">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Server className="h-3.5 w-3.5" aria-hidden="true" />
              Service fleet
            </span>
            {fleetCounts.unprotected > 0 ? (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                  toneClasses('elevated').soft
                )}
              >
                {fleetCounts.unprotected} no policy
              </span>
            ) : services.length > 0 ? (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                  toneClasses('ok').soft
                )}
              >
                Policy covered
              </span>
            ) : null}
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {fleetCounts.operational}
              </span>
              <span className="text-sm text-muted-foreground tabular-nums">
                / {services.length}
              </span>
              <span className="text-xs text-muted-foreground">operational</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div
              className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
              aria-hidden="true"
            >
              {services.length > 0 && (
                <>
                  {fleetCounts.operational > 0 && (
                    <div
                      className="h-full bg-status-ok transition-all"
                      style={{
                        width: `${segmentPercent(fleetCounts.operational, services.length)}%`,
                      }}
                    />
                  )}
                  {fleetCounts.degraded > 0 && (
                    <div
                      className="h-full bg-status-elevated transition-all"
                      style={{ width: `${segmentPercent(fleetCounts.degraded, services.length)}%` }}
                    />
                  )}
                  {fleetCounts.critical > 0 && (
                    <div
                      className="h-full bg-status-critical transition-all"
                      style={{ width: `${segmentPercent(fleetCounts.critical, services.length)}%` }}
                    />
                  )}
                  {fleetCounts.maintenance > 0 && (
                    <div
                      className="h-full bg-status-info transition-all"
                      style={{
                        width: `${segmentPercent(fleetCounts.maintenance, services.length)}%`,
                      }}
                    />
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
              {services.length === 0 ? (
                <span>No technical services assigned yet.</span>
              ) : (
                <>
                  {fleetCounts.critical > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-1.5 rounded-full bg-status-critical" />
                      {fleetCounts.critical} critical
                    </span>
                  )}
                  {fleetCounts.degraded > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-1.5 rounded-full bg-status-elevated" />
                      {fleetCounts.degraded} degraded
                    </span>
                  )}
                  {fleetCounts.maintenance > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-1.5 rounded-full bg-status-info" />
                      {fleetCounts.maintenance} maintenance
                    </span>
                  )}
                  {fleetCounts.critical === 0 &&
                    fleetCounts.degraded === 0 &&
                    fleetCounts.maintenance === 0 && (
                      <span>All owned services healthy and online.</span>
                    )}
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-xs">
          <Link
            href="/services/graph"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            <Network className="h-3.5 w-3.5" aria-hidden="true" />
            Service graph
          </Link>
          <Link
            href={`/teams/${teamId}?tab=services`}
            scroll={false}
            className="inline-flex items-center gap-0.5 font-medium text-foreground underline-offset-4 hover:underline"
          >
            View services
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Card 3: Live On-Call Coverage & Team Alerts */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-2xs sm:col-span-2 lg:col-span-1">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              On-call coverage
            </span>
            {onCallShifts.length > 0 ? (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                  toneClasses('ok').soft
                )}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-status-ok" aria-hidden="true" />
                Live shift
              </span>
            ) : policies.length > 0 ? (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                  toneClasses('info').soft
                )}
              >
                {policies.length} {policies.length === 1 ? 'policy' : 'policies'}
              </span>
            ) : (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                  toneClasses('neutral').soft
                )}
              >
                Unscheduled
              </span>
            )}
          </div>

          {visibleShifts.length > 0 ? (
            <ul className="space-y-2">
              {visibleShifts.map(shift => (
                <li key={shift.id} className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <UserAvatar
                      userId={shift.userId}
                      avatarUrl={shift.avatarUrl}
                      gender={shift.gender}
                      name={shift.userName}
                      size="xs"
                      className="h-6 w-6 shrink-0"
                      aria-hidden
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-foreground">
                        {shift.userName}
                      </p>
                      <Link
                        href={`/schedules/${shift.scheduleId}`}
                        className="block truncate text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                      >
                        {shift.scheduleName}
                      </Link>
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                    Until {shift.untilLabel}
                  </span>
                </li>
              ))}
              {extraShifts > 0 && (
                <li className="text-[11px] text-muted-foreground">
                  +{extraShifts} additional active {extraShifts === 1 ? 'shift' : 'shifts'}
                </li>
              )}
            </ul>
          ) : policies.length > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-foreground">
                {hasDirectOrTeamTargets
                  ? 'Routed via direct member & team targets'
                  : 'No active rotation shift right now'}
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {policies.length} escalation {policies.length === 1 ? 'policy' : 'policies'} active
                across {services.filter(s => s.policy).length} services.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-xs font-medium text-foreground">No schedules linked</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Attach an escalation policy to owned services to see live responders here.
              </p>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground tabular-nums">
            {alertsEnabledCount > 0 ? (
              <Bell className="h-3.5 w-3.5 text-status-ok" aria-hidden="true" />
            ) : (
              <BellOff className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            <span>
              <strong className="font-semibold text-foreground">
                {alertsEnabledCount}/{memberCount}
              </strong>{' '}
              alerts enabled
            </span>
          </span>
          <Link
            href={`/teams/${teamId}?tab=members`}
            scroll={false}
            className="inline-flex items-center gap-0.5 font-medium text-foreground underline-offset-4 hover:underline"
          >
            Alerts
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
