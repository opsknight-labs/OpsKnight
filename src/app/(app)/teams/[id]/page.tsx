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
import { formatDateTime, getUserTimeZone } from '@/lib/timezone';
import StatusBadge from '@/components/incident/StatusBadge';
import EmptyState from '@/components/ui/EmptyState';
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
import TeamLeadBadge from '@/components/teams/TeamLeadBadge';
import TeamAvatarStack from '@/components/teams/TeamAvatarStack';
import TeamOwnedServicesGrid from '@/components/teams/TeamOwnedServicesGrid';
import TeamActivityTimeline from '@/components/teams/TeamActivityTimeline';
import TeamMemberRosterTable from '@/components/teams/TeamMemberRosterTable';
import TeamMemberAddModal from '@/components/teams/TeamMemberAddModal';
import TeamAssignServicesModal from '@/components/teams/TeamAssignServicesModal';
import TeamLinkedPolicies from '@/components/teams/TeamLinkedPolicies';
import TeamDetailTabs from '@/components/teams/TeamDetailTabs';
import TeamIntelligenceTilesSection from '@/components/teams/TeamIntelligenceTilesSection';
import TeamHealthBanner from '@/components/teams/TeamHealthBanner';
import { explainTeamAction } from '../helper-actions';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import DetailHeroBanner from '@/components/ui/DetailHeroBanner';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/shadcn/card';
import { Badge } from '@/components/ui/shadcn/badge';
import {
  Users,
  Shield,
  UserCheck,
  CheckCircle2,
  Crown,
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Clock,
  Network,
  Settings2,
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

export default async function TeamDetailPage({ params, searchParams }: TeamDetailPageProps) {
  await requirePageAccess('/teams/[id]');
  await redirectWithoutIncidentRead();
  const { id } = await params;
  const query = await searchParams;
  try {
    await assertCanViewTeam(id);
  } catch (error) {
    // Only an access decision maps to 404/forbidden; a database failure goes to the error boundary.
    if (!isAppError(error)) throw error;
    if (await prisma.team.count({ where: { id } }))
      await denyResourceAccess({ resource: 'team', id });
    notFound();
  }

  const [team, permissions, activeIncidentsCount] = await Promise.all([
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
            policy: {
              select: {
                id: true,
                name: true,
                _count: { select: { steps: true } },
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
    prisma.incident.count({
      where: {
        service: { teamId: id },
        status: { in: ['OPEN', 'ACKNOWLEDGED'] },
      },
    }),
  ]);

  if (!team) {
    notFound();
  }

  const ownerCount = team.members.filter(m => m.role === 'OWNER').length;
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

  const activeTab = query?.tab || 'overview';
  const [actor, viewer, helpersOn, aiStatus] = await Promise.all([
    getCurrentAuthorizationActor(),
    getCurrentUser(),
    opsHelpersOn().catch(() => false),
    getAiPublicStatus().catch(() => null),
  ]);
  const userTimeZone = getUserTimeZone(viewer);
  const canManageAi = hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_MANAGE);

  const [users, allServices, auditLogs, teamIncidents] = await Promise.all([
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
          where: { AND: [incidentReadWhere(actor), { service: { teamId: id } }] },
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
  ]);

  const existingMemberUserIds = new Set(team.members.map(m => m.userId));
  const availableUsers = users.filter(u => !existingMemberUserIds.has(u.id));

  // Available services not currently on this team
  const availableServicesToAssign = allServices.filter(s => s.teamId !== team.id);

  // Extract unique linked escalation policies
  const policyMap = new Map<string, { id: string; name: string; _count: { steps: number } }>();
  team.services.forEach(s => {
    if (s.policy) {
      policyMap.set(s.policy.id, s.policy);
    }
  });
  const linkedPolicies = Array.from(policyMap.values());

  // --- TAB 1: OVERVIEW ---
  const overview = (
    <div className="space-y-6">
      {/* 2-Column Hero: Left = Team Ownership & Lead, Right = Member Roster Snapshot */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left: Team Lead & Mission */}
        <Card className="overflow-hidden border-border/70 shadow-2xs">
          <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                  <Crown className="h-4 w-4" />
                </div>
                <CardTitle className="text-sm font-semibold">Team Leadership</CardTitle>
              </div>
              <TeamLeadBadge lead={team.teamLead} />
            </div>
          </CardHeader>
          <CardContent className="p-4 space-y-3">
            <div>
              <p className="text-xs font-semibold text-foreground">Mission &amp; Scope</p>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                {team.description || 'No description provided for this team.'}
              </p>
            </div>

            <div className="pt-2 border-t flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Team Lead role:</span>
              <span className="text-foreground font-medium">
                {team.teamLead ? 'Direct escalation recipient' : 'Unassigned'}
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Right: Member Snapshot & Quick Add */}
        <Card className="overflow-hidden border-border/70 shadow-2xs">
          <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                  <Users className="h-4 w-4" />
                </div>
                <CardTitle className="text-sm font-semibold">
                  Member Roster ({team._count.members})
                </CardTitle>
              </div>
              <TeamMemberAddModal
                teamId={team.id}
                availableUsers={availableUsers}
                canManageMembers={canManageMembers}
                canAssignOwnerAdmin={canAssignOwnerAdmin}
                addMember={addTeamMember}
              />
            </div>
          </CardHeader>
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium">Responders:</span>
              <TeamAvatarStack members={team.members} maxVisible={6} size="md" />
            </div>

            <div className="pt-2 border-t flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Owners / Admins:</span>
              <span className="text-foreground font-semibold">
                {ownerCount} Owner{ownerCount === 1 ? '' : 's'} ·{' '}
                {team.members.filter(m => m.role === 'ADMIN').length} Admin
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Operational readiness check & on-demand AI summary */}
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

      {/* Intelligence: AI usage vs budget and noise load. Renders nothing when silent. */}
      <Suspense fallback={null}>
        <TeamIntelligenceTilesSection teamId={id} />
      </Suspense>

      {/* Linked Escalation Policies & Blast Radius */}
      <Card className="overflow-hidden border-border/70 shadow-2xs">
        <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                <Network className="h-4 w-4" />
              </div>
              <div>
                <CardTitle className="text-sm font-semibold">Linked Escalation Policies</CardTitle>
                <CardDescription className="text-[11px]">
                  Policies routing incidents across this team&apos;s services
                </CardDescription>
              </div>
            </div>
            <Badge variant="outline" size="xs">
              {linkedPolicies.length} {linkedPolicies.length === 1 ? 'policy' : 'policies'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-4">
          <TeamLinkedPolicies policies={linkedPolicies} />
        </CardContent>
      </Card>

      {/* Owned Services Grid */}
      <Card className="overflow-hidden border-border/70 shadow-2xs">
        <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                <Shield className="h-4 w-4" />
              </div>
              <div>
                <CardTitle className="text-sm font-semibold">Owned Services</CardTitle>
                <CardDescription className="text-[11px]">
                  Microservices and infrastructure supported by this team
                </CardDescription>
              </div>
            </div>
            <Badge variant="outline" size="xs">
              {team._count.services} {team._count.services === 1 ? 'service' : 'services'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-4">
          <TeamOwnedServicesGrid
            services={team.services}
            teamId={team.id}
            canManage={canUpdateTeam}
          />
        </CardContent>
      </Card>

      {/* Recent Activity Timeline Preview */}
      <Card className="overflow-hidden border-border/70 shadow-2xs">
        <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
              <Activity className="h-4 w-4" />
            </div>
            <CardTitle className="text-sm font-semibold">Recent Team Activity</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="p-4">
          <TeamActivityTimeline logs={auditLogs.slice(0, 5)} />
        </CardContent>
      </Card>
    </div>
  );

  // --- TAB 2: MEMBERS ---
  const membersTab = (
    <Card className="overflow-hidden border-border/70 shadow-2xs">
      <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <CardTitle className="text-sm font-semibold">Team Members &amp; Roles</CardTitle>
            <CardDescription className="text-xs">
              Configure member permissions, team lead role, and incident alert subscriptions
            </CardDescription>
          </div>
          <TeamMemberAddModal
            teamId={team.id}
            availableUsers={availableUsers}
            canManageMembers={canManageMembers}
            canAssignOwnerAdmin={canAssignOwnerAdmin}
            addMember={addTeamMember}
          />
        </div>
      </CardHeader>
      <CardContent className="p-4">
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
      </CardContent>
    </Card>
  );

  // --- TAB 3: SERVICES ---
  const servicesTab = (
    <Card className="overflow-hidden border-border/70 shadow-2xs">
      <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <CardTitle className="text-sm font-semibold">Owned Services Matrix</CardTitle>
            <CardDescription className="text-xs">
              Services assigned to this team for triage, maintenance, and incident alerting
            </CardDescription>
          </div>
          {canUpdateTeam && (
            <TeamAssignServicesModal
              teamId={team.id}
              teamName={team.name}
              availableServices={availableServicesToAssign}
              canManage={canUpdateTeam}
              assignServicesAction={assignServicesToTeam}
            />
          )}
        </div>
      </CardHeader>
      <CardContent className="p-4">
        <TeamOwnedServicesGrid
          services={team.services}
          teamId={team.id}
          canManage={canUpdateTeam}
        />
      </CardContent>
    </Card>
  );

  // --- TAB 4: INCIDENTS ---
  const incidentsTab = (
    <Card className="overflow-hidden border-border/70 shadow-2xs">
      <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-sm font-semibold">Team Incidents</CardTitle>
            <CardDescription className="text-xs">
              Active and recent incidents across services owned by {team.name}
            </CardDescription>
          </div>
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link href={`/incidents?teamId=${team.id}`}>
              Open in Incidents
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {teamIncidents.length > 0 ? (
          <ul className="divide-y divide-border">
            {teamIncidents.map(incident => (
              <li key={incident.id}>
                <Link
                  href={`/incidents/${incident.id}`}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-hidden sm:px-5"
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
          <div className="p-6">
            <EmptyState
              icon={<CheckCircle2 className="h-8 w-8 text-status-ok" />}
              title="No active or recent team incidents"
              description="Incidents triggered on this team's owned services will appear here."
            />
          </div>
        )}
      </CardContent>
    </Card>
  );

  // --- TAB 5: ACTIVITY ---
  const activityTab = (
    <Card className="overflow-hidden border-border/70 shadow-2xs">
      <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <CardTitle className="text-sm font-semibold">Team Audit Trail</CardTitle>
            <CardDescription className="text-xs">
              Complete history of membership, leadership, and configuration updates
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-4">
        <TeamActivityTimeline logs={auditLogs} />
      </CardContent>
    </Card>
  );

  // --- TAB 5: SETTINGS ---
  const settingsTab = (
    <div className="space-y-6">
      <Card className="overflow-hidden border-border/70 shadow-2xs">
        <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
              <Settings2 className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm font-semibold">Team Details</CardTitle>
              <CardDescription className="text-xs">
                Update team name, mission description, and team lead assignment
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-4 sm:p-5">
          <EditTeamForm
            team={team}
            members={team.members}
            canUpdate={canUpdateTeam}
            updateTeamAction={updateTeam}
          />
        </CardContent>
      </Card>

      {canDeleteTeam && (
        <DeleteTeamCard teamId={team.id} teamName={team.name} deleteTeamAction={deleteTeam} />
      )}
    </div>
  );

  return (
    <div className="w-full space-y-6">
      {/* Header with Breadcrumbs & Hero Banner */}
      <DetailHeroBanner
        breadcrumb={{
          label: 'Teams',
          href: '/teams',
          current: team.name,
        }}
        tag="Team Workspace"
        badges={
          team.teamLead ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-foreground/20 py-0.5 pl-0.5 pr-2 text-2xs font-bold text-primary-foreground">
              <UserAvatar
                userId={team.teamLead.id}
                avatarUrl={team.teamLead.avatarUrl}
                name={team.teamLead.name}
                gender={team.teamLead.gender}
                size="xs"
                className="h-5 w-5"
                aria-hidden
              />
              Lead: {team.teamLead.name}
            </span>
          ) : undefined
        }
        title={team.name}
        icon={
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 text-primary-foreground ring-1 ring-inset ring-primary-foreground/20">
            <Users className="h-5 w-5" aria-hidden="true" />
          </div>
        }
        subtitle={
          <p className="max-w-2xl text-sm leading-relaxed text-primary-foreground/85">
            {team.description || 'No mission description defined.'}
          </p>
        }
        stats={[
          {
            label: 'Members',
            value: team._count.members,
            icon: <UserCheck className="h-3.5 w-3.5" />,
          },
          {
            label: 'Services',
            value: team._count.services,
            icon: <Shield className="h-3.5 w-3.5" />,
          },
          {
            label: 'Incidents',
            value: `${activeIncidentsCount} Active`,
            href: `/incidents?teamId=${team.id}`,
            icon:
              activeIncidentsCount > 0 ? (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-200" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-100" />
              ),
            valueClassName: activeIncidentsCount > 0 ? 'text-amber-200' : 'text-emerald-100',
          },
        ]}
      />

      {/* Controlled Tabs */}
      <TeamDetailTabs
        defaultTab={query?.tab}
        overview={overview}
        members={membersTab}
        services={servicesTab}
        incidents={incidentsTab}
        activity={activityTab}
        settings={settingsTab}
        memberCount={team._count.members}
        serviceCount={team._count.services}
        activeIncidentCount={activeIncidentsCount}
      />
    </div>
  );
}
