'use client';

import { useState, useCallback, useMemo, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  UserActionsMenu,
  UserCard,
  UserEmail,
  UserRoleBadge,
  UserStatus,
  UserTeams,
  UserYouBadge,
} from './UserCard';
import UserSortDropdown from './UserSortDropdown';
import UserAvatar from '@/components/UserAvatar';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/shadcn/sheet';
import {
  DirectoryCardGrid,
  DirectoryGuide,
  DirectoryHeader,
  DirectoryPrimaryCell,
  DirectoryTable,
  EmptyState,
  RelativeTime,
  TruncatedText,
  useDirectoryColumns,
  useDirectoryView,
  type DirectoryColumn,
  type DirectorySort,
} from '@/components/patterns';
import { Button } from '@/components/ui/shadcn/button';
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/shadcn/alert-dialog';
import type { UserFormState } from '@/app/(app)/users/actions';
import type { UserDependencyReport } from '@/lib/users/dependencies';
import type { RotationImpact } from '@/lib/schedules/rotation-change-preview';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from '@/components/ui/shadcn/dropdown-menu';
import {
  ArrowUpRight,
  Calendar,
  ChevronDown,
  Trash2,
  UserX,
  UserCheck,
  MoreHorizontal,
  Users,
} from 'lucide-react';
import { notify as toast } from '@/lib/toast';

type User = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  avatarUrl?: string | null;
  gender?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  createdAt?: Date;
  roleSource?: string | null;
  teamMemberships?: Array<{
    id: string;
    role: string;
    teamId: string;
    team: { name: string };
  }>;
};

type FieldOverride = {
  value: string;
  token: number;
  settled: boolean;
};

type UserOverride = {
  role?: FieldOverride;
  status?: FieldOverride;
};

type Team = {
  id: string;
  name: string;
};

type UserListProps = {
  users: User[];
  currentUserId: string;
  isAdmin: boolean;
  teams: Team[];
  passwordResetAvailable?: boolean;
  updateUserRole: (userId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
  addUserToTeam: (userId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
  deactivateUser: (userId: string, formData?: FormData) => Promise<{ error?: string } | undefined>;
  previewUserDeactivation?: (userIds: string[]) => Promise<RotationImpact>;
  reactivateUser: (userId: string, formData?: FormData) => Promise<{ error?: string } | undefined>;
  deleteUser: (userId: string, formData?: FormData) => Promise<{ error?: string } | undefined>;
  generateInvite: (
    userId: string,
    prevState: UserFormState,
    formData: FormData
  ) => Promise<UserFormState>;
  getUserDependencyReport: (
    userId: string
  ) => Promise<{ report?: UserDependencyReport; error?: string }>;
  bulkUpdateUsers?: (
    prevState: { error?: string | null; success?: boolean; message?: string },
    formData: FormData
  ) => Promise<{ error?: string | null; success?: boolean; message?: string }>;
  /** Pagination summary under the "User Directory" title. */
  summary?: ReactNode;
  /** Right-most header actions, e.g. Invite User. */
  actions?: ReactNode;
};

const GUIDE_STEPS = [
  {
    title: 'Invite people',
    description:
      'Add a name, email and role. They get an email invite, or a link you can share if email isn’t set up.',
  },
  {
    title: 'Choose a role',
    description:
      'Admins have full control, Responders handle incidents and on-call, Users get basic access, Auditors can view everything read-only and Stakeholders see business impact only and are never paged.',
  },
  {
    title: 'Add them to teams',
    description: 'Put people on teams and schedule rotations so escalation policies can page them.',
  },
];

const GUIDE_LINKS = [
  {
    label: 'Team Directory',
    href: '/teams',
    icon: <Users className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    label: 'On-call Schedules',
    href: '/schedules',
    icon: <Calendar className="h-3.5 w-3.5" aria-hidden="true" />,
  },
];

export default function UserList({
  users,
  currentUserId,
  isAdmin,
  passwordResetAvailable = true,
  teams,
  updateUserRole,
  addUserToTeam,
  deactivateUser,
  previewUserDeactivation,
  reactivateUser,
  deleteUser,
  generateInvite,
  getUserDependencyReport,
  bulkUpdateUsers,
  summary,
  actions,
}: UserListProps) {
  const [pickedIds, setPickedIds] = useState<Set<string>>(new Set());
  const [confirmBulk, setConfirmBulk] = useState<'DEACTIVATE' | 'DELETE' | null>(null);
  const [isBulkActionPending, setIsBulkActionPending] = useState(false);
  const [bulkRotationImpact, setBulkRotationImpact] = useState<RotationImpact | null>(null);
  const [inspectedUserId, setInspectedUserId] = useState<string | null>(null);
  const [optimisticOverrides, setOptimisticOverrides] = useState<Map<string, UserOverride>>(
    () => new Map()
  );
  const [syncedUsers, setSyncedUsers] = useState(users);
  const overrideSeqRef = useRef(0);

  if (syncedUsers !== users) {
    setSyncedUsers(users);
    if (optimisticOverrides.size > 0) {
      const prevById = new Map(syncedUsers.map(user => [user.id, user]));
      const nextOverrides = new Map<string, UserOverride>();
      for (const user of users) {
        const current = optimisticOverrides.get(user.id);
        if (!current) continue;
        const prevUser = prevById.get(user.id);
        const nextEntry: UserOverride = {};
        // Drop overrides once their mutation has settled or authoritative props change that field.
        if (current.role && !current.role.settled && (!prevUser || prevUser.role === user.role)) {
          nextEntry.role = current.role;
        }
        if (
          current.status &&
          !current.status.settled &&
          (!prevUser || prevUser.status === user.status)
        ) {
          nextEntry.status = current.status;
        }
        if (nextEntry.role || nextEntry.status) {
          nextOverrides.set(user.id, nextEntry);
        }
      }
      setOptimisticOverrides(nextOverrides);
    }
  }

  const effectiveUsers = useMemo(
    () =>
      users.map(user => {
        const patch = optimisticOverrides.get(user.id);
        if (!patch) return user;
        return {
          ...user,
          ...(patch.role ? { role: patch.role.value } : {}),
          ...(patch.status ? { status: patch.status.value } : {}),
        };
      }),
    [users, optimisticOverrides]
  );

  const selectableUsers = useMemo(
    () => effectiveUsers.filter(user => user.id !== currentUserId),
    [effectiveUsers, currentUserId]
  );

  // Only selectable users on screen count as selected, so a page/filter change or current user cannot be selected.
  const selectedIds = useMemo(
    () => new Set(selectableUsers.filter(user => pickedIds.has(user.id)).map(user => user.id)),
    [selectableUsers, pickedIds]
  );
  const inspectedUser = useMemo(
    () => (inspectedUserId ? (effectiveUsers.find(u => u.id === inspectedUserId) ?? null) : null),
    [effectiveUsers, inspectedUserId]
  );
  const [view, setView] = useDirectoryView('users');
  const router = useRouter();
  const searchParams = useSearchParams();
  // Same URL params as UserSortDropdown (sortBy / sortOrder, newest first by default).
  const sort: DirectorySort = {
    key: searchParams.get('sortBy') || 'createdAt',
    direction: searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc',
  };
  const changeSort = (next: DirectorySort) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('sortBy', next.key);
    params.set('sortOrder', next.direction);
    params.delete('page');
    router.push(`/users?${params.toString()}`);
  };

  const toggleUser = useCallback(
    (id: string) => {
      if (id === currentUserId) return;
      setPickedIds(prev => {
        const newSelected = new Set(prev);
        if (newSelected.has(id)) {
          newSelected.delete(id);
        } else {
          newSelected.add(id);
        }
        return newSelected;
      });
    },
    [currentUserId]
  );

  const toggleAll = useCallback(() => {
    setPickedIds(
      selectableUsers.length > 0 && selectedIds.size === selectableUsers.length
        ? new Set()
        : new Set(selectableUsers.map(user => user.id))
    );
  }, [selectableUsers, selectedIds.size]);

  const allSelected = useMemo(
    () => selectableUsers.length > 0 && selectedIds.size === selectableUsers.length,
    [selectableUsers.length, selectedIds.size]
  );
  const someSelected = selectedIds.size > 0 && !allSelected;

  const openBulkDeactivate = () => {
    setBulkRotationImpact(null);
    setConfirmBulk('DEACTIVATE');
    void previewUserDeactivation?.(Array.from(selectedIds))
      .then(setBulkRotationImpact)
      .catch(() =>
        setBulkRotationImpact({
          changed: true,
          message: 'The change to the on-call schedules could not be previewed.',
        })
      );
  };

  // Per-user callbacks shared by the table row menu and the card, with instant optimistic state.
  const beginOptimistic = useCallback(
    (userIds: string[], field: 'role' | 'status', value: string): number => {
      const token = ++overrideSeqRef.current;
      const entry: FieldOverride = { value, token, settled: false };
      setOptimisticOverrides(prev => {
        const next = new Map(prev);
        for (const userId of userIds) {
          const current = next.get(userId);
          next.set(
            userId,
            field === 'role' ? { ...current, role: entry } : { ...current, status: entry }
          );
        }
        return next;
      });
      return token;
    },
    []
  );

  const finishOptimistic = useCallback(
    (userIds: string[], field: 'role' | 'status', token: number, failed: boolean) => {
      setOptimisticOverrides(prev => {
        let changed = false;
        const next = new Map(prev);
        for (const userId of userIds) {
          const current = next.get(userId);
          const entry = current ? (field === 'role' ? current.role : current.status) : undefined;
          if (!current || !entry || entry.token !== token) continue;
          changed = true;
          const remaining = field === 'role' ? current.status : current.role;
          if (failed) {
            if (remaining) {
              next.set(userId, field === 'role' ? { status: remaining } : { role: remaining });
            } else {
              next.delete(userId);
            }
          } else {
            const settledEntry = { ...entry, settled: true };
            next.set(
              userId,
              field === 'role'
                ? { ...current, role: settledEntry }
                : { ...current, status: settledEntry }
            );
          }
        }
        return changed ? next : prev;
      });
    },
    []
  );

  const runOptimisticMutation = useCallback(
    async (
      userId: string,
      field: 'role' | 'status',
      value: string,
      execute: () => Promise<{ error?: string } | undefined>,
      successMessage: string,
      errorMessage: string
    ) => {
      const token = beginOptimistic([userId], field, value);
      try {
        const result = await execute();
        if (result?.error) {
          finishOptimistic([userId], field, token, true);
          toast.error(result.error);
        } else {
          finishOptimistic([userId], field, token, false);
          toast.success(successMessage);
        }
      } catch {
        finishOptimistic([userId], field, token, true);
        toast.error(errorMessage);
      }
    },
    [beginOptimistic, finishOptimistic]
  );

  const handleBulkAction = async (action: 'DEACTIVATE' | 'ACTIVATE' | 'DELETE') => {
    const targetIds = Array.from(selectedIds);
    if (targetIds.length === 0) return;
    setIsBulkActionPending(true);
    // Only disabled users transition on bulk activate; never flash INVITED/ACTIVE rows.
    const optimisticIds =
      action === 'ACTIVATE'
        ? effectiveUsers
            .filter(user => selectedIds.has(user.id) && user.status === 'DISABLED')
            .map(user => user.id)
        : action === 'DEACTIVATE'
          ? targetIds
          : [];
    const optimisticStatus =
      action === 'DEACTIVATE' ? 'DISABLED' : action === 'ACTIVATE' ? 'ACTIVE' : null;
    const statusToken =
      optimisticStatus && optimisticIds.length > 0
        ? beginOptimistic(optimisticIds, 'status', optimisticStatus)
        : null;
    const optimisticSet = new Set(optimisticIds);

    try {
      if (bulkUpdateUsers) {
        const formData = new FormData();
        formData.set('bulkAction', action.toLowerCase());
        targetIds.forEach(id => formData.append('userIds', id));
        const res = await bulkUpdateUsers({}, formData);
        if (res?.error) {
          if (statusToken !== null) finishOptimistic(optimisticIds, 'status', statusToken, true);
          toast.error(res.error);
        } else {
          if (statusToken !== null) finishOptimistic(optimisticIds, 'status', statusToken, false);
          toast.success(
            res?.message ||
              `${action === 'DELETE' ? 'Deleted' : action === 'ACTIVATE' ? 'Activated' : 'Deactivated'} ${targetIds.length} user(s)`
          );
          setPickedIds(new Set());
        }
      } else {
        const results = await Promise.all(
          targetIds.map(async id => {
            if (action === 'DEACTIVATE') return { id, result: await deactivateUser(id) };
            if (action === 'ACTIVATE') return { id, result: await reactivateUser(id) };
            return { id, result: await deleteUser(id) };
          })
        );
        const failures = results.filter(entry => entry.result?.error);
        const succeededIds = results.filter(entry => !entry.result?.error).map(entry => entry.id);
        if (statusToken !== null) {
          const okOptimistic = succeededIds.filter(id => optimisticSet.has(id));
          const failOptimistic = failures
            .map(entry => entry.id)
            .filter(id => optimisticSet.has(id));
          if (okOptimistic.length > 0) {
            finishOptimistic(okOptimistic, 'status', statusToken, false);
          }
          if (failOptimistic.length > 0) {
            finishOptimistic(failOptimistic, 'status', statusToken, true);
          }
        }

        if (succeededIds.length > 0) {
          toast.success(
            `${action === 'DELETE' ? 'Deleted' : action === 'ACTIVATE' ? 'Activated' : 'Deactivated'} ${succeededIds.length} user${succeededIds.length === 1 ? '' : 's'}`
          );
        }
        if (failures.length > 0) {
          toast.error(
            failures.length === 1
              ? failures[0].result?.error || 'The user operation failed.'
              : `${failures.length} users could not be updated. ${failures[0].result?.error || ''}`
          );
        }
        setPickedIds(new Set(failures.map(entry => entry.id)));
      }
    } catch {
      if (statusToken !== null) finishOptimistic(optimisticIds, 'status', statusToken, true);
      toast.error('Failed to perform bulk action');
    } finally {
      setIsBulkActionPending(false);
    }
  };

  const userProps = useCallback(
    (user: User) => {
      const handleUpdateRole = async (role: string) => {
        const formData = new FormData();
        formData.append('role', role);
        await runOptimisticMutation(
          user.id,
          'role',
          role,
          () => updateUserRole(user.id, formData),
          'Role updated',
          'Failed to update role'
        );
      };

      const handleDeactivate = async () => {
        await runOptimisticMutation(
          user.id,
          'status',
          'DISABLED',
          () => deactivateUser(user.id),
          'User disabled',
          'Failed to disable user'
        );
      };

      const handleReactivate = async () => {
        await runOptimisticMutation(
          user.id,
          'status',
          'ACTIVE',
          () => reactivateUser(user.id),
          'User reactivated',
          'Failed to reactivate user'
        );
      };

      const handleDelete = async () => {
        const result = await deleteUser(user.id);
        if (result?.error) toast.error(result.error);
        else
          toast.success(
            user.status === 'INVITED' ? 'Invitation deleted' : 'User permanently deleted'
          );
      };

      const handleGenerateInvite = async () => {
        const formData = new FormData();
        await generateInvite(user.id, { error: null }, formData);
      };

      const handleAddToTeam = async (teamId: string) => {
        const formData = new FormData();
        formData.append('teamId', teamId);
        formData.append('role', 'MEMBER');
        const result = await addUserToTeam(user.id, formData);
        if (result?.error) toast.error(result.error);
        else toast.success('User added to team');
      };

      return {
        user,
        isCurrentUser: user.id === currentUserId,
        isAdmin,
        teams,
        onInspect: () => setInspectedUserId(user.id),
        onActivate: user.status === 'DISABLED' ? handleReactivate : undefined,
        onDeactivate: user.status === 'ACTIVE' ? handleDeactivate : undefined,
        onPreviewRotationImpact: previewUserDeactivation
          ? () => previewUserDeactivation([user.id])
          : undefined,
        onDelete: handleDelete,
        onGetDependencies: () => getUserDependencyReport(user.id),
        onGenerateInvite: user.status === 'INVITED' ? handleGenerateInvite : undefined,
        onUpdateRole: handleUpdateRole,
        onAddToTeam: handleAddToTeam,
        passwordResetAvailable,
      };
    },
    [
      runOptimisticMutation,
      updateUserRole,
      deactivateUser,
      reactivateUser,
      deleteUser,
      generateInvite,
      addUserToTeam,
      currentUserId,
      isAdmin,
      teams,
      previewUserDeactivation,
      getUserDependencyReport,
      passwordResetAvailable,
    ]
  );

  const identity = useCallback(
    (user: User, showMeta: boolean) => (
      <DirectoryPrimaryCell
        href={`/users/${user.id}`}
        leading={
          <UserAvatar
            userId={user.id}
            avatarUrl={user.avatarUrl}
            name={user.name}
            gender={user.gender}
            size="sm"
            className="rounded-full ring-1 ring-border/80"
            aria-hidden
          />
        }
        title={user.name}
        titleAddon={user.id === currentUserId && <UserYouBadge />}
        subtitle={<UserEmail user={user} showMeta={showMeta} />}
      />
    ),
    [currentUserId]
  );

  const columns: DirectoryColumn<User>[] = useMemo(
    () => [
      {
        id: 'user',
        header: 'User',
        sortKey: 'name',
        className: 'w-full max-w-0 min-w-[200px]',
        cell: user => identity(user, true),
      },
      {
        id: 'role',
        header: 'Role',
        sortKey: 'role',
        hideable: true,
        className: 'w-28 whitespace-nowrap',
        cell: user => <UserRoleBadge user={user} />,
      },
      {
        id: 'teams',
        header: 'Teams',
        hideable: true,
        className: 'hidden w-40 md:table-cell xl:w-48',
        cell: user => (
          <UserTeams
            user={user}
            isAdmin={isAdmin}
            teams={teams}
            onAddToTeam={userProps(user).onAddToTeam}
          />
        ),
      },
      {
        id: 'status',
        header: 'Status',
        sortKey: 'status',
        hideable: true,
        className: 'w-24 whitespace-nowrap',
        cell: user => <UserStatus status={user.status} />,
      },
      {
        id: 'joined',
        header: 'Joined',
        sortKey: 'createdAt',
        hideable: true,
        className: 'hidden w-24 whitespace-nowrap lg:table-cell',
        cell: user => (
          <RelativeTime
            date={user.createdAt}
            fallback="—"
            className="text-xs text-muted-foreground"
          />
        ),
      },
    ],
    [identity, isAdmin, teams, userProps]
  );

  const columnVisibility = useDirectoryColumns('users', columns);

  const empty = (
    <EmptyState
      variant="simple"
      title="No users match your filters"
      description="Clear a filter or widen the search to see more people."
    />
  );

  return (
    <div>
      <DirectoryHeader
        title="User Directory"
        summary={summary}
        selectAll={
          isAdmin && users.length > 0
            ? { checked: allSelected, indeterminate: someSelected, onCheckedChange: toggleAll }
            : undefined
        }
        sort={<UserSortDropdown />}
        columns={columnVisibility}
        density
        view={{ value: view, onChange: setView }}
        guide={
          <DirectoryGuide title="How user access works" steps={GUIDE_STEPS} links={GUIDE_LINKS} />
        }
        actions={actions}
      />

      {selectedIds.size > 0 && (
        <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-4 py-2">
          <div className="flex items-center gap-3 px-2">
            <Checkbox
              checked={allSelected}
              onCheckedChange={toggleAll}
              aria-label="Select all users"
            />
            <span className="text-sm font-medium">{selectedIds.size} selected</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setPickedIds(new Set())}
            >
              Clear
            </Button>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-2"
                disabled={isBulkActionPending}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
                Actions
                <ChevronDown className="h-3 w-3 opacity-50" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handleBulkAction('ACTIVATE')}>
                <UserCheck />
                <span>Activate</span>
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => openBulkDeactivate()}>
                <UserX />
                <span>Deactivate</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setConfirmBulk('DELETE')}>
                <Trash2 />
                <span>Delete</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      <AlertDialog open={confirmBulk !== null} onOpenChange={open => !open && setConfirmBulk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmBulk === 'DELETE' ? 'Delete' : 'Deactivate'} {selectedIds.size} user
              {selectedIds.size === 1 ? '' : 's'}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmBulk === 'DELETE'
                ? 'This permanently removes their accounts and cannot be undone.'
                : 'They will lose access to the system but their data will be preserved.'}{' '}
              {users
                .filter(user => selectedIds.has(user.id))
                .slice(0, 5)
                .map(user => user.name)
                .join(', ')}
              {selectedIds.size > 5 ? ` and ${selectedIds.size - 5} more` : ''}.
              {confirmBulk === 'DEACTIVATE' && bulkRotationImpact?.changed && (
                <span className="mt-3 block whitespace-pre-line">{bulkRotationImpact.message}</span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const action = confirmBulk;
                setConfirmBulk(null);
                if (action) void handleBulkAction(action);
              }}
            >
              {confirmBulk === 'DELETE' ? 'Delete' : 'Deactivate'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {view === 'table' ? (
        <DirectoryTable
          label="Users"
          rows={effectiveUsers}
          getRowId={user => user.id}
          columns={columns}
          hiddenColumns={columnVisibility.hidden}
          sort={sort}
          onSortChange={changeSort}
          onInspect={user => setInspectedUserId(user.id)}
          inspectLabel={user => `Inspect ${user.name}`}
          selection={
            isAdmin
              ? {
                  selected: selectedIds,
                  onToggle: id => toggleUser(id),
                  rowLabel: user => `Select ${user.name}`,
                  isSelectable: user => user.id !== currentUserId,
                }
              : undefined
          }
          rowActions={isAdmin ? user => <UserActionsMenu {...userProps(user)} /> : undefined}
          mobileRow={user => {
            const memberships = user.teamMemberships ?? [];
            return (
              <div className="min-w-0 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">{identity(user, false)}</div>
                  <UserStatus status={user.status} />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pl-11">
                  <UserRoleBadge user={user} />
                  {memberships.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                      <Users className="h-2.5 w-2.5 shrink-0 opacity-70" aria-hidden="true" />
                      <TruncatedText text={memberships[0].team.name} className="max-w-[110px]" />
                      {memberships.length > 1 && <span>+{memberships.length - 1}</span>}
                    </span>
                  )}
                </div>
              </div>
            );
          }}
          empty={empty}
        />
      ) : effectiveUsers.length === 0 ? (
        empty
      ) : (
        <DirectoryCardGrid>
          {effectiveUsers.map(user => (
            <UserCard
              key={user.id}
              {...userProps(user)}
              selected={selectedIds.has(user.id)}
              onSelect={() => toggleUser(user.id)}
            />
          ))}
        </DirectoryCardGrid>
      )}

      <Sheet open={Boolean(inspectedUser)} onOpenChange={open => !open && setInspectedUserId(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          {inspectedUser && (
            <>
              <SheetHeader className="border-b border-border px-6 py-5 pr-12 text-left">
                <div className="flex items-center gap-3">
                  <UserAvatar
                    userId={inspectedUser.id}
                    avatarUrl={inspectedUser.avatarUrl}
                    name={inspectedUser.name}
                    gender={inspectedUser.gender}
                    size="md"
                    className="rounded-full ring-1 ring-border"
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <SheetTitle className="min-w-0 flex-1 text-base font-semibold">
                        <TruncatedText text={inspectedUser.name} />
                      </SheetTitle>
                      {inspectedUser.id === currentUserId && <UserYouBadge />}
                    </div>
                    <SheetDescription className="text-xs text-muted-foreground">
                      <TruncatedText
                        text={
                          [inspectedUser.jobTitle, inspectedUser.department]
                            .filter(Boolean)
                            .join(' · ') || 'User access & team overview'
                        }
                      />
                    </SheetDescription>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <UserRoleBadge user={inspectedUser} />
                  <UserStatus status={inspectedUser.status} />
                </div>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm">
                <dl className="divide-y divide-border rounded-lg border border-border bg-muted/20">
                  <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                    <dt className="text-muted-foreground">Email</dt>
                    <dd className="min-w-0 font-medium text-foreground">
                      <UserEmail user={inspectedUser} />
                    </dd>
                  </div>
                  {inspectedUser.jobTitle && (
                    <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                      <dt className="text-muted-foreground">Role title</dt>
                      <dd className="font-medium text-foreground">{inspectedUser.jobTitle}</dd>
                    </div>
                  )}
                  {inspectedUser.department && (
                    <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                      <dt className="text-muted-foreground">Department</dt>
                      <dd className="font-medium text-foreground">{inspectedUser.department}</dd>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                    <dt className="text-muted-foreground">Joined</dt>
                    <dd className="font-medium text-foreground">
                      <RelativeTime date={inspectedUser.createdAt} fallback="—" />
                    </dd>
                  </div>
                </dl>

                <div className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Teams ({inspectedUser.teamMemberships?.length ?? 0})
                  </div>
                  <UserTeams
                    user={inspectedUser}
                    isAdmin={isAdmin}
                    teams={teams}
                    onAddToTeam={userProps(inspectedUser).onAddToTeam}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border bg-muted/30 px-6 py-3.5">
                <Button asChild size="sm" className="h-8 gap-1.5 text-xs">
                  <Link href={`/users/${inspectedUser.id}`}>
                    <span>View Full Profile</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
