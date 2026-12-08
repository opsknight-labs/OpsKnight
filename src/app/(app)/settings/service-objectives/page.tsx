import type { ReactNode } from 'react';
import { z } from 'zod/v3';
import prisma from '@/lib/prisma';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';
import { serviceObjectiveReadWhere } from '@/lib/slo/authorization';
import { SERVICE_OBJECTIVE_CONTRACT } from '@/lib/slo/contract';
import { requirePageAccess } from '@/lib/access/server';
import { AlertTriangle, CheckCircle2, Target, XCircle } from 'lucide-react';
import { SettingsPageHeader } from '@/components/settings/layout/SettingsPageHeader';
import {
  ServiceObjectiveCreate,
  ServiceObjectivesDirectory,
  type ServiceObjectiveItem,
} from '@/components/settings/ServiceObjectivesDirectory';
import { summarizeObjective } from '@/components/settings/serviceObjectiveSummary';
import ObjectiveBudgetForecast from '@/components/settings/ObjectiveBudgetForecast';
import { getObjectiveForecasts } from '@/lib/slo/forecast-loader';

export const revalidate = 0;
export default async function ServiceObjectivesPage({
  searchParams,
}: {
  searchParams: Promise<{ after?: string; create?: string }>;
}) {
  await requirePageAccess('/settings/service-objectives');
  const actor = await getCurrentAuthorizationActor();
  const query = z
    .object({
      after: z
        .string()
        .regex(/^[a-z0-9_-]{1,100}$/i)
        .optional(),
      create: z.string().optional(),
    })
    .parse(await searchParams);
  const canReadHistory = hasCapability(actor.role, CAPABILITIES.METRICS_READ_ALL);
  const activeWhere = { ...serviceObjectiveReadWhere(actor), activeTo: null };
  const [totalCount, rows] = await Promise.all([
    prisma.serviceObjective.count({ where: activeWhere }),
    prisma.serviceObjective.findMany({
      where: {
        ...activeWhere,
        ...(query.after ? { id: { gt: query.after } } : {}),
      },
      include: {
        service: { select: { name: true } },
        // Latest scheduled snapshot; shared history needs global metric visibility (as in the API).
        snapshots: {
          orderBy: { periodEnd: 'desc' },
          take: canReadHistory ? 1 : 0,
          select: { value: true, breached: true, dataState: true, periodEnd: true },
        },
      },
      orderBy: { id: 'asc' },
      take: 26,
    }),
  ]);
  // Same capability set the save action checks (custom roles and grants included).
  const admin = actorHasCapability(actor, CAPABILITIES.ADMIN_MANAGE);
  const forecasts = await getObjectiveForecasts(actor, rows.slice(0, 25));
  const items: ServiceObjectiveItem[] = rows.slice(0, 25).map(row => {
    const forecast = forecasts.get(row.id);
    return {
      id: row.id,
      lineageId: row.lineageId,
      version: row.version,
      name: row.name,
      description: row.description,
      serviceName: row.service?.name ?? null,
      metricType: row.metricType,
      target: row.target,
      comparator: row.comparator,
      windowType: row.windowType,
      windowValue: row.windowValue,
      ...summarizeObjective({
        metricType: row.metricType,
        target: row.target,
        comparator: row.comparator,
        snapshot: row.snapshots?.[0] ?? null,
        canReadHistory,
      }),
      forecast: forecast ? <ObjectiveBudgetForecast forecast={forecast} /> : undefined,
    };
  });
  const total = String(totalCount);
  const count = (health: ServiceObjectiveItem['health']) =>
    items.filter(item => item.health === health).length;
  const healthStat = (
    label: string,
    health: ServiceObjectiveItem['health'],
    icon: ReactNode,
    activeClass: string
  ) => {
    const value = count(health);
    return {
      label,
      value: canReadHistory ? value : '—',
      icon,
      valueClassName: canReadHistory && value > 0 ? activeClass : undefined,
      subtext: canReadHistory
        ? rows.length > 25 || query.after
          ? 'On this page'
          : 'Latest snapshot'
        : 'Needs global metrics',
    };
  };

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        title="Service objectives"
        icon={Target}
        description="Versioned uptime and response-time targets for services, kept separate from incident response policies."
        primaryAction={
          admin ? <ServiceObjectiveCreate defaultOpen={query.create === '1'} /> : undefined
        }
        statsPlacement="bottom"
        stats={[
          {
            label: 'Active objectives',
            value: total,
            icon: <Target className="h-4 w-4" aria-hidden="true" />,
          },
          healthStat(
            'Meeting target',
            'MEETING',
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />,
            'text-emerald-300'
          ),
          healthStat(
            'At risk',
            'AT_RISK',
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />,
            'text-amber-300'
          ),
          healthStat(
            'Breached',
            'BREACHED',
            <XCircle className="h-4 w-4" aria-hidden="true" />,
            'text-rose-300'
          ),
        ]}
      />

      <ServiceObjectivesDirectory
        items={items}
        admin={admin}
        total={total}
        firstHref={query.after ? '/settings/service-objectives' : null}
        nextHref={
          rows.length > 25
            ? `/settings/service-objectives?after=${encodeURIComponent(rows[24].id)}`
            : null
        }
      />

      <details
        aria-labelledby="objective-measurement-heading"
        className="group rounded-lg border border-border bg-card px-4 py-3 shadow-xs [&_p]:text-xs [&_p]:text-muted-foreground"
      >
        <summary
          id="objective-measurement-heading"
          className="cursor-pointer select-none text-sm font-semibold text-foreground"
        >
          How objectives are measured
        </summary>
        <div className="mt-2 space-y-1 border-t border-border/60 pt-2">
          <p>{SERVICE_OBJECTIVE_CONTRACT.windowSemantics}</p>
          <p>
            Availability measures uptime, rather than request success. MTTA and MTTR targets use
            minutes.
          </p>
          <p>{SERVICE_OBJECTIVE_CONTRACT.noData}</p>
        </div>
      </details>
    </div>
  );
}
