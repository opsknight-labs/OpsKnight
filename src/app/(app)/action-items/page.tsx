import { Prisma, type ActionItemStatus, type ActionItemPriority } from '@prisma/client';
import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import prisma from '@/lib/prisma';
import { getCurrentAuthorizationActor, getUserPermissions } from '@/lib/rbac';
import { dashboardUserReadWhere, postmortemReadWhere } from '@/lib/authorization-filters';
import ActionItemsBoard, { type BoardActionItem } from '@/components/action-items/ActionItemsBoard';
import OnDemandExplain from '@/components/intelligence/OnDemandExplain';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import DetailHeroBanner from '@/components/ui/DetailHeroBanner';
import {
  CheckSquare,
  Circle,
  Clock,
  CheckCircle2,
  AlertOctagon,
  AlertTriangle,
  Flame,
  Settings2,
} from 'lucide-react';
import { getJiraCapabilitiesByServiceIds } from '@/lib/jira-capabilities';
import { serializeJiraIssueReference } from '@/lib/jira-references';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import { recurredActionItemIds } from '@/lib/intelligence/helpers/action-item-suggest-loader';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { formatActionItemDueDate } from '@/lib/action-items';
import { actionItemOverdueBefore } from '@/lib/action-item-due-dates';
import { parsePageParam, calculatePaginationBounds, parseEnumValue } from '@/lib/pagination-parser';
import {
  currentLoginRedirectUrl,
  requirePageAccess,
  redirectWithoutIncidentRead,
} from '@/lib/access/server';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';
import { prioritizeActionItemsAction } from './helper-actions';

export const dynamic = 'force-dynamic';

const ALLOWED_STATUSES = ['OPEN', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED'] as const;
const ALLOWED_PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'] as const;

export default async function ActionItemsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    owner?: string;
    priority?: string;
    page?: string;
    search?: string;
    q?: string;
    overdue?: string;
  }>;
}) {
  await requirePageAccess('/action-items');
  await redirectWithoutIncidentRead();
  const session = await getServerSession(await getAuthOptions());
  if (!session) redirect(await currentLoginRedirectUrl());

  const params = await searchParams;
  const status = parseEnumValue(params.status, ALLOWED_STATUSES);
  const owner = params.owner;
  const priority = parseEnumValue(params.priority, ALLOWED_PRIORITIES);
  const overdueOnly = params.overdue === '1';
  const requestedPage = parsePageParam(params.page);
  const searchQuery = (params.search || params.q || '').trim();

  const [permissions, actor] = await Promise.all([
    getUserPermissions(),
    getCurrentAuthorizationActor(),
  ]);

  const baseWhere: Prisma.ActionItemWhereInput = {
    postmortem: postmortemReadWhere(actor),
    ...(owner ? { ownerId: owner } : {}),
    ...(priority ? { priority: priority as ActionItemPriority } : {}),
  };

  // Search narrows the header stats too; only the status filter is left out of them.
  if (searchQuery) {
    baseWhere.OR = [
      { title: { contains: searchQuery, mode: 'insensitive' } },
      { description: { contains: searchQuery, mode: 'insensitive' } },
      { postmortem: { title: { contains: searchQuery, mode: 'insensitive' } } },
      { postmortem: { incident: { title: { contains: searchQuery, mode: 'insensitive' } } } },
      {
        postmortem: {
          incident: { service: { name: { contains: searchQuery, mode: 'insensitive' } } },
        },
      },
      {
        owner: {
          OR: [
            { name: { contains: searchQuery, mode: 'insensitive' } },
            { email: { contains: searchQuery, mode: 'insensitive' } },
          ],
        },
      },
    ];
  }

  const now = new Date();

  const filterWhere: Prisma.ActionItemWhereInput = overdueOnly
    ? {
        AND: [
          baseWhere,
          { dueDate: { lt: actionItemOverdueBefore(now) } },
          status ? { status: status as ActionItemStatus } : { status: { not: 'COMPLETED' } },
        ],
      }
    : {
        ...baseWhere,
        ...(status ? { status: status as ActionItemStatus } : {}),
      };

  // Aggregate stats directly from database
  const [statusCounts, overdueCount, highPriorityCount, totalCount, seedUsers, selectedOwnerUser] =
    await Promise.all([
      prisma.actionItem.groupBy({
        by: ['status'],
        where: baseWhere,
        _count: { _all: true },
      }),
      prisma.actionItem.count({
        where: {
          AND: [
            baseWhere,
            { dueDate: { lt: actionItemOverdueBefore(now) } },
            { status: { not: 'COMPLETED' } },
          ],
        },
      }),
      prisma.actionItem.count({
        where: {
          AND: [baseWhere, { priority: 'HIGH' }, { status: { not: 'COMPLETED' } }],
        },
      }),
      prisma.actionItem.count({ where: filterWhere }),
      prisma.user.findMany({
        where: { AND: [{ status: 'ACTIVE' }, dashboardUserReadWhere(actor)] },
        select: { id: true, name: true, email: true },
        orderBy: [{ name: 'asc' }, { email: 'asc' }],
        take: 25,
      }),
      owner
        ? prisma.user.findFirst({
            where: {
              id: owner,
              status: 'ACTIVE',
              AND: [dashboardUserReadWhere(actor)],
            },
            select: { id: true, name: true, email: true },
          })
        : Promise.resolve(null),
    ]);

  const users =
    selectedOwnerUser && !seedUsers.some(u => u.id === selectedOwnerUser.id)
      ? [selectedOwnerUser, ...seedUsers]
      : seedUsers;

  const statusMap = new Map(statusCounts.map(s => [s.status, s._count._all]));
  const stats = {
    total: statusCounts.reduce((acc, curr) => acc + curr._count._all, 0),
    open: statusMap.get('OPEN') || 0,
    inProgress: statusMap.get('IN_PROGRESS') || 0,
    completed: statusMap.get('COMPLETED') || 0,
    blocked: statusMap.get('BLOCKED') || 0,
    overdue: overdueCount,
    highPriority: highPriorityCount,
  };

  const pagination = calculatePaginationBounds({
    totalItems: totalCount,
    page: requestedPage,
    pageSize: 100,
  });

  const actionItemInclude = {
    owner: {
      select: {
        id: true,
        name: true,
        email: true,
        avatarUrl: true,
        gender: true,
      },
    },
    postmortem: {
      select: {
        id: true,
        title: true,
        incidentId: true,
        createdAt: true,
        incident: {
          select: {
            id: true,
            title: true,
            service: {
              select: { id: true, name: true },
            },
            externalIssueLinks: {
              where: { provider: 'JIRA' },
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                provider: true,
                externalKey: true,
                externalUrl: true,
                externalStatus: true,
                externalAssignee: true,
                syncState: true,
              },
            },
          },
        },
      },
    },
    externalIssueLinks: {
      orderBy: { createdAt: 'desc' },
      take: 1,
      select: {
        id: true,
        provider: true,
        externalKey: true,
        externalUrl: true,
        externalStatus: true,
        externalAssignee: true,
        syncState: true,
      },
    },
  } as const;

  type ActionItemRecord = Prisma.ActionItemGetPayload<{
    include: typeof actionItemInclude;
  }>;

  const mapRecordToBoardItem = (record: ActionItemRecord): BoardActionItem => ({
    id: record.id,
    title: record.title,
    description: record.description ?? '',
    owner: record.ownerId ?? undefined,
    ownerName: record.owner?.name ?? undefined,
    ownerAvatarUrl: record.owner?.avatarUrl,
    ownerGender: record.owner?.gender,
    dueDate: formatActionItemDueDate(record.dueDate),
    status: record.status,
    priority: record.priority,
    postmortemId: record.postmortem.id,
    postmortemTitle: record.postmortem.title,
    incidentId: record.postmortem.incidentId,
    incidentTitle: record.postmortem.incident.title,
    serviceId: record.postmortem.incident.service.id,
    serviceName: record.postmortem.incident.service.name,
    incidentJiraIssues: record.postmortem.incident.externalIssueLinks.map(
      serializeJiraIssueReference
    ),
    externalIssue: record.externalIssueLinks[0]
      ? serializeJiraIssueReference(record.externalIssueLinks[0])
      : undefined,
    createdAt: record.createdAt,
    completedAt: record.completedAt,
  });

  // Unified 100% database-level pagination in true global createdAt: 'desc' order
  const records = await prisma.actionItem.findMany({
    where: filterWhere,
    include: actionItemInclude,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: pagination.skip,
    take: pagination.take,
  });
  const [recurred, helpersOn, aiStatus] = await Promise.all([
    recurredActionItemIds(records.map(record => record.id)),
    opsHelpersOn().catch(() => false),
    getAiPublicStatus().catch(() => null),
  ]);
  const filteredItems = records.map(record => ({
    ...mapRecordToBoardItem(record),
    causeRecurred: recurred.has(record.id),
  }));

  const canManage = permissions.isResponderOrAbove;
  const canManageAi = actorHasCapability(actor, CAPABILITIES.INTELLIGENCE_MANAGE);
  const openFollowUpCount = stats.open + stats.inProgress + stats.blocked;
  const jiraCapabilitiesByServiceId = await getJiraCapabilitiesByServiceIds(
    filteredItems.map(item => item.serviceId),
    canManage
  );

  const buildStatUrl = ({
    targetStatus,
    targetPriority,
    targetOverdue,
  }: {
    targetStatus?: string;
    targetPriority?: string;
    targetOverdue?: boolean;
  } = {}) => {
    const p = new URLSearchParams();
    if (targetStatus && targetStatus !== status) p.set('status', targetStatus);
    if (targetOverdue) p.set('overdue', '1');
    const resolvedPriority = targetPriority !== undefined ? targetPriority : priority;
    if (resolvedPriority) p.set('priority', resolvedPriority);
    if (owner) p.set('owner', owner);
    if (searchQuery) p.set('search', searchQuery);
    const qs = p.toString();
    return qs ? `/action-items?${qs}` : '/action-items';
  };

  return (
    <div className="w-full space-y-5">
      <DetailHeroBanner
        tag="Postmortem Follow-Up"
        title="Action Items"
        icon={
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 text-primary-foreground ring-1 ring-inset ring-primary-foreground/20">
            <CheckSquare className="h-6 w-6" aria-hidden="true" />
          </div>
        }
        subtitle={
          <p className="text-xs text-primary-foreground/85 leading-relaxed">
            Track preventive action items, assign ownership, manage SLAs, and prevent incident
            recurrence.
          </p>
        }
        statsPlacement="bottom"
        stats={[
          {
            label: 'Total',
            value: stats.total,
            icon: <CheckSquare className="h-3.5 w-3.5" />,
            href: buildStatUrl({ targetPriority: '' }),
            active: !status && !overdueOnly && !priority,
          },
          {
            label: 'Open',
            value: stats.open,
            icon: <Circle className="h-3.5 w-3.5 text-blue-200" />,
            valueClassName: stats.open > 0 ? 'text-blue-200' : undefined,
            href: buildStatUrl({ targetStatus: 'OPEN' }),
            active: status === 'OPEN' && !overdueOnly,
          },
          {
            label: 'In Progress',
            value: stats.inProgress,
            icon: <Clock className="h-3.5 w-3.5 text-amber-200" />,
            valueClassName: stats.inProgress > 0 ? 'text-amber-200' : undefined,
            href: buildStatUrl({ targetStatus: 'IN_PROGRESS' }),
            active: status === 'IN_PROGRESS' && !overdueOnly,
          },
          {
            label: 'Completed',
            value: stats.completed,
            icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-200" />,
            valueClassName: stats.completed > 0 ? 'text-emerald-200' : undefined,
            href: buildStatUrl({ targetStatus: 'COMPLETED' }),
            active: status === 'COMPLETED' && !overdueOnly,
          },
          {
            label: 'Blocked',
            value: stats.blocked,
            icon: <AlertOctagon className="h-3.5 w-3.5 text-rose-200" />,
            valueClassName: stats.blocked > 0 ? 'text-rose-200' : undefined,
            href: buildStatUrl({ targetStatus: 'BLOCKED' }),
            active: status === 'BLOCKED' && !overdueOnly,
          },
          {
            label: 'Overdue',
            value: stats.overdue,
            icon: <AlertTriangle className="h-3.5 w-3.5 text-rose-200" />,
            valueClassName: stats.overdue > 0 ? 'text-rose-200' : undefined,
            href: buildStatUrl({ targetOverdue: !overdueOnly }),
            active: overdueOnly,
          },
          {
            label: 'High Priority',
            value: stats.highPriority,
            icon: <Flame className="h-3.5 w-3.5 text-amber-200" />,
            valueClassName: stats.highPriority > 0 ? 'text-amber-200' : undefined,
            href: buildStatUrl({
              targetStatus: status,
              targetOverdue: overdueOnly,
              targetPriority: priority === 'HIGH' ? '' : 'HIGH',
            }),
            active: priority === 'HIGH',
          },
        ]}
      />

      {(helpersOn || aiStatus?.squireEnabled || stats.total > 0) && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-2xs"
          data-testid="action-items-ai-bar"
        >
          <span className="min-w-[200px] flex-1 truncate text-muted-foreground tabular-nums">
            {openFollowUpCount === 0
              ? 'All follow-ups completed'
              : `${openFollowUpCount} open · ${stats.overdue} overdue · ${stats.blocked} blocked${recurred.size > 0 ? ` · ${recurred.size} recurred` : ''}`}
          </span>

          {stats.overdue > 0 && !overdueOnly && (
            <Link
              href={buildStatUrl({ targetOverdue: true })}
              className="inline-flex h-8 shrink-0 items-center px-1.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
            >
              Focus overdue
            </Link>
          )}

          {!helpersOn && canManageAi && (
            <Link
              href="/settings/intelligence"
              className="inline-flex h-8 shrink-0 items-center gap-1 px-1.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
            >
              <Settings2 className="h-3 w-3" aria-hidden="true" />
              <span>Enable AI helpers</span>
            </Link>
          )}

          {helpersOn && openFollowUpCount > 0 && (
            <OnDemandExplain
              variant="inline"
              fullWidthExpand
              label="Prioritize follow-ups"
              load={prioritizeActionItemsAction}
            />
          )}

          {aiStatus?.squireEnabled && (
            <AskSquireQuestion
              assistantName={aiStatus.squireName}
              label={`Ask ${aiStatus.squireName}`}
              question={`Which of our ${openFollowUpCount} open follow-up action items (${stats.overdue} overdue, ${stats.blocked} blocked${recurred.size > 0 ? `, ${recurred.size} recurred` : ''}) should we complete first?`}
              subject="action items"
              className="h-8 shrink-0 px-2.5 text-xs"
            />
          )}
        </div>
      )}

      <ActionItemsBoard
        key={`${status || 'all'}-${owner || 'all'}-${priority || 'all'}-${overdueOnly ? 'overdue' : 'any'}-${pagination.page}-${searchQuery}`}
        actionItems={filteredItems}
        users={users}
        canManage={canManage}
        filters={{ status, owner, priority, overdue: overdueOnly }}
        initialSearch={searchQuery}
        jiraCapabilitiesByServiceId={jiraCapabilitiesByServiceId}
        pagination={{
          currentPage: pagination.page,
          totalPages: pagination.totalPages,
          totalItems: pagination.totalItems,
          itemsPerPage: pagination.pageSize,
        }}
      />
    </div>
  );
}
