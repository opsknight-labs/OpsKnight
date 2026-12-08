'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { cn } from '@/lib/utils';
import { isShortcutBlocked } from '@/lib/keyboard-shortcuts';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import UiSelect from '@/components/ui/Select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/shadcn/sheet';
import type { IncidentListItem } from '@/types/incident-list';
import { updateIncidentPriority, updateIncidentStatus } from '@/app/(app)/incidents/actions';
import {
  bulkAcknowledge,
  bulkResolve,
  bulkReassign,
  bulkUpdatePriority,
  bulkSnooze,
  bulkUnsnooze,
  bulkSuppress,
  bulkUnsuppress,
  bulkUpdateUrgency,
  bulkUpdateStatus,
  bulkReopen,
} from '@/app/(app)/incidents/bulk-actions';
import { useToast } from '@/hooks/use-product-notification';
import { celebrateSquire } from '@/components/squire/squire-bus';
import Pagination from './Pagination';
import ConfirmDialog from '@/components/ConfirmDialog';

import EscalationStatusBadge from './EscalationStatusBadge';
import StatusBadge from '@/components/patterns/StatusBadge';
import SeverityBadge from '@/components/patterns/SeverityBadge';
import RelativeTime from '@/components/patterns/RelativeTime';
import TruncatedText from '@/components/patterns/TruncatedText';
import { toneClasses } from '@/components/patterns/status-tone';
import { incidentStatusTone } from '@/lib/design/status-palette';
import AssigneeSection from './AssigneeSection';
import ResolveIncidentModal, { type ResolvingIncidentData } from './ResolveIncidentModal';
import SLABreachWarningBadge from './SLABreachWarningBadge';
import { useRealtime } from '@/hooks/useRealtime';
import { useIncidentSlaState } from '@/hooks/useIncidentSlaState';
import EmptyState from '@/components/ui/EmptyState';
import { MAX_REOPEN_REASON_LENGTH } from '@/lib/incidents/reopen-reason';
import IncidentListBadges from '@/components/incident/intelligence/IncidentListBadges';
import type { IncidentListBadges as IncidentListBadgesMap } from '@/lib/intelligence/incident-ux/list-badges';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  MoreHorizontal,
  PauseCircle,
  ShieldOff,
  ShieldCheck,
  Eye,
  Circle,
  Download,
  CheckSquare,
  Keyboard,
  XCircle,
  FileSpreadsheet,
  Loader2,
  MessageSquarePlus,
  SendHorizontal,
} from 'lucide-react';

type IncidentsListTableProps = {
  incidents: IncidentListItem[];
  users: Array<{
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
    role?: string;
  }>;
  teams?: Array<{ id: string; name: string }>;
  canManageIncidents: boolean;
  pagination?: {
    currentPage: number;
    totalPages: number;
    totalItems: number;
    itemsPerPage: number;
  };
  title?: string;
  showExport?: boolean;
  readOnly?: boolean;
  emptyState?: { title: string; description: string };
  realtimeFilter?: {
    filter?: string;
    actorId?: string;
    status?: string;
    serviceId?: string;
    assignee?: string;
    urgency?: string;
    /** Major incidents only: a realtime row must carry majorDeclaredAt. */
    major?: boolean;
    priority?: string;
    teamId?: string;
    /** The viewer's team ids, so `teamId=mine` can be matched in realtime. */
    actorTeamIds?: string[];
    search?: string;
    createdAfter?: string;
    createdBefore?: string;
    sort?: string;
    /** Noise-decision filter (`?noise=`); realtime cannot evaluate it, so new rows are not inserted. */
    noise?: string;
  };
  /** Intelligence badges per incident id, from one batched query per page. */
  intelligenceBadges?: IncidentListBadgesMap;
};

type IncidentStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'SNOOZED' | 'SUPPRESSED';
type BulkActionMode =
  'resolve' | 'reopen' | 'reassign' | 'priority' | 'snooze' | 'urgency' | 'status' | null;
type BulkActionName =
  | 'acknowledge'
  | 'resolve'
  | 'reassign'
  | 'priority'
  | 'snooze'
  | 'unsnooze'
  | 'suppress'
  | 'unsuppress'
  | 'urgency'
  | 'status'
  | 'reopen';

function statusTone(status: IncidentStatus) {
  return toneClasses(incidentStatusTone(status));
}

function parseRealtimeIncident(raw: Record<string, unknown>): IncidentListItem {
  const rawService =
    raw.service && typeof raw.service === 'object'
      ? (raw.service as Record<string, unknown>)
      : null;
  const rawTeam =
    raw.team && typeof raw.team === 'object' ? (raw.team as Record<string, unknown>) : null;
  const rawAssignee =
    raw.assignee && typeof raw.assignee === 'object'
      ? (raw.assignee as Record<string, unknown>)
      : null;

  return {
    id: String(raw.id),
    title: String(raw.title || 'Untitled Incident'),
    status: (raw.status as IncidentListItem['status']) || 'OPEN',
    escalationStatus: typeof raw.escalationStatus === 'string' ? raw.escalationStatus : null,
    currentEscalationStep:
      typeof raw.currentEscalationStep === 'number' ? raw.currentEscalationStep : null,
    nextEscalationAt: raw.nextEscalationAt
      ? new Date(raw.nextEscalationAt as string | number | Date)
      : null,
    priority: typeof raw.priority === 'string' ? raw.priority : null,
    urgency: (raw.urgency as IncidentListItem['urgency']) || 'HIGH',
    majorDeclaredAt: raw.majorDeclaredAt
      ? new Date(raw.majorDeclaredAt as string | number | Date)
      : null,
    createdAt: raw.createdAt ? new Date(raw.createdAt as string | number | Date) : new Date(),
    updatedAt: raw.updatedAt ? new Date(raw.updatedAt as string | number | Date) : undefined,
    acknowledgedAt: raw.acknowledgedAt
      ? new Date(raw.acknowledgedAt as string | number | Date)
      : null,
    resolvedAt: raw.resolvedAt ? new Date(raw.resolvedAt as string | number | Date) : null,
    assigneeId: typeof raw.assigneeId === 'string' ? raw.assigneeId : null,
    teamId: typeof raw.teamId === 'string' ? raw.teamId : null,
    slaAckTargetMs: typeof raw.slaAckTargetMs === 'number' ? raw.slaAckTargetMs : null,
    slaResolveTargetMs: typeof raw.slaResolveTargetMs === 'number' ? raw.slaResolveTargetMs : null,
    slaTargetSource: typeof raw.slaTargetSource === 'string' ? raw.slaTargetSource : null,
    slaTargetCapturedAt: raw.slaTargetCapturedAt
      ? new Date(raw.slaTargetCapturedAt as string)
      : null,
    slaPausedMs: typeof raw.slaPausedMs === 'number' ? raw.slaPausedMs : 0,
    slaPauseStartedAt: raw.slaPauseStartedAt ? new Date(raw.slaPauseStartedAt as string) : null,
    slaAckElapsedMs: typeof raw.slaAckElapsedMs === 'number' ? raw.slaAckElapsedMs : null,
    slaResolveElapsedMs:
      typeof raw.slaResolveElapsedMs === 'number' ? raw.slaResolveElapsedMs : null,
    service: {
      id: typeof rawService?.id === 'string' ? rawService.id : 'unknown',
      name: typeof rawService?.name === 'string' ? rawService.name : 'Unknown Service',
    },
    team: rawTeam
      ? {
          id: String(rawTeam.id),
          name: String(rawTeam.name || 'Team'),
        }
      : null,
    assignee: rawAssignee
      ? {
          id: String(rawAssignee.id),
          name: String(rawAssignee.name || 'Unassigned'),
          email: String(rawAssignee.email || ''),
          avatarUrl: typeof rawAssignee.avatarUrl === 'string' ? rawAssignee.avatarUrl : null,
          gender: typeof rawAssignee.gender === 'string' ? rawAssignee.gender : null,
        }
      : null,
  };
}

// Mirrors the server's `status asc` sort, which follows the IncidentStatus enum order.
const STATUS_SORT_WEIGHT: Record<string, number> = {
  OPEN: 1,
  ACKNOWLEDGED: 2,
  RESOLVED: 3,
  SNOOZED: 4,
  SUPPRESSED: 5,
};

const PRIORITY_SORT_WEIGHT: Record<string, number> = {
  P1: 1,
  P2: 2,
  P3: 3,
  P4: 4,
  P5: 5,
};

function sortIncidents(items: IncidentListItem[], sort: string = 'newest'): IncidentListItem[] {
  return [...items].sort((a, b) => {
    if (sort === 'oldest') {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeA - timeB;
    }
    if (sort === 'updated') {
      const timeA = a.updatedAt
        ? new Date(a.updatedAt).getTime()
        : a.createdAt
          ? new Date(a.createdAt).getTime()
          : 0;
      const timeB = b.updatedAt
        ? new Date(b.updatedAt).getTime()
        : b.createdAt
          ? new Date(b.createdAt).getTime()
          : 0;
      return timeB - timeA;
    }
    if (sort === 'status') {
      const sA = STATUS_SORT_WEIGHT[a.status] ?? 99;
      const sB = STATUS_SORT_WEIGHT[b.status] ?? 99;
      if (sA !== sB) return sA - sB;
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeB - timeA;
    }
    if (sort === 'priority') {
      const pA = a.priority ? (PRIORITY_SORT_WEIGHT[a.priority] ?? 99) : 999;
      const pB = b.priority ? (PRIORITY_SORT_WEIGHT[b.priority] ?? 99) : 999;
      if (pA !== pB) return pA - pB;
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeB - timeA;
    }
    // Default: 'newest' (createdAt desc)
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return timeB - timeA;
  });
}

const REOPEN_VERB: Record<string, string> = {
  ACKNOWLEDGED: 'unacknowledged',
  SNOOZED: 'unsnoozed',
  SUPPRESSED: 'unsuppressed',
};

/** Toast copy for a status change; moving back to OPEN names the action undone. */
export function statusChangeToast(status: string, previousStatus?: string): string {
  const verb =
    status === 'OPEN' ? (REOPEN_VERB[previousStatus ?? ''] ?? 'reopened') : status.toLowerCase();
  return `Incident ${verb}`;
}

const BULK_VERB: Record<BulkActionName, string> = {
  acknowledge: 'acknowledged',
  resolve: 'resolved',
  reassign: 'reassigned',
  priority: 'updated',
  snooze: 'snoozed',
  unsnooze: 'unsnoozed',
  suppress: 'suppressed',
  unsuppress: 'unsuppressed',
  urgency: 'updated',
  status: 'updated',
  reopen: 'reopened',
};

/** Toast copy for a finished bulk action: "2 incidents acknowledged". */
export function bulkResultToast(action: BulkActionName, count: number): string {
  // eslint-disable-next-line security/detect-object-injection -- action is a typed BulkActionName key
  return `${count} incident${count === 1 ? '' : 's'} ${BULK_VERB[action]}`;
}

export function matchesRealtimeFilter(
  raw: Record<string, unknown>,
  filter: NonNullable<IncidentsListTableProps['realtimeFilter']>
): boolean {
  const status = typeof raw.status === 'string' ? raw.status : '';
  const assigneeId = typeof raw.assigneeId === 'string' ? raw.assigneeId : null;
  const serviceId =
    raw.service &&
    typeof raw.service === 'object' &&
    typeof (raw.service as Record<string, unknown>).id === 'string'
      ? String((raw.service as Record<string, unknown>).id)
      : '';
  const filterName = filter.filter?.toLowerCase();
  if (
    filterName === 'mine' &&
    (assigneeId !== filter.actorId || !['OPEN', 'ACKNOWLEDGED'].includes(status))
  )
    return false;
  if (
    (filterName === 'all_open' || filterName === 'critical_focus') &&
    filter.status === undefined &&
    !['OPEN', 'ACKNOWLEDGED'].includes(status)
  )
    return false;
  if (filterName === 'critical_focus' && raw.urgency !== 'HIGH' && raw.priority !== 'P1')
    return false;
  if (filterName === 'muted' && !['SNOOZED', 'SUPPRESSED'].includes(status)) return false;
  // Mirrors the server: the default view leaves out alerts held by a maintenance window.
  if (
    (!filterName || filterName === 'all') &&
    !filter.status &&
    status === 'SUPPRESSED' &&
    typeof raw.maintenanceWindowId === 'string'
  )
    return false;
  const namedStatus =
    filterName === 'open'
      ? 'OPEN'
      : filterName === 'acknowledged'
        ? 'ACKNOWLEDGED'
        : filterName === 'resolved'
          ? 'RESOLVED'
          : filterName === 'snoozed'
            ? 'SNOOZED'
            : filterName === 'suppressed'
              ? 'SUPPRESSED'
              : null;
  if (namedStatus && status !== namedStatus) return false;
  // ACTIVE is a dashboard pseudo-status (OPEN + ACKNOWLEDGED), never a stored value.
  if (filter.status === 'ACTIVE') {
    if (!['OPEN', 'ACKNOWLEDGED'].includes(status)) return false;
  } else if (filter.status && status !== filter.status) return false;
  if (filter.serviceId && serviceId !== filter.serviceId) return false;
  if (
    filter.assignee !== undefined &&
    assigneeId !== (filter.assignee.toLowerCase() === 'unassigned' ? null : filter.assignee)
  )
    return false;
  if (filter.urgency && filter.urgency !== 'all' && raw.urgency !== filter.urgency.toUpperCase())
    return false;
  if (filter.major && !raw.majorDeclaredAt) return false;
  if (filter.priority && filter.priority !== 'all' && raw.priority !== filter.priority)
    return false;
  if (filter.teamId === 'mine') {
    if (typeof raw.teamId !== 'string' || !(filter.actorTeamIds ?? []).includes(raw.teamId))
      return false;
  } else if (filter.teamId && filter.teamId !== 'all' && raw.teamId !== filter.teamId) return false;
  const createdAt = raw.createdAt
    ? new Date(raw.createdAt as string | number | Date).getTime()
    : Number.NaN;
  if (
    filter.createdAfter &&
    (!Number.isFinite(createdAt) || createdAt < new Date(filter.createdAfter).getTime())
  )
    return false;
  if (
    filter.createdBefore &&
    (!Number.isFinite(createdAt) || createdAt > new Date(filter.createdBefore).getTime())
  )
    return false;
  if (filter.search) {
    const needle = filter.search.toLowerCase();
    const searchable = `${raw.id ?? ''} ${raw.title ?? ''} ${raw.description ?? ''}`.toLowerCase();
    if (!searchable.includes(needle)) return false;
  }
  return true;
}

function IncidentListSlaBadge({
  incident,
  compact = false,
}: {
  incident: IncidentListItem;
  compact?: boolean;
}) {
  const state = useIncidentSlaState(incident);
  return <SLABreachWarningBadge state={state} compact={compact} />;
}

export default function IncidentsListTable({
  incidents,
  users,
  teams = [],
  canManageIncidents,
  pagination,
  title,
  showExport = true,
  readOnly = false,
  emptyState,
  realtimeFilter = {},
  intelligenceBadges,
}: IncidentsListTableProps) {
  const isManageable = !readOnly && canManageIncidents;
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkAction, setBulkAction] = useState<BulkActionMode>(null);
  const [bulkResolutionNote, setBulkResolutionNote] = useState('');
  const [bulkReopenReason, setBulkReopenReason] = useState('');
  // A picked select value waits here for confirmation: a closed select changes on arrow keys.
  const [pendingBulkChange, setPendingBulkChange] = useState<{
    action: BulkActionName;
    value: string | number;
    summary: string;
  } | null>(null);
  const [lastSelectedIndex, setLastSelectedIndex] = useState<number | null>(null);
  const [isPending, startTransition] = useTransition();
  const [navigatingId, setNavigatingId] = useState<string | null>(null);
  const [resolvingIncident, setResolvingIncident] = useState<ResolvingIncidentData | null>(null);
  const [inspectedIncidentId, setInspectedIncidentId] = useState<string | null>(null);
  const [inspectNote, setInspectNote] = useState('');
  const [postingInspectNote, setPostingInspectNote] = useState(false);

  // Local displayed list for instant optimistic real-time updates
  const [displayedIncidents, setDisplayedIncidents] = useState<IncidentListItem[]>(incidents);
  const [prevIncidents, setPrevIncidents] = useState<IncidentListItem[]>(incidents);
  if (prevIncidents !== incidents) {
    setPrevIncidents(incidents);
    setDisplayedIncidents(incidents);
    // Drop selections that left the list (page/filter change) so bulk actions
    // never touch incidents the user can no longer see.
    const visibleIds = new Set(incidents.map(i => i.id));
    if ([...selectedIds].some(id => !visibleIds.has(id))) {
      setSelectedIds(new Set([...selectedIds].filter(id => visibleIds.has(id))));
    }
  }

  const displayedIncidentIdsRef = useRef<Set<string>>(new Set(incidents.map(i => i.id)));
  useEffect(() => {
    displayedIncidentIdsRef.current = new Set(displayedIncidents.map(incident => incident.id));
  }, [displayedIncidents]);

  const handleStatusChange = useCallback(
    async (incidentId: string, status: IncidentStatus) => {
      if (status === 'RESOLVED') {
        const inc = displayedIncidents.find(i => i.id === incidentId);
        if (inc) {
          setResolvingIncident({
            id: inc.id,
            title: inc.title,
            service: inc.service,
          });
        }
        return;
      }

      // The status the operator saw guards against acting on a stale row
      // (e.g. Unacknowledge on an incident someone else already resolved).
      const expectedStatus = displayedIncidents.find(i => i.id === incidentId)?.status;
      startTransition(async () => {
        try {
          await updateIncidentStatus(incidentId, status, expectedStatus);
          showToast(statusChangeToast(status, expectedStatus), 'success');
          router.refresh();
        } catch (error) {
          const { getUserFacingErrorMessage } = await import('@/lib/user-facing-error');
          showToast(getUserFacingErrorMessage(error) || 'Failed to update status', 'error');
        }
      });
    },
    [displayedIncidents, router, showToast]
  );

  const handlePriorityChange = useCallback(
    async (incidentId: string, value: string) => {
      const nextPriority = value === 'NONE' ? null : value;
      setDisplayedIncidents(prev =>
        prev.map(item => (item.id === incidentId ? { ...item, priority: nextPriority } : item))
      );
      startTransition(async () => {
        try {
          await updateIncidentPriority(incidentId, nextPriority);
          showToast(
            nextPriority ? `Priority updated to ${nextPriority}` : 'Priority cleared',
            'success'
          );
          router.refresh();
        } catch (error) {
          const { getUserFacingErrorMessage } = await import('@/lib/user-facing-error');
          showToast(getUserFacingErrorMessage(error) || 'Failed to update priority', 'error');
          router.refresh();
        }
      });
    },
    [router, showToast]
  );

  const inspectedIncident = useMemo(
    () => displayedIncidents.find(item => item.id === inspectedIncidentId) ?? null,
    [displayedIncidents, inspectedIncidentId]
  );

  // Real-time updates & newly incoming pulse tracking
  const { recentIncidents, isConnected, connectionEpoch } = useRealtime();
  const [highlightedIncidentIds, setHighlightedIncidentIds] = useState<Set<string>>(new Set());
  const highlightTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  // Keyboard navigation focus index & global G sequence coordination
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const lastGTimeRef = useRef<number>(0);

  const mountedAtRef = useRef<number>(0);
  useEffect(() => {
    if (!mountedAtRef.current) {
      mountedAtRef.current = Date.now();
    }
  }, []);
  const isPageOne = !pagination || pagination.currentPage === 1;
  const maxItems = pagination?.itemsPerPage ?? Math.max(incidents.length, 15);
  const activeSort = realtimeFilter.sort || 'newest';

  useEffect(() => {
    if (!recentIncidents || recentIncidents.length === 0) return;

    const newIncomingItems: IncidentListItem[] = [];
    const updatedItems: Record<string, unknown>[] = [];
    const candidateNewIds: string[] = [];

    for (const item of recentIncidents) {
      const id = typeof item.id === 'string' ? item.id : null;
      if (!id) continue;

      if (!displayedIncidentIdsRef.current.has(id)) {
        if (isPageOne && !realtimeFilter.noise && matchesRealtimeFilter(item, realtimeFilter)) {
          candidateNewIds.push(id);
          newIncomingItems.push(parseRealtimeIncident(item));
        }
      } else {
        updatedItems.push(item);
      }
    }

    if (newIncomingItems.length === 0 && updatedItems.length === 0) return;

    let newlyRetainedIds: string[] = [];

    setDisplayedIncidents(prev => {
      const updatedMap = new Map(updatedItems.map(u => [String(u.id), u]));

      // 1. In-place updates for currently displayed items
      let nextList = prev
        .map(item => {
          const update = updatedMap.get(item.id);
          if (!update) return item;
          if (!matchesRealtimeFilter(update, realtimeFilter)) {
            return null;
          }
          const parsed = parseRealtimeIncident(update);
          // Realtime payloads carry no policy size; keep the one the page loaded.
          return parsed.service.id === item.service.id
            ? { ...parsed, service: { ...parsed.service, policy: item.service.policy } }
            : parsed;
        })
        .filter((item): item is IncidentListItem => item !== null);

      // 2. Incorporate candidate new items (only on page 1)
      if (newIncomingItems.length > 0) {
        const currentIds = new Set(nextList.map(item => item.id));
        const trulyNew = newIncomingItems.filter(item => !currentIds.has(item.id));
        nextList = [...nextList, ...trulyNew];
      }

      // 3. Maintain strict chronological / configured sort order
      nextList = sortIncidents(nextList, activeSort);

      // 4. Bounded window: keep top maxItems
      if (nextList.length > maxItems) {
        nextList = nextList.slice(0, maxItems);
      }

      // 5. Track which candidate new IDs are actually visible in the retained slice
      const retainedIdSet = new Set(nextList.map(item => item.id));
      newlyRetainedIds = candidateNewIds.filter(id => {
        if (!retainedIdSet.has(id)) return false;
        // Only pulse emerald if the item was created recently (session or within 60s)
        const found = nextList.find(item => item.id === id);
        if (!found) return false;
        const createdMs = found.createdAt ? new Date(found.createdAt).getTime() : 0;
        return createdMs >= mountedAtRef.current - 60_000;
      });

      return nextList;
    });

    if (newlyRetainedIds.length > 0) {
      setHighlightedIncidentIds(prev => {
        const next = new Set(prev);
        newlyRetainedIds.forEach(id => next.add(id));
        return next;
      });

      // Each batch owns its timer; a later batch must not cancel it or the ids stay highlighted.
      const timer = setTimeout(() => {
        highlightTimersRef.current.delete(timer);
        setHighlightedIncidentIds(prev => {
          const next = new Set(prev);
          newlyRetainedIds.forEach(id => next.delete(id));
          return next;
        });
      }, 4500);
      highlightTimersRef.current.add(timer);
    }
  }, [recentIncidents, realtimeFilter, isPageOne, maxItems, activeSort]);

  useEffect(() => {
    const timers = highlightTimersRef.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (focusedIndex !== null) {
      const el = rowRefs.current.get(focusedIndex);
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [focusedIndex]);

  // The stream only carries the most recently updated incidents, so anything that changed while
  // the tab was hidden or the connection was down is missed. Every reconnect re-reads the list.
  const seenConnectionEpochRef = useRef<number | null>(null);
  useEffect(() => {
    if (!connectionEpoch) return;
    if (seenConnectionEpochRef.current === null) {
      // The first connect matches the page the server just rendered.
      seenConnectionEpochRef.current = connectionEpoch;
      return;
    }
    if (seenConnectionEpochRef.current === connectionEpoch) return;
    seenConnectionEpochRef.current = connectionEpoch;
    router.refresh();
  }, [connectionEpoch, router]);

  const totalItems = pagination?.totalItems ?? displayedIncidents.length;
  const showingFrom =
    pagination && totalItems > 0
      ? (pagination.currentPage - 1) * pagination.itemsPerPage + 1
      : totalItems > 0
        ? 1
        : 0;
  const showingTo = pagination
    ? Math.min(pagination.currentPage * pagination.itemsPerPage, totalItems)
    : Math.min(displayedIncidents.length, totalItems);

  const selectedCount = selectedIds.size;

  const selectedMeta = useMemo(() => {
    let hasSnoozed = false;
    let hasSuppressed = false;
    for (const inc of displayedIncidents) {
      if (!selectedIds.has(inc.id)) continue;
      if (inc.status === 'SNOOZED') hasSnoozed = true;
      if (inc.status === 'SUPPRESSED') hasSuppressed = true;
      if (hasSnoozed && hasSuppressed) break;
    }
    return { hasSnoozed, hasSuppressed };
  }, [selectedIds, displayedIncidents]);

  const toggleSelectAllOnPage = () => {
    if (selectedIds.size === displayedIncidents.length) {
      setSelectedIds(new Set());
      setLastSelectedIndex(null);
      return;
    }
    setSelectedIds(new Set(displayedIncidents.map(i => i.id)));
    setLastSelectedIndex(displayedIncidents.length - 1);
  };

  const toggleSelectWithRange = useCallback(
    (id: string, index: number, shiftKey: boolean) => {
      setSelectedIds(prev => {
        const next = new Set(prev);

        // If shift pressed and we have a prior index, select a range
        if (shiftKey && lastSelectedIndex !== null) {
          const [from, to] =
            index > lastSelectedIndex ? [lastSelectedIndex, index] : [index, lastSelectedIndex];
          const rangeIds = displayedIncidents.slice(from, to + 1).map(i => i.id);

          // If the clicked one is already selected, interpret as "remove range", else "add range"
          const shouldRemove = next.has(id);
          for (const rid of rangeIds) {
            if (shouldRemove) next.delete(rid);
            else next.add(rid);
          }
        } else {
          if (next.has(id)) next.delete(id);
          else next.add(id);
        }
        return next;
      });

      setLastSelectedIndex(index);
    },
    [displayedIncidents, lastSelectedIndex]
  );

  useEffect(() => {
    if (readOnly) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore typing in text fields, pickers, menus and dialogs
      if (isShortcutBlocked(e)) return;

      // Preserve keyboard shortcuts with modifiers (Cmd+C, Cmd+N, etc.)
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();

      // Track G key for global navigation (G+D, G+I, G+S, G+T, G+U, G+C, G+P, G+A)
      if (key === 'g') {
        lastGTimeRef.current = Date.now();
        return;
      }

      // If G was recently pressed (< 1000ms), let GlobalKeyboardHandler handle it without interference
      if (Date.now() - lastGTimeRef.current < 1000) {
        return;
      }

      // Preserve global navigation (N for new incident, C for quick create, ? for help)
      if (key === 'n' || key === 'c' || e.key === '?') {
        return;
      }

      const focused = focusedIndex !== null ? displayedIncidents.at(focusedIndex) : null;

      // Open full incident on Enter; open slide-over Quick Inspect on 'o'
      if (e.key === 'Enter') {
        if (focused) {
          e.preventDefault();
          setNavigatingId(focused.id);
          startTransition(() => {
            router.push(`/incidents/${focused.id}`);
          });
        }
        return;
      }

      if (key === 'o') {
        if (focused) {
          e.preventDefault();
          setInspectedIncidentId(focused.id);
        }
        return;
      }

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIndex(prev => {
          if (displayedIncidents.length === 0) return null;
          if (prev === null) return 0;
          return Math.min(prev + 1, displayedIncidents.length - 1);
        });
        return;
      }

      if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIndex(prev => {
          if (displayedIncidents.length === 0) return null;
          if (prev === null) return 0;
          return Math.max(prev - 1, 0);
        });
        return;
      }

      if (key === 'x') {
        if (focused && focusedIndex !== null && isManageable) {
          e.preventDefault();
          toggleSelectWithRange(focused.id, focusedIndex, false);
        }
        return;
      }

      if (key === 'a') {
        if (focused && isManageable && focused.status === 'OPEN') {
          e.preventDefault();
          handleStatusChange(focused.id, 'ACKNOWLEDGED');
        }
        return;
      }

      if (key === 'r' || key === 'e') {
        if (focused && isManageable && focused.status !== 'RESOLVED') {
          e.preventDefault();
          setResolvingIncident({
            id: focused.id,
            title: focused.title,
            service: focused.service,
          });
        }
        return;
      }

      if (e.key === '/') {
        const searchInput = document.getElementById('incident-search');
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
        }
        return;
      }

      if (e.key === 'Escape') {
        if (selectedIds.size > 0) {
          e.preventDefault();
          setSelectedIds(new Set());
          setBulkAction(null);
        } else if (focusedIndex !== null) {
          e.preventDefault();
          setFocusedIndex(null);
        }
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    readOnly,
    displayedIncidents,
    focusedIndex,
    isManageable,
    selectedIds,
    handleStatusChange,
    router,
    toggleSelectWithRange,
  ]);

  const requestBulkChange = (action: BulkActionName, value: string | number, summary: string) => {
    if (isPending) return;
    setPendingBulkChange({ action, value, summary });
  };

  const handleBulkAction = async (action: BulkActionName, value?: string | number) => {
    if (selectedIds.size === 0) {
      showToast('Please select incidents first', 'error');
      return;
    }
    if (isPending) return;

    startTransition(async () => {
      try {
        let result:
          { success: boolean; count?: number; skipped?: number; error?: string } | undefined;

        const ids = Array.from(selectedIds);

        if (action === 'acknowledge') result = await bulkAcknowledge(ids);
        else if (action === 'resolve' && typeof value === 'string')
          result = await bulkResolve(ids, value);
        else if (action === 'reassign' && value) result = await bulkReassign(ids, value as string);
        else if (action === 'priority')
          result = await bulkUpdatePriority(ids, (value ?? '') as string);
        else if (action === 'snooze' && typeof value === 'number')
          result = await bulkSnooze(ids, value, null);
        else if (action === 'unsnooze') result = await bulkUnsnooze(ids);
        else if (action === 'suppress') result = await bulkSuppress(ids);
        else if (action === 'unsuppress') result = await bulkUnsuppress(ids);
        else if (action === 'urgency' && value)
          result = await bulkUpdateUrgency(ids, value as 'HIGH' | 'MEDIUM' | 'LOW');
        else if (action === 'status' && value)
          result = await bulkUpdateStatus(ids, value as IncidentStatus);
        else if (action === 'reopen' && typeof value === 'string')
          result = await bulkReopen(ids, value);
        else return;

        if (result?.success) {
          const skipped = result.skipped
            ? ` ${result.skipped} skipped: ${
                action === 'reopen' ? 'not resolved' : 'resolved incidents need Reopen'
              }.`
            : '';
          showToast(`${bulkResultToast(action, result.count ?? 0)}.${skipped}`, 'success');
          if (
            (action === 'resolve' || (action === 'status' && value === 'RESOLVED')) &&
            (result.count ?? 0) > 0
          ) {
            celebrateSquire({ reason: 'resolved', count: result.count });
          }
          setSelectedIds(new Set());
          setBulkAction(null);
          setBulkResolutionNote('');
          setBulkReopenReason('');
          setLastSelectedIndex(null);
          router.refresh();
        } else {
          showToast(result?.error || 'Failed to update incidents', 'error');
        }
      } catch (error) {
        const { getUserFacingErrorMessage } = await import('@/lib/user-facing-error');
        showToast(getUserFacingErrorMessage(error) || 'Failed to update incidents', 'error');
      }
    });
  };

  const handleExport = async (format: 'csv' | 'xlsx' = 'csv') => {
    const params = new URLSearchParams();
    searchParams.forEach((value, key) => {
      // Exclude page parameter - export should export all matching incidents
      if (key !== 'page') params.append(key, value);
    });
    params.set('format', format);

    try {
      const response = await fetch(`/api/incidents/export?${params.toString()}`);
      if (!response.ok) {
        showToast('Failed to export incidents', 'error');
        return;
      }

      if (response.redirected && response.url.includes('/login')) {
        showToast('Export failed: session expired. Please sign in again.', 'error');
        return;
      }

      const contentType = response.headers.get('Content-Type') || '';
      if (contentType.includes('text/html')) {
        showToast('Export failed: unauthorized response', 'error');
        return;
      }

      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="?([^";\n]+)"?/i);
      const filename =
        match?.[1]?.trim() || `incidents-${new Date().toISOString().split('T')[0]}.${format}`;

      // Create a blob URL and trigger download using anchor element
      // This approach works more reliably across all browsers, especially Chrome
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      const { getUserFacingErrorMessage } = await import('@/lib/user-facing-error');
      showToast(getUserFacingErrorMessage(error) || 'Failed to export incidents', 'error');
    }
  };

  const headerTitle = title ?? 'Incident list';

  return (
    <div className="rounded-2xl border border-border bg-card shadow-2xs overflow-hidden">
      {/* Floating command bar (bulk actions): out of flow, so selecting a row never shifts the rows. */}
      {!readOnly && (selectedCount > 0 || bulkAction) && (
        <div className="fixed bottom-10 left-1/2 z-40 w-[min(56rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-border bg-primary text-primary-foreground shadow-xl motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2">
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="text-sm font-semibold">{selectedCount} selected</div>
              <div className="hidden sm:block text-xs opacity-90">Tip: Shift + click for range</div>
            </div>

            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              {bulkAction === 'reassign' && (
                <div className="flex items-center gap-2">
                  <UiSelect
                    aria-label="Select assignee for bulk reassignment"
                    size="sm"
                    disabled={isPending}
                    defaultValue=""
                    placeholder="Select assignee"
                    onChange={e => {
                      const val = e.target.value;
                      if (val) {
                        requestBulkChange(
                          'reassign',
                          val,
                          `Reassign to ${users.find(u => u.id === val)?.name ?? 'the selected user'}`
                        );
                      }
                    }}
                    options={users.map(u => ({ value: u.id, label: u.name }))}
                    className="h-9 w-48 rounded-sm border-input bg-card text-foreground text-sm shadow-xs"
                  />
                  <Button variant="secondary" size="sm" onClick={() => setBulkAction(null)}>
                    Cancel
                  </Button>
                </div>
              )}

              {bulkAction === 'priority' && (
                <div className="flex items-center gap-2">
                  <UiSelect
                    aria-label="Select priority for bulk update"
                    size="sm"
                    disabled={isPending}
                    defaultValue=""
                    placeholder="Select priority"
                    onChange={e => {
                      const val = e.target.value;
                      if (!val) return;
                      const nextPriority = val === '__auto__' ? '' : val;
                      requestBulkChange(
                        'priority',
                        nextPriority,
                        `Set priority to ${nextPriority || 'Auto (Default)'}`
                      );
                    }}
                    options={[
                      { value: '__auto__', label: 'Auto (Default)' },
                      { value: 'P1', label: 'P1 - Critical' },
                      { value: 'P2', label: 'P2 - High' },
                      { value: 'P3', label: 'P3 - Medium' },
                      { value: 'P4', label: 'P4 - Low' },
                      { value: 'P5', label: 'P5 - Info' },
                    ]}
                    className="h-9 w-44 rounded-sm border-input bg-card text-foreground text-sm shadow-xs"
                  />
                  <Button variant="secondary" size="sm" onClick={() => setBulkAction(null)}>
                    Cancel
                  </Button>
                </div>
              )}

              {bulkAction === 'resolve' && (
                <div className="flex w-full items-center gap-2 sm:w-auto">
                  <input
                    type="text"
                    value={bulkResolutionNote}
                    onChange={e => setBulkResolutionNote(e.target.value)}
                    maxLength={1000}
                    disabled={isPending}
                    placeholder="Resolution note (at least 10 characters)"
                    aria-label="Resolution note for the selected incidents"
                    className="h-9 min-w-0 flex-1 sm:w-72 sm:flex-none rounded-md border border-input bg-background text-foreground px-2.5 text-sm shadow-xs"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    className="border border-border bg-background text-foreground hover:bg-muted"
                    disabled={isPending || bulkResolutionNote.trim().length < 10}
                    onClick={() =>
                      requestBulkChange(
                        'resolve',
                        bulkResolutionNote.trim(),
                        'Resolve with this note'
                      )
                    }
                  >
                    Resolve
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setBulkAction(null);
                      setBulkResolutionNote('');
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              )}

              {bulkAction === 'reopen' && (
                <div className="flex w-full items-center gap-2 sm:w-auto">
                  <input
                    type="text"
                    value={bulkReopenReason}
                    onChange={e => setBulkReopenReason(e.target.value)}
                    maxLength={MAX_REOPEN_REASON_LENGTH}
                    disabled={isPending}
                    placeholder="Reason (optional)"
                    aria-label="Reopen reason for the selected incidents"
                    className="h-9 min-w-0 flex-1 sm:w-72 sm:flex-none rounded-md border border-input bg-background text-foreground px-2.5 text-sm shadow-xs"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    className="border border-border bg-background text-foreground hover:bg-muted"
                    disabled={isPending}
                    onClick={() =>
                      requestBulkChange(
                        'reopen',
                        bulkReopenReason.trim(),
                        'Reopen the resolved ones (escalation starts again)'
                      )
                    }
                  >
                    Reopen
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setBulkAction(null);
                      setBulkReopenReason('');
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              )}

              {bulkAction === 'snooze' && (
                <div className="flex items-center gap-2">
                  <UiSelect
                    aria-label="Select snooze duration"
                    size="sm"
                    disabled={isPending}
                    defaultValue=""
                    placeholder="Snooze for"
                    onChange={e => {
                      const mins = Number(e.target.value);
                      if (mins) requestBulkChange('snooze', mins, `Snooze for ${mins} minutes`);
                    }}
                    options={[
                      { value: '15', label: '15 minutes' },
                      { value: '30', label: '30 minutes' },
                      { value: '60', label: '1 hour' },
                      { value: '240', label: '4 hours' },
                      { value: '480', label: '8 hours' },
                      { value: '1440', label: '24 hours' },
                    ]}
                    className="h-9 w-40 rounded-sm border-input bg-card text-foreground text-sm shadow-xs"
                  />
                  <Button variant="secondary" size="sm" onClick={() => setBulkAction(null)}>
                    Cancel
                  </Button>
                </div>
              )}

              {bulkAction === 'urgency' && (
                <div className="flex items-center gap-2">
                  <UiSelect
                    aria-label="Select urgency"
                    size="sm"
                    disabled={isPending}
                    defaultValue=""
                    placeholder="Urgency"
                    onChange={e => {
                      const val = e.target.value;
                      if (val) requestBulkChange('urgency', val, `Set urgency to ${val}`);
                    }}
                    options={[
                      { value: 'HIGH', label: 'HIGH' },
                      { value: 'MEDIUM', label: 'MEDIUM' },
                      { value: 'LOW', label: 'LOW' },
                    ]}
                    className="h-9 w-36 rounded-sm border-input bg-card text-foreground text-sm shadow-xs"
                  />
                  <Button variant="secondary" size="sm" onClick={() => setBulkAction(null)}>
                    Cancel
                  </Button>
                </div>
              )}

              {bulkAction === 'status' && (
                <div className="flex items-center gap-2">
                  <UiSelect
                    aria-label="Select status"
                    size="sm"
                    disabled={isPending}
                    defaultValue=""
                    placeholder="Status"
                    onChange={e => {
                      const val = e.target.value;
                      if (val) requestBulkChange('status', val, `Set status to ${val}`);
                    }}
                    options={[
                      { value: 'OPEN', label: 'TRIGGERED (OPEN)' },
                      { value: 'ACKNOWLEDGED', label: 'ACKNOWLEDGED' },
                      { value: 'SNOOZED', label: 'SNOOZED' },
                      { value: 'SUPPRESSED', label: 'SUPPRESSED' },
                    ]}
                    className="h-9 w-44 rounded-sm border-input bg-card text-foreground text-sm shadow-xs"
                  />
                  <Button variant="secondary" size="sm" onClick={() => setBulkAction(null)}>
                    Cancel
                  </Button>
                </div>
              )}

              {bulkAction === null && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    className={cn(
                      'font-semibold shadow-2xs transition-colors hover:brightness-95',
                      toneClasses('elevated').soft
                    )}
                    disabled={isPending}
                    onClick={() => handleBulkAction('acknowledge')}
                  >
                    Acknowledge
                  </Button>

                  <Button
                    size="sm"
                    variant="secondary"
                    className="border border-border bg-background text-foreground hover:bg-muted"
                    disabled={isPending}
                    onClick={() => setBulkAction('resolve')}
                  >
                    Resolve
                  </Button>

                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isPending}
                    onClick={() => setBulkAction('reassign')}
                  >
                    Reassign
                  </Button>

                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isPending}
                    onClick={() => setBulkAction('priority')}
                  >
                    Priority
                  </Button>

                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isPending}
                    onClick={() => setBulkAction('snooze')}
                  >
                    Snooze
                  </Button>

                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isPending}
                    onClick={() => setBulkAction('urgency')}
                  >
                    Urgency
                  </Button>

                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isPending}
                    onClick={() => setBulkAction('status')}
                  >
                    Status
                  </Button>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" variant="secondary">
                        More
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuItem
                        onSelect={e => {
                          e.preventDefault();
                          handleBulkAction('unsnooze');
                        }}
                      >
                        Unsnooze
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={e => {
                          e.preventDefault();
                          handleBulkAction('suppress');
                        }}
                      >
                        Suppress
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={e => {
                          e.preventDefault();
                          handleBulkAction('unsuppress');
                        }}
                      >
                        Unsuppress
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={e => {
                          e.preventDefault();
                          setBulkAction('reopen');
                        }}
                      >
                        Reopen
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={e => {
                          e.preventDefault();
                          setSelectedIds(new Set());
                          setBulkAction(null);
                          setLastSelectedIndex(null);
                        }}
                      >
                        Clear selection
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {/* Smart hint */}
                  {(selectedMeta.hasSnoozed || selectedMeta.hasSuppressed) && (
                    <div className="hidden lg:block text-xs opacity-90 ml-2">
                      Selected contains {selectedMeta.hasSnoozed ? 'SNOOZED' : ''}
                      {selectedMeta.hasSnoozed && selectedMeta.hasSuppressed ? ' + ' : ''}
                      {selectedMeta.hasSuppressed ? 'SUPPRESSED' : ''}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="px-4 md:px-5 py-3.5 border-b border-border/60 flex flex-wrap justify-between items-center gap-3">
        <div className="min-w-[220px]">
          <div className="flex items-center gap-2">
            <span className="text-xs uppercase tracking-wider text-muted-foreground font-bold">
              {headerTitle}
            </span>
            {isConnected && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                Live
              </span>
            )}
          </div>
          <div className="text-sm text-muted-foreground mt-0.5">
            {totalItems === 0 ? (
              'No incidents'
            ) : (
              <>
                Showing{' '}
                <span className="font-semibold text-foreground">
                  {showingFrom}-{showingTo}
                </span>{' '}
                of <span className="font-semibold text-foreground">{totalItems}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Compact keyboard shortcuts guide */}
          {!readOnly && (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground mr-1 select-none"
                >
                  <Keyboard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Shortcuts:</span>
                  <kbd className="rounded bg-muted px-1 py-0.5 text-2xs font-mono border border-border/60 text-foreground">
                    ?
                  </kbd>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-60 p-3">
                <div className="text-xs font-semibold text-foreground mb-2">Keyboard shortcuts</div>
                <dl className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">Move selection</dt>
                    <dd className="flex items-center gap-1">
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-2xs font-mono border border-border/60">
                        J
                      </kbd>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-2xs font-mono border border-border/60">
                        K
                      </kbd>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">Inspect incident</dt>
                    <dd>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-2xs font-mono border border-border/60">
                        O
                      </kbd>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">Toggle select</dt>
                    <dd>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-2xs font-mono border border-border/60">
                        X
                      </kbd>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">Acknowledge</dt>
                    <dd>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-2xs font-mono border border-border/60">
                        A
                      </kbd>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">Resolve</dt>
                    <dd>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-2xs font-mono border border-border/60">
                        R
                      </kbd>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">Focus search</dt>
                    <dd>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-2xs font-mono border border-border/60">
                        /
                      </kbd>
                    </dd>
                  </div>
                </dl>
              </PopoverContent>
            </Popover>
          )}
          {isManageable && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={toggleSelectAllOnPage}
              className="h-8 gap-1.5 text-xs font-medium border-border/80 hover:bg-accent cursor-pointer"
              aria-label="Select all incidents on page"
            >
              {selectedIds.size === displayedIncidents.length && displayedIncidents.length > 0 ? (
                <>
                  <XCircle className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Clear selection</span>
                </>
              ) : (
                <>
                  <CheckSquare className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Select page</span>
                </>
              )}
            </Button>
          )}

          {showExport && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Export incidents"
                  className="h-8 gap-1.5 text-xs font-medium border-border/80 hover:bg-accent cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Export</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44 p-1 rounded-xl shadow-xl">
                <DropdownMenuItem
                  onSelect={() => handleExport('csv')}
                  className="text-xs cursor-pointer py-1.5"
                >
                  <Download className="mr-2 h-3.5 w-3.5 text-muted-foreground" />
                  <span>CSV (.csv)</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => handleExport('xlsx')}
                  className="text-xs cursor-pointer py-1.5"
                >
                  <FileSpreadsheet className="mr-2 h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Excel (.xlsx)</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* Content */}
      <div>
        {displayedIncidents.length === 0 ? (
          <div className="p-4 md:p-6">
            <EmptyState
              icon={<AlertTriangle className="h-6 w-6" />}
              title={emptyState?.title ?? 'No incidents found'}
              description={
                emptyState?.description ??
                'There are no incidents matching your active filter criteria. Try adjusting or clearing filters to see more results.'
              }
              action={
                <Button asChild variant="outline" size="sm">
                  <Link href="/incidents">Clear all filters</Link>
                </Button>
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-border bg-card">
            {displayedIncidents.map((incident, idx) => {
              const incidentStatus = incident.status as IncidentStatus;
              const isSelected = !readOnly && selectedIds.has(incident.id);
              const isFocused = !readOnly && focusedIndex === idx;
              const isNewlyIncoming = highlightedIncidentIds.has(incident.id);

              return (
                <div
                  key={incident.id}
                  ref={el => {
                    if (el) {
                      rowRefs.current.set(idx, el);
                    } else {
                      rowRefs.current.delete(idx);
                    }
                  }}
                  className={cn(
                    'group relative transition-colors duration-150',
                    'hover:bg-muted/40 focus-within:bg-muted/30',
                    isSelected && 'bg-primary/5',
                    isFocused && 'bg-accent/35 ring-1 ring-inset ring-primary/50',
                    isNewlyIncoming && 'bg-emerald-500/8 ring-1 ring-inset ring-emerald-500/60',
                    navigatingId === incident.id && 'opacity-70 pointer-events-none'
                  )}
                  onClick={e => {
                    const target = e.target as HTMLElement;
                    if (target.closest('[data-no-row-nav="true"]')) return;
                    setInspectedIncidentId(incident.id);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={e => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      setNavigatingId(incident.id);
                      startTransition(() => {
                        router.push(`/incidents/${incident.id}`);
                      });
                    } else if (e.key === ' ') {
                      e.preventDefault();
                      setInspectedIncidentId(incident.id);
                    }
                  }}
                >
                  {/* Left status indicator rail */}
                  <div
                    className={cn(
                      'absolute left-0 top-2 bottom-2 w-1 rounded-r-full transition-opacity duration-150',
                      statusTone(incidentStatus).solid,
                      isSelected ? 'opacity-100' : 'opacity-75 group-hover:opacity-100'
                    )}
                  />

                  {/* Loading overlay */}
                  {navigatingId === incident.id && (
                    <div className="absolute inset-0 z-10 flex items-center justify-center bg-card/70 backdrop-blur-[1px]">
                      <div className="flex items-center gap-2 px-4 py-2 bg-primary/10 rounded-full border border-primary/20 shadow-xs">
                        <Loader2 className="h-4 w-4 animate-spin text-primary" />
                        <span className="text-sm font-medium text-primary">Opening...</span>
                      </div>
                    </div>
                  )}
                  <div className="flex flex-col gap-2.5 pl-4 pr-3.5 py-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-4 md:px-5">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      {isManageable && (
                        <div data-no-row-nav="true" className="mt-1 shrink-0 flex items-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onClick={e => e.stopPropagation()}
                            onChange={e => {
                              // capture shift
                              const shiftKey = (e.nativeEvent as unknown as MouseEvent).shiftKey;
                              toggleSelectWithRange(incident.id, idx, shiftKey);
                            }}
                            className="w-4 h-4 rounded border-border text-primary focus:ring-primary/40 focus:ring-offset-0 cursor-pointer transition-colors"
                            aria-label={`Select incident ${incident.title}`}
                          />
                        </div>
                      )}

                      {/* Main layout: compact, scannable rows */}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Link
                            href={`/incidents/${incident.id}`}
                            data-no-row-nav="true"
                            onClick={e => e.stopPropagation()}
                            className="min-w-0 max-w-full font-bold text-sm md:text-base text-foreground leading-snug group-hover:text-primary transition-colors block"
                          >
                            <TruncatedText text={incident.title} lines={2} />
                          </Link>

                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            {incident.majorDeclaredAt && (
                              <span className="inline-flex items-center rounded-sm bg-status-critical px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wide text-white">
                                Major
                              </span>
                            )}
                            {isNewlyIncoming && (
                              <span className="inline-flex items-center gap-1 text-2xs font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                LIVE
                              </span>
                            )}
                            <StatusBadge
                              status={incidentStatus}
                              size="xs"
                              variant="solid"
                              live={incidentStatus === 'OPEN'}
                            />
                            <SeverityBadge priority={incident.priority} size="xs" />
                            <IncidentListSlaBadge incident={incident} compact />
                            {!incident.priority && (
                              <SeverityBadge urgency={incident.urgency} size="xs" />
                            )}
                            {incident.escalationStatus && (
                              <EscalationStatusBadge
                                status={incident.escalationStatus}
                                currentStep={incident.currentEscalationStep}
                                nextEscalationAt={incident.nextEscalationAt}
                                stepCount={incident.service.policy?._count.steps}
                                size="sm"
                              />
                            )}
                            <IncidentListBadges badges={intelligenceBadges?.[incident.id]} />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/services/${incident.service.id}`}
                              data-no-row-nav="true"
                              onClick={e => e.stopPropagation()}
                              className="inline-flex min-w-0 max-w-[240px] text-primary font-semibold hover:underline"
                            >
                              <TruncatedText text={incident.service.name} />
                            </Link>

                            <span className="opacity-40">&middot;</span>

                            <span className="font-mono text-muted-foreground/80">
                              #{incident.id.slice(-5).toUpperCase()}
                            </span>

                            <span className="opacity-40">&middot;</span>

                            <RelativeTime
                              date={incident.createdAt}
                              className="cursor-help transition-colors hover:text-foreground underline decoration-dotted decoration-muted-foreground/40 underline-offset-2"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pl-7 lg:pl-0 lg:shrink-0 lg:flex-nowrap lg:justify-end">
                      <div className="min-w-0 lg:w-44 lg:shrink-0">
                        <AssigneeSection
                          assignee={incident.assignee}
                          incidentId={incident.id}
                          canManage={isManageable}
                          users={users}
                          teams={teams}
                          team={incident.team}
                          assigneeId={incident.assigneeId}
                          teamId={incident.teamId}
                        />
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                        {/* Quick inspect button */}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          data-no-row-nav="true"
                          onClick={e => {
                            e.stopPropagation();
                            setInspectedIncidentId(incident.id);
                          }}
                          className="inline-flex h-10 w-10 sm:h-7.5 sm:w-auto sm:px-2 text-xs font-medium text-muted-foreground hover:text-foreground shrink-0"
                          title="Quick inspect incident"
                          aria-label={`Inspect incident ${incident.title}`}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="sr-only sm:not-sr-only sm:ml-1">Inspect</span>
                        </Button>

                        {/* Quick triage actions */}
                        {isManageable && incidentStatus === 'OPEN' && (
                          <Button
                            size="sm"
                            variant="outline"
                            data-no-row-nav="true"
                            onClick={e => {
                              e.stopPropagation();
                              handleStatusChange(incident.id, 'ACKNOWLEDGED');
                            }}
                            disabled={isPending}
                            className={cn(
                              'inline-flex h-10 sm:h-7.5 px-2.5 text-xs font-semibold gap-1 cursor-pointer shadow-2xs shrink-0 transition-colors hover:brightness-95',
                              toneClasses('elevated').soft
                            )}
                            title="Acknowledge Incident"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Ack</span>
                          </Button>
                        )}

                        {isManageable && incidentStatus === 'ACKNOWLEDGED' && (
                          <Button
                            size="sm"
                            variant="outline"
                            data-no-row-nav="true"
                            onClick={e => {
                              e.stopPropagation();
                              setResolvingIncident({
                                id: incident.id,
                                title: incident.title,
                                service: incident.service,
                              });
                            }}
                            disabled={isPending}
                            className="inline-flex h-10 sm:h-7.5 px-2.5 text-xs font-semibold gap-1 border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300 cursor-pointer shadow-2xs shrink-0"
                            title="Resolve Incident"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Resolve</span>
                          </Button>
                        )}

                        {isManageable && (
                          <div data-no-row-nav="true" className="shrink-0">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-10 w-10 sm:h-7.5 sm:w-7.5 p-0 rounded-lg hover:bg-accent text-muted-foreground hover:text-foreground border border-border/60 transition-colors"
                                  onClick={e => e.stopPropagation()}
                                  aria-label="Incident actions"
                                >
                                  <MoreHorizontal className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>

                              <DropdownMenuContent align="end" className="w-52">
                                <DropdownMenuItem
                                  onSelect={() => setInspectedIncidentId(incident.id)}
                                  className="flex items-center gap-2"
                                >
                                  <Eye className="h-4 w-4 text-muted-foreground" />
                                  Quick inspect
                                </DropdownMenuItem>
                                <DropdownMenuItem asChild>
                                  <Link
                                    href={`/incidents/${incident.id}`}
                                    onClick={e => e.stopPropagation()}
                                    className="flex items-center gap-2"
                                  >
                                    <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
                                    View full incident
                                  </Link>
                                </DropdownMenuItem>

                                <DropdownMenuSeparator />

                                {incident.status !== 'RESOLVED' && (
                                  <DropdownMenuItem
                                    onSelect={e => {
                                      e.preventDefault();
                                      setResolvingIncident({
                                        id: incident.id,
                                        title: incident.title,
                                        service: incident.service,
                                      });
                                    }}
                                    className="flex items-center gap-2"
                                  >
                                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                    Resolve
                                  </DropdownMenuItem>
                                )}

                                {incident.status !== 'ACKNOWLEDGED' &&
                                  incident.status !== 'RESOLVED' &&
                                  incident.status !== 'SUPPRESSED' && (
                                    <DropdownMenuItem
                                      onSelect={e => {
                                        e.preventDefault();
                                        handleStatusChange(incident.id, 'ACKNOWLEDGED');
                                      }}
                                      className="flex items-center gap-2"
                                    >
                                      <CheckCircle2 className="h-4 w-4 text-amber-600" />
                                      Acknowledge
                                    </DropdownMenuItem>
                                  )}

                                {incident.status === 'ACKNOWLEDGED' && (
                                  <DropdownMenuItem
                                    onSelect={e => {
                                      e.preventDefault();
                                      handleStatusChange(incident.id, 'OPEN');
                                    }}
                                    className="flex items-center gap-2"
                                  >
                                    <Circle className="h-4 w-4 text-slate-500" />
                                    Unacknowledge
                                  </DropdownMenuItem>
                                )}

                                {incident.status !== 'SNOOZED' &&
                                  incident.status !== 'RESOLVED' && (
                                    <DropdownMenuItem
                                      onSelect={e => {
                                        e.preventDefault();
                                        handleStatusChange(incident.id, 'SNOOZED');
                                      }}
                                      className="flex items-center gap-2"
                                    >
                                      <PauseCircle className="h-4 w-4 text-slate-600" />
                                      Snooze
                                    </DropdownMenuItem>
                                  )}

                                {incident.status === 'SNOOZED' && (
                                  <DropdownMenuItem
                                    onSelect={e => {
                                      e.preventDefault();
                                      handleStatusChange(incident.id, 'OPEN');
                                    }}
                                    className="flex items-center gap-2"
                                  >
                                    <CheckCircle2 className="h-4 w-4 text-slate-600" />
                                    Unsnooze
                                  </DropdownMenuItem>
                                )}

                                {incident.status !== 'SUPPRESSED' &&
                                  incident.status !== 'RESOLVED' && (
                                    <DropdownMenuItem
                                      onSelect={e => {
                                        e.preventDefault();
                                        handleStatusChange(incident.id, 'SUPPRESSED');
                                      }}
                                      className="flex items-center gap-2"
                                    >
                                      <ShieldOff className="h-4 w-4 text-rose-600" />
                                      Suppress
                                    </DropdownMenuItem>
                                  )}

                                {incident.status === 'SUPPRESSED' && (
                                  <DropdownMenuItem
                                    onSelect={e => {
                                      e.preventDefault();
                                      handleStatusChange(incident.id, 'OPEN');
                                    }}
                                    className="flex items-center gap-2"
                                  >
                                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                                    Unsuppress
                                  </DropdownMenuItem>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Pagination */}
      {pagination && (
        <Pagination
          currentPage={pagination.currentPage}
          totalPages={pagination.totalPages}
          totalItems={pagination.totalItems}
          itemsPerPage={pagination.itemsPerPage}
        />
      )}

      <ConfirmDialog
        isOpen={pendingBulkChange !== null}
        title="Apply to selected incidents?"
        message={`${pendingBulkChange?.summary ?? ''} for ${selectedCount} selected incident${selectedCount === 1 ? '' : 's'}.`}
        confirmText="Apply"
        cancelText="Cancel"
        variant="warning"
        onConfirm={() => {
          const change = pendingBulkChange;
          setPendingBulkChange(null);
          setBulkAction(null);
          if (change) void handleBulkAction(change.action, change.value);
        }}
        onCancel={() => {
          setPendingBulkChange(null);
          // Back to the action buttons so the same value can be picked again.
          setBulkAction(null);
        }}
      />

      {/* Quick Inspect Slide-Over Drawer */}
      <Sheet
        open={Boolean(inspectedIncident)}
        onOpenChange={open => !open && setInspectedIncidentId(null)}
      >
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          {inspectedIncident && (
            <>
              <SheetHeader className="border-b border-border px-6 py-5 pr-12 text-left">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge
                    status={inspectedIncident.status as IncidentStatus}
                    size="xs"
                    variant="solid"
                    live={inspectedIncident.status === 'OPEN'}
                  />
                  <SeverityBadge urgency={inspectedIncident.urgency} size="xs" />
                  <IncidentListSlaBadge incident={inspectedIncident} />
                  {inspectedIncident.majorDeclaredAt && (
                    <span className="inline-flex items-center rounded-sm bg-status-critical px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wide text-white">
                      Major
                    </span>
                  )}
                </div>
                <SheetTitle className="pt-1 text-base font-semibold leading-snug wrap-break-word">
                  {inspectedIncident.title}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {inspectedIncident.service.name} · #{inspectedIncident.id.slice(-5).toUpperCase()}{' '}
                  · <RelativeTime date={inspectedIncident.createdAt} />
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm">
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/30 p-3.5 text-xs">
                  <div>
                    <p className="text-muted-foreground">Priority</p>
                    <div className="mt-1">
                      {isManageable ? (
                        <Select
                          value={inspectedIncident.priority ?? 'NONE'}
                          onValueChange={val => handlePriorityChange(inspectedIncident.id, val)}
                          disabled={isPending}
                        >
                          <SelectTrigger
                            className="h-8 w-full bg-card text-xs"
                            aria-label={`Priority for ${inspectedIncident.title}`}
                          >
                            <SelectValue placeholder="Unset" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="NONE">Unset</SelectItem>
                            <SelectItem value="P1">P1 · Critical</SelectItem>
                            <SelectItem value="P2">P2 · High</SelectItem>
                            <SelectItem value="P3">P3 · Medium</SelectItem>
                            <SelectItem value="P4">P4 · Low</SelectItem>
                            <SelectItem value="P5">P5 · Info</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <SeverityBadge priority={inspectedIncident.priority} size="xs" />
                      )}
                    </div>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Service</p>
                    <div className="mt-1.5 min-w-0 font-medium text-foreground">
                      <Link
                        href={`/services/${inspectedIncident.service.id}`}
                        className="inline-flex min-w-0 max-w-full text-primary hover:underline"
                      >
                        <TruncatedText text={inspectedIncident.service.name} />
                      </Link>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Owner & Routing
                  </h3>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3.5">
                    <AssigneeSection
                      assignee={inspectedIncident.assignee}
                      incidentId={inspectedIncident.id}
                      canManage={isManageable}
                      users={users}
                      teams={teams}
                      team={inspectedIncident.team}
                      assigneeId={inspectedIncident.assigneeId}
                      teamId={inspectedIncident.teamId}
                    />
                    {inspectedIncident.escalationStatus && (
                      <EscalationStatusBadge
                        status={inspectedIncident.escalationStatus}
                        currentStep={inspectedIncident.currentEscalationStep}
                        nextEscalationAt={inspectedIncident.nextEscalationAt}
                        stepCount={inspectedIncident.service.policy?._count.steps}
                        size="sm"
                      />
                    )}
                  </div>
                </div>

                {isManageable && (
                  <form
                    onSubmit={async event => {
                      event.preventDefault();
                      const trimmed = inspectNote.trim();
                      if (!trimmed || postingInspectNote) return;
                      setPostingInspectNote(true);
                      try {
                        const { addNote } = await import('@/app/(app)/incidents/actions');
                        await addNote(inspectedIncident.id, trimmed);
                        setInspectNote('');
                        showToast('Note added to incident timeline', 'success');
                        router.refresh();
                      } catch (err) {
                        const { getUserFacingErrorMessage } =
                          await import('@/lib/user-facing-error');
                        showToast(getUserFacingErrorMessage(err) || 'Failed to add note', 'error');
                      } finally {
                        setPostingInspectNote(false);
                      }
                    }}
                    className="space-y-2"
                  >
                    <label
                      htmlFor="inspect-quick-note"
                      className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                      Quick Timeline Note
                    </label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="inspect-quick-note"
                        value={inspectNote}
                        onChange={e => setInspectNote(e.target.value)}
                        placeholder="Post an investigation note…"
                        disabled={postingInspectNote}
                        className="h-9 text-xs"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={postingInspectNote || inspectNote.trim().length === 0}
                        className="h-9 shrink-0 gap-1.5 px-3 text-xs"
                      >
                        {postingInspectNote ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <SendHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Post
                      </Button>
                    </div>
                  </form>
                )}

                {isManageable && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Quick Triage Actions
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {inspectedIncident.status === 'OPEN' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => handleStatusChange(inspectedIncident.id, 'ACKNOWLEDGED')}
                          className={cn(
                            'h-9 gap-1.5 transition-colors hover:brightness-95',
                            toneClasses('elevated').soft
                          )}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Acknowledge
                        </Button>
                      )}
                      {inspectedIncident.status === 'ACKNOWLEDGED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => handleStatusChange(inspectedIncident.id, 'OPEN')}
                          className="h-9 gap-1.5"
                        >
                          <Circle className="h-3.5 w-3.5" />
                          Unacknowledge
                        </Button>
                      )}
                      {inspectedIncident.status !== 'RESOLVED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() =>
                            setResolvingIncident({
                              id: inspectedIncident.id,
                              title: inspectedIncident.title,
                              service: inspectedIncident.service,
                            })
                          }
                          className="h-9 gap-1.5 border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Resolve
                        </Button>
                      )}
                      {inspectedIncident.status !== 'SNOOZED' &&
                        inspectedIncident.status !== 'RESOLVED' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isPending}
                            onClick={() => handleStatusChange(inspectedIncident.id, 'SNOOZED')}
                            className="h-9 gap-1.5"
                          >
                            <PauseCircle className="h-3.5 w-3.5" />
                            Snooze
                          </Button>
                        )}
                      {inspectedIncident.status === 'SNOOZED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => handleStatusChange(inspectedIncident.id, 'OPEN')}
                          className="h-9 gap-1.5"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Unsnooze
                        </Button>
                      )}
                      {inspectedIncident.status !== 'SUPPRESSED' &&
                        inspectedIncident.status !== 'RESOLVED' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isPending}
                            onClick={() => handleStatusChange(inspectedIncident.id, 'SUPPRESSED')}
                            className="h-9 gap-1.5 text-rose-600 dark:text-rose-400"
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                            Suppress
                          </Button>
                        )}
                      {inspectedIncident.status === 'SUPPRESSED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => handleStatusChange(inspectedIncident.id, 'OPEN')}
                          className="h-9 gap-1.5 text-emerald-600 dark:text-emerald-400"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Unsuppress
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end border-t border-border bg-muted/30 px-6 py-4">
                <Button asChild size="sm" className="gap-1.5">
                  <Link href={`/incidents/${inspectedIncident.id}`}>
                    View full incident
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Centralized Resolve Incident Modal */}
      <ResolveIncidentModal
        incident={resolvingIncident}
        open={!!resolvingIncident}
        onOpenChange={open => {
          if (!open) setResolvingIncident(null);
        }}
      />
    </div>
  );
}
