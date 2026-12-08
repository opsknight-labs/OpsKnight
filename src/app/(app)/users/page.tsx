import prisma from '@/lib/prisma';
import { getAuthenticationPolicy } from '@/lib/authentication-policy';
import { redirect } from 'next/navigation';
import type { Prisma, Role, UserStatus } from '@prisma/client';
import {
  addUser,
  addUserToTeam,
  bulkUpdateUsers,
  deactivateUser,
  previewUserDeactivation,
  deleteUser,
  generateInvite,
  getUserDependencyReport,
  reactivateUser,
  updateUserRole,
} from './actions';
import InviteUserModal from '@/components/users/InviteUserModal';
import UserFilters from '@/components/users/UserFilters';
import UserList from '@/components/users/UserList';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import TablePaginationFooter from '@/components/ui/TablePaginationFooter';
import DetailHeroBanner from '@/components/ui/DetailHeroBanner';
import { Users, UserCheck, UserPlus, UserX } from 'lucide-react';
import { isAppRole } from '@/lib/authorization';
import { assertCanListUsers, getCurrentUser } from '@/lib/rbac';
import {
  parsePageParam,
  calculatePaginationBounds,
  formatPaginationSummary,
  parseEnumValue,
} from '@/lib/pagination-parser';
import { requirePageAccess } from '@/lib/access/server';
import { RestrictedAction } from '@/components/access/AccessProvider';

export const dynamic = 'force-dynamic';

const USERS_PER_PAGE = 20;

type UsersPageProps = {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
};

function buildPaginationUrl(baseParams: URLSearchParams, page: number): string {
  const params = new URLSearchParams(baseParams);
  params.set('page', page.toString());
  return `/users?${params.toString()}`;
}

export default async function UsersPage({ searchParams }: UsersPageProps) {
  await requirePageAccess('/users');
  const awaitedSearchParams = await searchParams;
  const query = typeof awaitedSearchParams?.q === 'string' ? awaitedSearchParams.q.trim() : '';
  const statusFilter = parseEnumValue(
    awaitedSearchParams?.status,
    ['INVITED', 'ACTIVE', 'DISABLED'] as const,
    undefined
  );
  const requestedRole =
    typeof awaitedSearchParams?.role === 'string' ? awaitedSearchParams.role : '';
  const roleFilter = isAppRole(requestedRole) ? requestedRole : '';
  const teamFilter =
    typeof awaitedSearchParams?.teamId === 'string' ? awaitedSearchParams.teamId : '';
  const sortBy =
    typeof awaitedSearchParams?.sortBy === 'string' ? awaitedSearchParams.sortBy : 'createdAt';
  // Only these values reach Prisma; anything else falls back to the default instead of throwing.
  const sortOrder: 'asc' | 'desc' = awaitedSearchParams?.sortOrder === 'asc' ? 'asc' : 'desc';
  const sortField =
    (['name', 'email', 'status', 'role'] as const).find(f => f === sortBy) ?? 'createdAt';
  const requestedPage = parsePageParam(awaitedSearchParams?.page);

  // Security & Initialization Checks (requirePageAccess already validates session and redirects if signed out)
  await assertCanListUsers();

  const where: Prisma.UserWhereInput = {
    AND: [
      query
        ? {
            OR: [
              { name: { contains: query, mode: 'insensitive' as const } },
              { email: { contains: query, mode: 'insensitive' as const } },
            ],
          }
        : {},
      statusFilter ? { status: statusFilter as UserStatus } : {},
      roleFilter ? { role: roleFilter as Role } : {},
      teamFilter
        ? {
            teamMemberships: {
              some: {
                teamId: teamFilter,
              },
            },
          }
        : {},
    ],
  };

  const hasFilters = Boolean(query || statusFilter || roleFilter || teamFilter);
  const requested = calculatePaginationBounds({
    totalItems: Number.MAX_SAFE_INTEGER,
    page: requestedPage,
    pageSize: USERS_PER_PAGE,
  });
  const listUsers = (skip: number, take: number) =>
    prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        avatarUrl: true,
        gender: true,
        jobTitle: true,
        department: true,
        createdAt: true,
        roleSource: true,
        teamMemberships: {
          include: {
            team: true,
          },
        },
      },
      where,
      orderBy: { [sortField]: sortOrder },
      skip,
      take,
    });

  const [
    userCount,
    totalCount,
    teams,
    { mode: authenticationMode },
    requestedUsers,
    statusCounts,
    currentUser,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where }),
    prisma.team.findMany({ orderBy: { name: 'asc' } }),
    getAuthenticationPolicy(),
    listUsers(requested.skip, requested.take),
    hasFilters
      ? Promise.all([
          prisma.user.count({ where: { ...where, status: 'ACTIVE' } }),
          prisma.user.count({ where: { ...where, status: 'INVITED' } }),
          prisma.user.count({ where: { ...where, status: 'DISABLED' } }),
        ]).then(([active, invited, disabled]) => ({ active, invited, disabled }))
      : prisma.user
          .groupBy({
            by: ['status'],
            _count: { _all: true },
          })
          .then(rows => ({
            active: rows.find(s => s.status === 'ACTIVE')?._count._all || 0,
            invited: rows.find(s => s.status === 'INVITED')?._count._all || 0,
            disabled: rows.find(s => s.status === 'DISABLED')?._count._all || 0,
          })),
    getCurrentUser(),
  ]);

  if (userCount === 0) {
    redirect('/setup');
  }

  const pagination = calculatePaginationBounds({
    totalItems: totalCount,
    page: requestedPage,
    pageSize: USERS_PER_PAGE,
  });
  const page = pagination.page;
  const totalPages = pagination.totalPages;

  const users =
    pagination.skip === requested.skip
      ? requestedUsers
      : await listUsers(pagination.skip, pagination.take);

  // Get stats
  const stats = {
    total: totalCount,
    active: statusCounts.active,
    invited: statusCounts.invited,
    disabled: statusCounts.disabled,
  };

  const currentUserId = currentUser?.id || '';
  const currentUserRole = (currentUser?.role as Role) || 'USER';
  const isAdmin = currentUserRole === 'ADMIN';

  const baseParams = new URLSearchParams();
  if (query) baseParams.set('q', query);
  if (statusFilter) baseParams.set('status', statusFilter);
  if (roleFilter) baseParams.set('role', roleFilter);
  if (teamFilter) baseParams.set('teamId', teamFilter);
  if (sortField !== 'createdAt') baseParams.set('sortBy', sortField);
  if (sortOrder !== 'desc') baseParams.set('sortOrder', sortOrder);

  return (
    <div className="w-full space-y-5">
      {/* Centralized Hero Header with 4-Stat Capsule */}
      <DetailHeroBanner
        tag="Team & Member Access"
        title="Users & Responders"
        icon={
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 text-primary-foreground ring-1 ring-inset ring-primary-foreground/20">
            <Users className="h-6 w-6" aria-hidden="true" />
          </div>
        }
        actions={
          <RestrictedAction allowed={isAdmin} anyOf="admin.manage">
            <InviteUserModal
              action={addUser}
              disabled={!isAdmin}
              variant="hero"
              label="Invite User"
              defaultOpen={awaitedSearchParams?.create === '1'}
            />
          </RestrictedAction>
        }
        subtitle={
          <p className="text-xs text-primary-foreground/85 leading-relaxed">
            Manage organization members, assign operational roles, configure paging channels, and
            oversee on-call responder access.
          </p>
        }
        stats={[
          {
            label: 'Total Users',
            value: stats.total,
            icon: <Users className="h-3.5 w-3.5" />,
          },
          {
            label: 'Active',
            value: stats.active,
            icon: <UserCheck className="h-3.5 w-3.5 text-emerald-200" />,
            valueClassName: stats.active > 0 ? 'text-emerald-200' : undefined,
          },
          {
            label: 'Invited',
            value: stats.invited,
            icon: <UserPlus className="h-3.5 w-3.5 text-amber-200" />,
            valueClassName: stats.invited > 0 ? 'text-amber-200' : undefined,
          },
          {
            label: 'Disabled',
            value: stats.disabled,
            icon: <UserX className="h-3.5 w-3.5 text-rose-200" />,
            valueClassName: stats.disabled > 0 ? 'text-rose-200' : undefined,
          },
        ]}
      />

      {/* Filters */}
      <UserFilters teams={teams} />

      {/* User List */}
      <Card className="min-w-0 overflow-hidden border-border/70 shadow-2xs">
        <CardContent className="p-0">
          <UserList
            summary={formatPaginationSummary(
              pagination.startItem,
              pagination.endItem,
              totalCount,
              'users'
            )}
            users={users}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            teams={teams}
            passwordResetAvailable={authenticationMode !== 'SSO_REQUIRED'}
            updateUserRole={updateUserRole}
            addUserToTeam={addUserToTeam}
            deactivateUser={deactivateUser}
            previewUserDeactivation={previewUserDeactivation}
            reactivateUser={reactivateUser}
            deleteUser={deleteUser}
            generateInvite={generateInvite}
            getUserDependencyReport={getUserDependencyReport}
            bulkUpdateUsers={bulkUpdateUsers}
          />

          {/* Pagination */}
          {totalPages > 1 && (
            <nav aria-label="User directory pages">
              <TablePaginationFooter
                page={page}
                pageSize={USERS_PER_PAGE}
                totalCount={totalCount}
                itemLabel="user"
                prevHref={page > 1 ? buildPaginationUrl(baseParams, page - 1) : undefined}
                nextHref={page < totalPages ? buildPaginationUrl(baseParams, page + 1) : undefined}
                keyboardHint="j/k navigate · o inspect · Enter open · x select"
              />
            </nav>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
