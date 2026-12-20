'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import UserAvatar from '@/components/UserAvatar';
import OidcLinkingApprovalButton from './OidcLinkingApprovalButton';
import { Button } from '@/components/ui/shadcn/button';
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { errorFromResponse } from '@/lib/client-error';
import { notify } from '@/lib/toast';
import type { RotationImpact } from '@/lib/schedules/rotation-change-preview';
import { toUserFacingError } from '@/lib/user-facing-error';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog';
import {
  Building2,
  Briefcase,
  AlertTriangle,
  Eye,
  Trash2,
  User,
  UserX,
  UserCheck,
  MoreHorizontal,
  Users,
  UserPlus,
  Shield,
  Key,
  Link as LinkIcon,
  Copy,
  Check,
  Loader2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import TruncatedText from '@/components/patterns/TruncatedText';
import type { UserDependencyReport } from '@/lib/users/dependencies';

type Team = {
  id: string;
  name: string;
};

type UserCardProps = {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
    avatarUrl?: string | null;
    gender?: string | null;
    jobTitle?: string | null;
    department?: string | null;
    createdAt?: Date | string;
    /** Who decides this person's role: an administrator (MANUAL) or the identity provider. */
    roleSource?: string | null;
    teamMemberships?: Array<{
      id: string;
      role: string;
      teamId: string;
      team: { name: string };
    }>;
  };
  selected: boolean;
  onSelect: () => void;
  isCurrentUser: boolean;
  isAdmin: boolean;
  teams: Team[];
  onActivate?: () => void;
  onDeactivate?: () => void;
  /** Who would be on call instead, shown in the deactivate dialog. */
  onPreviewRotationImpact?: () => Promise<RotationImpact>;
  onDelete?: () => void;
  onGetDependencies?: () => Promise<{ report?: UserDependencyReport; error?: string }>;
  onGenerateInvite?: () => void;
  onUpdateRole?: (role: string) => void;
  onAddToTeam?: (teamId: string) => void;
  onInspect?: () => void;
  /** False when the workspace requires SSO, so password resets cannot be used. */
  passwordResetAvailable?: boolean;
};

const NEUTRAL_PILL = 'bg-muted/60 text-muted-foreground border-border/70';

const getRoleStyle = (role: string) => {
  switch (role) {
    case 'ADMIN':
      return {
        badge: 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20',
        label: 'Admin',
      };
    case 'RESPONDER':
      return { badge: NEUTRAL_PILL, label: 'Responder' };
    case 'AUDITOR':
      return { badge: NEUTRAL_PILL, label: 'Auditor' };
    case 'STAKEHOLDER':
      return { badge: NEUTRAL_PILL, label: 'Stakeholder' };
    default:
      return { badge: NEUTRAL_PILL, label: 'User' };
  }
};

const getStatusStyle = (status: string) => {
  switch (status) {
    case 'ACTIVE':
      return {
        badge: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20',
        dot: 'bg-emerald-500',
      };
    case 'INVITED':
      return {
        badge: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20',
        dot: 'bg-amber-500',
      };
    default:
      return {
        badge: 'bg-muted text-foreground border-border',
        dot: 'bg-muted-foreground',
      };
  }
};

export type DirectoryUser = UserCardProps['user'];
type UserActionsMenuProps = Omit<UserCardProps, 'selected' | 'onSelect'>;

/** The row/card kebab menu plus the dialogs it opens. Admin-only and never on your own row. */
export function UserActionsMenu({
  user,
  isCurrentUser,
  isAdmin,
  teams,
  onActivate,
  onDeactivate,
  onPreviewRotationImpact,
  onDelete,
  onGetDependencies,
  onUpdateRole,
  onAddToTeam,
  onInspect,
  passwordResetAvailable = true,
}: UserActionsMenuProps) {
  const router = useRouter();
  const [showDeactivateDialog, setShowDeactivateDialog] = useState(false);
  const [rotationImpact, setRotationImpact] = useState<RotationImpact | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [dependencyReport, setDependencyReport] = useState<UserDependencyReport | null>(null);
  const [dependencyError, setDependencyError] = useState<string | null>(null);
  const [loadingDependencies, setLoadingDependencies] = useState(false);

  const [showInviteDialog, setShowInviteDialog] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [isLoadingLink, setIsLoadingLink] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);

  const handleGenerateLink = async () => {
    setIsLoadingLink(true);
    setLinkError(null);
    setInviteLink(null);
    setShowInviteDialog(true);

    try {
      const res = await fetch('/api/admin/generate-reset-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id }),
      });

      if (!res.ok) {
        const friendly = toUserFacingError(await errorFromResponse(res, 'Failed to generate link'));
        setLinkError(friendly.description || friendly.title);
        return;
      }

      const data = await res.json();
      if (data.link) {
        setInviteLink(data.link);
      } else {
        setLinkError('Failed to generate link');
      }
    } catch (err) {
      const friendly = toUserFacingError(err, 'Failed to generate link');
      setLinkError(friendly.description || friendly.title);
    } finally {
      setIsLoadingLink(false);
    }
  };

  const copyLinkToClipboard = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      notify.error('Could not copy invite link. Copy it manually from the box below.');
    }
  };

  const openDeactivateDialog = () => {
    setRotationImpact(null);
    setShowDeactivateDialog(true);
    void onPreviewRotationImpact?.()
      .then(setRotationImpact)
      .catch(() =>
        setRotationImpact({
          changed: true,
          message: 'The change to the on-call schedules could not be previewed.',
        })
      );
  };

  const handleDeactivate = () => {
    setShowDeactivateDialog(false);
    onDeactivate?.();
  };

  const handleDelete = () => {
    setShowDeleteDialog(false);
    onDelete?.();
  };

  const inspectDependencies = async () => {
    setShowDeleteDialog(true);
    setLoadingDependencies(true);
    setDependencyError(null);
    try {
      const result = await onGetDependencies?.();
      setDependencyReport(result?.report ?? null);
      setDependencyError(result?.error ?? null);
    } catch (err) {
      setDependencyReport(null);
      setDependencyError(
        err instanceof Error ? err.message : 'Failed to inspect user dependencies'
      );
    } finally {
      setLoadingDependencies(false);
    }
  };

  const availableTeams = teams.filter(
    team => !user.teamMemberships?.some(m => m.teamId === team.id)
  );

  if (isCurrentUser || !isAdmin) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 sm:h-7 sm:w-7 rounded-md hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only">Open user actions for {user.name}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>User Actions</DropdownMenuLabel>
          <DropdownMenuSeparator />

          {onInspect && (
            <DropdownMenuItem onClick={onInspect} className="cursor-pointer">
              <Eye /> Quick Inspect
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => router.push(`/users/${user.id}`)}>
            <User /> View Full Profile
          </DropdownMenuItem>

          {!isCurrentUser && isAdmin && onUpdateRole && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Shield />
                <span>Change Role</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuLabel>Select Role</DropdownMenuLabel>
                {[
                  { role: 'ADMIN', label: 'Admin' },
                  { role: 'RESPONDER', label: 'Responder' },
                  { role: 'AUDITOR', label: 'Auditor' },
                  { role: 'USER', label: 'User' },
                  { role: 'STAKEHOLDER', label: 'Stakeholder' },
                ].map(r => (
                  <DropdownMenuItem
                    key={r.role}
                    onClick={() => onUpdateRole(r.role)}
                    disabled={user.role === r.role}
                    className="justify-between"
                  >
                    <span>{r.label}</span>
                    {user.role === r.role && <Check aria-label="Current role" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}

          <DropdownMenuSeparator />

          {(user.status === 'INVITED' || (user.status === 'ACTIVE' && passwordResetAvailable)) && (
            <DropdownMenuItem onClick={handleGenerateLink}>
              {user.status === 'INVITED' ? <LinkIcon /> : <Key />}
              <span>{user.status === 'INVITED' ? 'Get Invite Link' : 'Reset Password'}</span>
            </DropdownMenuItem>
          )}

          {(user.status === 'ACTIVE' || user.status === 'INVITED') && (
            <OidcLinkingApprovalButton userId={user.id} userName={user.name} />
          )}

          {onAddToTeam && availableTeams.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Users />
                <span>Add to Team</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-[300px] overflow-y-auto">
                {availableTeams.map(team => (
                  <DropdownMenuItem key={team.id} onClick={() => onAddToTeam(team.id)}>
                    <span className="truncate">{team.name}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}

          {user.status === 'DISABLED' && onActivate && (
            <DropdownMenuItem onClick={onActivate}>
              <UserCheck />
              <span>Activate User</span>
            </DropdownMenuItem>
          )}

          {user.status === 'ACTIVE' && onDeactivate && (
            <DropdownMenuItem variant="destructive" onClick={openDeactivateDialog}>
              <UserX />
              <span>Deactivate User</span>
            </DropdownMenuItem>
          )}

          {onDelete && (user.status === 'DISABLED' || user.status === 'INVITED') && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => void inspectDependencies()}>
                <Trash2 />
                <span>{user.status === 'INVITED' ? 'Delete Invitation' : 'Delete User'}</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={showDeactivateDialog} onOpenChange={setShowDeactivateDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-orange-500" />
              Deactivate User
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to deactivate <strong>{user.name}</strong>? They will lose
              access to the system but their data will be preserved.
              {rotationImpact?.changed && (
                <span className="mt-3 block whitespace-pre-line">{rotationImpact.message}</span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeactivate}
              className="bg-orange-600 hover:bg-orange-700"
            >
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="h-5 w-5" />
              {user.status === 'INVITED' ? 'Delete Invited User' : 'Delete User Permanently'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {user.status === 'INVITED' ? (
                <>
                  <span className="text-red-600 font-semibold">This action cannot be undone.</span>
                  <br />
                  <br />
                  Permanently deletes the invitation for <strong>{user.name}</strong> ({user.email}
                  ). Any invitation links already sent will be immediately invalidated, and this
                  pending account will be removed.
                </>
              ) : (
                <>
                  <span className="text-red-600 font-semibold">This action cannot be undone.</span>
                  <br />
                  <br />
                  Permanently removes <strong>{user.name}</strong>&apos;s account and personal
                  credentials. Historical incident, notification, note, and audit records retained
                  for operational evidence will remain. Active assignments and owned resources must
                  be transferred first.
                </>
              )}
            </AlertDialogDescription>
            {loadingDependencies && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Inspecting dependencies…
              </div>
            )}
            {dependencyError && <p className="text-sm text-red-600">{dependencyError}</p>}
            {dependencyReport &&
              Object.entries(dependencyReport).some(([, entries]) => entries.length > 0) && (
                <div className="max-h-56 overflow-auto rounded border p-3 text-sm space-y-2">
                  <p className="font-semibold">Resolve these dependencies before deletion:</p>
                  {dependencyReport.teams.map(item => (
                    <Link
                      key={item.membershipId}
                      href={`/teams/${item.teamId}`}
                      className="block text-primary hover:underline"
                    >
                      Team: {item.teamName} ({item.role})
                    </Link>
                  ))}
                  {dependencyReport.teamsLed.map(item => (
                    <Link
                      key={item.teamId}
                      href={`/teams/${item.teamId}`}
                      className="block text-primary hover:underline"
                    >
                      Team lead: {item.teamName}
                    </Link>
                  ))}
                  {dependencyReport.escalationPolicies.map(item => (
                    <Link
                      key={item.stepId}
                      href={`/policies/${item.policyId}`}
                      className="block text-primary hover:underline"
                    >
                      Escalation: {item.policyName} → Step {item.stepOrder + 1}
                    </Link>
                  ))}
                  {dependencyReport.scheduleLayers.map(item => (
                    <Link
                      key={item.assignmentId}
                      href={`/schedules/${item.scheduleId}`}
                      className="block text-primary hover:underline"
                    >
                      Schedule: {item.scheduleName} → {item.layerName}
                    </Link>
                  ))}
                  {dependencyReport.incidents.map(item => (
                    <Link
                      key={item.incidentId}
                      href={`/incidents/${item.incidentId}`}
                      className="block text-primary hover:underline"
                    >
                      Incident: {item.title} ({item.serviceName})
                    </Link>
                  ))}
                  {dependencyReport.actionItems.map(item => (
                    <Link
                      key={item.actionItemId}
                      href={`/incidents/${item.incidentId}`}
                      className="block text-primary hover:underline"
                    >
                      Action item: {item.title}
                    </Link>
                  ))}
                  {dependencyReport.dashboards.map(item => (
                    <Link
                      key={item.dashboardId}
                      href={`/reports/dashboards/${item.dashboardId}`}
                      className="block text-primary hover:underline"
                    >
                      Dashboard: {item.name} ({item.visibility})
                    </Link>
                  ))}
                  {dependencyReport.overrides.map(item => (
                    <p key={item.overrideId}>
                      Override: {item.scheduleName} ({item.relation})
                    </p>
                  ))}
                  {dependencyReport.shifts.map(item => (
                    <p key={item.shiftId}>Shift: {item.scheduleName}</p>
                  ))}
                </div>
              )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={
                !['DISABLED', 'INVITED'].includes(user.status) ||
                loadingDependencies ||
                Boolean(dependencyError) ||
                Boolean(
                  dependencyReport &&
                  Object.values(dependencyReport).some(entries => entries.length > 0)
                )
              }
              className="bg-red-600 hover:bg-red-700"
            >
              {user.status === 'INVITED' ? 'Delete Invitation' : 'Delete Permanently'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={showInviteDialog} onOpenChange={setShowInviteDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {user.status === 'INVITED' ? (
                <LinkIcon className="h-5 w-5 text-blue-600" />
              ) : (
                <Key className="h-5 w-5 text-emerald-600" />
              )}
              {user.status === 'INVITED' ? 'Get Invite Link' : 'Reset Password'}
            </DialogTitle>
            <DialogDescription>
              {user.status === 'INVITED' ? (
                <>
                  Generating an invitation link for <strong>{user.name}</strong>.
                </>
              ) : (
                <>
                  Generating a secure password reset link for <strong>{user.name}</strong>.
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4 py-4">
            {isLoadingLink && (
              <div role="status" aria-busy="true">
                <span className="sr-only">Generating link</span>
                <Skeleton className="h-11 w-full rounded-md" />
              </div>
            )}

            {linkError && (
              <div className="flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                {linkError}
              </div>
            )}

            {inviteLink && (
              <div className="space-y-2">
                <div className="p-3 bg-muted rounded-md border text-sm break-all font-mono">
                  {inviteLink}
                </div>
                <Button
                  onClick={copyLinkToClipboard}
                  className="w-full gap-2"
                  variant={linkCopied ? 'outline' : 'default'}
                >
                  {linkCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {linkCopied ? 'Copied!' : 'Copy Link'}
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function UserRoleBadge({ user }: { user: DirectoryUser }) {
  const roleStyle = getRoleStyle(user.role);
  const roleFromSso = user.roleSource === 'OIDC' || user.roleSource === 'SCIM';
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap px-1.5 py-0.5 rounded-md text-[11px] font-medium border',
        roleStyle.badge
      )}
      title={
        roleFromSso
          ? 'Set by role rules from your identity provider at each sign-in.'
          : 'Set by an administrator. Single sign-on never changes it.'
      }
    >
      {roleStyle.label}
      {roleFromSso && <span className="opacity-70">· SSO</span>}
    </span>
  );
}

/** Active stays quiet (dot + muted label); every other state is a tinted pill. `dotOnly` keeps the label for screen readers. */
export function UserStatus({ status, dotOnly = false }: { status: string; dotOnly?: boolean }) {
  const style = getStatusStyle(status);
  const label = status.charAt(0) + status.slice(1).toLowerCase();
  const dot = (
    <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', style.dot)} aria-hidden="true" />
  );
  if (dotOnly) {
    return (
      <span className="inline-flex items-center" title={label}>
        {dot}
        <span className="sr-only">{label}</span>
      </span>
    );
  }
  return status === 'ACTIVE' ? (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      {dot}
      {label}
    </span>
  ) : (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium',
        style.badge
      )}
    >
      {dot}
      {label}
    </span>
  );
}

export function UserYouBadge() {
  return (
    <span className="shrink-0 rounded px-1 py-px text-[10px] font-semibold uppercase tracking-wider bg-primary/10 text-primary border border-primary/20">
      You
    </span>
  );
}

const REVEAL_ON_HOVER =
  'opacity-0 transition-opacity focus-visible:opacity-100 data-[state=open]:opacity-100 group-hover:opacity-100 [tr:hover_&]:opacity-100 [li:hover_&]:opacity-100';

/** Email with a copy button; `showMeta` appends job title / department on wide screens (always in the tooltip). */
export function UserEmail({ user, showMeta = false }: { user: DirectoryUser; showMeta?: boolean }) {
  const [copied, setCopied] = useState(false);
  const meta = [user.jobTitle, user.department].filter(Boolean).join(' · ');
  const copy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user.email) return;
    try {
      await navigator.clipboard.writeText(user.email);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify.error('Could not copy email address.');
    }
  };
  return (
    <span className="flex min-w-0 items-center gap-1" title={meta || undefined}>
      <TruncatedText text={user.email} />
      {showMeta && meta && (
        <span className="hidden min-w-0 shrink-4 truncate text-muted-foreground/80 xl:inline">
          · {meta}
        </span>
      )}
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy email address for ${user.name}`}
        title="Copy email address"
        className={cn(
          'shrink-0 cursor-pointer rounded p-0.5 hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
          REVEAL_ON_HOVER
        )}
      >
        {copied ? (
          <Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />
        ) : (
          <Copy className="h-3 w-3" aria-hidden="true" />
        )}
      </button>
    </span>
  );
}

/** Up to two team chips then "+N" (full list in its tooltip); admins get an add-to-team picker. */
export function UserTeams({
  user,
  isAdmin,
  teams,
  onAddToTeam,
}: {
  user: DirectoryUser;
  isAdmin: boolean;
  teams: Team[];
  onAddToTeam?: (teamId: string) => void;
}) {
  const memberships = user.teamMemberships ?? [];
  const availableTeams = teams.filter(team => !memberships.some(m => m.teamId === team.id));
  const picker = (label?: string) =>
    isAdmin &&
    onAddToTeam &&
    availableTeams.length > 0 && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={label ? undefined : `Add ${user.name} to another team`}
            title={label ? 'Assign a team' : 'Add to another team'}
            className={cn(
              'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-dashed border-border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground',
              'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
              !label && REVEAL_ON_HOVER
            )}
          >
            <UserPlus className="h-3 w-3" aria-hidden="true" />
            {label && <span>{label}</span>}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-56 overflow-y-auto">
          {availableTeams.map(team => (
            <DropdownMenuItem key={team.id} onClick={() => onAddToTeam(team.id)}>
              {team.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );

  if (memberships.length === 0) {
    return (
      picker('Assign team') || (
        <span className="text-xs text-muted-foreground/60">No team memberships</span>
      )
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      {memberships.slice(0, 2).map(member => (
        <span
          key={member.id}
          className="inline-flex min-w-0 max-w-[120px] items-center gap-1 rounded-md border border-border/60 bg-muted/40 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
        >
          <Users className="h-2.5 w-2.5 shrink-0 opacity-60" aria-hidden="true" />
          <TruncatedText text={`${member.team.name} (${member.role})`}>
            {member.team.name}
          </TruncatedText>
        </span>
      ))}
      {memberships.length > 2 && (
        <span
          className="inline-flex shrink-0 items-center rounded-md px-1 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground"
          title={memberships
            .slice(2)
            .map(m => `${m.team.name} (${m.role})`)
            .join(', ')}
        >
          +{memberships.length - 2}
        </span>
      )}
      {picker()}
    </div>
  );
}

/** Card view: identity, role, status and actions cleanly organized; job/department and teams in footer. */
export function UserCard({ selected, onSelect, ...props }: UserCardProps) {
  const { user, isCurrentUser, isAdmin, onInspect } = props;
  return (
    <div
      className={cn(
        'group relative flex flex-col justify-between overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xs transition-colors',
        selected
          ? 'border-primary bg-primary/3 ring-1 ring-primary/30'
          : 'border-border hover:border-foreground/25 hover:bg-muted/20'
      )}
    >
      <div className="space-y-2.5 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2.5">
            {isAdmin && !isCurrentUser && (
              <div className="flex h-8 shrink-0 items-center">
                <Checkbox
                  checked={selected}
                  onCheckedChange={onSelect}
                  aria-label={`Select ${user.name}`}
                />
              </div>
            )}
            <Link href={`/users/${user.id}`} tabIndex={-1} aria-hidden="true" className="shrink-0">
              <UserAvatar
                userId={user.id}
                avatarUrl={user.avatarUrl}
                name={user.name}
                gender={user.gender}
                size="sm"
                className="rounded-full ring-1 ring-border"
                aria-hidden
              />
            </Link>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5">
                <Link
                  href={`/users/${user.id}`}
                  className="min-w-0 rounded-sm text-sm font-semibold text-foreground underline-offset-2 hover:text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <TruncatedText text={user.name} />
                </Link>
                {isCurrentUser && <UserYouBadge />}
              </div>
              <div className="text-xs text-muted-foreground">
                <UserEmail user={user} />
              </div>
            </div>
          </div>
          <div className="-mr-1.5 -mt-1.5 flex shrink-0 items-center gap-0.5">
            {onInspect && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onInspect}
                aria-label={`Inspect ${user.name}`}
                className="h-11 w-11 sm:h-7 sm:w-7 text-muted-foreground opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 transition-opacity hover:text-foreground"
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
            <UserActionsMenu {...props} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pl-0.5">
          <UserRoleBadge user={user} />
          <UserStatus status={user.status} />
        </div>
      </div>

      <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-border bg-muted/20 px-3.5 py-2 text-xs text-muted-foreground">
        {user.jobTitle && (
          <span className="inline-flex max-w-[140px] shrink-0 items-center gap-1">
            <Briefcase className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
            <TruncatedText text={user.jobTitle} />
          </span>
        )}
        {user.department && (
          <span className="inline-flex max-w-[140px] shrink-0 items-center gap-1">
            <Building2 className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
            <TruncatedText text={user.department} />
          </span>
        )}
        {(user.jobTitle || user.department) && (
          <span className="text-muted-foreground/40" aria-hidden="true">
            ·
          </span>
        )}
        <UserTeams
          user={user}
          isAdmin={isAdmin}
          teams={props.teams}
          onAddToTeam={props.onAddToTeam}
        />
      </div>
    </div>
  );
}
