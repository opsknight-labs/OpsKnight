import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import prisma from '@/lib/prisma';
import { getRequestActorContext } from '@/lib/request-actor-context';
import {
  dashboardUserReadWhere,
  serviceReadWhere,
  teamReadWhere,
} from '@/lib/authorization-filters';
import { CAPABILITIES, PAGEABLE_USER_WHERE, hasCapability } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';
import { getRealtimeChangeGeneration } from '@/lib/realtime-change-control-plane';
import { getLiveDashboardSnapshot } from '@/lib/dashboard/live-incidents';
import { liveQueryFromParams, parseHistoryRange } from '@/lib/dashboard/live-incidents-shared';
import { logger } from '@/lib/logger';
import { LiveDashboardProvider } from '@/components/dashboard/live/LiveDashboardProvider';
import LiveCommandStrip from '@/components/dashboard/live/LiveCommandStrip';
import DashboardCockpit from '@/components/dashboard/live/DashboardCockpit';
import LiveIncidentsPanel from '@/components/dashboard/live/LiveIncidentsPanel';
import { OpsPulsePanel } from '@/components/dashboard/live/ResponderRail';
import AiopsPulseTile from '@/components/dashboard/live/AiopsPulseTile';
import ShiftHandoffSection from '@/components/dashboard/live/ShiftHandoffSection';
import { getAiopsPulse } from '@/lib/intelligence/surfaces/dashboard-pulse';
import DashboardHistorySection, {
  DashboardHistoryProvider,
} from '@/components/dashboard/DashboardHistorySection';
import {
  currentLoginRedirectUrl,
  requirePageAccess,
  redirectWithoutIncidentRead,
} from '@/lib/access/server';
import GetStartedChecklist from '@/components/onboarding/GetStartedChecklist';
import { getOnboardingSteps } from '@/lib/onboarding';

export const revalidate = 0;

type SearchParams = { [key: string]: string | string[] | undefined };

function toUrlParams(params: SearchParams): URLSearchParams {
  const url = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && value.length > 0) url.set(key, value);
  }
  return url;
}

/**
 * Incident command dashboard.
 *
 * Server render is limited to what is above the fold: one shared, authorization-scoped live
 * snapshot (feed + counters + rail), cached muted counts and the scoped service/team directory
 * for filters. Live data then reconciles through the shared SSE signal; history loads lazily.
 */
export default async function Dashboard({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePageAccess('/');
  await redirectWithoutIncidentRead();
  const urlParams = toUrlParams(await searchParams);
  const requestContext = await getRequestActorContext();
  if (!requestContext) {
    redirect(await currentLoginRedirectUrl({ surface: 'desktop', error: 'SessionExpired' }));
  }

  const { actor, user } = requestContext;
  // Legacy entry point: the wallboard is a dedicated, chrome-free route.
  if (urlParams.get('view') === 'wallboard') {
    urlParams.delete('view');
    const rest = urlParams.toString();
    redirect(rest ? `/wallboard?${rest}` : '/wallboard');
  }
  const liveQuery = liveQueryFromParams(urlParams);
  const historyQuery = { range: parseHistoryRange(urlParams.get('range')) };

  const canManageIncidents = actorHasCapability(actor, CAPABILITIES.OPERATIONS_MANAGE);
  const canAcknowledge =
    canManageIncidents || actorHasCapability(actor, CAPABILITIES.INCIDENT_ACKNOWLEDGE_SCOPED);
  // Scoped users only see Acknowledge on incidents they are assigned to or that their teams own.
  const acknowledgeScope = canManageIncidents ? null : { teamIds: actor.teamIds };
  const canAssignSelf = canManageIncidents;
  const currentUserName = user.name || user.email;

  const [snapshot, services, teams, aiopsPulse, assignableUsers, onboardingSteps] =
    await Promise.all([
      getRealtimeChangeGeneration()
        .catch(() => null)
        .then(generation =>
          getLiveDashboardSnapshot(actor, liveQuery, { generation }).catch(error => {
            logger.warn('dashboard.live.initial_failed', {
              error: error instanceof Error ? error.message : String(error),
            });
            return null;
          })
        ),
      prisma.service.findMany({
        where: serviceReadWhere(actor),
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.team.findMany({
        where: teamReadWhere(actor),
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      // Null unless the viewer may read intelligence and at least one number is non-zero.
      getAiopsPulse(actor).catch(() => null),
      canAssignSelf
        ? prisma.user
            .findMany({
              where: {
                AND: [{ status: 'ACTIVE' }, PAGEABLE_USER_WHERE, dashboardUserReadWhere(actor)],
              },
              select: { id: true, name: true, avatarUrl: true, gender: true },
              orderBy: { name: 'asc' },
              take: 100,
            })
            .catch(() => [])
        : Promise.resolve([]),
      // Setup checklist for admins only; five cheap counts, skipped for everyone else.
      hasCapability(actor.role, CAPABILITIES.ADMIN_MANAGE)
        ? getOnboardingSteps().catch(() => null)
        : Promise.resolve(null),
    ]);

  const scopeMode = hasCapability(actor.role, CAPABILITIES.INCIDENT_READ_ALL)
    ? ('GLOBAL' as const)
    : actor.teamIds.length > 0 || (snapshot?.summary.active ?? 0) > 0
      ? ('SCOPED' as const)
      : ('NONE' as const);
  const timeZone = user.timeZone || 'UTC';

  return (
    <DashboardHistoryProvider initialQuery={historyQuery}>
      <LiveDashboardProvider
        initialSnapshot={snapshot}
        currentUserId={user.id}
        currentUserName={currentUserName}
        canAcknowledge={canAcknowledge}
        acknowledgeScope={acknowledgeScope}
        canAssignSelf={canAssignSelf}
        assignableUsers={assignableUsers}
      >
        <div className="w-full space-y-4">
          {onboardingSteps && <GetStartedChecklist steps={onboardingSteps} />}
          <LiveCommandStrip scopeMode={scopeMode} timeZone={timeZone} />

          <DashboardCockpit
            feed={
              <LiveIncidentsPanel
                services={services}
                teams={teams}
                canAcknowledge={canAcknowledge}
                canAssignSelf={canAssignSelf}
                canExport={actorHasCapability(actor, CAPABILITIES.REPORT_EXPORT)}
                currentUserName={currentUserName}
              />
            }
            rail={
              <OpsPulsePanel
                handoff={
                  <Suspense fallback={null}>
                    <ShiftHandoffSection actor={actor} />
                  </Suspense>
                }
                aiops={aiopsPulse ? <AiopsPulseTile pulse={aiopsPulse} /> : undefined}
              />
            }
          />

          <DashboardHistorySection />
        </div>
      </LiveDashboardProvider>
    </DashboardHistoryProvider>
  );
}
