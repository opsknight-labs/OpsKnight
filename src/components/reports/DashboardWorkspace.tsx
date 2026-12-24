'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  CalendarClock,
  Copy,
  Download,
  Expand,
  LayoutDashboard,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  RotateCw,
  Share2,
  Star,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  createDashboardAction,
  dashboardSummaryAction,
  deleteDashboardAction,
  dismissMigrationNoticeAction,
  duplicateDashboardAction,
  refreshDashboardAction,
  saveDashboardAction,
  setDefaultDashboardAction,
} from '@/app/(app)/reports/dashboards/actions';
import OnDemandExplain from '@/components/intelligence/OnDemandExplain';
import AnalyticsFilters from '@/components/analytics/AnalyticsFilters';
import { EmptyState, PageHeader } from '@/components/patterns';
import { pageHeaderActionClass, pageHeaderBadgeClass } from '@/components/patterns/PageHeader';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Input } from '@/components/ui/shadcn/input';
import { getCatalogEntry, type ReportAccess } from '@/lib/reports/catalog';
import { firstFreeSpot, type DashboardWidgetView } from '@/lib/reports/dashboard-model';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';
import DashboardCanvas from './DashboardCanvas';
import ShareDialog, { type ShareState } from './ShareDialog';
import ScheduleDialog, { type ScheduleSummary } from './ScheduleDialog';
import { useWidgetData, type WidgetState } from './useWidgetData';
import WidgetDrawer from './WidgetDrawer';
import { useConfirm } from './useConfirm';
import { downloadDashboardCsv } from './export-csv';

type Option = { id: string; name: string };

export type WorkspaceDashboard = {
  id: string | null;
  templateId: string | null;
  name: string;
  description: string | null;
  visibility: 'PRIVATE' | 'TEAM' | 'PUBLIC';
  teamId: string | null;
  isDefault: boolean;
  revision: number;
  ownerName: string | null;
  canEdit: boolean;
  refreshSeconds: number;
  showMigrationNotice: boolean;
  widgets: DashboardWidgetView[];
  /** The filters saved with the dashboard (canonical query string). */
  savedFilters: string;
};

const REFRESH_OPTIONS = [
  { value: 0, label: 'Off' },
  { value: 60, label: 'Every minute' },
  { value: 300, label: 'Every 5 minutes' },
  { value: 900, label: 'Every 15 minutes' },
];

const actionClass = cn(
  'inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors disabled:opacity-50',
  pageHeaderActionClass
);

let localId = 0;
const newId = () => `new-${Date.now().toString(36)}-${(localId += 1)}`;

function draftKey(dashboard: WorkspaceDashboard) {
  return dashboard.id ? `opsknight:dashboard-draft:${dashboard.id}` : null;
}

/** The current URL without ?edit=1, so a reload or a shared link opens the dashboard to view. */
function urlWithoutEdit(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('edit');
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Leaving edit mode without a server round trip (cancel). */
function dropEditFromUrl() {
  if (!new URL(window.location.href).searchParams.has('edit')) return;
  window.history.replaceState(window.history.state, '', urlWithoutEdit());
}

export default function DashboardWorkspace({
  dashboard,
  filters,
  filterOptions,
  access,
  canManage,
  myTeams,
  dashboards,
  startEditing = false,
  share,
  schedules,
  canSchedule,
  aiSummary = false,
}: {
  dashboard: WorkspaceDashboard;
  /** Effective filters for this view (URL, else the saved ones). */
  filters: string;
  filterOptions: {
    teams: Option[];
    services: Option[];
    users: Option[];
    priorities: string[];
    businessServices: Option[];
  };
  access: ReportAccess[];
  canManage: boolean;
  myTeams: Option[];
  /** Other dashboards the viewer can open, for the switcher and the TV playlist. */
  dashboards: Option[];
  startEditing?: boolean;
  share: ShareState;
  schedules: ScheduleSummary[];
  canSchedule: boolean;
  /** The AI helpers are on: offer "Summarise this dashboard". */
  aiSummary?: boolean;
}) {
  const router = useRouter();
  const isTemplate = dashboard.id === null;
  const [widgets, setWidgets] = useState(dashboard.widgets);
  const [saved, setSaved] = useState(dashboard.widgets);
  const [name, setName] = useState(dashboard.name);
  const [revision, setRevision] = useState(dashboard.revision);
  const [editing, setEditing] = useState(startEditing && dashboard.canEdit);
  const [history, setHistory] = useState<DashboardWidgetView[][]>([]);
  const [drawer, setDrawer] = useState<{ open: boolean; widgetId: string | null }>({
    open: false,
    widgetId: null,
  });
  const [refreshSeconds, setRefreshSeconds] = useState(dashboard.refreshSeconds);
  const [shareOpen, setShareOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [notice, setNotice] = useState(dashboard.showMigrationNotice);
  const [restorable, setRestorable] = useState<{
    widgets: DashboardWidgetView[];
    at: string;
  } | null>(null);
  const [saving, startSaving] = useTransition();
  const [busy, startBusy] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  const [confirm, confirmDialog] = useConfirm();

  // A different dashboard (or a server refresh after save) resets the local state.
  const [loadedKey, setLoadedKey] = useState(
    `${dashboard.id ?? dashboard.templateId}:${dashboard.revision}`
  );
  const key = `${dashboard.id ?? dashboard.templateId}:${dashboard.revision}`;
  if (key !== loadedKey && !editing) {
    setLoadedKey(key);
    setWidgets(dashboard.widgets);
    setSaved(dashboard.widgets);
    setName(dashboard.name);
    setRevision(dashboard.revision);
  }

  // Filters and auto-refresh are saved with the dashboard, so changing them is a change too.
  const dirty =
    editing &&
    (name !== dashboard.name ||
      JSON.stringify(widgets) !== JSON.stringify(saved) ||
      filters !== dashboard.savedFilters ||
      refreshSeconds !== dashboard.refreshSeconds);

  const requests = useMemo(
    () =>
      widgets.map(widget => ({
        id: widget.id,
        metricKey: widget.metricKey,
        config: widget.config,
      })),
    [widgets]
  );
  const { states, refresh } = useWidgetData(filters, requests);

  const refreshAll = useCallback(async () => {
    await refreshDashboardAction(
      filters,
      widgets.flatMap(widget => (widget.config.filters ? [widget.config.filters] : []))
    ).catch(() => undefined);
    await refresh();
  }, [filters, refresh, widgets]);

  // Auto-refresh (not while editing: numbers jumping under the cursor is distracting).
  useEffect(() => {
    if (!refreshSeconds || editing) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, refreshSeconds * 1000);
    return () => clearInterval(timer);
  }, [refreshSeconds, editing, refresh]);

  // Unsaved changes: warn on reload/close and on in-app link clicks.
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const click = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement | null)?.closest?.('a[href]');
      if (!anchor || anchor.getAttribute('target') === '_blank') return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#')) return;
      // Hold the navigation until the person decides.
      event.preventDefault();
      event.stopPropagation();
      void confirm({
        title: 'Leave without saving?',
        message: 'You have unsaved changes to this dashboard.',
        confirmText: 'Leave',
        cancelText: 'Keep editing',
        variant: 'warning',
      }).then(leave => {
        if (leave) router.push(href);
      });
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', click, true);
    };
  }, [dirty, confirm, router]);

  // Autosave the draft locally so a crash or closed tab doesn't lose the layout.
  useEffect(() => {
    const storageKey = draftKey(dashboard);
    if (!storageKey) return;
    try {
      if (dirty) {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ revision, widgets, at: new Date().toISOString() })
        );
      } else if (!editing) {
        localStorage.removeItem(storageKey);
      }
    } catch {
      // Storage unavailable (private mode): drafts just aren't kept.
    }
  }, [dirty, editing, widgets, revision, dashboard]);

  const startEdit = () => {
    setEditing(true);
    const storageKey = draftKey(dashboard);
    if (!storageKey) return;
    try {
      const raw = localStorage.getItem(storageKey);
      const draft = raw
        ? (JSON.parse(raw) as { revision: number; widgets: DashboardWidgetView[]; at: string })
        : null;
      if (draft && draft.revision === revision && Array.isArray(draft.widgets)) {
        setRestorable({ widgets: draft.widgets, at: draft.at });
      }
    } catch {
      // Ignore a corrupt or unavailable draft.
    }
  };

  const change = (next: DashboardWidgetView[]) => {
    setHistory(current => [...current.slice(-30), widgets]);
    setWidgets(next);
  };

  const undo = () => {
    setHistory(current => {
      const previous = current.at(-1);
      if (previous) setWidgets(previous);
      return current.slice(0, -1);
    });
  };

  const cancelEdit = async () => {
    if (
      dirty &&
      !(await confirm({
        title: 'Discard your changes?',
        message: 'Your unsaved changes to this dashboard will be lost.',
        confirmText: 'Discard',
        cancelText: 'Keep editing',
        variant: 'warning',
      }))
    )
      return;
    setWidgets(saved);
    setName(dashboard.name);
    setHistory([]);
    setRestorable(null);
    setEditing(false);
    dropEditFromUrl();
    try {
      const storageKey = draftKey(dashboard);
      if (storageKey) localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  };

  const save = (force = false) =>
    startSaving(async () => {
      if (!dashboard.id) return;
      const fields = {
        name: name.trim() || 'Untitled dashboard',
        filters,
        refreshSeconds,
        widgets: widgets.map(({ metricKey, title, position, config }) => ({
          metricKey,
          title,
          position,
          config,
        })),
      };
      const result = await saveDashboardAction(dashboard.id, fields, force ? null : revision);
      if (!result.ok) {
        if (result.conflict) {
          const overwrite = await confirm({
            title: 'Someone else saved this dashboard',
            message: `${result.error} Overwrite their changes with yours, or keep editing and reload later.`,
            confirmText: 'Overwrite',
            cancelText: 'Keep editing',
            variant: 'warning',
          });
          if (overwrite) save(true);
          return;
        }
        notify.error(result.error);
        return;
      }
      setRevision(result.revision);
      setSaved(widgets);
      setHistory([]);
      setEditing(false);
      setRestorable(null);
      setLoadedKey(`${dashboard.id}:${result.revision}`);
      try {
        localStorage.removeItem(draftKey(dashboard)!);
      } catch {
        // ignore
      }
      notify.success('Dashboard saved');
      // replace, not refresh + replaceState: a refresh restores the router's own URL (?edit=1).
      router.replace(urlWithoutEdit(), { scroll: false });
    });

  // A ready-made dashboard belongs to nobody, so it is copied first; `then` says what opens next.
  const adoptTemplate = (then: 'edit' | 'schedule' = 'edit') =>
    startBusy(async () => {
      const result = await createDashboardAction({
        name: dashboard.name,
        templateId: dashboard.templateId,
        fields: {
          filters,
          widgets: widgets.map(({ metricKey, title, position, config }) => ({
            metricKey,
            title,
            position,
            config,
          })),
        },
      });
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      router.push(
        `/reports/dashboards/${result.id}?${then === 'schedule' ? 'schedule=1' : 'edit=1'}`
      );
    });

  const duplicate = () =>
    startBusy(async () => {
      if (!dashboard.id) return adoptTemplate();
      const result = await duplicateDashboardAction(dashboard.id);
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      notify.success('Copy created');
      router.push(`/reports/dashboards/${result.id}?edit=1`);
    });

  // Ask first: a dialog opened inside a transition would not render until the transition ends.
  const remove = async () => {
    const id = dashboard.id;
    if (!id) return;
    const sure = await confirm({
      title: `Delete “${dashboard.name}”?`,
      message: 'Its schedules and share links stop too. This cannot be undone.',
      confirmText: 'Delete',
    });
    if (!sure) return;
    startBusy(async () => {
      const result = await deleteDashboardAction(id);
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      notify.success('Dashboard deleted');
      router.push('/reports/dashboards');
    });
  };

  const toggleDefault = () =>
    startBusy(async () => {
      if (!dashboard.id) return;
      const result = await setDefaultDashboardAction(dashboard.isDefault ? null : dashboard.id);
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      notify.success(
        dashboard.isDefault ? 'No longer your default' : 'Set as your default dashboard'
      );
      router.refresh();
    });

  const present = async () => {
    setPresenting(true);
    try {
      // The document, not this component's wrapper: React swaps the wrapper for the
      // presentation layout, and fullscreen ends when its element leaves the DOM.
      await document.documentElement.requestFullscreen?.();
    } catch {
      // Fullscreen refused (iframe, browser setting): the presentation layout still applies.
    }
  };

  // ?present=1 (TV playlists, wallboard bookmarks) opens straight into presentation layout.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser-only state after mount (hydration-safe)
    if (new URLSearchParams(window.location.search).get('present') === '1') setPresenting(true);
  }, []);

  // Links prepared by Squire: ?add=<metric ids> adds those widgets in edit mode (unsaved until Save),
  // ?schedule=1 opens the schedule dialog. Nothing is saved without the person.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const add = search.get('add');
    const schedule = search.get('schedule') === '1';
    if (!add && !schedule) return;
    if (schedule && dashboard.id) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser-only state after mount (hydration-safe)
      setScheduleOpen(true);
    }
    if (add && editing) {
      let next = widgets;
      for (const metricKey of new Set(add.split(',').slice(0, 16))) {
        const entry = getCatalogEntry(metricKey);
        if (!entry || entry.shape === 'note') continue;
        const position = firstFreeSpot(next, entry.size.w, entry.size.h);
        next = [...next, { id: newId(), metricKey: entry.id, title: null, position, config: {} }];
      }
      if (next !== widgets) change(next);
    }
    search.delete('add');
    search.delete('schedule');
    const rest = search.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${rest ? `?${rest}` : ''}`
    );
    // Once, on arrival: the link describes what to do when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const exit = () => {
      if (!document.fullscreenElement) setPresenting(false);
    };
    document.addEventListener('fullscreenchange', exit);
    return () => document.removeEventListener('fullscreenchange', exit);
  }, []);

  const editingWidget = drawer.widgetId
    ? (widgets.find(widget => widget.id === drawer.widgetId) ?? null)
    : null;

  const saveWidget = (draft: {
    metricKey: string;
    title: string;
    config: DashboardWidgetView['config'];
  }) => {
    const entry = getCatalogEntry(draft.metricKey);
    if (!entry) return;
    if (editingWidget) {
      change(
        widgets.map(widget =>
          widget.id === editingWidget.id
            ? {
                ...widget,
                metricKey: draft.metricKey,
                title: draft.title.trim() || null,
                config: draft.config,
              }
            : widget
        )
      );
    } else {
      const position = firstFreeSpot(widgets, entry.size.w, entry.size.h);
      change([
        ...widgets,
        {
          id: newId(),
          metricKey: draft.metricKey,
          title: draft.title.trim() || null,
          position,
          config: draft.config,
        },
      ]);
    }
    setDrawer({ open: false, widgetId: null });
  };

  const duplicateWidget = (id: string) => {
    const source = widgets.find(widget => widget.id === id);
    if (!source) return;
    const position = firstFreeSpot(widgets, source.position.w, source.position.h);
    change([...widgets, { ...source, id: newId(), position, config: { ...source.config } }]);
  };

  const removeWidget = (id: string) => change(widgets.filter(widget => widget.id !== id));

  const loadingCount = Object.values(states).filter(
    (state: WidgetState) => state.status === 'loading'
  ).length;

  const header = (
    <PageHeader
      eyebrow={isTemplate ? 'Ready-made dashboard' : 'Dashboard'}
      title={name || 'Untitled dashboard'}
      description={dashboard.description ?? undefined}
      icon={LayoutDashboard}
      breadcrumbs={[
        { label: 'Analytics', href: '/reports' },
        { label: 'Dashboards', href: '/reports/dashboards' },
        { label: name || 'Dashboard' },
      ]}
      badges={
        <>
          {isTemplate && <span className={pageHeaderBadgeClass}>Preview</span>}
          {!isTemplate && (
            <span className={pageHeaderBadgeClass}>
              {dashboard.visibility === 'PRIVATE'
                ? 'Private'
                : dashboard.visibility === 'TEAM'
                  ? 'Team'
                  : 'Workspace'}
            </span>
          )}
          {dashboard.isDefault && <span className={pageHeaderBadgeClass}>Default</span>}
          {!dashboard.canEdit && dashboard.ownerName && !isTemplate && (
            <span className={pageHeaderBadgeClass}>By {dashboard.ownerName}</span>
          )}
        </>
      }
      secondaryActions={
        editing ? null : (
          <>
            <button
              type="button"
              className={actionClass}
              onClick={() => void refreshAll()}
              aria-label="Refresh numbers"
            >
              <RotateCw className={cn('h-4 w-4', loadingCount > 0 && 'animate-spin')} aria-hidden />
              <span className="hidden lg:inline">Refresh</span>
            </button>
            {!isTemplate && (
              <button type="button" className={actionClass} onClick={() => setShareOpen(true)}>
                <Share2 className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">Share</span>
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={actionClass} aria-label="More dashboard actions">
                  <MoreHorizontal className="h-4 w-4" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onSelect={() => void present()}>
                  <Expand className="mr-2 h-4 w-4" aria-hidden /> Present (TV mode)
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => downloadDashboardCsv(name, widgets, states, filters)}
                >
                  <Download className="mr-2 h-4 w-4" aria-hidden /> Download CSV
                </DropdownMenuItem>
                {dashboard.id && (
                  <DropdownMenuItem asChild>
                    <a
                      href={`/reports/dashboards/${dashboard.id}/print${filters ? `?${filters}` : ''}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Printer className="mr-2 h-4 w-4" aria-hidden /> Print or save as PDF
                    </a>
                  </DropdownMenuItem>
                )}
                {dashboard.id && canSchedule && (
                  <DropdownMenuItem onSelect={() => setScheduleOpen(true)}>
                    <CalendarClock className="mr-2 h-4 w-4" aria-hidden /> Schedule delivery
                  </DropdownMenuItem>
                )}
                {isTemplate && canManage && (
                  // Ready-made dashboards cannot be scheduled themselves: copy, then open the schedule dialog.
                  <DropdownMenuItem onSelect={() => adoptTemplate('schedule')}>
                    <CalendarClock className="mr-2 h-4 w-4" aria-hidden /> Copy and schedule
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  Auto-refresh
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={String(refreshSeconds)}
                  onValueChange={value => setRefreshSeconds(Number(value))}
                >
                  {REFRESH_OPTIONS.map(option => (
                    <DropdownMenuRadioItem key={option.value} value={String(option.value)}>
                      {option.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                {canManage && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={duplicate}>
                      <Copy className="mr-2 h-4 w-4" aria-hidden />{' '}
                      {isTemplate ? 'Copy to my dashboards' : 'Duplicate'}
                    </DropdownMenuItem>
                  </>
                )}
                {dashboard.canEdit && (
                  <>
                    <DropdownMenuItem onSelect={toggleDefault}>
                      <Star className="mr-2 h-4 w-4" aria-hidden />
                      {dashboard.isDefault ? 'Remove as default' : 'Make my default'}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => void remove()}
                      className="text-destructive focus:text-destructive"
                    >
                      <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )
      }
      primaryAction={
        editing ? null : isTemplate ? (
          canManage ? (
            <Button onClick={() => adoptTemplate()} disabled={busy}>
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Plus className="h-4 w-4" aria-hidden />
              )}
              Use this dashboard
            </Button>
          ) : null
        ) : dashboard.canEdit ? (
          <Button onClick={startEdit}>
            <Pencil className="h-4 w-4" aria-hidden />
            Edit
          </Button>
        ) : null
      }
    />
  );

  if (presenting) {
    return (
      // Fixed overlay on the shared z-fixed layer: above the app frame (user menu is z-user-menu),
      // below sheets and menus, so drill-downs still open on top. Covers it all when fullscreen is refused.
      <div
        ref={root}
        className="fixed inset-0 z-[var(--z-fixed)] overflow-auto bg-background p-4 sm:p-6"
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <h1 className="font-display text-2xl font-semibold">{name}</h1>
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <PresentationClock />
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPresenting(false);
                if (document.fullscreenElement) void document.exitFullscreen();
              }}
            >
              <X className="h-4 w-4" aria-hidden /> Exit
            </Button>
          </div>
        </div>
        <DashboardCanvas
          widgets={widgets}
          states={states}
          filters={filters}
          editing={false}
          onLayoutChange={() => undefined}
          onConfigure={() => undefined}
          onDuplicate={() => undefined}
          onRemove={() => undefined}
          onRetry={id => void refresh([id])}
        />
        <PresentationRotation dashboards={dashboards} currentId={dashboard.id} />
      </div>
    );
  }

  return (
    <div ref={root} className="space-y-4 sm:space-y-5">
      {confirmDialog}
      {header}

      {/* Hidden while editing: dismissing it updates the dashboard row and would move the revision. */}
      {notice && dashboard.id && !editing && (
        <InlineNotice tone="info">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>
              This dashboard now uses the same metrics as the Analytics overview. MTTA and MTTR are
              medians (they were averages). Widgets without an equivalent metric now show a review
              note. Replace these widgets before sharing or scheduling the dashboard.
            </span>
            <button
              type="button"
              className="text-sm font-medium underline underline-offset-2"
              onClick={() => {
                setNotice(false);
                // The note lives on the dashboard row, so dismissing it moves the revision.
                void dismissMigrationNoticeAction(dashboard.id!).then(() => router.refresh());
              }}
            >
              Got it
            </button>
          </span>
        </InlineNotice>
      )}

      {editing && (
        <div className="sticky top-2 z-30 flex flex-wrap items-center gap-2 rounded-lg border bg-card/95 p-2 shadow-sm backdrop-blur">
          <label htmlFor="dashboard-name" className="sr-only">
            Dashboard name
          </label>
          <Input
            id="dashboard-name"
            value={name}
            maxLength={200}
            onChange={event => setName(event.target.value)}
            className="h-9 w-full font-medium sm:w-72"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDrawer({ open: true, widgetId: null })}
          >
            <Plus className="h-4 w-4" aria-hidden /> Add widget
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={undo}
            disabled={!history.length}
            aria-label="Undo last change"
          >
            <Undo2 className="h-4 w-4" aria-hidden /> Undo
          </Button>
          <span className="ml-auto flex items-center gap-2">
            <span className="hidden text-xs text-muted-foreground sm:inline" aria-live="polite">
              {dirty ? 'Unsaved changes · filters are saved with the dashboard' : 'No changes'}
            </span>
            <Button variant="ghost" size="sm" onClick={() => void cancelEdit()}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => save()} disabled={saving || !dirty}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Save
            </Button>
          </span>
        </div>
      )}

      {restorable && editing && (
        <InlineNotice tone="info">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>You have unsaved changes from {new Date(restorable.at).toLocaleString()}.</span>
            <span className="flex gap-3">
              <button
                type="button"
                className="text-sm font-medium underline underline-offset-2"
                onClick={() => {
                  change(restorable.widgets);
                  setRestorable(null);
                }}
              >
                Restore them
              </button>
              <button
                type="button"
                className="text-sm text-muted-foreground underline underline-offset-2"
                onClick={() => setRestorable(null)}
              >
                Discard
              </button>
            </span>
          </span>
        </InlineNotice>
      )}

      <AnalyticsFilters
        teams={filterOptions.teams}
        services={filterOptions.services}
        users={filterOptions.users}
        priorities={filterOptions.priorities}
        businessServices={filterOptions.businessServices}
        keepRange
      />

      {aiSummary && !editing && widgets.length > 0 && (
        // Keyed by the view, so a new period or filter asks again instead of showing the old summary.
        <OnDemandExplain
          key={filters}
          label="Summarise this dashboard"
          load={() =>
            dashboardSummaryAction(
              dashboard.id ?? `template:${dashboard.templateId ?? ''}`,
              filters
            )
          }
        />
      )}

      {widgets.length === 0 ? (
        <EmptyState
          title="This dashboard is empty"
          description={
            dashboard.canEdit
              ? 'Add widgets from 70+ metrics: incidents, on-call, SLOs, business services, noise, Squire, runbooks and status pages.'
              : 'The owner has not added any widgets yet.'
          }
          action={
            dashboard.canEdit ? (
              <Button
                onClick={() => {
                  if (!editing) setEditing(true);
                  setDrawer({ open: true, widgetId: null });
                }}
              >
                <Plus className="h-4 w-4" aria-hidden /> Add a widget
              </Button>
            ) : undefined
          }
        />
      ) : (
        <DashboardCanvas
          widgets={widgets}
          states={states}
          filters={filters}
          editing={editing}
          selectedId={drawer.open ? drawer.widgetId : null}
          onLayoutChange={change}
          onConfigure={id => setDrawer({ open: true, widgetId: id })}
          onDuplicate={duplicateWidget}
          onRemove={removeWidget}
          onRetry={id => void refresh([id])}
        />
      )}

      {editing && widgets.length > 0 && (
        <button
          type="button"
          onClick={() => setDrawer({ open: true, widgetId: null })}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border py-6 text-sm font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="h-4 w-4" aria-hidden /> Add widget
        </button>
      )}

      <WidgetDrawer
        open={drawer.open}
        onOpenChange={open => setDrawer(current => ({ ...current, open }))}
        editing={editingWidget}
        filters={filters}
        access={access}
        onSave={saveWidget}
      />

      {dashboard.id && (
        <>
          <ShareDialog
            open={shareOpen}
            onOpenChange={setShareOpen}
            dashboardId={dashboard.id}
            dashboardName={name}
            filters={filters}
            visibility={dashboard.visibility}
            teamId={dashboard.teamId}
            canEdit={dashboard.canEdit}
            myTeams={myTeams}
            share={share}
          />
          {canSchedule && (
            <ScheduleDialog
              open={scheduleOpen}
              onOpenChange={setScheduleOpen}
              dashboardId={dashboard.id}
              dashboardName={name}
              filters={filters}
              schedules={schedules}
              people={filterOptions.users}
            />
          )}
        </>
      )}

      {widgets.length > 0 && !editing && (
        <p className="text-center text-xs text-muted-foreground">
          {widgets.length} widget{widgets.length === 1 ? '' : 's'} · numbers follow your access ·{' '}
          {widgets.filter(widget => states[widget.id]?.status === 'ready').length === widgets.length
            ? 'all loaded'
            : `${loadingCount} loading`}
          {' · '}
          <a href="/reports" className="underline underline-offset-2">
            Definitions on the Analytics overview
          </a>
        </p>
      )}
    </div>
  );
}

function PresentationClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser-only state after mount (hydration-safe)
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="tabular-nums">
      {now?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
    </span>
  );
}

/** TV playlist: with ?rotate=<seconds>, presentation moves to the next dashboard on a timer. */
function PresentationRotation({
  dashboards,
  currentId,
}: {
  dashboards: Option[];
  currentId: string | null;
}) {
  const router = useRouter();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const value = Number(new URLSearchParams(window.location.search).get('rotate'));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser-only state after mount (hydration-safe)
    setSeconds(Number.isFinite(value) && value >= 15 ? Math.min(3600, value) : 0);
  }, []);
  useEffect(() => {
    if (!seconds || dashboards.length < 2) return;
    const timer = setTimeout(() => {
      const index = dashboards.findIndex(item => item.id === currentId);
      const next = dashboards[(index + 1) % dashboards.length];
      router.push(`/reports/dashboards/${next.id}?present=1&rotate=${seconds}`);
    }, seconds * 1000);
    return () => clearTimeout(timer);
  }, [seconds, dashboards, currentId, router]);
  if (!seconds) return null;
  return (
    <p className="mt-4 text-center text-xs text-muted-foreground">
      Rotating through {dashboards.length} dashboards every {seconds}s
    </p>
  );
}
