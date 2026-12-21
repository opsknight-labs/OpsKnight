'use client';

import { useState, useTransition, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import UserAvatar from '@/components/UserAvatar';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Switch } from '@/components/ui/shadcn/switch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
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
import { Trash2, Bell, BellOff, Loader2, Search, X, ChevronDown, Users } from 'lucide-react';
import { notify } from '@/lib/toast';
import EmptyState from '@/components/ui/EmptyState';
import { cn } from '@/lib/utils';

type TeamMember = {
  id: string;
  userId: string;
  role: string;
  receiveTeamNotifications: boolean;
  /** Present when a directory group (SCIM) or an SSO team rule added this member. */
  scimGrant?: { teamMemberId: string } | null;
  oidcGrant?: { id: string } | null;
  user: {
    id: string;
    name: string;
    email: string;
    status?: string;
    avatarUrl?: string | null;
    gender?: string | null;
  };
};

type TeamMemberRosterTableProps = {
  members: TeamMember[];
  teamId: string;
  currentTeamLeadId?: string | null;
  /** Owners whose account is ACTIVE. */
  ownerCount: number;
  canManageMembers: boolean;
  canManageNotifications: boolean;
  canAssignOwnerAdmin: boolean;
  updateMemberRole: (
    memberId: string,
    formData: FormData
  ) => Promise<{ error?: string } | undefined>;
  updateMemberNotifications: (
    memberId: string,
    receiveNotifications: boolean
  ) => Promise<{ error?: string } | undefined>;
  removeMember: (memberId: string) => Promise<{ error?: string } | undefined>;
  designateTeamLeadAction?: (
    teamId: string,
    userId: string | null
  ) => Promise<{ error?: string } | undefined>;
};

function getRoleBadge(role: string) {
  switch (role) {
    case 'OWNER':
      return (
        <Badge variant="info" size="xs" className="font-semibold text-2xs px-1.5">
          Owner
        </Badge>
      );
    case 'ADMIN':
      return (
        <Badge variant="warning" size="xs" className="font-semibold text-2xs px-1.5">
          Admin
        </Badge>
      );
    default:
      return (
        <Badge variant="secondary" size="xs" className="text-2xs px-1.5">
          Member
        </Badge>
      );
  }
}

export default function TeamMemberRosterTable({
  members,
  teamId,
  currentTeamLeadId,
  ownerCount,
  canManageMembers,
  canManageNotifications,
  canAssignOwnerAdmin,
  updateMemberRole,
  updateMemberNotifications,
  removeMember,
  designateTeamLeadAction,
}: TeamMemberRosterTableProps) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState('');
  const [memberToRemove, setMemberToRemove] = useState<TeamMember | null>(null);
  const [pendingMemberId, setPendingMemberId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const filteredMembers = useMemo(() => {
    if (!searchQuery.trim()) return members;
    const query = searchQuery.toLowerCase().trim();
    return members.filter(
      m =>
        m.user.name.toLowerCase().includes(query) ||
        m.user.email.toLowerCase().includes(query) ||
        m.role.toLowerCase().includes(query)
    );
  }, [members, searchQuery]);

  const handleRoleSelect = (memberId: string, role: string) => {
    const formData = new FormData();
    formData.set('role', role);
    setPendingMemberId(memberId);
    startTransition(async () => {
      try {
        const res = await updateMemberRole(memberId, formData);
        if (res?.error) {
          notify.error(res.error);
        } else {
          notify.success(`Role updated to ${role}`);
        }
      } catch {
        notify.error('Failed to update role');
      } finally {
        setPendingMemberId(null);
      }
    });
  };

  const handleNotificationToggle = (memberId: string, enabled: boolean) => {
    setPendingMemberId(memberId);
    startTransition(async () => {
      try {
        const res = await updateMemberNotifications(memberId, enabled);
        if (res?.error) {
          notify.error(res.error);
        } else {
          notify.success(enabled ? 'Team notifications enabled' : 'Team notifications muted');
        }
      } catch {
        notify.error('Failed to update notifications');
      } finally {
        setPendingMemberId(null);
      }
    });
  };

  const handleDesignateLead = (userId: string | null, userName?: string) => {
    if (!designateTeamLeadAction) return;
    setPendingMemberId(userId || 'lead');
    startTransition(async () => {
      try {
        const res = await designateTeamLeadAction(teamId, userId);
        if (res?.error) {
          notify.error(res.error);
        } else {
          notify.success(userId ? `${userName} is now the Team Lead` : 'Team Lead removed');
          router.refresh();
        }
      } catch {
        notify.error('Failed to update team lead');
      } finally {
        setPendingMemberId(null);
      }
    });
  };

  const handleConfirmRemove = () => {
    if (!memberToRemove) return;
    const memberId = memberToRemove.id;
    setPendingMemberId(memberId);
    startTransition(async () => {
      try {
        const res = await removeMember(memberId);
        if (res?.error) {
          notify.error(res.error);
        } else {
          notify.success('Member removed from team');
          router.refresh();
        }
      } catch {
        notify.error('Failed to remove member');
      } finally {
        setMemberToRemove(null);
        setPendingMemberId(null);
      }
    });
  };

  return (
    <div className="space-y-3">
      {/* Search Bar */}
      <div className="relative max-w-sm">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="Filter members by name, email, or role..."
          aria-label="Filter team members"
          className="h-9 pl-8 pr-10 text-xs placeholder:text-muted-foreground/70"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear member filter"
            className="absolute right-0.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Members List */}
      {filteredMembers.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6 text-muted-foreground/60" />}
          title={searchQuery ? `No members match "${searchQuery}"` : 'No members on this team yet'}
          description={
            searchQuery
              ? 'Try adjusting your search query.'
              : 'Add members above to staff this team.'
          }
          size="sm"
        />
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {filteredMembers.map(member => {
            // Mirrors the server: an owner can leave only if another active owner remains.
            const otherActiveOwners = ownerCount - (member.user.status === 'ACTIVE' ? 1 : 0);
            const isSoleOwner = member.role === 'OWNER' && otherActiveOwners < 1;
            const isLead = currentTeamLeadId === member.userId;
            const canEditRole =
              canManageMembers &&
              !isSoleOwner &&
              (canAssignOwnerAdmin || (member.role !== 'OWNER' && member.role !== 'ADMIN'));
            const isBusy =
              (pendingMemberId === member.id || pendingMemberId === member.userId) && isPending;

            return (
              <div
                key={member.id}
                className="flex flex-col justify-between gap-3 p-3.5 text-xs transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:px-4"
              >
                {/* User info */}
                <div className="flex min-w-0 items-center gap-3">
                  <UserAvatar
                    userId={member.user.id || member.user.name}
                    avatarUrl={member.user.avatarUrl}
                    gender={member.user.gender}
                    name={member.user.name}
                    size="sm"
                    className="h-8 w-8 shrink-0"
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-semibold text-foreground">
                        {member.user.name}
                      </span>
                      {isLead && (
                        <Badge variant="outline" size="xs" className="px-1.5 text-2xs font-medium">
                          Lead
                        </Badge>
                      )}
                      {(member.scimGrant || member.oidcGrant) && (
                        <span
                          className="inline-flex items-center rounded border border-sky-500/20 bg-sky-500/10 px-1.5 py-0 text-2xs font-medium text-sky-700 dark:text-sky-300"
                          title={
                            member.scimGrant
                              ? 'Added by a directory group. Removed automatically when they leave the group. Changing their team role makes the membership yours to manage.'
                              : 'Added by a single sign-on team rule. Removed automatically when they leave the group. Changing their team role makes the membership yours to manage.'
                          }
                        >
                          {member.scimGrant ? 'Directory' : 'SSO group'}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{member.user.email}</p>
                  </div>
                </div>

                {/* Actions & controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                  {/* Notifications toggle */}
                  {canManageNotifications && (
                    <div
                      className="flex items-center gap-2"
                      title="Receive team incident notifications"
                    >
                      <Switch
                        checked={member.receiveTeamNotifications}
                        onCheckedChange={checked => handleNotificationToggle(member.id, checked)}
                        disabled={isBusy}
                        aria-label={`Team incident alerts for ${member.user.name}`}
                      />
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-xs',
                          member.receiveTeamNotifications
                            ? 'text-foreground'
                            : 'text-muted-foreground'
                        )}
                      >
                        {member.receiveTeamNotifications ? (
                          <>
                            <Bell
                              className="h-3.5 w-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span>Alerts</span>
                          </>
                        ) : (
                          <>
                            <BellOff
                              className="h-3.5 w-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span>Muted</span>
                          </>
                        )}
                      </span>
                    </div>
                  )}

                  {/* Role picker dropdown or single role pill */}
                  {canEditRole ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          className="h-8 gap-1 border-border px-2.5 text-xs font-medium capitalize"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : (
                            member.role.toLowerCase()
                          )}
                          <ChevronDown className="h-3 w-3 opacity-60" aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {canAssignOwnerAdmin && (
                          <DropdownMenuItem onClick={() => handleRoleSelect(member.id, 'OWNER')}>
                            Owner
                          </DropdownMenuItem>
                        )}
                        {canAssignOwnerAdmin && (
                          <DropdownMenuItem onClick={() => handleRoleSelect(member.id, 'ADMIN')}>
                            Admin
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => handleRoleSelect(member.id, 'MEMBER')}>
                          Member
                        </DropdownMenuItem>

                        {/* 1-Click Promote to Team Lead */}
                        {designateTeamLeadAction && canManageMembers && (
                          <>
                            <DropdownMenuSeparator />
                            {isLead ? (
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => handleDesignateLead(null)}
                              >
                                Remove as Lead
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                onClick={() => handleDesignateLead(member.userId, member.user.name)}
                              >
                                Set as Team Lead
                              </DropdownMenuItem>
                            )}
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      {getRoleBadge(member.role)}
                      {designateTeamLeadAction && canManageMembers && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() =>
                            handleDesignateLead(
                              isLead ? null : member.userId,
                              isLead ? undefined : member.user.name
                            )
                          }
                          className="h-7 px-2 text-2xs font-medium"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : isLead ? (
                            'Remove lead'
                          ) : (
                            'Set lead'
                          )}
                        </Button>
                      )}
                    </div>
                  )}

                  {/* Remove action */}
                  {canManageMembers && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isSoleOwner || isBusy}
                      onClick={() => setMemberToRemove(member)}
                      className="h-8 w-8 p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      aria-label={
                        isSoleOwner
                          ? 'Cannot remove the sole team owner'
                          : `Remove ${member.user.name}`
                      }
                      title={isSoleOwner ? 'Cannot remove the sole team owner' : 'Remove member'}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Remove Confirmation Dialog */}
      <AlertDialog
        open={Boolean(memberToRemove)}
        onOpenChange={open => {
          if (!open && !isPending) setMemberToRemove(null);
        }}
      >
        <AlertDialogContent className="text-xs sm:text-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Remove Team Member
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to remove <strong>{memberToRemove?.user.name}</strong> from this
              team? They will no longer receive team-level escalation alerts or access team
              resources.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isPending}
              onClick={event => {
                event.preventDefault();
                handleConfirmRemove();
              }}
              className="bg-destructive hover:bg-destructive/90"
            >
              {isPending ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Removing…
                </>
              ) : (
                'Remove Member'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
