'use client';

import UserAvatar from '@/components/UserAvatar';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Loader2,
  MessageSquarePlus,
  SendHorizontal,
  ShieldAlert,
  UserPlus,
  Workflow,
  X,
} from 'lucide-react';
import PriorityBadge from '@/components/incident/PriorityBadge';
import { Badge } from '@/components/ui/shadcn/badge';
import { Input } from '@/components/ui/shadcn/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/shadcn/command';
import { type LiveIncident } from '@/lib/dashboard/live-incidents-shared';
import StatusBadge from '@/components/patterns/StatusBadge';
import SeverityBadge from '@/components/patterns/SeverityBadge';
import RelativeTime from '@/components/patterns/RelativeTime';
import TruncatedText from '@/components/patterns/TruncatedText';
import { SlaChip } from './LiveIncidentRow';
import { cn } from '@/lib/utils';
import { toneClasses } from '@/components/patterns/status-tone';
import { isShortcutBlocked } from '@/lib/keyboard-shortcuts';
import type { AssignableUser, LiveIncidentBusyKind } from './LiveDashboardProvider';

export function IncidentInspector({
  incident,
  now,
  currentUserId,
  currentUserName: _currentUserName,
  canAcknowledge,
  canAssignSelf,
  assignableUsers = [],
  busy,
  onAcknowledge,
  onAssignSelf,
  onResolve,
  onReassign,
  onAddNote,
  onClose,
}: {
  incident: LiveIncident;
  now: number;
  currentUserId: string;
  currentUserName?: string;
  canAcknowledge: boolean;
  canAssignSelf: boolean;
  assignableUsers?: AssignableUser[];
  busy: LiveIncidentBusyKind | null;
  onAcknowledge: (incident: LiveIncident) => void;
  onAssignSelf: (incident: LiveIncident) => void;
  onResolve?: (incident: LiveIncident) => void;
  onReassign?: (incident: LiveIncident, assigneeId: string) => void;
  onAddNote?: (incident: LiveIncident, content: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const [assigneeOpen, setAssigneeOpen] = useState(false);

  const isAssignedToMe = incident.assignee?.id === currentUserId;
  const isTriggered = incident.status === 'OPEN';
  const showAck = canAcknowledge && isTriggered;
  const showResolve = Boolean(
    onResolve && canAcknowledge && String(incident.status) !== 'RESOLVED'
  );
  const showAssign = canAssignSelf && !isAssignedToMe;
  const canQuickNote = Boolean(onAddNote && (canAcknowledge || canAssignSelf));

  // Keyboard shortcuts while inspector is open (Escape closes, R resolves when permitted).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const openDialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
      if (event.key === 'Escape') {
        if (assigneeOpen || openDialog) return;
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
          (document.activeElement as HTMLElement).blur();
          return;
        }
        onClose();
        return;
      }
      if (
        event.key.toLowerCase() === 'r' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !assigneeOpen &&
        !openDialog &&
        !isShortcutBlocked(event) &&
        showResolve &&
        busy === null
      ) {
        event.preventDefault();
        onResolve?.(incident);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [assigneeOpen, busy, incident, onClose, onResolve, showResolve]);

  const submitNote = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = note.trim();
    if (!trimmed || !onAddNote || busy !== null) return;
    const saved = await onAddNote(incident, trimmed);
    if (saved) setNote('');
  };

  // Authoritative escalation status derived from real incident telemetry
  const escalationState =
    incident.escalationLevel !== null
      ? `Step ${incident.escalationLevel}${incident.escalationPolicyName ? ` · ${incident.escalationPolicyName}` : ''}`
      : !isTriggered
        ? `Halted (incident ${String(incident.status).toLowerCase()})`
        : incident.escalationPolicyName
          ? `Policy assigned · ${incident.escalationPolicyName}`
          : null;

  // Authoritative next action recommendation derived from real state
  let nextActionText = '';
  if (isTriggered) {
    if (!incident.assignee) {
      nextActionText =
        'Unassigned and triggered. Assign a responder and acknowledge to halt secondary escalation timeouts.';
    } else {
      nextActionText =
        'Assigned to responder. Acknowledge the incident to confirm ownership and halt secondary escalation timeouts.';
    }
  } else {
    if (incident.sla?.warning === 'BREACHED') {
      nextActionText =
        'SLA deadline breached. Mitigate service disruption and update incident timeline.';
    } else if (incident.sla?.warning === 'APPROACHING') {
      nextActionText = 'SLA deadline approaching. Continue active investigation and remediation.';
    } else {
      nextActionText =
        'Incident acknowledged. Coordinate investigation and resolve once service is restored.';
    }
  }

  return (
    <section
      data-testid="incident-inspector"
      aria-label={`Incident details for ${incident.title}`}
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xs"
    >
      {/* Header */}
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {incident.priority ? (
              <PriorityBadge priority={incident.priority} size="sm" showLabel={false} />
            ) : (
              <Badge variant="neutral" size="xs" className="font-mono">
                P—
              </Badge>
            )}
            <SeverityBadge urgency={incident.urgency} size="xs" />
            <StatusBadge status={incident.status} size="xs" variant="solid" live={isTriggered} />
            <span className="text-2xs text-muted-foreground">
              <RelativeTime date={incident.createdAt} now={now} />
            </span>
          </div>
          <h2 className="mt-1.5 text-sm font-semibold leading-snug text-foreground wrap-break-word">
            {incident.title}
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Link
            href={`/incidents/${incident.id}`}
            title="Open incident full page"
            className="rounded-md p-1 text-muted-foreground outline-hidden transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ExternalLink className="h-4 w-4" aria-hidden />
            <span className="sr-only">Open incident details</span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            title="Close inspector (Esc)"
            data-testid="inspector-close"
            className="rounded-md p-1 text-muted-foreground outline-hidden transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden />
            <span className="sr-only">Close inspector</span>
          </button>
        </div>
      </header>

      {/* Action Strip */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-4 py-2.5">
        {showAck && (
          <button
            type="button"
            onClick={() => onAcknowledge(incident)}
            disabled={busy !== null}
            data-testid="inspector-ack"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold outline-hidden transition-colors duration-150 hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
              toneClasses('elevated').soft
            )}
          >
            {busy === 'ack' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Check className="h-3.5 w-3.5" aria-hidden />
            )}
            Acknowledge
            <kbd className="ml-0.5 rounded-sm border border-current px-1 font-mono text-2xs opacity-80">
              A
            </kbd>
          </button>
        )}
        {showAssign && (
          <button
            type="button"
            onClick={() => onAssignSelf(incident)}
            disabled={busy !== null}
            data-testid="inspector-assign-me"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-semibold text-foreground outline-hidden transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          >
            {busy === 'assign' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <UserPlus className="h-3.5 w-3.5" aria-hidden />
            )}
            Assign to me
            <kbd className="ml-0.5 rounded-sm border border-border bg-muted px-1 font-mono text-2xs text-muted-foreground">
              M
            </kbd>
          </button>
        )}
        {showResolve && (
          <button
            type="button"
            onClick={() => onResolve?.(incident)}
            disabled={busy !== null}
            data-testid="inspector-resolve"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold outline-hidden transition-colors duration-150 hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
              toneClasses('ok').soft
            )}
          >
            {busy === 'resolve' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
            )}
            Resolve
            <kbd className="ml-0.5 rounded-sm border border-current px-1 font-mono text-2xs opacity-80">
              R
            </kbd>
          </button>
        )}
        <Link
          href={`/incidents/${incident.id}`}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground outline-hidden transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          View Full Details
          <ArrowRight className="h-3 w-3" aria-hidden />
        </Link>
      </div>

      {/* Main Inspector Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-4 text-xs">
        {/* Core Attributes */}
        <div className="space-y-2.5 rounded-md border border-border bg-muted/30 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="shrink-0 text-muted-foreground">Service</span>
            <Link
              href={`/services/${incident.service.id}`}
              className="min-w-0 font-semibold text-foreground hover:text-primary hover:underline"
            >
              <TruncatedText text={incident.service.name} />
            </Link>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="shrink-0 text-muted-foreground">Team</span>
            <TruncatedText
              text={incident.team?.name ?? '—'}
              className="font-medium text-foreground"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Urgency</span>
            <SeverityBadge urgency={incident.urgency} size="xs" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Assignee</span>
            {onReassign && canAssignSelf && assignableUsers.length > 0 ? (
              <Popover open={assigneeOpen} onOpenChange={setAssigneeOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    disabled={busy !== null}
                    data-testid="inspector-reassign-trigger"
                    className="inline-flex min-w-0 max-w-[65%] items-center gap-1.5 rounded-md border border-border/80 bg-card px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 cursor-pointer"
                  >
                    {incident.assignee ? (
                      <>
                        <UserAvatar
                          userId={incident.assignee.id}
                          avatarUrl={incident.assignee.avatarUrl}
                          name={incident.assignee.name}
                          gender={incident.assignee.gender}
                          size="xs"
                          aria-hidden
                        />
                        <TruncatedText text={incident.assignee.name} />
                      </>
                    ) : (
                      <span className={cn(toneClasses('elevated').text, 'font-semibold')}>
                        Unassigned
                      </span>
                    )}
                    <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-60 overflow-hidden border p-0">
                  <Command>
                    <CommandInput placeholder="Assign to responder…" />
                    <CommandList className="max-h-56 p-1">
                      <CommandEmpty className="py-3 text-center text-xs text-muted-foreground">
                        No matching responders.
                      </CommandEmpty>
                      <CommandGroup>
                        {incident.assignee && (
                          <CommandItem
                            value="unassigned clear"
                            onSelect={() => {
                              setAssigneeOpen(false);
                              onReassign(incident, '');
                            }}
                            className="cursor-pointer text-xs text-muted-foreground"
                          >
                            Unassign
                          </CommandItem>
                        )}
                        {assignableUsers.map(user => {
                          const label = user.name || 'Responder';
                          const selected = incident.assignee?.id === user.id;
                          return (
                            <CommandItem
                              key={user.id}
                              value={`${label} ${user.id}`}
                              onSelect={() => {
                                setAssigneeOpen(false);
                                if (!selected) onReassign(incident, user.id);
                              }}
                              className="cursor-pointer gap-2 px-2 py-1.5 text-xs"
                            >
                              <UserAvatar
                                userId={user.id}
                                avatarUrl={user.avatarUrl}
                                name={label}
                                gender={user.gender}
                                size="xs"
                                aria-hidden
                              />
                              <span className="flex-1 truncate font-medium text-foreground">
                                {label}
                              </span>
                              {selected && (
                                <Check className="h-3.5 w-3.5 text-primary" aria-hidden />
                              )}
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            ) : incident.assignee ? (
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                <UserAvatar
                  userId={incident.assignee.id}
                  avatarUrl={incident.assignee.avatarUrl}
                  name={incident.assignee.name}
                  gender={incident.assignee.gender}
                  size="xs"
                  aria-hidden
                />
                <TruncatedText text={incident.assignee.name} />
              </span>
            ) : (
              <span className={cn(toneClasses('elevated').text, 'font-semibold')}>Unassigned</span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">SLA Status</span>
            <SlaChip incident={incident} now={now} />
          </div>
        </div>

        {/* Inline Quick Note */}
        {canQuickNote && (
          <form
            onSubmit={submitNote}
            className="space-y-1.5 rounded-md border border-border bg-card p-3"
          >
            <label
              htmlFor="inspector-quick-note"
              className="flex items-center gap-1.5 text-xs font-semibold text-foreground"
            >
              <MessageSquarePlus className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              Quick Note
            </label>
            <div className="flex items-center gap-1.5">
              <Input
                id="inspector-quick-note"
                data-testid="inspector-note-input"
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="Post update to incident timeline…"
                disabled={busy !== null}
                className="h-8 text-xs"
              />
              <button
                type="submit"
                disabled={busy !== null || note.trim().length === 0}
                data-testid="inspector-note-submit"
                aria-label="Post note"
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-primary px-2.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {busy === 'note' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <SendHorizontal className="h-3.5 w-3.5" aria-hidden />
                )}
                Post
              </button>
            </div>
          </form>
        )}

        {/* Service Automation & Runbooks Engine Context */}
        <div className="space-y-2 rounded-md border border-border bg-card p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Workflow className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            Automation & Escalation
          </div>
          <div className="space-y-1.5 text-2xs text-muted-foreground">
            <div className="flex items-center justify-between gap-2">
              <span className="shrink-0">Routing match:</span>
              {incident.routeRuleName ? (
                <TruncatedText
                  text={incident.routeRuleName}
                  className="max-w-[65%] font-medium text-foreground"
                />
              ) : (
                <span className="font-mono text-muted-foreground">Not configured</span>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="shrink-0">Escalation state:</span>
              {escalationState ? (
                <TruncatedText
                  text={escalationState}
                  className="max-w-[65%] font-semibold text-foreground"
                />
              ) : (
                <span className="font-mono text-muted-foreground">Not configured</span>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Runbook execution:</span>
              {incident.latestRunbook ? (
                incident.latestRunbook.status === 'COMPLETED' ? (
                  <span
                    className={cn(
                      'inline-flex max-w-[65%] items-center gap-1 truncate font-medium',
                      toneClasses('ok').text
                    )}
                  >
                    <Check className="h-3 w-3 shrink-0" aria-hidden />
                    {incident.latestRunbook.name}: Completed
                  </span>
                ) : incident.latestRunbook.status === 'FAILED' ? (
                  <span
                    className={cn(
                      'inline-flex max-w-[65%] items-center gap-1 truncate font-medium',
                      toneClasses('critical').text
                    )}
                  >
                    <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden />
                    {incident.latestRunbook.name}: Failed
                    {incident.latestRunbook.failureCode
                      ? ` (${incident.latestRunbook.failureCode})`
                      : ''}
                  </span>
                ) : incident.latestRunbook.status === 'RUNNING' ||
                  incident.latestRunbook.status === 'QUEUED' ? (
                  <span
                    className={cn(
                      'inline-flex max-w-[65%] items-center gap-1 truncate font-medium',
                      toneClasses('elevated').text
                    )}
                  >
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden />
                    {incident.latestRunbook.name}: In progress
                  </span>
                ) : (
                  <span className="font-medium text-muted-foreground truncate max-w-[65%]">
                    {incident.latestRunbook.name}: {incident.latestRunbook.status}
                  </span>
                )
              ) : (
                <span className="font-mono text-muted-foreground">No runbook executions</span>
              )}
            </div>
          </div>
        </div>

        {/* Alert & Trigger Telemetry */}
        <div className="space-y-2 rounded-md border border-border bg-card p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <ShieldAlert className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              Incoming Signals
            </div>
            <span className="rounded-sm bg-muted px-1.5 py-0.5 text-2xs font-semibold tabular-nums text-muted-foreground">
              {incident.alertCount} signal{incident.alertCount === 1 ? '' : 's'}
            </span>
          </div>
          {incident.dedupKey ? (
            <div className="text-2xs leading-relaxed text-muted-foreground">
              <span>Dedup key: </span>
              <code className="break-all rounded-sm border border-border bg-muted/60 px-1 py-0.5 font-mono text-2xs text-foreground">
                {incident.dedupKey}
              </code>
            </div>
          ) : (
            <p className="text-2xs leading-relaxed text-muted-foreground">
              Direct alert trigger (no deduplication key assigned).
            </p>
          )}
        </div>

        {/* Actionable Guidance */}
        <div className="space-y-1 rounded-md border border-border bg-muted/30 p-3 text-xs">
          <span className="font-semibold text-foreground">Recommended Next Action:</span>
          <p className="text-muted-foreground leading-relaxed">{nextActionText}</p>
        </div>
      </div>
    </section>
  );
}
