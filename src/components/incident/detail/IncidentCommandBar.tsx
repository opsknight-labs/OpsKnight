'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useFormStatus } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { IncidentStatus } from '@prisma/client';
import type { JiraCapability } from '@/lib/jira-capabilities';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/shadcn/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/shadcn/sheet';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/shadcn/alert-dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import RelativeTime from '@/components/patterns/RelativeTime';
import { JiraLogo } from '@/components/common/BrandLogos';
import { WarRoomLauncher } from '@/components/incident/war-room/WarRoomLauncher';
import type { IncidentCollaborationView } from '@/lib/incident-collaboration/types';
import ResolveIncidentModal, { type ResolvingIncidentData } from '../ResolveIncidentModal';
import SnoozeDurationDialog from './SnoozeDurationDialog';
import ReopenIncidentDialog, { type ReopenIncidentInput } from './ReopenIncidentDialog';
import EscalateIncidentDialog from './EscalateIncidentDialog';
import MajorIncidentDialog, { type SetMajorIncidentInput } from './MajorIncidentDialog';
import IncidentTags from './IncidentTags';
import StatusUpdateAction, { type IncidentStatusUpdateView } from './StatusUpdateAction';
import { snoozeIncidentWithDuration } from '@/app/(app)/incidents/snooze-actions';
import {
  createJiraIssueFromIncident,
  linkJiraIssueToIncident,
  unlinkJiraIssueFromIncident,
  syncIncidentJiraIssue,
} from '@/app/(app)/incidents/jira/actions';
import { isJiraStatusDone } from '@/lib/jira-validation';
import {
  Check,
  X,
  CheckCircle2,
  Pause,
  BellOff,
  Bell,
  Volume2,
  MoreHorizontal,
  FileText,
  ExternalLink,
  Plus,
  Loader2,
  AlertCircle,
  Trash2,
  RefreshCw,
  Flag,
  Settings2,
  ChevronDown,
  RotateCcw,
  ArrowUpCircle,
  Siren,
} from 'lucide-react';
import { notify } from '@/lib/toast';

function jiraStatusBadgeStyle(status: string | null): string {
  if (!status) {
    return 'bg-muted text-muted-foreground border-border';
  }
  if (isJiraStatusDone(status)) {
    return 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
  }
  const lower = status.toLowerCase();
  if (lower === 'in progress' || lower === 'in review' || lower === 'investigating') {
    return 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800';
  }
  if (lower === 'to do' || lower === 'open' || lower === 'backlog') {
    return 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
  }
  return 'bg-muted text-muted-foreground border-border';
}

export type JiraLinkItem = {
  id: string;
  externalKey: string;
  externalUrl: string;
  externalStatus: string | null;
  externalAssignee: string | null;
  syncState: string;
  lastSyncedAt: Date | null;
};

type IncidentCommandBarProps = {
  incidentId: string;
  currentStatus: IncidentStatus;
  canManage: boolean;
  canAcknowledge: boolean;
  /** Defaults to `canManage`. People paged for the incident may resolve without full manage. */
  canResolve?: boolean;
  /** Offered while the viewer may take the commander role and does not hold it. */
  canTakeCommand?: boolean;
  onTakeCommand?: () => Promise<unknown>;
  snoozedUntil: Date | null;
  onAcknowledge: () => void | Promise<void>;
  onUnacknowledge: () => void | Promise<void>;
  onUnsnooze: () => void | Promise<void>;
  onSuppress: () => void | Promise<void>;
  onUnsuppress: () => void | Promise<void>;
  /** Reopen a RESOLVED incident (shown to people who may manage it). */
  onReopen?: (
    input: ReopenIncidentInput
  ) => Promise<{ ok: true; changed: boolean } | { ok: false; error: string }>;
  /** Declared a major incident; with `onSetMajor`, managers can declare or stand it down. */
  isMajor?: boolean;
  onSetMajor?: (
    input: SetMajorIncidentInput
  ) => Promise<{ ok: true; changed: boolean } | { ok: false; error: string }>;
  /** Owner choices in the reopen dialog; empty hides the picker. */
  reopenAssignees?: {
    users: Array<{ id: string; name: string; email: string; avatarUrl?: string | null }>;
    teams: Array<{ id: string; name: string }>;
  };
  /** Offers Escalate on an open or acknowledged incident. */
  canEscalate?: boolean;
  /** People the Escalate dialog can page (the assignee picker's list). */
  escalationUsers?: Array<{ id: string; name: string; email?: string }>;
  resolvingIncident: ResolvingIncidentData;
  postmortemHref: string;
  postmortemExists: boolean;
  collaboration?: IncidentCollaborationView;
  jira?: {
    links: JiraLinkItem[];
    enabled: boolean;
    serviceMapped: boolean;
    serviceSettingsHref: string;
  } | null;
  tags?: Array<{ id: string; name: string; color?: string | null }>;
  /** Mandatory source of truth for all operational Jira UI. */
  jiraCapability: JiraCapability;
  /** Null unless the viewer may publish and the incident has a status page to post on. */
  statusUpdate?: IncidentStatusUpdateView | null;
};

// Lifecycle server actions can reject (a transition conflict, access denied). Show the failure as a
// toast: a throw from a form action or menu handler would replace the whole page with the error screen.
function guarded(action: () => void | Promise<void>) {
  return async () => {
    try {
      await action();
    } catch (error) {
      notify.error(error);
    }
  };
}

function PendingFormButton({
  label,
  pendingLabel,
  icon,
  className,
  variant = 'default',
  ariaLabel,
  dataIncidentAction,
}: {
  label: string;
  pendingLabel: string;
  icon: React.ReactNode;
  className?: string;
  variant?: 'default' | 'outline';
  ariaLabel?: string;
  dataIncidentAction?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant={variant}
      size="sm"
      disabled={pending}
      aria-label={ariaLabel}
      data-incident-action={dataIncidentAction}
      className={className}
    >
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden /> : icon}
      <span className="truncate">{pending ? pendingLabel : label}</span>
    </Button>
  );
}

function formatResumeIn(snoozedUntil: Date | null, now: number): string | null {
  if (!snoozedUntil) return null;
  const diffMs = new Date(snoozedUntil).getTime() - now;
  if (diffMs <= 0) return 'resuming shortly';
  const mins = Math.round(diffMs / 60000);
  if (mins < 60) return `resumes in ${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `resumes in ${hours}h ${remMins}m`;
}

export default function IncidentCommandBar({
  incidentId,
  currentStatus,
  canManage,
  canAcknowledge,
  canResolve = canManage,
  canTakeCommand = false,
  onTakeCommand,
  snoozedUntil,
  onAcknowledge,
  onUnacknowledge,
  onUnsnooze,
  onSuppress,
  onUnsuppress,
  onReopen,
  isMajor = false,
  onSetMajor,
  reopenAssignees,
  canEscalate = false,
  escalationUsers = [],
  resolvingIncident,
  postmortemHref,
  postmortemExists,
  collaboration,
  jira,
  tags = [],
  jiraCapability,
  statusUpdate,
}: IncidentCommandBarProps) {
  const router = useRouter();
  const [showSnoozeDialog, setShowSnoozeDialog] = useState(false);
  const [showResolveModal, setShowResolveModal] = useState(false);
  const [showReopenDialog, setShowReopenDialog] = useState(false);
  const [showEscalateDialog, setShowEscalateDialog] = useState(false);
  const [showMajorDialog, setShowMajorDialog] = useState(false);
  const [showMobileMore, setShowMobileMore] = useState(false);
  const [showJiraDialog, setShowJiraDialog] = useState(false);
  const [jiraLinkKey, setJiraLinkKey] = useState('');
  const [isJiraPending, startJiraTransition] = useTransition();
  const [jiraAction, setJiraAction] = useState<'create' | 'link' | null>(null);
  const [jiraError, setJiraError] = useState<string | null>(null);
  const [syncingLinkId, setSyncingLinkId] = useState<string | null>(null);
  const [unlinkingLinkId, setUnlinkingLinkId] = useState<string | null>(null);
  const isJiraBusy =
    isJiraPending || jiraAction !== null || syncingLinkId !== null || unlinkingLinkId !== null;
  const handleJiraDialogChange = (open: boolean) => {
    if (!open && isJiraBusy) return;
    setJiraError(null);
    setShowJiraDialog(open);
  };
  const [isTakingCommand, startTakeCommand] = useTransition();
  const showTakeCommand = canTakeCommand && Boolean(onTakeCommand);
  const handleTakeCommand = () => {
    if (!onTakeCommand) return;
    startTakeCommand(async () => {
      try {
        await onTakeCommand();
        router.refresh();
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'Could not take command');
      }
    });
  };

  const isResolved = currentStatus === 'RESOLVED';
  const isSnoozed = currentStatus === 'SNOOZED';
  const isSuppressed = currentStatus === 'SUPPRESSED';
  const isAcknowledged = currentStatus === 'ACKNOWLEDGED';
  // Re-render the countdown while snoozed; computing it once at render froze it.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isSnoozed || !snoozedUntil) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [isSnoozed, snoozedUntil]);
  const resumeText = isSnoozed ? formatResumeIn(snoozedUntil, now) : null;
  const canAct = canManage || canAcknowledge || canResolve;
  const showAcknowledge =
    !isAcknowledged && canAcknowledge && ((!isSuppressed && !isSnoozed) || isSnoozed);
  const showUnsnooze = canManage && isSnoozed;
  const showResolve = canResolve && !isResolved;
  const showReopen = canManage && isResolved && Boolean(onReopen);
  const showEscalate = canEscalate && (currentStatus === 'OPEN' || isAcknowledged);

  const hasVisibleWarRoom = Boolean(collaboration?.visible);

  const jiraLinks = jira?.links || [];
  const primaryJira = jiraLinks[0];
  const serviceMapped = jiraCapability.serviceMapped;
  const hasOperationalJira = jiraCapability.showOperationalJira;
  const canManageLinkedJira =
    jiraCapability.canSync ||
    jiraCapability.canUnlink ||
    jiraCapability.canCreate ||
    jiraCapability.canLink;
  const hasAnyIntegrations =
    hasVisibleWarRoom || Boolean(primaryJira) || jiraCapability.showOperationalJira;

  const handleCreateJira = () => {
    if (!jiraCapability.canCreate || isJiraBusy) return;
    setJiraError(null);
    setJiraAction('create');
    startJiraTransition(async () => {
      try {
        const result = await createJiraIssueFromIncident(incidentId);
        if (!result.success && result.error) setJiraError(result.error);
        else {
          setShowJiraDialog(false);
          router.refresh();
        }
      } finally {
        setJiraAction(null);
      }
    });
  };

  const handleLinkJira = () => {
    if (!jiraCapability.canLink || !jiraLinkKey.trim() || isJiraBusy) return;
    setJiraError(null);
    setJiraAction('link');
    startJiraTransition(async () => {
      try {
        const result = await linkJiraIssueToIncident(incidentId, jiraLinkKey.trim());
        if (!result.success && result.error) setJiraError(result.error);
        else {
          setJiraLinkKey('');
          setShowJiraDialog(false);
          router.refresh();
        }
      } finally {
        setJiraAction(null);
      }
    });
  };

  const handleUnlinkJira = (linkId: string) => {
    if (!jiraCapability.canUnlink) return;
    setJiraError(null);
    setUnlinkingLinkId(linkId);
    startJiraTransition(async () => {
      try {
        const result = await unlinkJiraIssueFromIncident(linkId, incidentId);
        if (!result.success && result.error) setJiraError(result.error);
        else router.refresh();
      } finally {
        setUnlinkingLinkId(null);
      }
    });
  };

  const handleSyncJira = (linkId: string) => {
    if (!jiraCapability.canSync) return;
    setJiraError(null);
    setSyncingLinkId(linkId);
    startJiraTransition(async () => {
      try {
        const result = await syncIncidentJiraIssue(linkId, incidentId);
        if (!result.success && result.error) setJiraError(result.error);
        else router.refresh();
      } finally {
        setSyncingLinkId(null);
      }
    });
  };

  const overflowItems = useMemo(() => {
    const items: Array<{
      key: string;
      label: string;
      icon: React.ReactNode;
      isSnoozeTrigger?: boolean;
      run?: () => void | Promise<void>;
    }> = [];
    if (!canManage) return items;
    if (isAcknowledged) {
      items.push({
        key: 'unacknowledge',
        label: 'Unacknowledge',
        icon: <X className="h-4 w-4" />,
        run: guarded(onUnacknowledge),
      });
    }
    if (!isSnoozed && !isSuppressed) {
      items.push({
        key: 'snooze',
        label: 'Snooze',
        icon: <Pause className="h-4 w-4" />,
        isSnoozeTrigger: true,
      });
    }
    if (isSuppressed) {
      items.push({
        key: 'unsuppress',
        label: 'Unsuppress',
        icon: <Volume2 className="h-4 w-4" />,
        run: guarded(onUnsuppress),
      });
    } else if (!isSnoozed) {
      items.push({
        key: 'suppress',
        label: 'Suppress',
        icon: <BellOff className="h-4 w-4" />,
        run: guarded(onSuppress),
      });
    }
    if (onSetMajor) {
      items.push({
        key: 'major',
        label: isMajor ? 'Stand down major incident' : 'Declare major incident',
        icon: <Siren className="h-4 w-4" />,
        run: () => setShowMajorDialog(true),
      });
    }
    return items;
  }, [
    canManage,
    isMajor,
    onSetMajor,
    isAcknowledged,
    isSnoozed,
    isSuppressed,
    onUnacknowledge,
    onSuppress,
    onUnsuppress,
  ]);

  const statusAnnouncement = isResolved
    ? 'Incident resolved'
    : isSnoozed
      ? `Incident snoozed${resumeText ? `, ${resumeText}` : ''}`
      : isSuppressed
        ? 'Incident suppressed'
        : isAcknowledged
          ? 'Incident acknowledged'
          : 'Incident open, awaiting acknowledgement';

  const overflowMenu = overflowItems.length > 0 && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 w-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 [@media(hover:none)_and_(pointer:coarse)]:min-w-11 p-0 shrink-0 border-border/80 bg-background hover:bg-muted/40 text-muted-foreground hover:text-foreground shadow-2xs transition-colors"
          aria-label="More incident actions"
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {overflowItems.map(item => (
          <DropdownMenuItem
            key={item.key}
            onSelect={() => (item.isSnoozeTrigger ? setShowSnoozeDialog(true) : item.run?.())}
          >
            {item.icon}
            <span>{item.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {statusAnnouncement}
      </div>

      <div
        className="hidden sm:flex sticky top-2 z-20 items-center justify-between gap-3 rounded-xl border border-border/80 bg-card/95 px-3.5 py-2 shadow-xs backdrop-blur-xs transition-all text-card-foreground"
        data-command-bar
      >
        {/* Tags, then the incident's links out (war room, Jira, status page).
            Every control is the same 28 px bordered chip so the row reads as one set. */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
          <IncidentTags incidentId={incidentId} tags={tags} canManage={canManage} variant="bar" />

          {(hasAnyIntegrations || statusUpdate) && (
            <div className="hidden h-4 w-px shrink-0 bg-border md:block" aria-hidden />
          )}

          {collaboration?.visible && (
            <WarRoomLauncher
              collaboration={collaboration}
              className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1.5 px-2.5 border-input"
            />
          )}

          {primaryJira ? (
            // One control: key + status on the button, every linked issue and its actions in the popover.
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={`Jira issues: ${primaryJira.externalKey}${primaryJira.externalStatus ? `, ${primaryJira.externalStatus}` : ''}${jiraLinks.length > 1 ? `, and ${jiraLinks.length - 1} more` : ''}`}
                  className="group inline-flex h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 min-w-0 items-center gap-1.5 rounded-md border border-input bg-background px-2 text-xs font-semibold text-foreground shadow-2xs transition-colors hover:bg-muted/60 data-[state=open]:bg-muted/60"
                >
                  <JiraLogo className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono">{primaryJira.externalKey}</span>
                  {primaryJira.externalStatus && (
                    <span
                      className={cn(
                        'rounded border px-1 text-2xs font-semibold leading-4 whitespace-nowrap',
                        jiraStatusBadgeStyle(primaryJira.externalStatus)
                      )}
                    >
                      {primaryJira.externalStatus}
                    </span>
                  )}
                  {jiraLinks.length > 1 && (
                    <span className="text-2xs font-semibold text-muted-foreground">
                      +{jiraLinks.length - 1}
                    </span>
                  )}
                  <ChevronDown
                    className="h-3 w-3 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
                    aria-hidden
                  />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 p-0">
                <div className="flex items-center gap-1.5 border-b border-border/60 px-3 py-2">
                  <JiraLogo className="h-3.5 w-3.5" />
                  <h2 className="text-xs font-semibold text-foreground">
                    Jira {jiraLinks.length === 1 ? 'issue' : `issues · ${jiraLinks.length}`}
                  </h2>
                </div>
                <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto">
                  {jiraLinks.map(link => (
                    <li key={link.id} className="space-y-1.5 px-3 py-2.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-foreground">
                          {link.externalKey}
                        </span>
                        {link.externalStatus && (
                          <span
                            className={cn(
                              'rounded border px-1 text-2xs font-semibold leading-4 whitespace-nowrap',
                              jiraStatusBadgeStyle(link.externalStatus)
                            )}
                          >
                            {link.externalStatus}
                          </span>
                        )}
                      </div>
                      <p className="text-2xs text-muted-foreground">
                        {link.externalAssignee
                          ? `Assigned to ${link.externalAssignee}`
                          : 'Unassigned'}
                        {' · '}
                        {link.lastSyncedAt ? (
                          <>
                            synced <RelativeTime date={link.lastSyncedAt} />
                          </>
                        ) : (
                          'not synced yet'
                        )}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button
                          asChild
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1.5 px-2 text-xs"
                        >
                          <a href={link.externalUrl} target="_blank" rel="noopener noreferrer">
                            <ExternalLink className="h-3 w-3" aria-hidden />
                            Open in Jira
                          </a>
                        </Button>
                        {jiraCapability.canSync && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleSyncJira(link.id)}
                            disabled={isJiraPending || syncingLinkId === link.id}
                            className="h-7 gap-1.5 px-2 text-xs"
                            title="Pull the latest status and assignee from Jira"
                          >
                            <RefreshCw
                              className={cn('h-3 w-3', syncingLinkId === link.id && 'animate-spin')}
                              aria-hidden
                            />
                            <span>Sync</span>
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
                {canManageLinkedJira && (
                  <div className="border-t border-border/60 p-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowJiraDialog(true)}
                      className="h-8 w-full justify-start gap-1.5 px-2 text-xs"
                    >
                      <Settings2 className="h-3.5 w-3.5" aria-hidden />
                      <span>Manage</span>
                      <span className="font-normal text-muted-foreground">
                        · link, create or unlink issues
                      </span>
                    </Button>
                  </div>
                )}
              </PopoverContent>
            </Popover>
          ) : jiraCapability.canLink ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowJiraDialog(true)}
              className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1.5 border-dashed border-border bg-background px-2.5 text-xs font-medium text-muted-foreground shadow-2xs hover:text-foreground"
            >
              <JiraLogo className="h-3.5 w-3.5 shrink-0" />
              <span>Link Jira Issue</span>
            </Button>
          ) : null}

          <StatusUpdateAction statusUpdate={statusUpdate} />
        </div>

        {!canAct && !isResolved && (
          <span
            className="shrink-0 rounded-md border border-border/80 px-2.5 py-1 text-xs text-muted-foreground"
            title="Responders and Admins can act on any incident. Others can act on incidents assigned to them, that page them, or that belong to their teams."
          >
            View only
          </span>
        )}

        {canAct && (
          <div className="flex items-center gap-2 shrink-0">
            {isResolved ? (
              <>
                {showReopen && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-incident-action="reopen"
                    className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1.5 px-3.5 font-medium shadow-2xs border-border/80 bg-background hover:bg-muted/40 text-foreground text-xs"
                    onClick={() => setShowReopenDialog(true)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reopen</span>
                  </Button>
                )}
                <Button
                  asChild
                  size="sm"
                  className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1.5 px-3.5 shadow-2xs text-xs font-semibold"
                >
                  <Link href={postmortemHref}>
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {postmortemExists
                        ? 'View Postmortem'
                        : canManage
                          ? 'Create Postmortem'
                          : 'View Postmortem'}
                    </span>
                  </Link>
                </Button>
              </>
            ) : (
              <>
                {showAcknowledge && (
                  <form action={guarded(onAcknowledge)}>
                    <PendingFormButton
                      label="Acknowledge"
                      pendingLabel="Acknowledging…"
                      dataIncidentAction="acknowledge"
                      icon={<Check className="h-3.5 w-3.5" aria-hidden />}
                      className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1.5 px-3.5 bg-amber-700 hover:bg-amber-800 text-white font-semibold shadow-2xs text-xs transition-colors"
                    />
                  </form>
                )}
                {showUnsnooze && (
                  <form action={guarded(onUnsnooze)}>
                    <PendingFormButton
                      label="Unsnooze"
                      pendingLabel="Unsnoozing…"
                      variant="outline"
                      icon={<Bell className="h-3.5 w-3.5" aria-hidden />}
                      className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1.5 px-3.5 font-medium shadow-2xs border-border/80 bg-background hover:bg-muted/40 text-foreground text-xs"
                    />
                  </form>
                )}
                {showResolve && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-incident-action="resolve"
                    className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1.5 px-3.5 border-emerald-500/40 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/12 font-semibold shadow-2xs text-xs transition-colors"
                    onClick={() => setShowResolveModal(true)}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      Resolve<span className="sr-only"> Incident</span>
                    </span>
                  </Button>
                )}
                {showEscalate && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-incident-action="escalate"
                    className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1.5 px-3.5 font-medium shadow-2xs border-border/80 bg-background hover:bg-muted/40 text-foreground text-xs"
                    onClick={() => setShowEscalateDialog(true)}
                  >
                    <ArrowUpCircle className="h-3.5 w-3.5" />
                    <span>Escalate</span>
                  </Button>
                )}
                {showTakeCommand && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isTakingCommand}
                    className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1.5 px-3 font-medium shadow-2xs border-border/80 bg-background hover:bg-muted/40 text-foreground text-xs"
                    onClick={handleTakeCommand}
                  >
                    {isTakingCommand ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Flag className="h-3.5 w-3.5" aria-hidden />
                    )}
                    <span>Take command</span>
                  </Button>
                )}
                {overflowMenu}
              </>
            )}
          </div>
        )}
      </div>

      {canAct && (
        <div
          data-mobile-command-bar
          className="sm:hidden fixed bottom-0 inset-x-0 z-40 border-t border-border bg-card/95 backdrop-blur-md px-2 py-2.5 flex items-center gap-1 pb-[calc(0.625rem+env(safe-area-inset-bottom))] text-card-foreground shadow-lg"
        >
          {isResolved ? (
            <>
              {showReopen && (
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1 min-w-0 h-11 gap-2 text-sm font-semibold truncate"
                  onClick={() => setShowReopenDialog(true)}
                >
                  <RotateCcw className="h-4 w-4 shrink-0" />
                  <span className="truncate">Reopen</span>
                </Button>
              )}
              <Button asChild className="flex-1 min-w-0 h-11 gap-2 text-sm font-semibold">
                <Link href={postmortemHref}>
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  <span>{postmortemExists ? 'View Postmortem' : 'Postmortem'}</span>
                </Link>
              </Button>
            </>
          ) : (
            <>
              {showAcknowledge && (
                <form action={guarded(onAcknowledge)} className="flex-1 min-w-0">
                  <PendingFormButton
                    label="Acknowledge"
                    pendingLabel="Acknowledging…"
                    ariaLabel="Acknowledge"
                    icon={<Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                    className="w-full h-11 gap-1 bg-amber-700 hover:bg-amber-800 px-2 text-white text-xs font-semibold truncate transition-colors"
                  />
                </form>
              )}
              {showResolve && (
                <Button
                  type="button"
                  data-mobile-resolve
                  className={cn(
                    'h-11 gap-1 px-2 text-xs font-semibold truncate',
                    showAcknowledge
                      ? 'shrink-0 border-emerald-300 text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-300'
                      : 'flex-1 min-w-0 border-emerald-300 text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-300'
                  )}
                  variant="outline"
                  onClick={() => setShowResolveModal(true)}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Resolve</span>
                </Button>
              )}
              {/* With a war room button too, Escalate moves to the More sheet so labels never truncate. */}
              {showEscalate && !collaboration?.visible && (
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0 h-11 gap-1 px-2 text-xs font-semibold"
                  onClick={() => setShowEscalateDialog(true)}
                >
                  <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Escalate</span>
                </Button>
              )}
              {collaboration?.visible && (
                <WarRoomLauncher collaboration={collaboration} presentation="mobile" />
              )}
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-11 w-10 shrink-0"
                aria-label="More incident actions"
                onClick={() => setShowMobileMore(true)}
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </>
          )}
        </div>
      )}

      <Sheet open={showMobileMore} onOpenChange={setShowMobileMore}>
        <SheetContent side="bottom" className="sm:hidden">
          <SheetHeader>
            <SheetTitle>Incident actions</SheetTitle>
          </SheetHeader>
          <div className="py-2.5 border-b border-border my-1">
            <IncidentTags incidentId={incidentId} tags={tags} canManage={canManage} variant="bar" />
          </div>
          <div className="flex flex-col gap-2 py-2">
            {!primaryJira && jiraCapability.canLink && (
              <Button
                type="button"
                variant="outline"
                className="w-full h-11 justify-start gap-2.5 text-sm font-medium"
                onClick={() => {
                  setShowMobileMore(false);
                  setShowJiraDialog(true);
                }}
              >
                <JiraLogo className="h-4 w-4" />
                <span>Link Jira Issue</span>
              </Button>
            )}

            {primaryJira && canManageLinkedJira && (
              <Button
                type="button"
                variant="outline"
                className="w-full h-11 justify-start gap-2.5 text-sm font-medium"
                onClick={() => {
                  setShowMobileMore(false);
                  setShowJiraDialog(true);
                }}
              >
                <JiraLogo className="h-4 w-4" />
                <span>Manage Jira Issues</span>
              </Button>
            )}

            <StatusUpdateAction
              statusUpdate={statusUpdate}
              presentation="mobile"
              onNavigate={() => setShowMobileMore(false)}
            />
            {showTakeCommand && !isResolved && (
              <Button
                type="button"
                variant="outline"
                disabled={isTakingCommand}
                className="w-full h-11 justify-start gap-2 text-sm font-medium"
                onClick={() => {
                  setShowMobileMore(false);
                  handleTakeCommand();
                }}
              >
                <Flag className="h-4 w-4" aria-hidden />
                <span>Take command</span>
              </Button>
            )}
            {showEscalate && collaboration?.visible && !isResolved && (
              <Button
                type="button"
                variant="outline"
                className="w-full h-11 justify-start gap-2 text-sm font-medium"
                onClick={() => {
                  setShowMobileMore(false);
                  setShowEscalateDialog(true);
                }}
              >
                <ArrowUpCircle className="h-4 w-4" aria-hidden />
                <span>Escalate</span>
              </Button>
            )}
            {showUnsnooze && (
              <form action={guarded(onUnsnooze)}>
                <PendingFormButton
                  label="Unsnooze"
                  pendingLabel="Unsnoozing…"
                  variant="outline"
                  icon={<Bell className="h-4 w-4" aria-hidden />}
                  className="w-full h-11 justify-start gap-2 text-sm font-medium"
                />
              </form>
            )}
            {overflowItems.map(item => (
              <Button
                key={item.key}
                type="button"
                variant="outline"
                className="w-full h-11 justify-start gap-2 text-sm font-medium"
                onClick={() => {
                  setShowMobileMore(false);
                  if (item.isSnoozeTrigger) setShowSnoozeDialog(true);
                  else item.run?.();
                }}
              >
                {item.icon}
                <span>{item.label}</span>
              </Button>
            ))}
          </div>
        </SheetContent>
      </Sheet>

      {(primaryJira || hasOperationalJira) && (
        <Dialog open={showJiraDialog} onOpenChange={handleJiraDialogChange}>
          <DialogContent className="sm:max-w-[480px]">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <JiraLogo className="h-5 w-5" />
                <span>{jiraLinks.length > 0 ? 'Jira Integration' : 'Link Jira Issue'}</span>
              </DialogTitle>
              <DialogDescription>
                {jiraLinks.length > 0
                  ? hasOperationalJira
                    ? 'Manage linked Jira issues or connect additional tickets to this incident.'
                    : 'View Jira issues previously linked to this incident.'
                  : 'Create a new issue from this incident or link an existing Jira issue key.'}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              {jiraError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-md bg-destructive/10 border border-destructive/30 text-destructive text-xs flex items-center gap-1.5 font-medium"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
                  <span>{jiraError}</span>
                </div>
              )}

              {jiraLinks.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-foreground">
                    Linked Issues ({jiraLinks.length})
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {jiraLinks.map(link => (
                      <div
                        key={link.id}
                        className="flex items-center justify-between p-2.5 rounded-lg border border-border bg-muted/40 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <a
                            href={link.externalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-primary hover:underline inline-flex items-center gap-1"
                          >
                            <span>{link.externalKey}</span>
                            <ExternalLink className="h-3 w-3" aria-hidden />
                          </a>
                          {link.externalStatus && (
                            <span
                              className={cn(
                                'px-1.5 py-0.5 rounded text-2xs font-bold uppercase border',
                                jiraStatusBadgeStyle(link.externalStatus)
                              )}
                            >
                              {link.externalStatus}
                            </span>
                          )}
                          {link.externalAssignee && (
                            <span className="text-muted-foreground text-xs truncate max-w-[120px]">
                              {link.externalAssignee}
                            </span>
                          )}
                        </div>
                        {(jiraCapability.canSync || jiraCapability.canUnlink) && (
                          <div className="flex items-center gap-1 shrink-0">
                            {jiraCapability.canSync && (
                              <button
                                type="button"
                                onClick={() => handleSyncJira(link.id)}
                                disabled={isJiraBusy}
                                title="Sync Jira Issue"
                                aria-label={`Sync Jira issue ${link.externalKey}`}
                                className="p-1 rounded text-muted-foreground hover:text-foreground transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <RefreshCw
                                  aria-hidden
                                  className={cn(
                                    'h-3.5 w-3.5',
                                    syncingLinkId === link.id && 'animate-spin text-primary'
                                  )}
                                />
                              </button>
                            )}
                            {jiraCapability.canUnlink && (
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <button
                                    type="button"
                                    disabled={isJiraBusy}
                                    title="Unlink Jira Issue"
                                    aria-label={`Unlink Jira issue ${link.externalKey}`}
                                    className="p-1 rounded text-muted-foreground hover:text-destructive transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    {unlinkingLinkId === link.id ? (
                                      <Loader2
                                        className="h-3.5 w-3.5 animate-spin text-destructive"
                                        aria-hidden
                                      />
                                    ) : (
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                    )}
                                  </button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>Unlink {link.externalKey}?</AlertDialogTitle>
                                    <AlertDialogDescription>
                                      The Jira issue stays in Jira, but this incident stops syncing
                                      with it.
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel disabled={unlinkingLinkId === link.id}>
                                      Cancel
                                    </AlertDialogCancel>
                                    <AlertDialogAction
                                      disabled={unlinkingLinkId === link.id}
                                      onClick={() => handleUnlinkJira(link.id)}
                                    >
                                      {unlinkingLinkId === link.id ? 'Unlinking…' : 'Unlink'}
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {jiraCapability.canCreate ? (
                <div className="p-3 rounded-lg border border-border bg-muted/40 space-y-2">
                  <div className="text-xs font-semibold text-foreground">
                    Create new issue in project
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Automatically creates a Jira issue with this incident&apos;s title and
                    description.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleCreateJira}
                    disabled={isJiraBusy}
                    className="w-full h-9 gap-2 text-xs font-semibold"
                  >
                    {jiraAction === 'create' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                    )}
                    <span>{jiraAction === 'create' ? 'Creating…' : 'Create Jira Issue'}</span>
                  </Button>
                </div>
              ) : hasOperationalJira && !serviceMapped ? (
                <div className="text-xs text-amber-700 bg-amber-50 p-2 rounded border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/50">
                  <span>Service needs a Jira project mapping. </span>
                  <Link
                    href={jira?.serviceSettingsHref || '#'}
                    className="font-semibold underline hover:text-amber-900 dark:hover:text-amber-100"
                  >
                    Configure Service Mapping
                  </Link>
                </div>
              ) : null}

              {jiraCapability.canLink && (
                <div className="p-3 rounded-lg border border-border bg-muted/40 space-y-2">
                  <div className="text-xs font-semibold text-foreground">
                    Or link an existing issue key
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      value={jiraLinkKey}
                      onChange={event => setJiraLinkKey(event.target.value)}
                      placeholder="e.g. PROJ-123"
                      aria-label="Jira issue key"
                      className="h-9 text-xs font-mono"
                      disabled={isJiraBusy}
                      onKeyDown={event => {
                        if (event.key === 'Enter' && !isJiraBusy) {
                          event.preventDefault();
                          handleLinkJira();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleLinkJira}
                      disabled={isJiraBusy || !jiraLinkKey.trim()}
                      className="h-9 text-xs font-semibold shrink-0 px-3"
                    >
                      {jiraAction === 'link' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        'Link'
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isJiraBusy}
                onClick={() => handleJiraDialogChange(false)}
              >
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Stay mounted while open: a live refresh after someone else reopens must not drop the form. */}
      {(showReopen || showReopenDialog) && onReopen && (
        <ReopenIncidentDialog
          incident={{
            id: incidentId,
            title: resolvingIncident.title,
            serviceName: resolvingIncident.service?.name ?? null,
          }}
          open={showReopenDialog}
          onOpenChange={setShowReopenDialog}
          onReopen={onReopen}
          users={reopenAssignees?.users ?? []}
          teams={reopenAssignees?.teams ?? []}
        />
      )}

      {(showEscalate || showEscalateDialog) && (
        <EscalateIncidentDialog
          incidentId={incidentId}
          open={showEscalateDialog}
          onOpenChange={setShowEscalateDialog}
          users={escalationUsers}
        />
      )}

      {onSetMajor && canManage && (
        <MajorIncidentDialog
          open={showMajorDialog}
          onOpenChange={setShowMajorDialog}
          isMajor={isMajor}
          canTakeCommand={showTakeCommand}
          onSetMajor={onSetMajor}
        />
      )}

      {showSnoozeDialog && (
        <SnoozeDurationDialog
          incidentId={incidentId}
          onClose={() => setShowSnoozeDialog(false)}
          onSnooze={snoozeIncidentWithDuration}
        />
      )}

      <ResolveIncidentModal
        incident={resolvingIncident}
        open={showResolveModal}
        onOpenChange={setShowResolveModal}
      />
    </>
  );
}
