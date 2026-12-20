'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { AlertCircle, AlertTriangle, CalendarX, Clock, Scale, Users } from 'lucide-react';
import CompactHealthStrip, { type CompactFinding } from '@/components/patterns/CompactHealthStrip';
import type { ToneKey } from '@/components/patterns/status-tone';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';
import { findCoverageGapDays } from '@/lib/oncall-load/coverage';

export type ReviewLayer = {
  id: string;
  name: string;
  end: string | null;
  restrictions?: { daysOfWeek?: number[]; startHour?: number; endHour?: number } | null;
  users: Array<{ userId: string }>;
};

type ScheduleReviewPanelProps = {
  scheduleId: string;
  scheduleName: string;
  timeZone: string;
  nowIso?: string;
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
  nowIso,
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
    const items: CompactFinding[] = [];
    const now = nowIso ? new Date(nowIso) : new Date();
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
          description: 'Assign responders to this layer or it will produce uncovered shifts.',
          href: `${rotationHref}#layer-${layer.id}`,
          actionLabel: 'Assign responders',
          icon: Users,
        });
      } else if (layer.users.length === 1 && layers.length === 1) {
        items.push({
          id: `single-${layer.id}`,
          tone: 'elevated',
          title: `“${layer.name}” has only 1 responder`,
          description: 'Adding a backup responder or override protects against missed pages.',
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
        title: `${activeOverrideCount} active cover ${activeOverrideCount === 1 ? 'override' : 'overrides'}`,
        description: 'Manual shift coverage changes are in effect right now.',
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
  }, [activeOverrideCount, layers, nowIso, overridesHref, rotationHref, shifts, timeZone]);

  const actionableCount = findings.filter(
    finding => finding.tone === 'critical' || finding.tone === 'elevated'
  ).length;
  const overallTone: ToneKey = findings.some(finding => finding.tone === 'critical')
    ? 'critical'
    : findings.some(finding => finding.tone === 'elevated')
      ? 'elevated'
      : 'ok';

  const squireQuestion =
    gapDays.length > 0
      ? `Where are the coverage gaps on ${scheduleName} over the next 14 days and who can cover them?`
      : `Review coverage and workload balance for ${scheduleName}.`;

  return (
    <CompactHealthStrip
      headingId="schedule-review-heading"
      title="Coverage review"
      statusLabel={statusLabelFor(overallTone, actionableCount)}
      overallTone={overallTone}
      healthySummary={
        <>
          {layers.length} {layers.length === 1 ? 'layer' : 'layers'} · {uniqueResponderCount}{' '}
          {uniqueResponderCount === 1 ? 'responder' : 'responders'} · {activeOverrideCount} active
          overrides
        </>
      }
      findings={findings}
      factsSummaryLabel="Built-in schedule facts"
      facts={[
        <span key="layers">
          {layers.length} {layers.length === 1 ? 'layer' : 'layers'} with {uniqueResponderCount}{' '}
          unique {uniqueResponderCount === 1 ? 'responder' : 'responders'}
          {restrictedCount > 0 ? ` (${restrictedCount} with restricted hours)` : ''}.
        </span>,
        <span key="gaps">
          Next 14 days ({timeZone}):{' '}
          {layers.length === 0
            ? 'cannot verify without layers'
            : gapDays.length === 0
              ? 'no coverage gaps detected'
              : `${gapDays.length} day${gapDays.length === 1 ? '' : 's'} with gaps (${gapDays.slice(0, 3).join(', ')})`}
          .
        </span>,
        <span key="overrides">Active overrides right now: {activeOverrideCount}.</span>,
      ]}
      helpersOn={helpersOn}
      explainLabel="Explain this rotation"
      explainAction={explainAction}
      squireEnabled={squireEnabled}
      assistantName={assistantName}
      squireLabel={gapDays.length > 0 ? `Ask ${assistantName} about gaps` : undefined}
      squireQuestion={squireQuestion}
      squireSubject={scheduleName}
      canManageAi={canManageAi}
      extraActions={
        onCallInsightsOn ? (
          <Link
            href={loadHref}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Scale className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Load & fairness</span>
          </Link>
        ) : undefined
      }
    />
  );
}
