'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownWideNarrow,
  ArrowRight,
  Check,
  CheckCircle2,
  Download,
  Keyboard,
  Monitor,
  MoreHorizontal,
  Play,
  RefreshCw,
  UserPlus,
  X,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { cn } from '@/lib/utils';
import { isShortcutBlocked } from '@/lib/keyboard-shortcuts';
import { Badge } from '@/components/ui/shadcn/badge';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { toneClasses } from '@/components/patterns/status-tone';
import { notify } from '@/lib/toast';
import { reassignIncident, updateIncidentStatus } from '@/app/(app)/incidents/actions';
import { buildIncidentListHref } from '@/lib/incident-links';
import {
  LIVE_INCIDENT_VISIBLE_ROWS,
  LIVE_MAX_PINS,
  countActiveFacets,
  liveQueryKey,
  liveViewLabel,
  type LiveConnectionHealth,
  type LiveIncident,
  type LiveIncidentQuery,
  type LiveSort,
} from '@/lib/dashboard/live-incidents-shared';
import { useLiveDashboard, type LiveDensity } from './LiveDashboardProvider';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { LIVE_ROW_GRID, LIVE_ROW_GRID_TV, LiveIncidentRow } from './LiveIncidentRow';
import {
  LiveActiveFilters,
  LiveQuickViews,
  LiveToolbar,
  type LiveDirectoryOption,
} from './LiveFilterBar';
import { enterFullscreen, isFullscreenSupported } from '@/lib/fullscreen';

function healthCopy(health: LiveConnectionHealth): { label: string; dot: string; text: string } {
  switch (health) {
    case 'live':
      return {
        label: 'Live',
        dot: toneClasses('ok').solid,
        text: toneClasses('ok').text,
      };
    case 'stale':
      return {
        label: 'Stale',
        dot: toneClasses('elevated').solid,
        text: toneClasses('elevated').text,
      };
    case 'offline':
      return {
        label: 'Offline',
        dot: toneClasses('critical').solid,
        text: toneClasses('critical').text,
      };
    case 'revoked':
      return {
        label: 'Session expired',
        dot: toneClasses('critical').solid,
        text: toneClasses('critical').text,
      };
    case 'connecting':
    default:
      return { label: 'Connecting', dot: 'bg-ink-400', text: 'text-muted-foreground' };
  }
}

/** Loading shape of the feed: status rail, two-line title block, badges and SLA. */
function LiveRowsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-live="polite" data-testid="live-incidents-loading">
      <span className="sr-only">Loading live incidents…</span>
      <ul aria-hidden="true" className="divide-y divide-border">
        {Array.from({ length: 6 }, (_, row) => (
          <li key={row} className="flex items-center gap-3 py-3 pl-1 pr-4">
            <Skeleton className="h-9 w-1 shrink-0 rounded-full" />
            <Skeleton className="h-5 w-16 shrink-0 rounded-full" />
            <span className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className={cn('h-3.5', row % 2 ? 'w-1/2' : 'w-2/3')} />
              <Skeleton className="h-3 w-1/3" />
            </span>
            <Skeleton className="hidden h-5 w-20 shrink-0 rounded-full sm:block" />
            <Skeleton className="hidden h-4 w-24 shrink-0 md:block" />
          </li>
        ))}
      </ul>
    </div>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ['j / k', 'Next / previous incident'],
  ['Enter', 'Open the focused incident'],
  ['o / Space', 'Inspect focused incident'],
  ['a', 'Acknowledge focused incident'],
  ['m', 'Assign focused incident to me'],
  ['/', 'Search live incidents'],
  ['p', 'Pause / resume live updates'],
  ['Esc', 'Close details inspector'],
];

export function viewAllHref(query: LiveIncidentQuery, currentUserId: string): string {
  const scopeParams =
    query.scope === 'mine'
      ? { assignee: currentUserId }
      : query.scope === 'teams'
        ? { teamId: query.teamId ?? 'mine' }
        : {};

  const base = {
    ...scopeParams,
    ...(query.serviceId ? { serviceId: query.serviceId } : {}),
    ...(query.teamId ? { teamId: query.teamId } : {}),
    ...(query.urgency !== 'all' ? { urgency: query.urgency } : {}),
    ...(query.search ? { search: query.search } : {}),
  };
  const status =
    query.status !== 'all' ? { status: query.status } : { filter: 'all_open' as const };
  switch (query.view) {
    case 'critical':
      return buildIncidentListHref({ ...base, filter: 'critical_focus' });
    case 'mine':
      return buildIncidentListHref({ ...base, ...status, assignee: currentUserId });
    case 'my_teams':
      return buildIncidentListHref({ ...base, ...status, teamId: query.teamId ?? 'mine' });
    case 'unassigned':
      return buildIncidentListHref({ ...base, ...status, assignee: 'unassigned' });
    default:
      return buildIncidentListHref({
        ...base,
        ...status,
        ...(query.assignment === 'unassigned' ? { assignee: 'unassigned' } : {}),
      });
  }
}

export function formatSyncAge(syncedAt: number | null, now: number): string {
  if (syncedAt === null) return 'Not synced yet';
  const seconds = Math.max(0, Math.round((now - syncedAt) / 1000));
  if (seconds < 10) return 'Updated just now';
  if (seconds < 60) return `Updated ${seconds}s ago`;
  return `Updated ${Math.floor(seconds / 60)}m ago`;
}

function csvCell(value: string) {
  // Same formula-injection guard as sanitizeCsvCell in csv.ts, including leading TAB/CR and |, %.
  const formula = /^[=+\-@\t\r|%]/;
  const safe = formula.test(value) || formula.test(value.trim()) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export default function LiveIncidentsPanel({
  services,
  teams,
  canAcknowledge,
  canAssignSelf,
  canExport,
  currentUserName,
  variant = 'default',
}: {
  services: LiveDirectoryOption[];
  teams: LiveDirectoryOption[];
  canAcknowledge: boolean;
  canAssignSelf: boolean;
  canExport: boolean;
  currentUserName: string;
  variant?: 'default' | 'wallboard';
}) {
  const live = useLiveDashboard();
  const { canAcknowledgeIncident } = live;
  const {
    query,
    incidents,
    total,
    snapshot,
    loading,
    syncError,
    syncedAt,
    health,
    paused,
    togglePaused,
    pendingCount,
    highlighted,
    now,
    applyOptimistic,
    refresh,
    currentUserId,
    criticalAlerts,
    setCriticalAlerts,
    setQuery,
    pins,
    togglePin,
    density,
    setDensity,
    selectedIncidentId,
    selectIncident,
    olderIncidents,
    canLoadOlder,
    loadingOlder,
    olderError,
    loadOlder,
    catchingUp,
    bulkAcknowledge,
    bulkAssignToMe,
    bulkResolve,
  } = live;
  const wallboard = variant === 'wallboard';
  // Desktop cockpit: the panel is viewport-sized and scrolls internally, so render every loaded
  // row. Phones keep a short list with "Show more" to avoid a very long page.
  const fill = useMediaQuery('(min-width: 1280px)') || wallboard;
  const [expanded, setExpanded] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState<Record<string, 'ack' | 'assign' | 'resolve' | 'note'>>({});
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const listRef = useRef<HTMLUListElement | null>(null);

  const visible = useMemo(
    () =>
      fill || expanded
        ? [...incidents, ...olderIncidents]
        : incidents.slice(0, LIVE_INCIDENT_VISIBLE_ROWS),
    [expanded, fill, incidents, olderIncidents]
  );
  const hiddenLoaded = fill || expanded ? 0 : incidents.length - visible.length;
  const facetCount = countActiveFacets(query);
  const health_ = healthCopy(health);
  const isQueryLoading = loading && snapshot !== null;

  // Reset keyboard focus and selection whenever the query changes.
  const [focusQueryKey, setFocusQueryKey] = useState(() => liveQueryKey(query));
  if (focusQueryKey !== liveQueryKey(query)) {
    setFocusQueryKey(liveQueryKey(query));
    setFocusedIndex(null);
    if (selectedIds.size > 0) setSelectedIds(new Set());
  }

  const toggleChecked = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectedIncidents = useMemo(
    () => visible.filter(item => selectedIds.has(item.id)),
    [selectedIds, visible]
  );

  const runBulk = useCallback(
    async (action: 'ack' | 'assign' | 'resolve') => {
      if (bulkBusy || selectedIncidents.length === 0) return;
      setBulkBusy(true);
      try {
        if (action === 'ack') {
          const ackable = selectedIncidents.filter(
            item => item.status === 'OPEN' && canAcknowledgeIncident(item)
          );
          if (ackable.length > 0) await bulkAcknowledge?.(ackable);
        } else if (action === 'assign') {
          const assignable = selectedIncidents.filter(
            item => canAssignSelf && item.assignee?.id !== currentUserId
          );
          if (assignable.length > 0) await bulkAssignToMe?.(assignable);
        } else if (action === 'resolve') {
          const resolvable = selectedIncidents.filter(
            item => String(item.status) !== 'RESOLVED' && canAcknowledgeIncident(item)
          );
          if (resolvable.length > 0) await bulkResolve?.(resolvable);
        }
        setSelectedIds(new Set());
      } finally {
        setBulkBusy(false);
      }
    },
    [
      bulkAcknowledge,
      bulkAssignToMe,
      bulkBusy,
      bulkResolve,
      canAcknowledgeIncident,
      canAssignSelf,
      currentUserId,
      selectedIncidents,
    ]
  );

  const acknowledge = useCallback(
    async (incident: LiveIncident) => {
      if (busy[incident.id]) return;
      setBusy(current => ({ ...current, [incident.id]: 'ack' }));
      const rollback = applyOptimistic(incident.id, { status: 'ACKNOWLEDGED' });
      try {
        await updateIncidentStatus(incident.id, 'ACKNOWLEDGED', 'OPEN');
        notify.success(`Acknowledged “${incident.title}”`);
        refresh();
      } catch (error) {
        rollback();
        const { getUserFacingErrorMessage } = await import('@/lib/user-facing-error');
        notify.error(getUserFacingErrorMessage(error) || 'Could not acknowledge incident');
      } finally {
        setBusy(current => {
          const next = { ...current };
          delete next[incident.id];
          return next;
        });
      }
    },
    [applyOptimistic, busy, refresh]
  );

  const assignSelf = useCallback(
    async (incident: LiveIncident) => {
      if (busy[incident.id]) return;
      setBusy(current => ({ ...current, [incident.id]: 'assign' }));
      const rollback = applyOptimistic(incident.id, {
        assignee: { id: currentUserId, name: currentUserName },
      });
      try {
        await reassignIncident(incident.id, currentUserId);
        notify.success(`Assigned “${incident.title}” to you`);
        refresh();
      } catch (error) {
        rollback();
        const { getUserFacingErrorMessage } = await import('@/lib/user-facing-error');
        notify.error(getUserFacingErrorMessage(error) || 'Could not assign incident');
      } finally {
        setBusy(current => {
          const next = { ...current };
          delete next[incident.id];
          return next;
        });
      }
    },
    [applyOptimistic, busy, currentUserId, currentUserName, refresh]
  );

  const focusRow = useCallback((index: number) => {
    setFocusedIndex(index);
    listRef.current
      ?.querySelector<HTMLAnchorElement>(`[data-live-row-link="${index}"]`)
      ?.focus({ preventScroll: false });
  }, []);

  // Panel-scoped shortcuts. Ignores typing targets and the global "g <key>" navigation chord.
  const gPressedAt = useRef(0);
  useEffect(() => {
    if (wallboard) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isShortcutBlocked(event)) return;
      const key = event.key;
      if (key.toLowerCase() === 'g') {
        gPressedAt.current = Date.now();
        return;
      }
      if (Date.now() - gPressedAt.current < 1_500) {
        gPressedAt.current = 0;
        return;
      }
      const focused =
        focusedIndex !== null ? visible.slice(focusedIndex, focusedIndex + 1)[0] : undefined;
      switch (key) {
        case 'j':
          event.preventDefault();
          if (visible.length)
            focusRow(focusedIndex === null ? 0 : Math.min(focusedIndex + 1, visible.length - 1));
          return;
        case 'k':
          event.preventDefault();
          if (visible.length) focusRow(focusedIndex === null ? 0 : Math.max(focusedIndex - 1, 0));
          return;
        case 'a':
          if (focused && canAcknowledgeIncident(focused) && focused.status === 'OPEN') {
            event.preventDefault();
            void acknowledge(focused);
          }
          return;
        case 'm':
          if (focused && canAssignSelf && focused.assignee?.id !== currentUserId) {
            event.preventDefault();
            void assignSelf(focused);
          }
          return;
        case '/':
          event.preventDefault();
          document.getElementById('live-incident-search')?.focus();
          return;
        case 'p':
          event.preventDefault();
          togglePaused();
          return;
        case 'o':
        case ' ':
          if (
            event.key === ' ' &&
            (event.target as HTMLElement | null)?.closest(
              'button, a, [role="button"], [role="menuitem"], summary'
            )
          ) {
            return;
          }
          if (focused && !wallboard) {
            event.preventDefault();
            selectIncident(selectedIncidentId === focused.id ? null : focused.id);
          }
          return;
        case 'Escape':
          if (selectedIncidentId) {
            event.preventDefault();
            selectIncident(null);
          }
          return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    acknowledge,
    assignSelf,
    canAcknowledge,
    canAcknowledgeIncident,
    canAssignSelf,
    currentUserId,
    focusRow,
    focusedIndex,
    selectIncident,
    selectedIncidentId,
    togglePaused,
    visible,
    wallboard,
  ]);

  const exportCsv = () => {
    const header = [
      'ID',
      'Priority',
      'Urgency',
      'Title',
      'Service',
      'Team',
      'Status',
      'Assignee',
      'SLA',
      'Created',
    ];
    // Every loaded row, including those fetched with "load older".
    const rows = [...incidents, ...olderIncidents].map(incident => [
      incident.id,
      incident.priority ?? '',
      incident.urgency,
      incident.title,
      incident.service.name,
      incident.team?.name ?? '',
      incident.status,
      incident.assignee?.name ?? 'Unassigned',
      incident.sla.warning,
      incident.createdAt,
    ]);
    const csv = [header, ...rows].map(row => row.map(csvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `opsknight-live-incidents-${new Date().toISOString().slice(0, 19)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const statusLine = (
    <p
      className="flex min-w-0 items-center gap-x-2 truncate text-2xs text-muted-foreground"
      aria-live="polite"
      data-testid="live-incidents-status"
    >
      <span className={cn('inline-flex items-center gap-1.5 font-semibold', health_.text)}>
        <span
          aria-hidden
          className={cn(
            'h-1.5 w-1.5 rounded-full',
            health_.dot,
            health === 'live' && !paused && 'motion-safe:animate-pulse'
          )}
        />
        {paused ? 'Paused' : health_.label}
      </span>
      <span data-testid="live-incidents-synced">{formatSyncAge(syncedAt, now)}</span>
      {catchingUp && !syncError && <span data-testid="live-catching-up">Catching up…</span>}
      {syncError && <span className={toneClasses('elevated').text}>Sync failed — retrying</span>}
      {health === 'offline' && <span>Showing last known state</span>}
      {snapshot?.truncated && (
        <span
          data-testid="live-window-note"
          title="Headline counters are read from the database. Filtered totals, facet counts and SLA signals are derived from the newest incidents plus older critical, unowned, escalating and SLA-imminent ones, so they can be incomplete."
        >
          Working window of {snapshot.workingSet.toLocaleString()} · counters{' '}
          {snapshot.accuracy?.counters ?? 'window'} · filtered{' '}
          {snapshot.accuracy?.filtered ?? 'window'} · SLA {snapshot.accuracy?.sla ?? 'window'}
        </span>
      )}
      {snapshot && snapshot.accuracy?.trend === 'capped' && (
        <span data-testid="live-trend-capped" title="The 24h trend read hit its row cap.">
          Trend capped
        </span>
      )}
    </p>
  );

  return (
    <section
      aria-labelledby="live-incidents-heading"
      data-testid="live-incidents-panel"
      data-connection={health}
      data-paused={paused ? 'true' : 'false'}
      data-loading={loading ? 'true' : 'false'}
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xs @container"
    >
      <header
        className={
          wallboard ? 'sr-only' : 'shrink-0 space-y-1.5 border-b border-border px-3 py-2 sm:px-4'
        }
      >
        {wallboard ? (
          <h2 id="live-incidents-heading" className="sr-only">
            Live Incidents
          </h2>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex min-w-0 shrink-0 items-center gap-2">
              <span
                aria-hidden
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full',
                  health === 'live' && !paused ? 'bg-status-ok' : 'bg-ink-400'
                )}
              />
              <h2 id="live-incidents-heading" className="dash-heading whitespace-nowrap">
                Live Incidents
              </h2>
              <Badge
                variant="outline"
                size="xs"
                data-testid="live-incidents-total"
                className="tabular-nums"
              >
                {query.view === 'active' && facetCount === 0
                  ? `${total.toLocaleString()} active`
                  : `${total.toLocaleString()} of ${(snapshot?.summary.active ?? total).toLocaleString()}`}
              </Badge>
            </div>
            <div className="ml-auto flex min-w-0 flex-1 basis-full flex-wrap items-center justify-start gap-1.5 sm:min-w-[520px] sm:justify-end sm:basis-[540px] sm:flex-nowrap">
              <LiveToolbar services={services} teams={teams} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    data-testid="live-sort"
                    className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-2.5 text-xs font-medium outline-hidden transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ArrowDownWideNarrow className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    {query.sort === 'attention' ? 'Needs attention' : 'Newest'}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Sort</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={query.sort}
                    onValueChange={value => setQuery({ sort: value as LiveSort })}
                  >
                    <DropdownMenuRadioItem value="newest" data-testid="live-sort-newest">
                      Newest first
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="attention" data-testid="live-sort-attention">
                      Needs attention first
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <button
                type="button"
                onClick={togglePaused}
                aria-pressed={paused}
                data-testid="live-pause-toggle"
                title="Pause / resume live updates (p)"
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring',
                  paused
                    ? toneClasses('elevated').soft
                    : 'border-border bg-card text-foreground hover:bg-muted'
                )}
              >
                {paused ? (
                  <Play className="h-3 w-3 shrink-0" aria-hidden />
                ) : (
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 rounded-full bg-status-ok motion-safe:animate-pulse"
                  />
                )}
                {paused ? 'Paused' : 'Live'}
                {paused && pendingCount > 0 && (
                  <span
                    data-testid="live-pending-count"
                    className={cn(
                      'rounded-full px-1.5 text-2xs font-semibold tabular-nums',
                      toneClasses('elevated').filled
                    )}
                  >
                    {pendingCount} pending
                  </span>
                )}
                <span className="sr-only">live updates</span>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    data-testid="live-more-actions"
                    aria-label="More live incident actions"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-card p-0 text-muted-foreground outline-hidden transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <MoreHorizontal className="h-4 w-4 shrink-0" aria-hidden />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Row density</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={density}
                    onValueChange={value => setDensity(value as LiveDensity)}
                  >
                    <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="compact" data-testid="live-density-compact">
                      Compact
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={refresh} data-testid="live-refresh">
                    <RefreshCw aria-hidden />
                    Refresh now
                  </DropdownMenuItem>
                  <DropdownMenuCheckboxItem
                    checked={criticalAlerts}
                    onCheckedChange={checked => setCriticalAlerts(checked === true)}
                    data-testid="live-alerts-toggle"
                  >
                    Alert me about new critical incidents
                  </DropdownMenuCheckboxItem>
                  {canExport && (
                    <DropdownMenuItem
                      onSelect={exportCsv}
                      disabled={incidents.length === 0}
                      data-testid="live-export"
                    >
                      <Download aria-hidden />
                      Export loaded incidents (CSV)
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem asChild>
                    <Link
                      href="/wallboard"
                      onClick={() => {
                        if (isFullscreenSupported()) {
                          void enterFullscreen(document.documentElement).catch(() => {});
                        }
                      }}
                    >
                      <Monitor aria-hidden />
                      Open Operations Console (TV mode)
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="flex items-center gap-1.5">
                    <Keyboard className="h-3 w-3" aria-hidden />
                    Shortcuts
                  </DropdownMenuLabel>
                  {SHORTCUTS.map(([keys, description]) => (
                    <div
                      key={keys}
                      className="flex items-center justify-between gap-3 px-2 py-1 text-xs text-muted-foreground"
                    >
                      <span>{description}</span>
                      <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-2xs">
                        {keys}
                      </kbd>
                    </div>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        )}
        {!wallboard && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <LiveQuickViews />
          </div>
        )}
        {!wallboard && <LiveActiveFilters services={services} teams={teams} />}
      </header>

      {!wallboard && selectedIncidents.length > 0 && (
        <div
          data-testid="live-bulk-bar"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-primary/20 bg-primary/5 px-3 py-1.5 sm:px-4"
        >
          <span className="text-xs font-semibold tabular-nums text-foreground">
            {selectedIncidents.length} selected
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {canAcknowledge && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void runBulk('ack')}
                data-testid="live-bulk-ack"
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors hover:brightness-95 disabled:opacity-50',
                  toneClasses('elevated').soft
                )}
              >
                <Check className="h-3 w-3" aria-hidden />
                Acknowledge
              </button>
            )}
            {canAssignSelf && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void runBulk('assign')}
                data-testid="live-bulk-assign"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
              >
                <UserPlus className="h-3 w-3" aria-hidden />
                Assign to me
              </button>
            )}
            {canAcknowledge && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void runBulk('resolve')}
                data-testid="live-bulk-resolve"
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium hover:brightness-95 disabled:opacity-50',
                  toneClasses('ok').soft
                )}
              >
                <CheckCircle2 className="h-3 w-3" aria-hidden />
                Resolve
              </button>
            )}
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => setSelectedIds(new Set())}
              data-testid="live-bulk-clear"
              className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {!wallboard && snapshot && snapshot.pinned.length > 0 && (
        <div
          className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-border bg-muted/30 px-4 py-1.5 scrollbar-none"
          data-testid="live-pinned"
        >
          <span className="shrink-0 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            Pinned {snapshot.pinned.length}/{LIVE_MAX_PINS}
          </span>
          {snapshot.pinned.map(item => (
            <span
              key={item.id}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-card py-0.5 pl-2 pr-1 text-xs font-medium"
            >
              <Link
                href={`/incidents/${item.id}`}
                className="max-w-[16rem] truncate hover:text-primary"
              >
                <span
                  className={cn(
                    'mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle',
                    toneClasses(item.status === 'OPEN' ? 'critical' : 'elevated').solid
                  )}
                  aria-hidden
                />
                {item.title}
              </Link>
              <button
                type="button"
                onClick={() => togglePin(item.id)}
                aria-label={`Unpin ${item.title}`}
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      )}

      <div
        aria-hidden
        className={cn(
          // Rows start after a 3px status rail plus 14px padding; mirror it so columns line up.
          'hidden shrink-0 border-b border-border bg-muted/40 py-1.5 pl-[17px] pr-3 font-semibold uppercase tracking-wider text-muted-foreground',
          wallboard
            ? 'gap-x-3 text-[0.7em] md:grid md:gap-x-4'
            : 'gap-x-3 text-2xs [@container(min-width:40rem)]:grid',
          wallboard ? LIVE_ROW_GRID_TV : LIVE_ROW_GRID
        )}
      >
        <span>Prio / Urg</span>
        <span>Incident</span>
        {wallboard ? (
          <span>Status</span>
        ) : (
          <span>
            <span className="[@container(min-width:50rem)]:hidden">Status · SLA</span>
            <span className="hidden [@container(min-width:50rem)]:inline">Status</span>
          </span>
        )}
        <span className={wallboard ? undefined : 'hidden [@container(min-width:50rem)]:block'}>
          SLA
        </span>
        <span>Assignee</span>
        {!wallboard && <span className="text-right">Actions</span>}
      </div>

      <div
        className={cn(
          'relative min-h-0 flex-1 overflow-y-auto overscroll-contain transition-opacity',
          isQueryLoading && 'opacity-60'
        )}
        aria-busy={isQueryLoading}
        data-testid="live-incidents-scroll"
      >
        {snapshot === null && loading ? (
          <LiveRowsSkeleton />
        ) : snapshot === null ? (
          <div className="py-10 text-center text-xs text-muted-foreground" role="alert">
            Live incidents are unavailable. Retrying automatically.
          </div>
        ) : incidents.length === 0 ? (
          <div
            className="flex h-full min-h-48 flex-col items-center justify-center py-10 text-center"
            data-testid="live-incidents-empty"
          >
            <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-muted">
              <CheckCircle2 className="h-5 w-5 text-status-ok" aria-hidden />
            </span>
            <p className="text-sm font-semibold text-foreground">
              {query.view === 'active' && facetCount === 0
                ? 'No active incidents'
                : 'Nothing matches'}
            </p>
            <p className="mt-0.5 max-w-xs text-xs text-muted-foreground">
              {query.view === 'active' && facetCount === 0
                ? 'All clear. New incidents will appear here automatically.'
                : `No active incidents match “${liveViewLabel(query.view)}”${facetCount ? ' with these filters' : ''}.`}
            </p>
            {query.view === 'active' && facetCount === 0 ? (
              <Link
                href="/incidents?filter=resolved"
                className="mt-3 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground outline-hidden transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                Review resolved incidents
              </Link>
            ) : (
              <button
                type="button"
                data-testid="live-empty-clear"
                onClick={() =>
                  setQuery({
                    view: 'active',
                    serviceId: null,
                    teamId: null,
                    status: 'all',
                    urgency: 'all',
                    assignment: 'all',
                    search: '',
                  })
                }
                className="mt-3 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground outline-hidden transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <ul
            ref={listRef}
            className="divide-y divide-border/70"
            aria-label={`${liveViewLabel(query.view)} incidents, newest first`}
            data-testid="live-incidents-list"
          >
            {visible.map((incident, index) => (
              <LiveIncidentRow
                key={incident.id}
                incident={incident}
                index={index}
                now={now}
                highlighted={highlighted.has(incident.id)}
                focused={focusedIndex === index}
                isSelected={selectedIncidentId === incident.id}
                checked={selectedIds.has(incident.id)}
                onToggleChecked={toggleChecked}
                canAcknowledge={canAcknowledge && !wallboard && canAcknowledgeIncident(incident)}
                canAssignSelf={canAssignSelf && !wallboard}
                isMine={incident.assignee?.id === currentUserId}
                busy={busy[incident.id] ?? null}
                onAcknowledge={acknowledge}
                onAssignSelf={assignSelf}
                onFocusRow={setFocusedIndex}
                onSelectRow={item =>
                  selectIncident(selectedIncidentId === item.id ? null : item.id)
                }
                tv={wallboard}
                density={density}
                pinned={pins.includes(incident.id)}
                onTogglePin={togglePin}
              />
            ))}
          </ul>
        )}
      </div>

      {!wallboard && (
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border bg-muted/30 px-3 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
              Showing {visible.length} of {total.toLocaleString()}
            </span>
            <span className="hidden sm:block">{statusLine}</span>
          </div>
          <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
            {/* Reveal what is already loaded before offering to fetch more. */}
            {canLoadOlder && hiddenLoaded === 0 && (
              <button
                type="button"
                onClick={loadOlder}
                disabled={loadingOlder}
                data-testid="live-load-older"
                className="rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-muted disabled:opacity-60 outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {loadingOlder
                  ? 'Loading…'
                  : olderError
                    ? 'Retry loading older'
                    : 'Load older incidents'}
              </button>
            )}
            {!fill && (hiddenLoaded > 0 || expanded) && (
              <button
                type="button"
                onClick={() => setExpanded(value => !value)}
                data-testid="live-show-more"
                className="rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-muted outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {expanded ? 'Show less' : `Show ${hiddenLoaded} more`}
              </button>
            )}
            <Link
              href={viewAllHref(query, currentUserId)}
              data-testid="live-view-all"
              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-muted outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              View all incidents
              <ArrowRight className="h-3 w-3 shrink-0" aria-hidden />
            </Link>
          </div>
        </footer>
      )}
    </section>
  );
}
