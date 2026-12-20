import { runSerializableTransaction } from '@/lib/db-utils';
import { assertPolicyActive } from '@/lib/escalation/policy-lifecycle';
import prisma from '@/lib/prisma';
import { CAPABILITIES, capabilitiesOf } from '@/lib/authorization';
import { Prisma } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { logAudit } from '@/lib/audit';
import { findServicesInMaintenance } from '@/lib/service-maintenance/windows';
import {
  getCurrentAuthorizationActor,
  getUserPermissions,
  assertAdminOrResponder,
} from '@/lib/rbac';
import { incidentReadWhere, serviceReadWhere, teamReadWhere } from '@/lib/authorization-filters';
import { assertServiceNameAvailable, UniqueNameConflictError } from '@/lib/unique-names';
import { isPrismaErrorCode } from '@/lib/prisma-errors';
import ServicesListTable from '@/components/service/ServicesListTable';
import ServicesFilters from '@/components/service/ServicesFilters';
import CreateServiceForm from '@/components/service/CreateServiceForm';
import DetailHeroBanner from '@/components/ui/DetailHeroBanner';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Server, AlertTriangle, XCircle, CheckCircle2, Boxes, Network } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/shadcn/button';
import { pageHeaderActionClass } from '@/components/patterns/PageHeader';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { activeIncidentStatuses } from '@/lib/incident-status';
import { serviceAttention } from '@/lib/services/attention';
import { resolveAccessContext } from '@/lib/access-context';
import { parsePageParam, calculatePaginationBounds } from '@/lib/pagination-parser';
import { getServiceListBadges } from '@/lib/intelligence/surfaces/service-list-badges';
import { getAiSettings } from '@/lib/intelligence/ai/settings';
import { requirePageAccess, redirectWithoutIncidentRead } from '@/lib/access/server';
import { seedShadowServicePolicy } from '@/lib/intelligence/settings/service-defaults';

export const revalidate = 0;

async function createService(formData: FormData) {
  'use server';
  let currentUser: Awaited<ReturnType<typeof assertAdminOrResponder>>;
  try {
    currentUser = await assertAdminOrResponder();
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'Unauthorized');
  }
  const rawName = formData.get('name');
  const description = formData.get('description') as string;
  const region = formData.get('region') as string;
  const slaTier = formData.get('slaTier') as string;
  const teamId = formData.get('teamId') as string;
  const escalationPolicyId = formData.get('escalationPolicyId') as string;
  const name = typeof rawName === 'string' ? rawName : '';

  // Same rule as moving a service: non-admins may only use a team they belong to.
  // This also turns an unknown teamId into a message instead of an FK 500.
  if (teamId) {
    const team = await prisma.team.findFirst({
      where: {
        id: teamId,
        ...(capabilitiesOf(currentUser).includes(CAPABILITIES.ADMIN_MANAGE)
          ? {}
          : { members: { some: { userId: currentUser.id } } }),
      },
      select: { id: true },
    });
    if (!team) redirect('/services?error=invalid-team');
  }

  try {
    const normalizedName = await assertServiceNameAvailable(name);

    const service = await runSerializableTransaction(async tx => {
      if (escalationPolicyId) await assertPolicyActive(tx, escalationPolicyId);
      const created = await tx.service.create({
        data: {
          name: normalizedName,
          description,
          region: region || null,
          slaTier: slaTier || null,
          teamId: teamId || undefined,
          escalationPolicyId: escalationPolicyId || undefined,
        },
      });
      await logAudit(
        {
          action: 'service.created',
          entityType: 'SERVICE',
          entityId: created.id,
          actorId: currentUser.id,
          details: { name: normalizedName, teamId: teamId || null },
        },
        tx
      );
      return created;
    });
    await seedShadowServicePolicy(service.id, { actorId: currentUser.id, source: 'UI' });

    revalidatePath('/services');
    revalidatePath('/audit');
    redirect('/services');
  } catch (error) {
    // P2002: a concurrent create took the name after the pre-check.
    if (error instanceof UniqueNameConflictError || isPrismaErrorCode(error, 'P2002')) {
      redirect('/services?error=duplicate-service');
    }

    throw error;
  }
}

const ITEMS_PER_PAGE = 20;

type ServicesPageProps = {
  searchParams: Promise<{
    search?: string;
    status?: string;
    team?: string;
    sort?: string;
    error?: string;
    page?: string;
    create?: string;
  }>;
};

export default async function ServicesPage({ searchParams }: ServicesPageProps) {
  await requirePageAccess('/services');
  await redirectWithoutIncidentRead();
  const params = await searchParams;
  const searchQuery = typeof params?.search === 'string' ? params.search.trim() : '';
  const statusFilter = typeof params?.status === 'string' ? params.status : 'all';
  const teamFilter = typeof params?.team === 'string' ? params.team : '';
  const sortBy = typeof params?.sort === 'string' ? params.sort : 'name_asc';
  const errorCode = typeof params?.error === 'string' ? params.error : '';
  const openCreate = params?.create === '1';
  const requestedPage = parsePageParam(params?.page);

  const [permissions, actor] = await Promise.all([
    getUserPermissions(),
    getCurrentAuthorizationActor(),
  ]);
  const serviceAccess = serviceReadWhere(actor);
  const incidentAccess = incidentReadWhere(actor);
  const canCreateService = permissions.isAdminOrResponder;

  // Build where clause for filtering
  const nonStatusConditions: Prisma.ServiceWhereInput[] = [];
  if (searchQuery) {
    nonStatusConditions.push({
      OR: [
        { name: { contains: searchQuery, mode: 'insensitive' as const } },
        { description: { contains: searchQuery, mode: 'insensitive' as const } },
      ],
    });
  }
  if (teamFilter) nonStatusConditions.push({ teamId: teamFilter });
  const selectedNonStatusWhere: Prisma.ServiceWhereInput =
    nonStatusConditions.length > 0 ? { AND: nonStatusConditions } : {};
  const baseWhere: Prisma.ServiceWhereInput = {
    AND: [serviceAccess, selectedNonStatusWhere],
  };
  const statusConditions: Prisma.ServiceWhereInput[] = [];
  if (statusFilter !== 'all') {
    const active = {
      status: { in: activeIncidentStatuses() },
    };
    if (statusFilter === 'CRITICAL') {
      statusConditions.push({
        incidents: { some: { AND: [incidentAccess, { ...active, urgency: 'HIGH' }] } },
      });
    } else if (statusFilter === 'DEGRADED') {
      statusConditions.push({
        AND: [
          { incidents: { some: { AND: [incidentAccess, active] } } },
          { incidents: { none: { AND: [incidentAccess, { ...active, urgency: 'HIGH' }] } } },
        ],
      });
    } else if (statusFilter === 'OPERATIONAL') {
      statusConditions.push({ incidents: { none: { AND: [incidentAccess, active] } } });
    }
  }
  const selectedWhere: Prisma.ServiceWhereInput =
    statusConditions.length > 0
      ? { AND: [selectedNonStatusWhere, ...statusConditions] }
      : selectedNonStatusWhere;
  const where: Prisma.ServiceWhereInput = { AND: [serviceAccess, selectedWhere] };

  // Build orderBy clause with deterministic tiebreaker
  let orderBy: Prisma.ServiceOrderByWithRelationInput[] = [{ name: 'asc' }, { id: 'asc' }];
  // No "status" sort: Service.status is not maintained (badges come from live incidents).
  if (sortBy === 'name_desc') {
    orderBy = [{ name: 'desc' }, { id: 'desc' }];
  }

  const isIncidentCountSort = sortBy === 'incidents_desc' || sortBy === 'incidents_asc';
  // Ranking reads three small fields per service, so the whole filtered set is ranked up to this bound.
  const ATTENTION_RANK_LIMIT = 20_000;

  const active = {
    status: { in: activeIncidentStatuses() },
  };
  const [
    accessContext,
    teams,
    policies,
    matchingServices,
    aiEnabled,
    operationalCount,
    degradedCount,
    criticalCount,
  ] = await Promise.all([
    resolveAccessContext(actor),
    prisma.team.findMany({ where: teamReadWhere(actor), orderBy: { name: 'asc' } }),
    canCreateService
      ? prisma.escalationPolicy.findMany({
          where: { archivedAt: null },
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([]),
    prisma.service.count({ where }),
    getAiSettings()
      .then(settings => settings.enabled)
      .catch(() => false),
    prisma.service.count({
      where: { AND: [baseWhere, { incidents: { none: { AND: [incidentAccess, active] } } }] },
    }),
    prisma.service.count({
      where: {
        AND: [
          baseWhere,
          { incidents: { some: { AND: [incidentAccess, active] } } },
          { incidents: { none: { AND: [incidentAccess, { ...active, urgency: 'HIGH' }] } } },
        ],
      },
    }),
    prisma.service.count({
      where: {
        AND: [
          baseWhere,
          { incidents: { some: { AND: [incidentAccess, { ...active, urgency: 'HIGH' }] } } },
        ],
      },
    }),
  ]);
  // "Needs attention" ranks at most ATTENTION_RANK_LIMIT services, so page only over what was ranked.
  const totalFilteredItems =
    sortBy === 'attention' ? Math.min(matchingServices, ATTENTION_RANK_LIMIT) : matchingServices;

  const pagination = calculatePaginationBounds({
    totalItems: totalFilteredItems,
    page: requestedPage,
    pageSize: ITEMS_PER_PAGE,
  });
  const currentPage = pagination.page;
  const totalPages = pagination.totalPages;

  const serviceSelect = {
    id: true,
    name: true,
    description: true,
    region: true,
    slaTier: true,
    status: true,
    team: true,
    policy: { select: { id: true, name: true } },
  } as const;

  type ServiceItem = Prisma.ServiceGetPayload<{ select: typeof serviceSelect }>;
  let services: ServiceItem[] = [];

  const activeIncidentCondition = {
    AND: [incidentAccess, { status: { in: activeIncidentStatuses() } }],
  };

  // "Needs attention": score every matching service from three grouped reads, then page the ranking.
  const attentionReasons = new Map<string, string[]>();
  if (sortBy === 'attention') {
    // shortcut: ranks at most ATTENTION_RANK_LIMIT services; past that, rank in SQL.
    const [candidates, byUrgency, unassigned] = await Promise.all([
      prisma.service.findMany({
        where,
        take: ATTENTION_RANK_LIMIT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          escalationPolicyId: true,
          _count: { select: { integrations: { where: { enabled: true } } } },
        },
      }),
      prisma.incident.groupBy({
        by: ['serviceId', 'urgency'],
        where: { AND: [activeIncidentCondition, { service: where }] },
        _count: { serviceId: true },
      }),
      prisma.incident.groupBy({
        by: ['serviceId'],
        where: { AND: [activeIncidentCondition, { service: where }, { assigneeId: null }] },
        _count: { serviceId: true },
      }),
    ]);
    const unassignedBy = new Map(unassigned.map(row => [row.serviceId, row._count.serviceId]));
    const openBy = new Map<string, { HIGH: number; MEDIUM: number; LOW: number }>();
    for (const row of byUrgency) {
      const open = openBy.get(row.serviceId) ?? { HIGH: 0, MEDIUM: 0, LOW: 0 };
      open[row.urgency] = row._count.serviceId;
      openBy.set(row.serviceId, open);
    }
    const ranked = candidates
      .map((candidate, index) => {
        const attention = serviceAttention({
          open: openBy.get(candidate.id) ?? { HIGH: 0, MEDIUM: 0, LOW: 0 },
          unassignedOpen: unassignedBy.get(candidate.id) ?? 0,
          hasEscalationPolicy: Boolean(candidate.escalationPolicyId),
          integrationCount: candidate._count.integrations,
        });
        attentionReasons.set(candidate.id, attention.reasons);
        return { id: candidate.id, score: attention.score, index };
      })
      // Highest score first; ties keep name order.
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(pagination.skip, pagination.skip + pagination.take)
      .map(row => row.id);
    const rows = new Map(
      (await prisma.service.findMany({ where: { id: { in: ranked } }, select: serviceSelect })).map(
        row => [row.id, row]
      )
    );
    services = ranked.map(id => rows.get(id)).filter((s): s is ServiceItem => Boolean(s));
  } else if (!isIncidentCountSort) {
    services = await prisma.service.findMany({
      where,
      skip: pagination.skip,
      take: pagination.take,
      select: serviceSelect,
      orderBy,
    });
  } else if (sortBy === 'incidents_desc') {
    // Services with active incidents (> 0) come first, ordered descending
    const activeCondition: Prisma.ServiceWhereInput = {
      AND: [where, { incidents: { some: activeIncidentCondition } }],
    };
    const zeroCondition: Prisma.ServiceWhereInput = {
      AND: [where, { incidents: { none: activeIncidentCondition } }],
    };

    const activeCount = await prisma.service.count({ where: activeCondition });

    if (pagination.skip < activeCount) {
      const neededActive = Math.min(pagination.take, activeCount - pagination.skip);
      const activeIncidentGroups = await prisma.incident.groupBy({
        by: ['serviceId'],
        where: {
          AND: [incidentAccess, { status: { in: activeIncidentStatuses() } }, { service: where }],
        },
        _count: { serviceId: true },
        orderBy: [{ _count: { serviceId: 'desc' } }, { serviceId: 'asc' }],
        skip: pagination.skip,
        take: neededActive,
      });

      const activeIdsOnPage = activeIncidentGroups.map(g => g.serviceId);
      const activeServices = await prisma.service.findMany({
        where: { id: { in: activeIdsOnPage } },
        select: serviceSelect,
      });
      const serviceMap = new Map(activeServices.map(s => [s.id, s]));
      const sortedActiveServices = activeIdsOnPage
        .map(id => serviceMap.get(id))
        .filter((s): s is ServiceItem => Boolean(s));

      const remainingSlots = pagination.take - sortedActiveServices.length;
      if (remainingSlots > 0) {
        const zeroIncidentServices = await prisma.service.findMany({
          where: zeroCondition,
          take: remainingSlots,
          select: serviceSelect,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        });
        services = [...sortedActiveServices, ...zeroIncidentServices];
      } else {
        services = sortedActiveServices;
      }
    } else {
      // Entire page falls into 0-incident services
      const zeroSkip = pagination.skip - activeCount;
      services = await prisma.service.findMany({
        where: zeroCondition,
        skip: zeroSkip,
        take: pagination.take,
        select: serviceSelect,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
    }
  } else {
    // sortBy === 'incidents_asc': 0-incident services come first
    const zeroCondition: Prisma.ServiceWhereInput = {
      AND: [where, { incidents: { none: activeIncidentCondition } }],
    };
    const zeroIncidentCount = await prisma.service.count({ where: zeroCondition });

    if (pagination.skip < zeroIncidentCount) {
      const zeroServices = await prisma.service.findMany({
        where: zeroCondition,
        skip: pagination.skip,
        take: pagination.take,
        select: serviceSelect,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });

      const remainingSlots = pagination.take - zeroServices.length;
      if (remainingSlots > 0) {
        const activeIncidentGroups = await prisma.incident.groupBy({
          by: ['serviceId'],
          where: {
            AND: [incidentAccess, { status: { in: activeIncidentStatuses() } }, { service: where }],
          },
          _count: { serviceId: true },
          orderBy: [{ _count: { serviceId: 'asc' } }, { serviceId: 'asc' }],
          take: remainingSlots,
        });
        const activeIds = activeIncidentGroups.map(g => g.serviceId);
        const activeServices = await prisma.service.findMany({
          where: { id: { in: activeIds } },
          select: serviceSelect,
        });
        const serviceMap = new Map(activeServices.map(s => [s.id, s]));
        const sortedActive = activeIds
          .map(id => serviceMap.get(id))
          .filter((s): s is ServiceItem => Boolean(s));
        services = [...zeroServices, ...sortedActive];
      } else {
        services = zeroServices;
      }
    } else {
      // Entire page falls into active services
      const activeSkip = pagination.skip - zeroIncidentCount;
      const activeIncidentGroups = await prisma.incident.groupBy({
        by: ['serviceId'],
        where: {
          AND: [incidentAccess, { status: { in: activeIncidentStatuses() } }, { service: where }],
        },
        _count: { serviceId: true },
        orderBy: [{ _count: { serviceId: 'asc' } }, { serviceId: 'asc' }],
        skip: activeSkip,
        take: pagination.take,
      });
      const activeIdsOnPage = activeIncidentGroups.map(g => g.serviceId);
      const activeServices = await prisma.service.findMany({
        where: { id: { in: activeIdsOnPage } },
        select: serviceSelect,
      });
      const serviceMap = new Map(activeServices.map(s => [s.id, s]));
      services = activeIdsOnPage
        .map(id => serviceMap.get(id))
        .filter((s): s is ServiceItem => Boolean(s));
    }
  }

  const { calculateActorSLAMetrics } = await import('@/lib/actor-metrics');
  const slaWindowDays = 30;
  const serviceIds = services.map(s => s.id);
  // Optional intelligence badges, SLA metrics, and maintenance status are independent.
  const [intelligenceBadges, slaMetrics, inMaintenance] = await Promise.all([
    getServiceListBadges(serviceIds, actor).catch(
      () => ({}) as Awaited<ReturnType<typeof getServiceListBadges>>
    ),
    calculateActorSLAMetrics(actor, {
      windowDays: slaWindowDays,
      includeActiveIncidents: true,
      serviceId: serviceIds,
    }).catch(err => {
      console.error('Failed to load SLA metrics for services:', err);
      return null;
    }),
    findServicesInMaintenance(serviceIds),
  ]);
  const slaServiceMap = new Map((slaMetrics?.serviceMetrics || []).map(s => [s.id, s]));
  const metricDataState = slaMetrics ? ('available' as const) : ('unavailable' as const);

  const paginatedServices = services.map(service => {
    const slaData = slaServiceMap.get(service.id);
    // Without SLA data, a status filter already proved each row's live status from
    // incidents; Service.status is a rarely written column and only a last resort.
    const filteredStatus = ['OPERATIONAL', 'DEGRADED', 'CRITICAL'].includes(statusFilter)
      ? statusFilter
      : null;
    const dynamicStatus = (slaData?.dynamicStatus ||
      filteredStatus ||
      service.status ||
      'OPERATIONAL') as 'OPERATIONAL' | 'DEGRADED' | 'CRITICAL';
    const openIncidentCount = slaData?.activeCount ?? 0;
    const hasCritical = (slaData?.criticalCount ?? 0) > 0;
    const incidentCount = slaData?.count ?? 0;
    const rawBadges = intelligenceBadges[service.id];
    const filteredBadges = rawBadges
      ? {
          ...rawBadges,
          noiseMode: aiEnabled ? rawBadges.noiseMode : undefined,
        }
      : undefined;
    const normalizedBadges =
      filteredBadges &&
      (filteredBadges.maintenance || filteredBadges.sloBurning || filteredBadges.noiseMode)
        ? filteredBadges
        : undefined;

    return {
      ...service,
      dynamicStatus,
      openIncidentCount,
      hasCritical,
      incidentCount,
      metricDataState,
      intelligenceBadges: normalizedBadges,
      maintenanceTitle: inMaintenance.get(service.id)?.title ?? null,
      attentionReasons: attentionReasons.get(service.id),
    };
  });
  // Same scope as the health stats beside it (they ignore the status filter and partition the set).
  const totalServices = operationalCount + degradedCount + criticalCount;
  const hasActiveFilters = Boolean(
    searchQuery || (statusFilter && statusFilter !== 'all') || teamFilter
  );
  const buildServicesHref = (nextStatus: string) => {
    const p = new URLSearchParams();
    if (searchQuery) p.set('search', searchQuery);
    if (nextStatus !== 'all') p.set('status', nextStatus);
    if (teamFilter) p.set('team', teamFilter);
    if (sortBy && sortBy !== 'name_asc') p.set('sort', sortBy);
    const qs = p.toString();
    return qs ? `/services?${qs}` : '/services';
  };

  return (
    <div className="w-full space-y-5">
      {/* Centralized Hero Banner */}
      <DetailHeroBanner
        tag="Infrastructure Directory"
        title="Services"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" className={`gap-1.5 ${pageHeaderActionClass}`}>
              <Link href="/services/graph">
                <Network className="h-3.5 w-3.5" aria-hidden />
                Service graph
              </Link>
            </Button>
            <Button asChild size="sm" className={`gap-1.5 ${pageHeaderActionClass}`}>
              <Link href="/services/business">
                <Boxes className="h-3.5 w-3.5" aria-hidden />
                Business services
              </Link>
            </Button>
            {canCreateService && (
              <CreateServiceForm
                teams={teams}
                policies={policies}
                createAction={createService}
                defaultOpen={openCreate}
              />
            )}
          </div>
        }
        icon={
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 text-primary-foreground ring-1 ring-inset ring-primary-foreground/20">
            <Server className="h-6 w-6" aria-hidden="true" />
          </div>
        }
        subtitle={
          <p className="text-xs text-primary-foreground/85 leading-relaxed">
            Monitor real-time service health, SLA compliance, and incident response routing.
          </p>
        }
        stats={[
          {
            label: 'Total Services',
            value: totalServices,
            href: buildServicesHref('all'),
            active: statusFilter === 'all',
            icon: <Server className="h-3.5 w-3.5" />,
          },
          {
            label: 'Operational',
            value: operationalCount,
            href: buildServicesHref('OPERATIONAL'),
            active: statusFilter === 'OPERATIONAL',
            icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-200" />,
            valueClassName: 'text-emerald-200',
          },
          {
            label: 'Degraded',
            value: degradedCount,
            href: buildServicesHref('DEGRADED'),
            active: statusFilter === 'DEGRADED',
            icon: <AlertTriangle className="h-3.5 w-3.5 text-amber-200" />,
            valueClassName: degradedCount > 0 ? 'text-amber-200' : undefined,
          },
          {
            label: 'Critical',
            value: criticalCount,
            href: buildServicesHref('CRITICAL'),
            active: statusFilter === 'CRITICAL',
            icon: <XCircle className="h-3.5 w-3.5 text-rose-200" />,
            valueClassName: criticalCount > 0 ? 'text-rose-200' : undefined,
          },
        ]}
      />

      <div className="space-y-4 md:space-y-5">
        {/* Error Alert */}
        {errorCode === 'duplicate-service' && (
          <Alert variant="destructive">
            <XCircle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>Error</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>A service with this name already exists. Please choose a unique name.</span>
              <Link
                href="/services"
                className="font-medium underline underline-offset-2 hover:opacity-80"
              >
                Dismiss
              </Link>
            </AlertDescription>
          </Alert>
        )}

        {errorCode === 'invalid-team' && (
          <Alert variant="destructive">
            <XCircle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>Error</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>You can only create services in a team you belong to.</span>
              <Link
                href="/services"
                className="font-medium underline underline-offset-2 hover:opacity-80"
              >
                Dismiss
              </Link>
            </AlertDescription>
          </Alert>
        )}

        {/* Filters */}
        <ServicesFilters
          currentSearch={searchQuery}
          currentStatus={statusFilter}
          currentTeam={teamFilter}
          currentSort={sortBy}
          statusCounts={{
            total: totalServices,
            OPERATIONAL: operationalCount,
            DEGRADED: degradedCount,
            CRITICAL: criticalCount,
          }}
          teams={teams}
        />

        {/* Services List Table */}
        <ServicesListTable
          services={paginatedServices}
          canManageServices={canCreateService}
          showNoiseControls={aiEnabled}
          currentSort={sortBy}
          hasActiveFilters={hasActiveFilters}
          emptyState={
            accessContext.mode === 'NONE'
              ? {
                  title: 'No services are available to your account',
                  description:
                    'Your account currently has no team assignment. Ask an administrator for service access.',
                }
              : accessContext.mode === 'SCOPED'
                ? {
                    title: 'No services in your accessible scope',
                    description: 'No services match your team scope and active filters.',
                  }
                : undefined
          }
          pagination={{
            currentPage,
            totalPages,
            totalItems: totalFilteredItems,
            itemsPerPage: ITEMS_PER_PAGE,
          }}
        />

        <Card className="bg-muted/40 border-dashed">
          <CardContent className="p-5 text-sm text-muted-foreground">
            Service health reflects real-time monitoring and incident activity. Active counts
            exclude snoozed and suppressed incidents.
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
