import { visibleIncidentSource } from '@/lib/automation/presentation/source-visibility';
import prisma from '@/lib/prisma';
import Link from 'next/link';
import { getCurrentAuthorizationActor, getUserPermissions } from '@/lib/rbac';
import {
  dashboardUserReadWhere,
  incidentReadWhere,
  serviceReadWhere,
  teamReadWhere,
} from '@/lib/authorization-filters';
import IncidentsListTable from '@/components/incident/IncidentsListTable';
import IncidentsFilters from '@/components/incident/IncidentsFilters';
import CreateIncidentButton from '@/components/incident/CreateIncidentButton';
import {
  buildIncidentOrderBy,
  buildIncidentWhere,
  incidentListSelect,
  normalizeIncidentFilter,
  normalizeIncidentSort,
  normalizeIncidentStatus,
} from '@/lib/incidents-query';
import { buildIncidentListHref } from '@/lib/incident-links';
import type { IncidentUrgency } from '@prisma/client';
import DetailHeroBanner from '@/components/ui/DetailHeroBanner';
import { AlertTriangle, User, AlertCircle, CheckCircle2, Clock, ShieldOff } from 'lucide-react';
import { RealtimeProvider } from '@/hooks/useRealtime';
import { resolveAccessContext } from '@/lib/access-context';
import { parsePageParam, calculatePaginationBounds } from '@/lib/pagination-parser';
import { normalizeIncidentPriority } from '@/lib/incidents/priority';
import { CAPABILITIES, PAGEABLE_USER_WHERE } from '@/lib/authorization';
import {
  getIncidentListBadges,
  noiseFilterWhere,
  normalizeNoiseFilter,
} from '@/lib/intelligence/incident-ux/list-badges';
import { requirePageAccess } from '@/lib/access/server';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';

export const revalidate = 0;

const ITEMS_PER_PAGE = 50;

export default async function IncidentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string;
    search?: string;
    priority?: string;
    urgency?: string;
    major?: string;
    sort?: string;
    page?: string;
    teamId?: string;
    status?: string;
    assignee?: string;
    serviceId?: string;
    createdAfter?: string;
    createdBefore?: string;
    window?: string;
    noise?: string;
  }>;
}) {
  await requirePageAccess('/incidents');
  const params = await searchParams;
  const currentFilter = normalizeIncidentFilter(params.filter);
  const currentSearch = params.search || '';
  // An unknown priority is ignored (like urgency) instead of silently matching nothing.
  const currentPriority = normalizeIncidentPriority(params.priority) ?? 'all';
  const currentUrgency = params.urgency || 'all';
  const majorOnly = params.major === 'true';
  const currentSort = normalizeIncidentSort(params.sort);
  const currentTeamId = params.teamId || 'all';
  const currentStatus = normalizeIncidentStatus(params.status);
  const currentAssignee = params.assignee;
  const currentServiceId = params.serviceId;
  const createdAfter = params.createdAfter ? new Date(params.createdAfter) : undefined;
  const createdBefore = params.createdBefore ? new Date(params.createdBefore) : undefined;
  const isResolvedView = currentFilter === 'resolved' || currentStatus === 'RESOLVED';
  // Only scope by resolution window when viewing resolved incidents so switching to active/open views never matches empty results.
  const resolvedWithin24h = isResolvedView && params.window === '24h';
  const validCreatedAfter =
    createdAfter && !Number.isNaN(createdAfter.getTime()) ? createdAfter : undefined;
  const validCreatedBefore =
    createdBefore && !Number.isNaN(createdBefore.getTime()) ? createdBefore : undefined;
  const requestedPage = parsePageParam(params.page);

  const [permissions, actor] = await Promise.all([
    getUserPermissions(),
    getCurrentAuthorizationActor(),
  ]);
  const canReadIntelligence = permissions.capabilities.includes(
    CAPABILITIES.INTELLIGENCE_SUGGESTIONS_READ
  );
  const currentNoise = canReadIntelligence ? normalizeNoiseFilter(params.noise) : null;
  const canCreateIncident = permissions.capabilities.some(
    capability => capability === 'incident.create.all' || capability === 'incident.create.scoped'
  );

  const userTeamIds = [...actor.teamIds];
  const accessContext = await resolveAccessContext(actor);

  const [allTeams, allServices] = await Promise.all([
    prisma.team.findMany({
      where: teamReadWhere(actor),
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.service.findMany({
      where: serviceReadWhere(actor),
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);

  const where = buildIncidentWhere({
    filter: currentFilter,
    search: currentSearch,
    priority: currentPriority,
    urgency: currentUrgency,
    assigneeId: actor.id,
    assignee: currentAssignee,
    serviceId: currentServiceId,
    status: currentStatus,
    createdAfter: validCreatedAfter,
    createdBefore: validCreatedBefore,
    major: majorOnly,
  });

  if (currentTeamId !== 'all') {
    where.teamId = currentTeamId === 'mine' ? { in: userTeamIds } : currentTeamId;
  }
  if (resolvedWithin24h) {
    // Matches the 24h resolved counter on LiveCommandStrip cleanly.
    // eslint-disable-next-line react-hooks/purity
    where.resolvedAt = { gte: new Date(Date.now() - 86_400_000) };
  }
  // Alerts held by a maintenance window stay out of the default view (as incident.io
  // does); the Suppressed filter still lists them.
  if (currentFilter === 'all' && !currentStatus) {
    where.NOT = { status: 'SUPPRESSED', maintenanceWindowId: { not: null } };
  }
  const effectiveWhere = {
    AND: [
      incidentReadWhere(actor),
      where,
      ...(currentNoise ? [noiseFilterWhere(currentNoise)] : []),
    ],
  };

  const orderBy = buildIncidentOrderBy(currentSort);

  const statsBase = {
    search: currentSearch,
    priority: currentPriority,
    urgency: currentUrgency,
    assigneeId: actor.id,
    assignee: currentAssignee,
    serviceId: currentServiceId,
    createdAfter: validCreatedAfter,
    createdBefore: validCreatedBefore,
  };

  // Optimized: Use groupBy for status counts instead of 5 separate count() queries
  const baseWhere = buildIncidentWhere({ filter: 'all', ...statsBase });
  if (currentTeamId !== 'all') {
    baseWhere.teamId = currentTeamId === 'mine' ? { in: userTeamIds } : currentTeamId;
  }
  const effectiveBaseWhere = { AND: [incidentReadWhere(actor), baseWhere] };
  const mineWhere = buildIncidentWhere({ filter: 'mine', ...statsBase });
  if (currentTeamId !== 'all') {
    mineWhere.teamId = currentTeamId === 'mine' ? { in: userTeamIds } : currentTeamId;
  }
  const [statusCounts, mineCount] = await Promise.all([
    // Single groupBy query for all status counts
    prisma.incident.groupBy({
      by: ['status'],
      where: effectiveBaseWhere,
      _count: { _all: true },
    }),
    // Separate query for "mine" since it has additional assigneeId filter
    prisma.incident.count({ where: { AND: [incidentReadWhere(actor), mineWhere] } }),
  ]);

  // Aggregate status counts from groupBy result
  const statusCountMap = new Map(statusCounts.map(s => [s.status, s._count._all]));
  const activeCount = (statusCountMap.get('OPEN') || 0) + (statusCountMap.get('ACKNOWLEDGED') || 0);
  const resolvedCount = statusCountMap.get('RESOLVED') || 0;
  const snoozedCount = statusCountMap.get('SNOOZED') || 0;
  const suppressedCount = statusCountMap.get('SUPPRESSED') || 0;

  // Count, page of incidents and the assignee list are independent, so fetch them in
  // parallel (this runs on every search/filter change). The page is fetched for the
  // requested page up front and refetched only when it turns out to be out of range.
  const listQuery = (skip: number, take: number) =>
    prisma.incident.findMany({
      where: effectiveWhere,
      select: incidentListSelect,
      orderBy,
      skip,
      take,
    });
  const requested = calculatePaginationBounds({
    totalItems: Number.MAX_SAFE_INTEGER,
    page: requestedPage,
    pageSize: ITEMS_PER_PAGE,
  });
  const [totalCount, requestedIncidents, users, aiStatus] = await Promise.all([
    prisma.incident.count({ where: effectiveWhere }),
    listQuery(requested.skip, requested.take),
    canCreateIncident
      ? prisma.user.findMany({
          where: {
            AND: [{ status: 'ACTIVE' }, PAGEABLE_USER_WHERE, dashboardUserReadWhere(actor)],
          },
          select: { id: true, name: true, email: true, avatarUrl: true, gender: true },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([]),
    getAiPublicStatus().catch(() => null),
  ]);
  const pagination = calculatePaginationBounds({
    totalItems: totalCount,
    page: requestedPage,
    pageSize: ITEMS_PER_PAGE,
  });
  const currentPage = pagination.page;
  const totalPages = pagination.totalPages;

  const storedIncidents =
    pagination.skip === requested.skip
      ? requestedIncidents
      : await listQuery(pagination.skip, pagination.take);

  const intelligenceBadges = canReadIntelligence
    ? await getIncidentListBadges(
        storedIncidents.map(incident => incident.id),
        actor
      )
    : {};

  const incidents = storedIncidents.map(incident =>
    visibleIncidentSource(
      incident.automationDecision?.mode === 'LIVE' && incident.automationDecision.escalationPolicyId
        ? // Pinned policy: its size is unknown here, so the badge shows no step count.
          { ...incident, service: { ...incident.service, policy: null } }
        : incident,
      permissions.capabilities.includes('incident.sensitive.read')
    )
  );

  const isMineActive = currentFilter === 'mine';
  const isActiveActive =
    currentFilter === 'all_open' ||
    Boolean(
      currentFilter === 'all' &&
      currentStatus &&
      (currentStatus === 'OPEN' || currentStatus === 'ACKNOWLEDGED')
    );
  const isResolvedActive = currentFilter === 'resolved' || currentStatus === 'RESOLVED';
  const isSnoozedActive = currentFilter === 'snoozed' || currentStatus === 'SNOOZED';
  const isSuppressedActive = currentFilter === 'suppressed' || currentStatus === 'SUPPRESSED';

  const baseDrilldown = {
    search: currentSearch || undefined,
    urgency: currentUrgency !== 'all' ? (currentUrgency as IncidentUrgency) : undefined,
    priority: currentPriority,
    sort: currentSort,
    teamId: currentTeamId !== 'all' ? currentTeamId : undefined,
    serviceId: currentServiceId !== 'all' ? currentServiceId : undefined,
    assignee: currentAssignee,
    createdAfter: params.createdAfter,
    createdBefore: params.createdBefore,
    major: majorOnly,
    noise: currentNoise ?? undefined,
  };

  const drilldownScope = [
    currentStatus
      ? `Status: ${currentStatus === 'OPEN' ? 'Triggered' : currentStatus.toLowerCase()}`
      : currentFilter !== 'all'
        ? currentFilter === 'mine'
          ? 'Filter: Mine'
          : `Status: ${
              currentFilter === 'all_open'
                ? 'Active'
                : currentFilter === 'resolved'
                  ? 'Resolved'
                  : currentFilter === 'snoozed'
                    ? 'Snoozed'
                    : currentFilter === 'suppressed'
                      ? 'Suppressed'
                      : currentFilter === 'open'
                        ? 'Triggered'
                        : currentFilter === 'acknowledged'
                          ? 'Acknowledged'
                          : currentFilter === 'muted'
                            ? 'Muted'
                            : currentFilter
            }`
        : null,
    currentAssignee
      ? currentAssignee.toLowerCase() === 'unassigned'
        ? 'Assignee: Unassigned'
        : 'Assignee: Specific responder'
      : null,
    currentServiceId ? 'Service: Specific service' : null,
    validCreatedAfter ? `Created after: ${validCreatedAfter.toISOString().slice(0, 10)}` : null,
    validCreatedBefore ? `Created before: ${validCreatedBefore.toISOString().slice(0, 10)}` : null,
    resolvedWithin24h ? 'Resolved: Last 24h' : null,
  ].filter((value): value is string => Boolean(value));
  // Chip/search filters, named alongside the drill-down so the strip lists every active filter.
  const filterScope = [
    majorOnly ? 'Major only' : null,
    currentSearch ? `Search: "${currentSearch}"` : null,
    currentPriority !== 'all' ? `Priority: ${currentPriority}` : null,
    currentUrgency !== 'all' ? `Urgency: ${currentUrgency.toLowerCase()}` : null,
    currentTeamId !== 'all'
      ? `Team: ${currentTeamId === 'mine' ? 'My teams' : (allTeams.find(team => team.id === currentTeamId)?.name ?? 'Specific team')}`
      : null,
    currentNoise ? `Noise: ${currentNoise}` : null,
  ].filter((value): value is string => Boolean(value));

  const highUnassignedCount = incidents.filter(
    incident =>
      incident.urgency === 'HIGH' &&
      !incident.assignee &&
      (incident.status === 'OPEN' || incident.status === 'ACKNOWLEDGED')
  ).length;
  const queueSquireQuestion =
    activeCount > 0
      ? `Summarize our active incident queue (${activeCount} active, ${mineCount} assigned to me${highUnassignedCount > 0 ? `, ${highUnassignedCount} high-urgency unassigned on this page` : ''}${filterScope.length ? `; ${filterScope.join(', ')}` : ''}) and what needs attention first.`
      : 'Review recent resolved or suppressed incidents and flag any recurring noisy services.';

  return (
    <div className="w-full space-y-4">
      {/* Centralized Hero Header with 5-Stat Drilldown Pills */}
      <DetailHeroBanner
        tag="Real-Time Response Center"
        title="Incidents"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {aiStatus?.squireEnabled && (
              <AskSquireQuestion
                surface="hero"
                assistantName={aiStatus.squireName}
                label={activeCount > 0 ? `Triage with ${aiStatus.squireName}` : `Ask ${aiStatus.squireName}`}
                question={queueSquireQuestion}
                subject="incident queue"
                className="h-9"
              />
            )}
            {canCreateIncident && (
              <CreateIncidentButton
                size="sm"
                className="border border-zinc-700/80 bg-zinc-800/90 text-zinc-100 shadow-2xs hover:bg-zinc-700 hover:text-white active:bg-zinc-600 focus-visible:ring-zinc-400 focus-visible:ring-offset-zinc-950"
              />
            )}
          </div>
        }
        icon={
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 text-primary-foreground ring-1 ring-inset ring-primary-foreground/20">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
        }
        subtitle={
          <p className="text-xs text-primary-foreground/85 leading-relaxed">
            {validCreatedAfter || validCreatedBefore
              ? 'Counts scoped to the selected incident creation period'
              : 'Monitor real-time outages, coordinate incident triage, manage on-call assignments, and restore services.'}
          </p>
        }
        stats={[
          {
            label: 'Mine',
            value: mineCount,
            icon: <User className="h-3.5 w-3.5" />,
            href: isMineActive
              ? buildIncidentListHref({ ...baseDrilldown, filter: 'all' })
              : buildIncidentListHref({ ...baseDrilldown, filter: 'mine' }),
            active: isMineActive,
          },
          {
            label: 'Active',
            value: activeCount,
            icon: <AlertCircle className="h-3.5 w-3.5 text-rose-200" />,
            valueClassName: activeCount > 0 ? 'text-rose-200' : undefined,
            href: isActiveActive
              ? buildIncidentListHref({ ...baseDrilldown, filter: 'all' })
              : buildIncidentListHref({ ...baseDrilldown, filter: 'all_open' }),
            active: isActiveActive,
          },
          {
            label: 'Resolved',
            value: resolvedCount,
            icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-200" />,
            valueClassName: resolvedCount > 0 ? 'text-emerald-200' : undefined,
            href: isResolvedActive
              ? buildIncidentListHref({ ...baseDrilldown, filter: 'all' })
              : buildIncidentListHref({ ...baseDrilldown, filter: 'resolved' }),
            active: isResolvedActive,
          },
          {
            label: 'Snoozed',
            value: snoozedCount,
            icon: <Clock className="h-3.5 w-3.5 text-amber-200" />,
            valueClassName: snoozedCount > 0 ? 'text-amber-200' : undefined,
            href: isSnoozedActive
              ? buildIncidentListHref({ ...baseDrilldown, filter: 'all' })
              : buildIncidentListHref({ ...baseDrilldown, filter: 'snoozed' }),
            active: isSnoozedActive,
          },
          {
            label: 'Suppressed',
            value: suppressedCount,
            icon: <ShieldOff className="h-3.5 w-3.5 text-slate-200" />,
            valueClassName: suppressedCount > 0 ? 'text-slate-200' : undefined,
            href: isSuppressedActive
              ? buildIncidentListHref({ ...baseDrilldown, filter: 'all' })
              : buildIncidentListHref({ ...baseDrilldown, filter: 'suppressed' }),
            active: isSuppressedActive,
          },
        ]}
      />

      {(drilldownScope.length > 0 || filterScope.length > 0) && (
        <div
          className={
            drilldownScope.length > 0
              ? 'flex min-h-8 flex-wrap items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs'
              : 'flex min-h-8 flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-1.5 text-xs'
          }
        >
          {drilldownScope.length > 0 ? (
            <>
              <span className="font-semibold text-foreground">Metric drill-down:</span>
              <span className="text-muted-foreground">
                {[...drilldownScope, ...filterScope].join(' · ')}
              </span>
              <Link
                href="/incidents"
                className="ml-auto font-semibold text-primary hover:underline"
              >
                Clear scope
              </Link>
            </>
          ) : (
            <>
              <span className="text-muted-foreground">
                Matching:{' '}
                <span className="text-foreground font-medium">{filterScope.join(' · ')}</span>
              </span>
              <Link
                href="/incidents"
                className="ml-auto font-semibold text-primary hover:underline"
              >
                Reset
              </Link>
            </>
          )}
        </div>
      )}

      {/* Single-column layout with inline filters */}
      <div className="space-y-3.5 md:space-y-4">
        {/* Filters Panel */}
        <IncidentsFilters
          currentFilter={currentFilter}
          currentSort={currentSort}
          currentPriority={currentPriority}
          currentUrgency={currentUrgency}
          majorOnly={majorOnly}
          currentSearch={currentSearch}
          currentTeamId={currentTeamId}
          currentServiceId={currentServiceId}
          teams={allTeams}
          services={allServices}
          canCreateIncident={canCreateIncident}
          showNoiseFilter={canReadIntelligence}
          currentNoise={currentNoise ?? 'all'}
          resolvedWindow={resolvedWithin24h ? '24h' : undefined}
        />

        {/* List */}
        <RealtimeProvider>
          <IncidentsListTable
            incidents={incidents}
            users={users}
            teams={allTeams}
            canManageIncidents={permissions.isResponderOrAbove}
            showExport={permissions.capabilities.includes(CAPABILITIES.INCIDENT_EXPORT)}
            intelligenceBadges={intelligenceBadges}
            emptyState={
              accessContext.mode === 'NONE'
                ? {
                    title: 'No operational access assigned',
                    description:
                      'You are not currently assigned to a team, incident, or service scope. Ask an administrator for access.',
                  }
                : accessContext.mode === 'SCOPED'
                  ? {
                      title: 'No incidents in your accessible scope',
                      description:
                        'There are no incidents matching your teams, assignments, watches, and active filters.',
                    }
                  : undefined
            }
            pagination={{
              currentPage,
              totalPages,
              totalItems: totalCount,
              itemsPerPage: ITEMS_PER_PAGE,
            }}
            realtimeFilter={{
              filter: currentFilter,
              actorId: actor.id,
              status: currentStatus,
              assignee: currentAssignee,
              serviceId: currentServiceId,
              urgency: currentUrgency,
              major: majorOnly,
              priority: currentPriority,
              teamId: currentTeamId,
              actorTeamIds: userTeamIds,
              search: currentSearch,
              createdAfter: validCreatedAfter?.toISOString(),
              createdBefore: validCreatedBefore?.toISOString(),
              sort: currentSort,
              noise: currentNoise ?? undefined,
            }}
          />
        </RealtimeProvider>
      </div>
    </div>
  );
}
