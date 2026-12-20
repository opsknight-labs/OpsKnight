import { Suspense } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import prisma from '@/lib/prisma';
import { CAPABILITIES, hasCapability, PAGEABLE_USER_WHERE } from '@/lib/authorization';
import { assertCanViewSchedule, getCurrentAuthorizationActor } from '@/lib/rbac';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import { enabledOpsInsightAreas } from '@/lib/intelligence/ops-insights/contract';
import { getIntelligenceSettings } from '@/lib/intelligence/settings/service';
import { buildScheduleBlocks, getFinalScheduleBlocks } from '@/lib/oncall';
import { layerRostersQuery, toLayerRosters } from '@/lib/schedules/layer-rosters';
import { parsePageParam, calculatePaginationBounds } from '@/lib/pagination-parser';
import {
  addDaysToDateKey,
  formatDateForInput,
  formatDateKeyInTimeZone,
  startOfDayFromDateKey,
} from '@/lib/timezone';
import { buildScheduleDetailViewModel } from '@/lib/schedules/detail-view-model';
import {
  addLayerUser,
  createLayer,
  createOverride,
  deleteLayer,
  deleteOverride,
  deleteSchedule,
  moveLayerUser,
  moveLayerPrecedence,
  removeLayerUser,
  previewLayerUserRemoval,
  updateLayer,
  updateSchedule,
} from '../actions';
import ScheduleCalendar from '@/components/ScheduleCalendar';
import ScheduleTimeline from '@/components/ScheduleTimeline';
import CoverageTimeline from '@/components/CoverageTimeline';
import CurrentCoverageDisplay from '@/components/CurrentCoverageDisplay';
import LayerCard from '@/components/LayerCard';
import LayerCreateForm from '@/components/LayerCreateForm';
import OverrideForm from '@/components/OverrideForm';
import OverrideList from '@/components/OverrideList';
import CoverRequestsPanel from '@/components/schedules/CoverRequestsPanel';
import {
  canStoredUserTakeCover,
  canTakeOnCallCover,
  coverAccessSelect,
  listOpenScheduleCoverRequests,
  primeCoverAccessPolicy,
} from '@/lib/schedules/cover-requests';
import { requestCover, respondToCoverRequest } from '../cover-request-actions';
import ScheduleEditForm from '@/components/ScheduleEditForm';
import ScheduleTimezoneNotice from '@/components/ScheduleTimezoneNotice';
import ScheduleDetailTabs from '@/components/schedules/ScheduleDetailTabs';
import ScheduleCoverageExplorer from '@/components/schedules/ScheduleCoverageExplorer';
import ScheduleCoveragePreview from '@/components/schedules/ScheduleCoveragePreview';
import ScheduleActivityFeed from '@/components/schedules/ScheduleActivityFeed';
import ScheduleReviewPanel from '@/components/schedules/ScheduleReviewPanel';
import ScheduleLoadPanel from '@/components/schedules/ScheduleLoadPanel';
import { SectionSkeleton } from '@/components/intelligence/overview/primitives';
import ScheduleLinkedPolicies, {
  type LinkedPolicy,
} from '@/components/schedules/ScheduleLinkedPolicies';
import DeleteScheduleCard from '@/components/schedules/DeleteScheduleCard';
import DetailHeroBanner from '@/components/ui/DetailHeroBanner';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { explainScheduleAction } from '../helper-actions';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { EmptyState } from '@/components/patterns';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/shadcn/card';
import { Calendar, CheckCircle2, Clock3, Info, Layers3, ShieldAlert, Users } from 'lucide-react';
import { denyResourceAccess, requirePageAccess } from '@/lib/access/server';

export const revalidate = 0;

async function getScheduleDetails(id: string) {
  return prisma.onCallSchedule.findUnique({
    where: { id },
    select: {
      id: true,
      revision: true,
      name: true,
      timeZone: true,
      layers: {
        select: {
          id: true,
          revision: true,
          name: true,
          start: true,
          end: true,
          rotationLengthHours: true,
          shiftLengthHours: true,
          restrictions: true,
          priority: true,
          users: {
            where: { user: { status: 'ACTIVE' } },
            select: {
              userId: true,
              position: true,
              user: { select: { name: true, avatarUrl: true, gender: true } },
            },
            orderBy: [{ position: 'asc' }, { id: 'asc' }],
          },
          rosters: layerRostersQuery({ name: true, avatarUrl: true, gender: true, status: true }),
        },
        orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      },
    },
  });
}

export default async function ScheduleDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ history?: string; tab?: string }>;
}) {
  await requirePageAccess('/schedules/[id]');
  const { id } = await params;
  const query = await searchParams;
  const now = new Date();
  const historyPageSize = 8;
  const requestedHistoryPage = parsePageParam(query?.history);

  const [authResult, schedule, onCallInsightsOn, helpersOn, aiStatus] = await Promise.all([
    assertCanViewSchedule(id).catch(() => null),
    getScheduleDetails(id),
    getIntelligenceSettings()
      .then(settings => enabledOpsInsightAreas(settings).includes('onCall'))
      .catch(() => false),
    opsHelpersOn().catch(() => false),
    getAiPublicStatus().catch(() => null),
  ]);

  if (!authResult && schedule) await denyResourceAccess({ resource: 'schedule', id });
  if (!authResult || !schedule) {
    notFound();
  }

  const { user: currentUser, capabilities } = authResult;

  const todayKey = formatDateKeyInTimeZone(now, schedule.timeZone);
  const coverageRangeStart = startOfDayFromDateKey(
    addDaysToDateKey(todayKey, -35),
    schedule.timeZone
  );
  const coverageRangeEnd = startOfDayFromDateKey(addDaysToDateKey(todayKey, 95), schedule.timeZone);

  const canMutate = capabilities.canManageRotation || capabilities.canCreateOverride;
  const requestedHistory = calculatePaginationBounds({
    totalItems: Number.MAX_SAFE_INTEGER,
    page: requestedHistoryPage,
    pageSize: historyPageSize,
  });
  const listHistoryOverrides = (skip: number, take: number) =>
    prisma.onCallOverride.findMany({
      where: { scheduleId: id, end: { lte: now } },
      select: {
        id: true,
        start: true,
        end: true,
        userId: true,
        replacesUserId: true,
        user: { select: { name: true, avatarUrl: true, gender: true } },
        replacesUser: { select: { name: true } },
      },
      orderBy: { end: 'desc' },
      skip,
      take,
    });

  const [
    rawUsers,
    overridesInRange,
    currentAndFutureOverrides,
    historyCount,
    requestedHistoryOverrides,
    auditLogs,
    linkedRules,
    coverRequests,
  ] = await Promise.all([
    canMutate
      ? prisma.user.findMany({
          where: { status: 'ACTIVE', ...PAGEABLE_USER_WHERE },
          select: {
            id: true,
            name: true,
            email: true,
            avatarUrl: true,
            gender: true,
            timeZone: true,
            ...coverAccessSelect(),
          },
          orderBy: [{ name: 'asc' }, { email: 'asc' }],
        })
      : Promise.resolve([]),
    prisma.onCallOverride.findMany({
      where: {
        scheduleId: id,
        start: { lt: coverageRangeEnd },
        end: { gt: coverageRangeStart },
        user: { status: 'ACTIVE' },
      },
      select: {
        id: true,
        start: true,
        end: true,
        userId: true,
        replacesUserId: true,
        user: { select: { name: true, avatarUrl: true, gender: true } },
        replacesUser: { select: { name: true } },
      },
    }),
    prisma.onCallOverride.findMany({
      where: { scheduleId: id, end: { gt: now }, user: { status: 'ACTIVE' } },
      select: {
        id: true,
        start: true,
        end: true,
        userId: true,
        replacesUserId: true,
        user: { select: { name: true, avatarUrl: true, gender: true } },
        replacesUser: { select: { name: true } },
      },
      orderBy: { start: 'asc' },
      take: 100,
    }),
    prisma.onCallOverride.count({
      where: { scheduleId: id, end: { lte: now } },
    }),
    listHistoryOverrides(requestedHistory.skip, requestedHistory.take),
    prisma.auditLog.findMany({
      where: { entityType: 'SCHEDULE', entityId: id },
      select: {
        id: true,
        action: true,
        actorName: true,
        actorEmail: true,
        details: true,
        createdAt: true,
        actor: {
          select: {
            id: true,
            name: true,
            avatarUrl: true,
            gender: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 6,
    }),
    prisma.escalationRule.findMany({
      where: { targetScheduleId: id },
      include: {
        policy: {
          select: {
            id: true,
            name: true,
            services: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    }),
    listOpenScheduleCoverRequests(id, now),
    primeCoverAccessPolicy(),
  ]);

  const historyPagination = calculatePaginationBounds({
    totalItems: historyCount,
    page: requestedHistoryPage,
    pageSize: historyPageSize,
  });
  const historyPage = historyPagination.page;
  const historyOverrides =
    historyPagination.skip === requestedHistory.skip
      ? requestedHistoryOverrides
      : await listHistoryOverrides(historyPagination.skip, historyPagination.take);

  const coverCapableIds = new Set(rawUsers.filter(canStoredUserTakeCover).map(user => user.id));
  const users = rawUsers.map(({ id: userId, name, email, role, avatarUrl, gender, timeZone }) => ({
    id: userId,
    name,
    email,
    role,
    avatarUrl,
    gender,
    timeZone,
  }));

  const typedLayers = schedule.layers.map(layer => ({
    ...layer,
    restrictions: layer.restrictions as {
      daysOfWeek?: number[];
      startHour?: number;
      endHour?: number;
    } | null,
    rosters: toLayerRosters(
      layer.rosters,
      user => ({ name: user?.name ?? '', avatarUrl: user?.avatarUrl, gender: user?.gender }),
      user => user?.status === 'ACTIVE'
    ),
  }));
  const layerPriorities = new Map(schedule.layers.map(layer => [layer.id, layer.priority ?? 0]));
  const scheduleBlocks = buildScheduleBlocks(
    typedLayers,
    overridesInRange,
    coverageRangeStart,
    coverageRangeEnd,
    schedule.timeZone
  );
  const effectiveBlocks = getFinalScheduleBlocks(scheduleBlocks, layerPriorities);
  const viewModel = buildScheduleDetailViewModel({
    now,
    finalCoverageBlocks: effectiveBlocks,
    overrides: currentAndFutureOverrides,
    layerCount: schedule.layers.length,
    participantIds: schedule.layers.flatMap(layer => layer.users.map(user => user.userId)),
  });

  const activeOverrideIds = new Set(viewModel.activeOverrides.map(override => override.id));
  const upcomingOverrideIds = new Set(viewModel.upcomingOverrides.map(override => override.id));
  const activeOverrides = currentAndFutureOverrides.filter(override =>
    activeOverrideIds.has(override.id)
  );
  const upcomingOverrides = currentAndFutureOverrides.filter(override =>
    upcomingOverrideIds.has(override.id)
  );
  const historyTotalPages = Math.max(1, Math.ceil(historyCount / historyPageSize));
  const assignedUserIds = new Set(
    schedule.layers.flatMap(layer => layer.users.map(member => member.userId))
  );
  const assignableUsers = users.filter(user => !assignedUserIds.has(user.id));
  const configuredLayerCount = schedule.layers.filter(layer => layer.users.length > 0).length;
  const totalResponderCount = new Set(
    schedule.layers.flatMap(layer => layer.users.map(member => member.userId))
  ).size;
  const restrictedLayerCount = schedule.layers.filter(layer => {
    const restrictions = layer.restrictions as {
      daysOfWeek?: number[];
      startHour?: number;
      endHour?: number;
    } | null;
    return Boolean(
      restrictions &&
      (restrictions.daysOfWeek?.length ||
        restrictions.startHour != null ||
        restrictions.endHour != null)
    );
  }).length;

  const timelineShifts = scheduleBlocks.map(block => ({
    id: block.id,
    start: block.start,
    end: block.end,
    layerName: block.layerName,
    layerId: block.layerId,
    userId: block.userId,
    userName: block.userName,
    userAvatar: block.userAvatar,
    userGender: block.userGender,
    source: block.source,
  }));
  const effectiveShifts = effectiveBlocks.map(block => ({
    id: block.id,
    start: block.start,
    end: block.end,
    layerName: block.layerName,
    layerId: block.layerId,
    userId: block.userId,
    userName: block.userName,
    userAvatar: block.userAvatar,
    userGender: block.userGender,
    source: block.source,
  }));
  const calendarShifts = scheduleBlocks.map(block => ({
    id: block.id,
    start: block.start.toISOString(),
    end: block.end.toISOString(),
    label: `${block.layerName}: ${block.userName}${block.source === 'override' ? ' (Override)' : ''}`,
    layerId: block.layerId,
    userId: block.userId,
    source: block.source,
    user: {
      name: block.userName,
      avatarUrl: block.userAvatar,
      gender: block.userGender,
    },
  }));

  const overrideListProps = {
    scheduleId: schedule.id,
    canDeleteOverride: capabilities.canDeleteOverride,
    deleteOverride,
    timeZone: schedule.timeZone,
  };

  const overview = (
    <>
      <ScheduleTimezoneNotice scheduleTimeZone={schedule.timeZone} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(340px,0.85fr)]">
        <CurrentCoverageDisplay
          currentCoverage={viewModel.currentCoverage}
          nextCoverageChange={viewModel.nextCoverageChange}
          scheduleTimeZone={schedule.timeZone}
          scheduleId={schedule.id}
          canCreateOverride={capabilities.canCreateOverride}
          coverageGap={viewModel.coverageGap}
          activeOverridesCount={activeOverrides.length}
        />

        <ScheduleCoveragePreview
          effectiveShifts={effectiveBlocks.map(block => ({
            id: block.id,
            userId: block.userId,
            userName: block.userName,
            layerName: block.layerName,
            start: block.start,
            end: block.end,
            source: block.source,
            isAdditiveOverride: block.isAdditiveOverride,
          }))}
          timeZone={schedule.timeZone}
          viewerId={currentUser.id}
          viewerTimeZone={currentUser.timeZone || schedule.timeZone}
          minDateKey={addDaysToDateKey(todayKey, -35)}
          maxDateKey={addDaysToDateKey(todayKey, 94)}
        />
      </div>

      <ScheduleReviewPanel
        scheduleId={schedule.id}
        scheduleName={schedule.name}
        timeZone={schedule.timeZone}
        nowIso={now.toISOString()}
        layers={schedule.layers.map(layer => ({
          id: layer.id,
          name: layer.name,
          end: layer.end ? new Date(layer.end).toISOString() : null,
          restrictions: layer.restrictions as {
            daysOfWeek?: number[];
            startHour?: number;
            endHour?: number;
          } | null,
          users: layer.users.map(user => ({ userId: user.userId })),
        }))}
        shifts={effectiveBlocks.map(block => ({
          start: block.start.toISOString(),
          end: block.end.toISOString(),
        }))}
        activeOverrideCount={activeOverrides.length}
        onCallInsightsOn={onCallInsightsOn}
        helpersOn={helpersOn}
        squireEnabled={Boolean(aiStatus?.squireEnabled)}
        assistantName={aiStatus?.squireName ?? 'Squire'}
        canManageAi={hasCapability(currentUser.role, CAPABILITIES.INTELLIGENCE_MANAGE)}
        explainAction={explainScheduleAction.bind(null, schedule.id)}
      />

      <Card className="overflow-hidden border-border/70 shadow-xs">
        <CardHeader className="border-b bg-muted/20 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Clock3 className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-base">Today&apos;s coverage</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Effective on-call and every active layer, shown separately in {schedule.timeZone}
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-5">
          <CoverageTimeline
            shifts={scheduleBlocks.map(block => ({
              id: block.id,
              userName: block.userName,
              userAvatar: block.userAvatar,
              userGender: block.userGender,
              layerName: block.layerName,
              start: block.start,
              end: block.end,
              source: block.source,
              isAdditiveOverride: block.isAdditiveOverride,
            }))}
            effectiveShifts={effectiveBlocks.map(block => ({
              id: block.id,
              userName: block.userName,
              userAvatar: block.userAvatar,
              userGender: block.userGender,
              layerName: block.layerName,
              start: block.start,
              end: block.end,
              source: block.source,
              isAdditiveOverride: block.isAdditiveOverride,
            }))}
            timeZone={schedule.timeZone}
          />
        </CardContent>
      </Card>

      <ScheduleCoverageExplorer
        timeline={
          <ScheduleTimeline
            shifts={timelineShifts}
            effectiveShifts={effectiveShifts}
            timeZone={schedule.timeZone}
          />
        }
        calendar={
          <ScheduleCalendar
            shifts={calendarShifts}
            timeZone={schedule.timeZone}
            rangeStart={coverageRangeStart}
            rangeEnd={coverageRangeEnd}
          />
        }
        scheduleId={schedule.id}
        scheduleName={schedule.name}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ScheduleLinkedPolicies linkedRules={linkedRules satisfies LinkedPolicy[]} />
        <ScheduleActivityFeed auditLogs={auditLogs} timeZone={schedule.timeZone} />
      </div>
    </>
  );

  const rotation = (
    <>
      <div className="flex flex-col justify-between gap-4 border-b pb-4 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Layers3 className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight">Rotation layers</h2>
              <Badge variant="outline" size="xs">
                {schedule.layers.length} {schedule.layers.length === 1 ? 'layer' : 'layers'}
              </Badge>
              <Badge variant="secondary" size="xs">
                {totalResponderCount} {totalResponderCount === 1 ? 'responder' : 'responders'}
              </Badge>
              {restrictedLayerCount > 0 && (
                <Badge variant="secondary" size="xs">
                  {restrictedLayerCount} restricted
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Handoff sequence, timing rules, and layer precedence order.
            </p>
          </div>
        </div>
        {capabilities.canManageRotation && (
          <LayerCreateForm
            scheduleId={schedule.id}
            canManageSchedules={capabilities.canManageRotation}
            createLayer={createLayer}
            defaultStartDate={formatDateForInput(now, schedule.timeZone)}
            timeZone={schedule.timeZone}
            users={assignableUsers}
          />
        )}
      </div>

      {schedule.layers.length > 0 && configuredLayerCount < schedule.layers.length && (
        <Alert className="border-amber-500/25 bg-amber-500/5">
          <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          <AlertTitle className="text-sm">
            {schedule.layers.length - configuredLayerCount} layer
            {schedule.layers.length - configuredLayerCount === 1 ? '' : 's'} need responders
          </AlertTitle>
          <AlertDescription className="text-xs">
            Assign team members to all rotation layers to ensure continuous on-call coverage.
          </AlertDescription>
        </Alert>
      )}

      {schedule.layers.length === 0 ? (
        <EmptyState
          icon={<Layers3 />}
          title="No rotation layers yet"
          description="Add a rotation layer, then assign active responders."
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {schedule.layers.map((layer, index) => (
            <LayerCard
              key={layer.id}
              layer={{
                id: layer.id,
                revision: layer.revision,
                name: layer.name,
                start: new Date(layer.start),
                end: layer.end ? new Date(layer.end) : null,
                rotationLengthHours: layer.rotationLengthHours,
                shiftLengthHours: layer.shiftLengthHours,
                priority: layer.priority,
                restrictions: layer.restrictions as {
                  daysOfWeek?: number[];
                  startHour?: number;
                  endHour?: number;
                } | null,
                users: layer.users,
              }}
              scheduleId={schedule.id}
              timeZone={schedule.timeZone}
              users={assignableUsers}
              canManageSchedules={capabilities.canManageRotation}
              updateLayer={updateLayer}
              deleteLayer={deleteLayer}
              addLayerUser={addLayerUser}
              moveLayerUser={moveLayerUser}
              removeLayerUser={removeLayerUser}
              previewLayerUserRemoval={previewLayerUserRemoval}
              moveLayerPrecedence={moveLayerPrecedence}
              colorIndex={index}
              layerPosition={index}
              layerCount={schedule.layers.length}
            />
          ))}
        </div>
      )}
    </>
  );

  const overrides = (
    <>
      <div className="flex flex-col justify-between gap-3 border-b pb-4 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">Coverage overrides</h2>
            <Badge variant="outline" size="xs">
              {activeOverrides.length} active
            </Badge>
            {upcomingOverrides.length > 0 && (
              <Badge variant="secondary" size="xs">
                {upcomingOverrides.length} upcoming
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Replace a responder or add temporary extra coverage without modifying rotation layers.
          </p>
        </div>
        <OverrideForm
          scheduleId={schedule.id}
          users={users}
          memberIds={[...assignedUserIds]}
          canCreateOverride={capabilities.canCreateOverride}
          createOverride={createOverride}
          scheduleTimeZone={schedule.timeZone}
        />
      </div>

      {!capabilities.canCreateOverride && (
        <Alert>
          <ShieldAlert className="h-4 w-4" />
          <AlertTitle className="text-sm">Read-only override access</AlertTitle>
          <AlertDescription className="text-xs">
            Assigned schedule members, owning team leads, and administrators can manage overrides.
          </AlertDescription>
        </Alert>
      )}

      <CoverRequestsPanel
        scheduleId={schedule.id}
        timeZone={schedule.timeZone}
        viewerId={currentUser.id}
        isScheduleResponder={
          capabilities.canCreateOverride &&
          assignedUserIds.has(currentUser.id) &&
          canTakeOnCallCover(currentUser)
        }
        canTakeCover={canTakeOnCallCover(currentUser)}
        // Only people who could accept are offered; anyone else would be refused at accept time.
        teammates={users.filter(user => coverCapableIds.has(user.id))}
        requests={coverRequests}
        requestCover={requestCover}
        respondToCoverRequest={respondToCoverRequest}
      />

      {/* Active Overrides */}
      <section className="space-y-3" aria-labelledby="active-overrides-title">
        <div className="flex items-center gap-2">
          <h3 id="active-overrides-title" className="text-sm font-semibold">
            Active Overrides
          </h3>
          <Badge variant="success" size="xs">
            {activeOverrides.length}
          </Badge>
        </div>
        <OverrideList
          {...overrideListProps}
          overrides={activeOverrides}
          status="ACTIVE"
          emptyMessage="No overrides are active right now."
        />
      </section>

      {/* Upcoming Overrides */}
      {upcomingOverrides.length > 0 && (
        <section className="space-y-3" aria-labelledby="upcoming-overrides-title">
          <div className="flex items-center gap-2">
            <h3 id="upcoming-overrides-title" className="text-sm font-semibold">
              Upcoming Overrides
            </h3>
            <Badge variant="warning" size="xs">
              {upcomingOverrides.length}
            </Badge>
          </div>
          <OverrideList
            {...overrideListProps}
            overrides={upcomingOverrides}
            status="UPCOMING"
            emptyMessage="No upcoming overrides."
          />
        </section>
      )}

      {/* Override History */}
      <section className="space-y-3" aria-labelledby="override-history-title">
        <div className="flex items-center gap-2">
          <h3 id="override-history-title" className="text-sm font-semibold">
            Past Overrides
          </h3>
          <Badge variant="secondary" size="xs">
            {historyCount}
          </Badge>
        </div>
        <OverrideList
          {...overrideListProps}
          overrides={historyOverrides}
          status="COMPLETED"
          emptyMessage="No completed overrides."
        />
        {historyTotalPages > 1 && (
          <nav className="flex items-center justify-between" aria-label="Override history pages">
            <p className="text-xs text-muted-foreground">
              Page {historyPage} of {historyTotalPages}
            </p>
            <div className="flex gap-2">
              <Button asChild variant="outline" size="sm" aria-disabled={historyPage === 1}>
                <Link
                  href={`/schedules/${schedule.id}?tab=overrides&history=${Math.max(1, historyPage - 1)}`}
                  tabIndex={historyPage === 1 ? -1 : undefined}
                >
                  Previous
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="sm"
                aria-disabled={historyPage === historyTotalPages}
              >
                <Link
                  href={`/schedules/${schedule.id}?tab=overrides&history=${Math.min(historyTotalPages, historyPage + 1)}`}
                  tabIndex={historyPage === historyTotalPages ? -1 : undefined}
                >
                  Next
                </Link>
              </Button>
            </div>
          </nav>
        )}
      </section>
    </>
  );

  const settings = (
    <div className="space-y-6">
      {capabilities.canManageScheduleSettings ? (
        <ScheduleEditForm
          scheduleId={schedule.id}
          currentName={schedule.name}
          currentTimeZone={schedule.timeZone}
          currentRevision={schedule.revision}
          updateSchedule={updateSchedule}
          canManageSchedules={capabilities.canManageScheduleSettings}
        />
      ) : (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Schedule settings are read-only</AlertTitle>
          <AlertDescription>
            This schedule uses {schedule.timeZone}. Admins and responders can change schedule
            settings.
          </AlertDescription>
        </Alert>
      )}

      {capabilities.canDeleteSchedule && (
        <DeleteScheduleCard
          scheduleId={schedule.id}
          scheduleName={schedule.name}
          stats={{
            layerCount: schedule.layers.length,
            participantCount: viewModel.participantCount,
            overrideCount: currentAndFutureOverrides.length + historyCount,
          }}
          linkedRules={linkedRules}
          deleteScheduleAction={deleteSchedule}
        />
      )}
    </div>
  );

  return (
    <div className="w-full space-y-6">
      <DetailHeroBanner
        breadcrumb={{
          label: 'Schedules',
          href: '/schedules',
          current: schedule.name,
        }}
        tag="On-call schedule"
        title={schedule.name}
        icon={
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 text-primary-foreground ring-1 ring-inset ring-primary-foreground/20">
            <Calendar className="h-5 w-5" aria-hidden="true" />
          </div>
        }
        subtitle={
          <p className="max-w-2xl text-sm leading-relaxed text-primary-foreground/85">
            {viewModel.summary}
          </p>
        }
        stats={[
          {
            label: 'Responders',
            value: viewModel.participantCount,
            icon: <Users className="h-3.5 w-3.5" />,
          },
          {
            label: 'Layers',
            value: viewModel.layerCount,
            icon: <Layers3 className="h-3.5 w-3.5" />,
          },
          {
            label: 'Status',
            value: viewModel.coverageGap ? 'Gap' : 'Covered',
            icon: <CheckCircle2 className="h-3.5 w-3.5" />,
            valueClassName: viewModel.coverageGap ? 'text-amber-300' : 'text-emerald-300',
          },
        ]}
      />

      <ScheduleDetailTabs
        defaultTab={query?.tab}
        overview={overview}
        rotation={rotation}
        overrides={overrides}
        settings={settings}
        load={
          onCallInsightsOn ? (
            <Suspense fallback={<SectionSkeleton title="load and fairness" />}>
              <ScheduleLoadPanel actor={await getCurrentAuthorizationActor()} scheduleId={id} />
            </Suspense>
          ) : undefined
        }
      />
    </div>
  );
}
