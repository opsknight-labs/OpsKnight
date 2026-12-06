import Link from 'next/link';
import { ArrowRight, ChevronRight, Clock, Flame, ShieldCheck, UserX } from 'lucide-react';
import StatusBadge from '@/components/patterns/StatusBadge';
import UserAvatar from '@/components/UserAvatar';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { cn } from '@/lib/utils';
import type { OverviewIncident, OverviewIncidentSummary } from './types';

type OverviewIncidentsCardProps = {
  serviceName: string;
  incidents: OverviewIncident[];
  activeIncidentCount: number;
  incidentSummary?: OverviewIncidentSummary;
  incidentsHref: string;
};

function urgencyAccent(urgency: string | null): {
  bar: string;
  label: string | null;
  pill: string;
} {
  switch (urgency) {
    case 'HIGH':
      return {
        bar: 'bg-rose-500',
        label: 'High',
        pill: 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-500/30 dark:text-rose-300',
      };
    case 'MEDIUM':
      return {
        bar: 'bg-amber-500',
        label: 'Medium',
        pill: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-500/30 dark:text-amber-300',
      };
    case 'LOW':
      return {
        bar: 'bg-sky-500',
        label: 'Low',
        pill: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:border-sky-500/30 dark:text-sky-300',
      };
    default:
      return {
        bar: 'bg-border',
        label: null,
        pill: 'border-border bg-muted text-muted-foreground',
      };
  }
}

/** Active incidents panel with urgency breakdown, assignees, and calm healthy state. */
export function OverviewIncidentsCard({
  serviceName,
  incidents,
  activeIncidentCount,
  incidentSummary,
  incidentsHref,
}: OverviewIncidentsCardProps) {
  const urgencyChips = incidentSummary
    ? ([
        incidentSummary.highCount > 0 && {
          key: 'high',
          text: `${incidentSummary.highCount} High`,
          cls: 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-500/30 dark:text-rose-300',
        },
        incidentSummary.mediumCount > 0 && {
          key: 'medium',
          text: `${incidentSummary.mediumCount} Med`,
          cls: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-500/30 dark:text-amber-300',
        },
        incidentSummary.lowCount > 0 && {
          key: 'low',
          text: `${incidentSummary.lowCount} Low`,
          cls: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:border-sky-500/30 dark:text-sky-300',
        },
      ].filter(Boolean) as { key: string; text: string; cls: string }[])
    : [];

  return (
    <SettingsSection
      title="Active incidents"
      description={
        activeIncidentCount > 0
          ? `${activeIncidentCount} open on ${serviceName}, newest first.`
          : `All quiet on ${serviceName}.`
      }
      icon={
        activeIncidentCount > 0 ? (
          <Flame className="h-4 w-4 text-rose-500" />
        ) : (
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
        )
      }
      badge={
        activeIncidentCount > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="danger" size="xs" className="gap-1.5 tabular-nums">
              <span
                className="h-1.5 w-1.5 rounded-full bg-current motion-safe:animate-pulse"
                aria-hidden="true"
              />
              {activeIncidentCount} open
            </Badge>
            {urgencyChips.map(chip => (
              <span
                key={chip.key}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 tabular-nums',
                  chip.cls
                )}
              >
                {chip.text}
              </span>
            ))}
          </div>
        ) : (
          <Badge variant="success" size="xs">
            Healthy
          </Badge>
        )
      }
      action={
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <Link href={incidentsHref} scroll={false}>
            <span>{activeIncidentCount > 0 ? 'All incidents' : 'History'}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      }
      footer={
        activeIncidentCount > incidents.length ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              Showing newest {incidents.length} of {activeIncidentCount} open incidents
            </span>
            <Link
              href={incidentsHref}
              scroll={false}
              className="inline-flex items-center gap-1 font-medium text-foreground transition-colors hover:text-primary"
            >
              <span>Inspect full queue</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        ) : undefined
      }
      contentClassName={incidents.length > 0 ? 'divide-y divide-border/80' : 'py-4'}
    >
      {incidents.length === 0 ? (
        <div className="flex flex-col gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5 text-sm text-emerald-900 dark:text-emerald-200">
            <ShieldCheck
              className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
            <span>No active incidents. New triggered alerts appear here immediately.</span>
          </div>
          <Link
            href={incidentsHref}
            scroll={false}
            className="shrink-0 text-xs font-medium text-emerald-700 underline-offset-4 hover:underline dark:text-emerald-300"
          >
            Past incidents
          </Link>
        </div>
      ) : (
        incidents.map(incident => {
          const accent = urgencyAccent(incident.urgency);
          return (
            <Link
              key={incident.id}
              href={`/incidents/${incident.id}`}
              className="group -mx-4 flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:-mx-6 md:px-6"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className={cn('h-8 w-1 shrink-0 rounded-full', accent.bar)}
                />
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium text-foreground transition-colors group-hover:text-primary">
                      {incident.title}
                    </p>
                    {accent.label && (
                      <span
                        className={cn(
                          'shrink-0 rounded border px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide',
                          accent.pill
                        )}
                      >
                        {accent.label}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {incident.openedLabel}
                    </span>
                    {incident.assignee ? (
                      <span className="inline-flex items-center gap-1.5 text-foreground/85">
                        <UserAvatar
                          userId={incident.assignee.id}
                          name={incident.assignee.name}
                          avatarUrl={incident.assignee.avatarUrl}
                          gender={incident.assignee.gender}
                          size="xs"
                          className="h-4 w-4"
                          aria-hidden
                        />
                        <span className="max-w-[140px] truncate">
                          {incident.assignee.name || 'Responder'}
                        </span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                        <UserX className="h-3 w-3" aria-hidden="true" />
                        Unassigned
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                <StatusBadge
                  status={incident.status}
                  size="xs"
                  variant="solid"
                  live={incident.status === 'OPEN'}
                />
                <ChevronRight
                  className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                  aria-hidden="true"
                />
              </div>
            </Link>
          );
        })
      )}
    </SettingsSection>
  );
}
