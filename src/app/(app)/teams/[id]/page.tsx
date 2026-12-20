import { Suspense } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import prisma from '@/lib/prisma';
import { isAppError } from '@/lib/errors';
import { runSerializableTransaction } from '@/lib/db-utils';
import UserAvatar from '@/components/UserAvatar';
import { listTeamActivity } from '@/lib/teams/activity';
import { incidentReadWhere } from '@/lib/authorization-filters';
import {
  assertCanViewTeam,
  getCurrentAuthorizationActor,
  getCurrentUser,
  getUserPermissions,
} from '@/lib/rbac';
import { activeIncidentStatuses } from '@/lib/incident-status';
import { getActiveOnCallShifts } from '@/lib/oncall-shifts';
import { formatDateTime, getUserTimeZone } from '@/lib/timezone';
import { PageHeader } from '@/components/patterns';
import { pageHeaderActionClass, pageHeaderBadgeClass } from '@/components/patterns/PageHeader';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import StatusBadge from '@/components/incident/StatusBadge';
import EmptyState from '@/components/ui/EmptyState';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import {
  addTeamMember,
  assignServicesToTeam,
  deleteTeam,
  designateTeamLead,
  removeTeamMember,
  updateTeam,
  updateTeamMemberNotifications,
  updateTeamMemberRole,
} from '../actions';
import TeamOwnedServicesGrid from '@/components/teams/TeamOwnedServicesGrid';
import TeamActivityTimeline from '@/components/teams/TeamActivityTimeline';
import TeamMemberRosterTable from '@/components/teams/TeamMemberRosterTable';
import TeamMemberAddModal from '@/components/teams/TeamMemberAddModal';
import TeamAssignServicesModal from '@/components/teams/TeamAssignServicesModal';
import TeamDetailTabs from '@/components/teams/TeamDetailTabs';
import TeamIntelligenceTilesSection from '@/components/teams/TeamIntelligenceTilesSection';
import TeamHealthBanner from '@/components/teams/TeamHealthBanner';
import { explainTeamAction } from '../helper-actions';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import TeamOverviewWorkspace from '@/components/teams/TeamOverviewWorkspace';
import type {
  TeamOverviewEscalationStep,
  TeamOverviewPolicy,
  TeamOverviewService,
} from '@/components/teams/team-overview-types';
import { cn } from '@/lib/utils';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Flame,
  Server,
  Settings,
  Settings2,
  UserCheck,
  Users,
} from 'lucide-react';
import EditTeamForm from './EditTeamForm';
import DeleteTeamCard from './DeleteTeamCard';
import {
  denyResourceAccess,
  requirePageAccess,
  redirectWithoutIncidentRead,
} from '@/lib/access/server';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';

type TeamDetailPageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tab?: string }>;
};

function plural(count: number, word: string, pluralWord = `${word}s`) {
  return `${count} ${count === 1 ? word : pluralWord}`;
}

export default async function TeamDetailPage({ params, searchParams }: TeamDetailPageProps) {
  await requirePageAccess('/teams/[id]');
  await redirectWithoutIncidentRead();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  try {
    await assertCanViewTeam(id);
  } catch (error) {
    // Only an access decision maps to 404/forbidden; a database failure goes to the error boundary.
    if (!isAppError(error)) throw error;
    if (await prisma.team.count({ where: { id } }))
      await denyResourceAccess({ resource: 'team', id });
    notFound();
  }

  const activeStatuses = activeIncidentStatuses();
  const [team, permissions, actor, viewer, helpersOn, aiStatus] = await Promise.all([
    prisma.team.findUnique({
      where: { id },
      include: {
        teamLead: {
          select: {
            id: true,
            name: true,
            email: true,
            avatarUrl: true,
            gender: true,
          },
        },
        members: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                status: true,
                avatarUrl: true,
                gender: true,
              },
            },
            // Where a membership comes from, so the roster can say so.
            scimGrant: { select: { teamMemberId: true } },
            oidcGrant: { select: { id: true } },
          },
          orderBy: { role: 'asc' },
        },
        services: {
          select: {
            id: true,
            name: true,
            description: true,
            status: true,
            slaTier: true,
            policy: {
              select: {
                id: true,
                name: true,
                steps: {
                  orderBy: { stepOrder: 'asc' },
                  select: {
                    id: true,
                    stepOrder: true,
                    delayMinutes: true,
                    targetType: true,
                    notifyOnlyTeamLead: true,
                    targetUser: { select: { id: true, name: true } },
                    targetTeam: { select: { id: true, name: true } },
                    targetSchedule: { select: { id: true, name: true } },
                  },
                },
                _count: { select: { steps: true } },
              },
            },
            _count: {
              select: {
                incidents: {
                  where: { status: { in: activeStatuses } },
                },
              },
            },
          },
        },
        _count: {
          select: {
            members: true,
            services: true,
          },
        },
      },
    }),
    getUserPermissions(),
    getCurrentAuthorizationActor(),
    getCurrentUser(),
    opsHelpersOn().catch(() => false),
    getAiPublicStatus().catch(() => null),
  ]);

  if (!team) {
    notFound();
  }

  const ownerCount = team.members.filter(m => m.role === 'OWNER').length;
  const adminCount = team.members.filter(m => m.role === 'ADMIN').length;
  const memberOnlyCount = team.members.length - ownerCount - adminCount;
  // The server keeps at least one ACTIVE owner, so the roster's guard counts only active ones.
  const activeOwnerCount = team.members.filter(
    m => m.role === 'OWNER' && m.user.status === 'ACTIVE'
  ).length;
  // Team owners and team admins manage the team; only owners (and org admins) manage owners.
  const myTeamRole = permissions.capabilities.includes(CAPABILITIES.TEAM_ADMINISTER_SCOPED)
    ? team.members.find(m => m.userId === permissions.id)?.role
    : undefined;
  const isTeamOwner = myTeamRole === 'OWNER';
  const isTeamManager = isTeamOwner || myTeamRole === 'ADMIN';
  const canUpdateTeam = permissions.isAdmin || isTeamManager;
  const canDeleteTeam = permissions.isAdmin;
  const canManageMembers = permissions.isAdmin || isTeamManager;
  const canManageNotifications = permissions.isAdmin || isTeamManager;
  const canAssignOwnerAdmin = permissions.isAdmin || isTeamOwner;

  const validTabs = new Set([
    'overview',
    'members',
    'services',
    'incidents',
    ...(canManageMembers ? ['activity'] : []),
    'settings',
  ]);
  const activeTab = query?.tab && validTabs.has(query.tab) ? query.tab : 'overview';
  const userTimeZone = getUserTimeZone(viewer);
  const canManageAi = hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_MANAGE);

  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const scheduleIds = Array.from(
    new Set(
      team.services
        .flatMap(service => service.policy?.steps.map(step => step.targetSchedule?.id) ?? [])
        .filter((scheduleId): scheduleId is string => Boolean(scheduleId))
    )
  );
  const teamIncidentReadFilter = {
    AND: [incidentReadWhere(actor), { service: { teamId: id } }],
  };

  const [
    users,
    allServices,
    auditLogs,
    teamIncidents,
    activeOverviewIncidents,
    activeIncidentBreakdown,
    unassignedActiveCount,
    resolvedLast7dCount,
    activeOnCallShifts,
    activeIncidentsCount,
  ] = await Promise.all([
    canManageMembers
      ? prisma.user.findMany({
          // Exclude members in the query, so the first page is never all current members.
          where: { status: 'ACTIVE', teamMemberships: { none: { teamId: id } } },
          select: {
            id: true,
            name: true,
            email: true,
            status: true,
            avatarUrl: true,
            gender: true,
          },
          orderBy: { name: 'asc' },
          take: 25,
        })
      : Promise.resolve([]),
    canUpdateTeam
      ? prisma.service.findMany({
          where: permissions.isAdmin ? {} : { teamId: null },
          select: {
            id: true,
            name: true,
            description: true,
            teamId: true,
            team: { select: { name: true } },
          },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([]),
    canManageMembers
      ? runSerializableTransaction(
          async tx =>
            (await listTeamActivity(tx, id, { id: permissions.id }, { limit: 25, cursor: null }))
              .data
        )
      : Promise.resolve([]),
    activeTab === 'incidents'
      ? prisma.incident.findMany({
          where: teamIncidentReadFilter,
          orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
          take: 25,
          select: {
            id: true,
            title: true,
            status: true,
            urgency: true,
            createdAt: true,
            service: { select: { id: true, name: true } },
            assignee: { select: { id: true, name: true, avatarUrl: true, gender: true } },
          },
        })
      : Promise.resolve([]),
    activeTab === 'overview'
      ? prisma.incident.findMany({
          where: { ...teamIncidentReadFilter, status: { in: activeStatuses } },
          orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
          take: 25,
          select: {
            id: true,
            title: true,
            status: true,
            urgency: true,
            createdAt: true,
            service: { select: { id: true, name: true } },
            assignee: { select: { id: true, name: true, avatarUrl: true, gender: true } },
          },
        })
      : Promise.resolve([]),
    activeTab === 'overview'
      ? prisma.incident.groupBy({
          by: ['status', 'urgency'],
          where: { ...teamIncidentReadFilter, status: { in: activeStatuses } },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    activeTab === 'overview'
      ? prisma.incident.count({
          where: { ...teamIncidentReadFilter, status: { in: activeStatuses }, assigneeId: null },
        })
      : Promise.resolve(0),
    activeTab === 'overview'
      ? prisma.incident.count({
          where: {
            ...teamIncidentReadFilter,
            status: 'RESOLVED',
            resolvedAt: { gte: sevenDaysAgo },
          },
        })
      : Promise.resolve(0),
    activeTab === 'overview' && scheduleIds.length > 0
      ? getActiveOnCallShifts(now, { where: { id: { in: scheduleIds } } }).catch(() => [])
      : Promise.resolve([]),
    prisma.incident.count({
      where: {
        ...teamIncidentReadFilter,
        status: { in: activeStatuses },
      },
    }),
  ]);

  const existingMemberUserIds = new Set(team.members.map(m => m.userId));
  const availableUsers = users.filter(u => !existingMemberUserIds.has(u.id));
  const availableServicesToAssign = allServices.filter(s => s.teamId !== team.id);
  const liveScheduleIds = new Set(activeOnCallShifts.map(shift => shift.scheduleId));
  const memberUserById = new Map(team.members.map(member => [member.user.id, member.user]));

  // Extract unique linked escalation policies with their ordered steps and covered services.
  const policyMap = new Map<string, TeamOverviewPolicy>();
  team.services.forEach(s => {
    if (!s.policy) return;
    const existing = policyMap.get(s.policy.id);
    if (existing) {
      existing.services.push({ id: s.id, name: s.name });
      return;
    }

    const mappedSteps: TeamOverviewEscalationStep[] = s.policy.steps.map(step => {
      let targetLabel = 'Unassigned target';
      if (step.targetType === 'SCHEDULE') {
        targetLabel = step.targetSchedule?.name || 'On-call schedule';
      } else if (step.targetType === 'TEAM') {
        const teamLabel = step.targetTeam?.name || team.name;
        targetLabel = step.notifyOnlyTeamLead ? `${teamLabel} Lead` : teamLabel;
      } else if (step.targetType === 'USER') {
        targetLabel = step.targetUser?.name || 'Direct user';
      }

      return {
        id: step.id,
        stepOrder: step.stepOrder,
        delayMinutes: step.delayMinutes,
        targetType: step.targetType,
        targetLabel,
        hasLiveShift: Boolean(
          step.targetSchedule?.id && liveScheduleIds.has(step.targetSchedule.id)
        ),
      };
    });

    policyMap.set(s.policy.id, {
      id: s.policy.id,
      name: s.policy.name,
      services: [{ id: s.id, name: s.name }],
      steps: mappedSteps,
    });
  });
  const linkedPolicies = Array.from(policyMap.values());

  const ownedServices = team.services.map(service => ({
    id: service.id,
    name: service.name,
    description: service.description,
    status: service.status,
    policy: service.policy ? { id: service.policy.id, name: service.policy.name } : null,
    openIncidentCount: service._count.incidents,
  }));

  const overviewServices: TeamOverviewService[] = team.services.map(service => ({
    id: service.id,
    name: service.name,
    description: service.description,
    status: service.status,
    slaTier: service.slaTier,
    policy: service.policy ? { id: service.policy.id, name: service.policy.name } : null,
    openIncidentCount: service._count.incidents,
  }));

  const incidentMetrics = activeIncidentBreakdown.reduce(
    (acc, group) => {
      const count = group._count._all;
      acc.activeCount += count;
      if (group.status === 'OPEN') acc.openCount += count;
      if (group.status === 'ACKNOWLEDGED') acc.acknowledgedCount += count;
      if (group.urgency === 'HIGH') acc.highUrgencyCount += count;
      else if (group.urgency === 'MEDIUM') acc.mediumUrgencyCount += count;
      else acc.lowUrgencyCount += count;
      return acc;
    },
    {
      activeCount: 0,
      openCount: 0,
      acknowledgedCount: 0,
      highUrgencyCount: 0,
      mediumUrgencyCount: 0,
      lowUrgencyCount: 0,
      unassignedCount: unassignedActiveCount,
      resolvedLast7dCount,
    }
  );

  const statusRank = (status: string) => (status === 'OPEN' ? 0 : 1);
  const urgencyRank = (urgency: string) => {
    switch (urgency) {
      case 'HIGH':
        return 0;
      case 'MEDIUM':
        return 1;
      case 'LOW':
      default:
        return 2;
    }
  };

  const overviewIncidents = [...activeOverviewIncidents]
    .sort((a, b) => {
      const statusDiff = statusRank(a.status) - statusRank(b.status);
      if (statusDiff !== 0) return statusDiff;
      const urgencyDiff = urgencyRank(a.urgency) - urgencyRank(b.urgency);
      if (urgencyDiff !== 0) return urgencyDiff;
      return b.createdAt.getTime() - a.createdAt.getTime();
    })
    .slice(0, 6)
    .map(incident => ({
      id: incident.id,
      title: incident.title,
      status: incident.status,
      urgency: incident.urgency,
      createdAtLabel: formatDateTime(incident.createdAt, userTimeZone, { format: 'relative' }),
      service: incident.service,
      assignee: incident.assignee,
    }));

  const overviewOnCallShifts = activeOnCallShifts.map(shift => ({
    id: shift.id,
    userId: shift.userId,
    userName: shift.user.name || 'Responder',
    avatarUrl: shift.user.avatarUrl,
    gender: shift.user.gender,
    scheduleId: shift.scheduleId,
    scheduleName: shift.schedule.name,
    untilLabel: formatDateTime(shift.end, userTimeZone, { format: 'short' }),
  }));

  const overviewActivity = auditLogs.slice(0, 5).map(log => {
    const actorMember = log.actor?.id ? memberUserById.get(log.actor.id) : undefined;
    return {
      id: log.id,
      action: log.action,
      createdAtLabel: formatDateTime(log.createdAt, userTimeZone, { format: 'relative' }),
      actorId: log.actor?.id ?? null,
      actorName: log.actor?.name || 'System',
      actorAvatarUrl: actorMember?.avatarUrl ?? null,
      actorGender: actorMember?.gender ?? null,
    };
  });

  const unprotectedServicesCount = team.services.filter(service => !service.policy).length;
  const readinessGaps = [
    !team.teamLead &&
      canUpdateTeam && {
        key: 'lead',
        label: 'No team lead assigned',
        cta: 'Assign lead',
        href: `/teams/${id}?tab=settings`,
      },
    team._count.members === 0 &&
      canManageMembers && {
        key: 'members',
        label: 'No responders on roster',
        cta: 'Add members',
        href: `/teams/${id}?tab=members`,
      },
    team._count.services === 0 &&
      canUpdateTeam && {
        key: 'services',
        label: 'No services owned yet',
        cta: 'Assign services',
        href: `/teams/${id}?tab=services`,
      },
    unprotectedServicesCount > 0 &&
      canUpdateTeam && {
        key: 'policy',
        label: `${plural(unprotectedServicesCount, 'service')} without escalation policy`,
        cta: 'Review services',
        href: `/teams/${id}?tab=services`,
      },
  ].filter(Boolean) as Array<{ key: string; label: string; cta: string; href: string }>;

  // --- TAB 1: OVERVIEW ---
  const overview = (
    <TeamOverviewWorkspace
      teamId={team.id}
      teamName={team.name}
      teamDescription={team.description}
      createdAtLabel={formatDateTime(team.createdAt, userTimeZone, { format: 'date' })}
      teamLead={team.teamLead}
      memberCount={team._count.members}
      ownerCount={ownerCount}
      adminCount={adminCount}
      memberOnlyCount={memberOnlyCount}
      members={team.members}
      services={overviewServices}
      policies={linkedPolicies}
      activeIncidents={overviewIncidents}
      incidentMetrics={incidentMetrics}
      onCallShifts={overviewOnCallShifts}
      recentActivity={overviewActivity}
      readinessGaps={readinessGaps}
      canUpdateTeam={canUpdateTeam}
      addMemberModal={
        <TeamMemberAddModal
          teamId={team.id}
          availableUsers={availableUsers}
          canManageMembers={canManageMembers}
          canAssignOwnerAdmin={canAssignOwnerAdmin}
          addMember={addTeamMember}
        />
      }
      assignServicesModal={
        canUpdateTeam ? (
          <TeamAssignServicesModal
            teamId={team.id}
            teamName={team.name}
            availableServices={availableServicesToAssign}
            canManage={canUpdateTeam}
            assignServicesAction={assignServicesToTeam}
          />
        ) : undefined
      }
      intelligenceSection={
        <div className="space-y-4">
          <TeamHealthBanner
            teamId={team.id}
            teamName={team.name}
            hasTeamLead={Boolean(team.teamLeadId)}
            memberCount={team.members.length}
            services={team.services.map(service => ({
              id: service.id,
              name: service.name,
              escalationPolicyId: service.policy?.id ?? null,
            }))}
            helpersOn={helpersOn}
            squireEnabled={Boolean(aiStatus?.squireEnabled)}
            assistantName={aiStatus?.squireName ?? 'Squire'}
            canManageAi={canManageAi}
            explainAction={explainTeamAction.bind(null, team.id)}
          />
          <Suspense fallback={null}>
            <TeamIntelligenceTilesSection teamId={id} />
          </Suspense>
        </div>
      }
    />
  );

  // --- TAB 2: MEMBERS ---
  const membersTab = (
    <SettingsSection
      title="Members & roles"
      description="Configure roster roles, team lead assignment, and incident alert delivery."
      icon={<Users className="h-4 w-4" />}
      badge={
        <Badge variant="secondary" size="xs" className="tabular-nums">
          {team._count.members}
        </Badge>
      }
      action={
        <TeamMemberAddModal
          teamId={team.id}
          availableUsers={availableUsers}
          canManageMembers={canManageMembers}
          canAssignOwnerAdmin={canAssignOwnerAdmin}
          addMember={addTeamMember}
        />
      }
      contentClassName="py-4 md:py-5"
    >
      <TeamMemberRosterTable
        members={team.members}
        teamId={team.id}
        currentTeamLeadId={team.teamLeadId}
        ownerCount={activeOwnerCount}
        canManageMembers={canManageMembers}
        canManageNotifications={canManageNotifications}
        canAssignOwnerAdmin={canAssignOwnerAdmin}
        updateMemberRole={updateTeamMemberRole}
        updateMemberNotifications={updateTeamMemberNotifications}
        removeMember={removeTeamMember}
        designateTeamLeadAction={designateTeamLead}
      />
    </SettingsSection>
  );

  // --- TAB 3: SERVICES ---
  const servicesTab = (
    <SettingsSection
      title="Owned services"
      description="Services assigned to this team for on-call routing, maintenance, and alerts."
      icon={<Server className="h-4 w-4" />}
      badge={
        <Badge variant="secondary" size="xs" className="tabular-nums">
          {team._count.services}
        </Badge>
      }
      action={
        canUpdateTeam ? (
          <TeamAssignServicesModal
            teamId={team.id}
            teamName={team.name}
            availableServices={availableServicesToAssign}
            canManage={canUpdateTeam}
            assignServicesAction={assignServicesToTeam}
          />
        ) : undefined
      }
      contentClassName="py-4 md:py-5"
    >
      <TeamOwnedServicesGrid services={ownedServices} teamId={team.id} canManage={canUpdateTeam} />
    </SettingsSection>
  );

  // --- TAB 4: INCIDENTS ---
  const incidentsTab = (
    <SettingsSection
      title="Team incidents"
      description={`Active and recent incidents across services owned by ${team.name}.`}
      icon={<AlertTriangle className="h-4 w-4" />}
      badge={
        activeIncidentsCount > 0 ? (
          <Badge variant="danger" size="xs" className="tabular-nums">
            {activeIncidentsCount} active
          </Badge>
        ) : undefined
      }
      action={
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <Link href={`/incidents?teamId=${team.id}`}>
            Open in Incidents
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      }
      contentClassName={teamIncidents.length > 0 ? 'p-0 md:px-0' : 'py-6'}
    >
      {teamIncidents.length > 0 ? (
        <ul className="divide-y divide-border">
          {teamIncidents.map(incident => (
            <li key={incident.id}>
              <Link
                href={`/incidents/${incident.id}`}
                className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-hidden sm:px-6"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{incident.title}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span>{incident.service.name}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {formatDateTime(incident.createdAt, userTimeZone, { format: 'relative' })}
                    </span>
                    {incident.assignee && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{incident.assignee.name}</span>
                      </>
                    )}
                  </p>
                </div>
                <StatusBadge status={incident.status} size="xs" showDot />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={<CheckCircle2 className="h-8 w-8 text-status-ok" />}
          title="No active or recent team incidents"
          description="Incidents triggered on this team's owned services will appear here."
        />
      )}
    </SettingsSection>
  );

  // --- TAB 5: ACTIVITY ---
  const activityTab = (
    <SettingsSection
      title="Team Audit Trail"
      description="History of membership, leadership, and service ownership updates."
      icon={<Activity className="h-4 w-4" />}
      badge={
        auditLogs.length > 0 ? (
          <Badge variant="secondary" size="xs" className="tabular-nums">
            {auditLogs.length}
          </Badge>
        ) : undefined
      }
      contentClassName={auditLogs.length > 0 ? 'p-0 md:px-0' : 'py-6'}
    >
      <TeamActivityTimeline logs={auditLogs} />
    </SettingsSection>
  );

  // --- TAB 6: SETTINGS ---
  const settingsTab = (
    <div className="space-y-6">
      <SettingsSection
        title="Team details"
        description="Update team name, description, and team lead assignment."
        icon={<Settings2 className="h-4 w-4" />}
        contentClassName="py-4 md:py-5"
      >
        <EditTeamForm
          team={team}
          members={team.members}
          canUpdate={canUpdateTeam}
          updateTeamAction={updateTeam}
        />
      </SettingsSection>

      {canDeleteTeam && (
        <DeleteTeamCard teamId={team.id} teamName={team.name} deleteTeamAction={deleteTeam} />
      )}
    </div>
  );

  return (
    <div className="w-full space-y-6">
      <PageHeader
        breadcrumbs={[{ label: 'Teams', href: '/teams' }, { label: team.name }]}
        eyebrow="Team"
        title={team.name}
        icon={Users}
        description={team.description || undefined}
        badges={
          <>
            {team.teamLead ? (
              <span className={pageHeaderBadgeClass}>
                <UserAvatar
                  userId={team.teamLead.id}
                  avatarUrl={team.teamLead.avatarUrl}
                  name={team.teamLead.name}
                  gender={team.teamLead.gender}
                  size="xs"
                  className="h-4 w-4"
                  aria-hidden
                />
                Lead: {team.teamLead.name}
              </span>
            ) : (
              <span
                className={cn(
                  pageHeaderBadgeClass,
                  'border-amber-500/35 bg-amber-500/15 text-amber-200'
                )}
              >
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                No lead assigned
              </span>
            )}
            <span className={pageHeaderBadgeClass}>
              {plural(linkedPolicies.length, 'policy', 'policies')}
            </span>
          </>
        }
        secondaryActions={
          <>
            {activeIncidentsCount > 0 && (
              <Button asChild size="sm" className={cn('gap-1.5', pageHeaderActionClass)}>
                <Link href={`/incidents?teamId=${team.id}`}>
                  <Flame className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  <span>{activeIncidentsCount} active incidents</span>
                </Link>
              </Button>
            )}
            {canUpdateTeam && (
              <Button
                asChild
                variant="outline"
                size="icon"
                className={cn('h-9 w-9', pageHeaderActionClass)}
              >
                <Link href={`/teams/${id}?tab=settings`} scroll={false} aria-label="Team settings">
                  <Settings className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            )}
          </>
        }
        stats={[
          {
            label: 'Members',
            value: team._count.members,
            href: `/teams/${id}?tab=members`,
            icon: <UserCheck className="h-3.5 w-3.5" />,
          },
          {
            label: 'Services',
            value: team._count.services,
            href: `/teams/${id}?tab=services`,
            icon: <Server className="h-3.5 w-3.5" />,
          },
          {
            label: 'Incidents',
            value: activeIncidentsCount > 0 ? `${activeIncidentsCount} active` : 'All quiet',
            href: `/teams/${id}?tab=incidents`,
            icon:
              activeIncidentsCount > 0 ? (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
              ),
            valueClassName: activeIncidentsCount > 0 ? 'text-amber-300' : 'text-emerald-300',
          },
        ]}
      />

      <TeamDetailTabs
        defaultTab={activeTab}
        overview={overview}
        members={membersTab}
        services={servicesTab}
        incidents={incidentsTab}
        activity={activityTab}
        settings={settingsTab}
        memberCount={team._count.members}
        serviceCount={team._count.services}
        activeIncidentCount={activeIncidentsCount}
        showActivity={canManageMembers}
      />
    </div>
  );
}
