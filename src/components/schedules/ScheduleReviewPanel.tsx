'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarX,
  CheckCircle2,
  Clock,
  Scale,
  Settings2,
  Users,
} from 'lucide-react';
import OnDemandExplain from '@/components/intelligence/OnDemandExplain';
import { toneClasses, type ToneKey } from '@/components/patterns/status-tone';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';
import { findCoverageGapDays } from '@/lib/oncall-load/coverage';
import { cn } from '@/lib/utils';

export type ReviewLayer = {
  id: string;
  name: string;
  end: string | null;
  restrictions?: { daysOfWeek?: number[]; startHour?: number; endHour?: number } | null;
  users: Array<{ userId: string }>;
};

type ReviewFinding = {
  id: string;
  tone: ToneKey;
  title: string;
  description: string;
  href: string;
  actionLabel: string;
  icon: typeof AlertTriangle;
};

type ScheduleReviewPanelProps = {
  scheduleId: string;
  scheduleName: string;
  timeZone: string;
  layers: ReviewLayer[];
  shifts: Array<{ start: string; end: string }>;
  activeOverrideCount: number;
  onCallInsightsOn: boolean;
  helpersOn: boolean;
  squireEnabled: boolean;
  assistantName: string;
  canManageAi: boolean;
  explainAction: () => Promise<OnDemandDetail | null>;
};

function statusLabelFor(tone: ToneKey, actionableCount: number): string {
  if (tone === 'ok') return '14d clear';
  return `${actionableCount} ${actionableCount === 1 ? 'check' : 'checks'}`;
}

export default function ScheduleReviewPanel({
  scheduleId,
  scheduleName,
  timeZone,
  layers,
  shifts,
  activeOverrideCount,
  onCallInsightsOn,
  helpersOn,
  squireEnabled,
  assistantName,
  canManageAi,
  explainAction,
}: ScheduleReviewPanelProps) {
  const rotationHref = `/schedules/${scheduleId}?tab=rotation`;
  const overridesHref = `/schedules/${scheduleId}?tab=overrides`;
  const loadHref = `/schedules/${scheduleId}?tab=load`;

  const { findings, gapDays, uniqueResponderCount, restrictedCount } = useMemo(() => {
    const items: ReviewFinding[] = [];
    const now = new Date();
    const responders = new Set(layers.flatMap(layer => layer.users.map(user => user.userId)));
    const restricted = layers.filter(layer =>
      Boolean(
        layer.restrictions &&
        (layer.restrictions.daysOfWeek?.length ||
          layer.restrictions.startHour != null ||
          layer.restrictions.endHour != null)
      )
    ).length;

    if (layers.length === 0) {
      items.push({
        id: 'no-layers',
        tone: 'critical',
        title: 'No rotation layers configured',
        description: 'Add at least one layer so incidents know who to page.',
        href: rotationHref,
        actionLabel: 'Add layer',
        icon: CalendarX,
      });
      return {
        findings: items,
        gapDays: [] as string[],
        uniqueResponderCount: 0,
        restrictedCount: 0,
      };
    }

    const gaps = findCoverageGapDays(shifts, timeZone, now, 14);
    if (gaps.length > 0) {
      items.push({
        id: 'coverage-gaps',
        tone: 'critical',
        title: `Coverage gaps on ${gaps.length} of next 14 days`,
        description: `First uncovered date: ${gaps[0]} (${timeZone}).`,
        href: overridesHref,
        actionLabel: 'Fill with override',
        icon: AlertTriangle,
      });
    }

    for (const layer of layers) {
      if (layer.end) {
        const endMs = new Date(layer.end).getTime();
        const daysUntilEnd = Math.ceil((endMs - now.getTime()) / (1000 * 60 * 60 * 24));
        if (daysUntilEnd <= 0) {
          items.push({
            id: `ended-${layer.id}`,
            tone: 'critical',
            title: `“${layer.name}” has ended`,
            description: 'This layer no longer schedules shifts. Extend or remove it.',
            href: `${rotationHref}#layer-${layer.id}`,
            actionLabel: 'Inspect layer',
            icon: CalendarX,
          });
        } else if (daysUntilEnd <= 7) {
          items.push({
            id: `ending-${layer.id}`,
            tone: 'elevated',
            title: `“${layer.name}” ends in ${daysUntilEnd}d`,
            description: 'Extend the end date before coverage drops.',
            href: `${rotationHref}#layer-${layer.id}`,
            actionLabel: 'Extend layer',
            icon: Clock,
          });
        }
      }

      if (layer.users.length === 0) {
        items.push({
          id: `empty-${layer.id}`,
          tone: 'critical',
          title: `“${layer.name}” has no responders`,
          description: 'Assign active responders to activate this layer.',
          href: `${rotationHref}#layer-${layer.id}`,
          actionLabel: 'Add responders',
          icon: Users,
        });
      } else if (layer.users.length === 1) {
        items.push({
          id: `single-${layer.id}`,
          tone: 'elevated',
          title: `“${layer.name}” has only 1 responder`,
          description: 'Single-person rotation increases alert fatigue and handoff risk.',
          href: `${rotationHref}#layer-${layer.id}`,
          actionLabel: 'Add backup',
          icon: Users,
        });
      }
    }

    if (activeOverrideCount > 0) {
      items.push({
        id: 'active-overrides',
        tone: 'info',
        title: `${activeOverrideCount} temporary override${activeOverrideCount === 1 ? '' : 's'} active`,
        description: 'Temporary cover is currently overriding the base rotation.',
        href: overridesHref,
        actionLabel: 'View overrides',
        icon: AlertCircle,
      });
    }

    return {
      findings: items,
      gapDays: gaps,
      uniqueResponderCount: responders.size,
      restrictedCount: restricted,
    };
  }, [activeOverrideCount, layers, overridesHref, rotationHref, shifts, timeZone]);

  const actionableCount = findings.filter(
    finding => finding.tone === 'critical' || finding.tone === 'elevated'
  ).length;
  const overallTone: ToneKey = findings.some(finding => finding.tone === 'critical')
    ? 'critical'
    : findings.some(finding => finding.tone === 'elevated')
      ? 'elevated'
      : 'ok';
  const badgeTone = toneClasses(overallTone);

  const squireQuestion =
    gapDays.length > 0
      ? `Where are the coverage gaps on ${scheduleName} over the next 14 days and who can cover them?`
      : `Review coverage and workload balance for ${scheduleName}.`;

  return (
    <section
      aria-labelledby="schedule-review-heading"
      className="overflow-hidden rounded-lg border border-border bg-card shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-3 sm:px-5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="schedule-review-heading" className="text-sm font-semibold text-foreground">
              Coverage review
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
              {statusLabelFor(overallTone, actionableCount)}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Automatic 14-day check of layers, coverage gaps, and active overrides.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onCallInsightsOn && (
            <Link
              href={loadHref}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Scale className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Load & fairness</span>
            </Link>
          )}
          {squireEnabled && (
            <AskSquireQuestion
              assistantName={assistantName}
              label={gapDays.length > 0 ? `Ask ${assistantName} about gaps` : `Ask ${assistantName}`}
              question={squireQuestion}
              subject={scheduleName}
            />
          )}
        </div>
      </div>

      {findings.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs sm:px-5">
          <div className="flex items-center gap-2 text-foreground">
            <CheckCircle2 className={cn('h-4 w-4 shrink-0', toneClasses('ok').text)} aria-hidden="true" />
            <span>
              Full 14-day coverage verified across {layers.length}{' '}
              {layers.length === 1 ? 'layer' : 'layers'} ({uniqueResponderCount}{' '}
              {uniqueResponderCount === 1 ? 'responder' : 'responders'}).
            </span>
          </div>
          <Link
            href={rotationHref}
            className="text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            Inspect rotation
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {findings.slice(0, 4).map(finding => {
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
                <Link
                  href={finding.href}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>{finding.actionLabel}</span>
                  <ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/15 px-4 py-2.5 sm:px-5">
        {helpersOn ? (
          <div className="min-w-0 flex-1">
            <OnDemandExplain variant="inline" label="Explain this rotation" load={explainAction} />
          </div>
        ) : (
          <details className="min-w-0 flex-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none font-medium text-foreground/85 hover:text-foreground">
              Built-in schedule facts
            </summary>
            <ul className="mt-2 space-y-1 tabular-nums">
              <li>
                • {layers.length} {layers.length === 1 ? 'layer' : 'layers'} with{' '}
                {uniqueResponderCount} unique{' '}
                {uniqueResponderCount === 1 ? 'responder' : 'responders'}
                {restrictedCount > 0 ? ` (${restrictedCount} with restricted hours)` : ''}.
              </li>
              <li>
                • Next 14 days ({timeZone}):{' '}
                {layers.length === 0
                  ? 'cannot verify without layers'
                  : gapDays.length === 0
                    ? 'no coverage gaps detected'
                    : `${gapDays.length} day${gapDays.length === 1 ? '' : 's'} with gaps (${gapDays.slice(0, 3).join(', ')})`}.
              </li>
              <li>
                • Active overrides right now: {activeOverrideCount}.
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
