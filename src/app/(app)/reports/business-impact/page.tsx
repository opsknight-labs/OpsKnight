import type { Metadata } from 'next';
import { Suspense } from 'react';
import Link from 'next/link';
import { AlertTriangle, Boxes, CheckCircle2, Download, Settings2 } from 'lucide-react';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import ImpactBars, { hours } from '@/components/analytics/ImpactBars';
import ReportsNav from '@/components/reports/ReportsNav';
import BusinessImpactFilters from '@/components/analytics/BusinessImpactFilters';
import { KPI_CARD, KPI_GRID, KpiBody } from '@/components/analytics/KpiCard';
import { SectionCard } from '@/components/analytics/SectionCard';
import { formatDuration } from '@/components/analytics/format';
import { EmptyState, PageHeader } from '@/components/patterns';
import { pageHeaderActionClass } from '@/components/patterns/PageHeader';
import { Button } from '@/components/ui/shadcn/button';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { requirePageAccess } from '@/lib/access/server';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';
import { teamReadWhere } from '@/lib/authorization-filters';
import {
  IMPACT_REPORT_LIMIT,
  getBusinessImpactReport,
  impactReportSearch,
  parseImpactReportParams,
} from '@/lib/business-services/impact-report';
import { formatMoney } from '@/lib/business-services/impact-cost';
import prisma from '@/lib/prisma';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { cn } from '@/lib/utils';
import TierBadge from '@/components/business-service/TierBadge';
import OnDemandExplain from '@/components/intelligence/OnDemandExplain';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { periodReviewAction } from './helper-actions';

export const metadata: Metadata = { title: 'Business impact | OpsKnight' };
export const dynamic = 'force-dynamic';

const head =
  'h-9 px-2.5 sm:px-3 text-left text-xs font-medium text-muted-foreground whitespace-nowrap';
const num = 'px-2.5 sm:px-3 py-2 text-right tabular-nums';

const uptime = (value: number) =>
  value >= 100 ? '100%' : `${(Math.floor(value * 100) / 100).toFixed(2)}%`;
const minutes = (value: number | null) => (value === null ? '—' : formatDuration(value * 60_000));

/**
 * Business impact report: per business service uptime, incidents, MTTA/MTTR, impacted time and the
 * member that hurt most, from the business-service engine (union of impact intervals).
 */
export default async function BusinessImpactPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/reports/business-impact');
  const [actor, raw] = await Promise.all([getCurrentAuthorizationActor(), searchParams]);
  const params = parseImpactReportParams(raw);
  const [report, teams, helpersOn, aiStatus] = await Promise.all([
    getBusinessImpactReport(actor, params),
    prisma.team.findMany({
      where: teamReadWhere(actor),
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 500,
    }),
    opsHelpersOn().catch(() => false),
    getAiPublicStatus().catch(() => null),
  ]);
  // The effective capabilities (custom role and grants included), as the export route checks.
  const canExport = actorHasCapability(actor, CAPABILITIES.REPORT_EXPORT);
  const canManageAi = actorHasCapability(actor, CAPABILITIES.INTELLIGENCE_MANAGE);
  const search = impactReportSearch(params);
  const rows = report.rows;
  const impacted = rows.filter(row => row.stats.impactMinutes > 0);
  const totalImpact = rows.reduce((sum, row) => sum + row.stats.impactMinutes, 0);
  const average = rows.length
    ? rows.reduce((sum, row) => sum + row.stats.uptimePercent, 0) / rows.length
    : null;
  const worst = rows.length
    ? rows.reduce((low, row) => (row.stats.uptimePercent < low.stats.uptimePercent ? row : low))
    : null;

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader
        eyebrow="Reliability insights"
        title="Business impact"
        description="How incidents affected each business service: uptime, response times and impacted hours."
        icon={Boxes}
        primaryAction={
          canExport ? (
            <Button asChild size="sm" className={pageHeaderActionClass}>
              <a href={`/api/insights/business-impact/export${search ? `?${search}` : ''}`}>
                <Download className="h-4 w-4" aria-hidden />
                Export CSV
              </a>
            </Button>
          ) : undefined
        }
      />
      <Suspense fallback={<div className="h-10 border-b border-border" aria-hidden />}>
        <ReportsNav />
      </Suspense>
      <BusinessImpactFilters params={params} teams={teams} />
      {report.truncated && (
        <InlineNotice tone="info">
          Showing the first {IMPACT_REPORT_LIMIT} business services. Filter by team or tier to see
          the rest.
        </InlineNotice>
      )}
      {rows.length === 0 ? (
        <EmptyState
          variant="card"
          icon={<Boxes className="h-6 w-6" aria-hidden="true" />}
          title="No business services in this view"
          description="Business services you can access appear here. Clear the team or tier filter, or create one."
          primaryAction={
            params.teamId || params.tier || params.days !== 30 || params.sort === 'cost' ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button asChild size="sm">
                  <Link href="/reports/business-impact">Clear filters</Link>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <Link href="/services/business">Business services</Link>
                </Button>
              </div>
            ) : (
              <Button asChild variant="outline" size="sm">
                <Link href="/services/business">Business services</Link>
              </Button>
            )
          }
        />
      ) : (
        <>
          <div className={KPI_GRID}>
            <div className={KPI_CARD}>
              <KpiBody
                label="Impacted services"
                value={`${impacted.length} of ${rows.length}`}
                meta={`Last ${params.days} days`}
              />
            </div>
            <div className={KPI_CARD}>
              <KpiBody
                label="Impacted hours"
                value={hours(totalImpact)}
                empty={totalImpact === 0}
                meta="Summed across services"
              />
            </div>
            <div className={KPI_CARD}>
              <KpiBody
                label="Average uptime"
                value={average === null ? '—' : uptime(average)}
                empty={average === null}
              />
            </div>
            <div className={KPI_CARD}>
              <KpiBody
                label="Lowest uptime"
                value={worst ? uptime(worst.stats.uptimePercent) : '—'}
                empty={!worst}
                meta={worst ? <span className="truncate">{worst.name}</span> : undefined}
              />
            </div>
          </div>
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-2xs"
            data-testid="business-impact-ai-bar"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 text-muted-foreground">
              {impacted.length === 0 && (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-status-ok" aria-hidden="true" />
              )}
              <span className="truncate tabular-nums">
                {impacted.length > 0 && worst
                  ? `${impacted.length} of ${rows.length} impacted (${hours(totalImpact)}) · lowest: ${worst.name} (${uptime(worst.stats.uptimePercent)})`
                  : `All ${rows.length} business ${rows.length === 1 ? 'service held' : 'services held'} 100% uptime over ${params.days}d`}
              </span>
            </div>

            {helpersOn && impacted.length > 0 && (
              <OnDemandExplain
                key={search}
                variant="inline"
                fullWidthExpand
                label="What drove this period"
                load={periodReviewAction.bind(null, search)}
              />
            )}

            {!helpersOn && canManageAi && (
              <Link
                href="/settings/intelligence"
                className="inline-flex h-8 shrink-0 items-center gap-1 text-2xs font-medium text-muted-foreground hover:text-foreground"
              >
                <Settings2 className="h-3 w-3" aria-hidden="true" />
                <span>Enable AI</span>
              </Link>
            )}

            {aiStatus?.squireEnabled && (
              <AskSquireQuestion
                assistantName={aiStatus.squireName}
                label={`Ask ${aiStatus.squireName}`}
                question={
                  worst && impacted.length > 0
                    ? `What drove business service impact over the last ${params.days} days (worst: ${worst.name} at ${uptime(worst.stats.uptimePercent)} uptime), and which member services need attention?`
                    : `Review business service reliability over the last ${params.days} days.`
                }
                subject="business impact"
                className="h-8 shrink-0 px-2.5 text-xs"
              />
            )}
          </div>
          <SectionCard
            id="impact-bars"
            title="Impacted hours"
            description="The ten most affected business services in this period"
          >
            <ImpactBars rows={rows} />
          </SectionCard>
          <SectionCard
            id="impact-table"
            title="Business services"
            description="Uptime counts overlapping incidents once. Worst member is the member service whose own incidents impacted the service longest."
            flush
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b">
                  <tr>
                    <th scope="col" className={head}>
                      Business service
                    </th>
                    <th scope="col" className={cn(head, 'hidden md:table-cell')}>
                      Owner
                    </th>
                    <th scope="col" className={cn(head, 'text-right')}>
                      Uptime
                    </th>
                    <th scope="col" className={cn(head, 'text-right')}>
                      Incidents
                    </th>
                    <th scope="col" className={cn(head, 'hidden text-right sm:table-cell')}>
                      MTTA
                    </th>
                    <th scope="col" className={cn(head, 'hidden text-right sm:table-cell')}>
                      MTTR
                    </th>
                    <th scope="col" className={cn(head, 'text-right')}>
                      Impacted
                    </th>
                    <th scope="col" className={cn(head, 'hidden text-right md:table-cell')}>
                      Est. cost
                    </th>
                    <th scope="col" className={cn(head, 'hidden lg:table-cell')}>
                      Worst member
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.id} className="border-b last:border-0 hover:bg-muted/50">
                      <td className="max-w-[10.5rem] px-2.5 py-2 sm:max-w-[16rem] sm:px-3">
                        <Link
                          href={`/services/business/${row.id}`}
                          className="block truncate font-medium text-foreground hover:underline"
                        >
                          {row.name}
                        </Link>
                        {row.criticality && (
                          <TierBadge tier={row.criticality} size="xs" className="mt-1" />
                        )}
                      </td>
                      <td className="hidden px-3 py-2 text-muted-foreground md:table-cell">
                        {row.ownerTeam?.name ?? '—'}
                      </td>
                      <td
                        className={cn(
                          num,
                          'font-semibold',
                          row.stats.uptimePercent < 99 && 'text-destructive'
                        )}
                      >
                        <span className="inline-flex items-center justify-end gap-1">
                          {row.stats.uptimePercent < 99 && (
                            <>
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                              <span className="sr-only">Below 99% uptime target: </span>
                            </>
                          )}
                          {uptime(row.stats.uptimePercent)}
                        </span>
                      </td>
                      <td className={num}>{row.stats.incidentCount}</td>
                      <td className={cn(num, 'hidden sm:table-cell')}>
                        {minutes(row.stats.mttaMinutes)}
                      </td>
                      <td className={cn(num, 'hidden sm:table-cell')}>
                        {minutes(row.stats.mttrMinutes)}
                      </td>
                      <td className={num}>{hours(row.stats.impactMinutes)}</td>
                      <td className={cn(num, 'hidden md:table-cell')}>
                        {row.estimatedCostCents === null
                          ? '—'
                          : formatMoney(row.estimatedCostCents, row.currency)}
                        {row.customersTotal !== null && (
                          <span className="block text-xs text-muted-foreground">
                            {row.customersTotal.toLocaleString('en-US')} customers
                          </span>
                        )}
                      </td>
                      <td className="hidden max-w-[14rem] px-3 py-2 lg:table-cell">
                        {row.worstMember ? (
                          <Link
                            href={`/services/${row.worstMember.id}`}
                            className="block truncate hover:underline"
                          >
                            {row.worstMember.name}
                            <span className="text-xs text-muted-foreground">
                              {' '}
                              · {hours(row.worstMember.impactMinutes)}
                            </span>
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </>
      )}
    </div>
  );
}
