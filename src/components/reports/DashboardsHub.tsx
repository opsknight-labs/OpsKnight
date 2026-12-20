'use client';

import Link from 'next/link';
import { Suspense, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  Copy,
  Globe2,
  LayoutDashboard,
  Loader2,
  Lock,
  MoreHorizontal,
  Plus,
  Search,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  createDashboardAction,
  deleteDashboardAction,
  duplicateDashboardAction,
  setDefaultDashboardAction,
} from '@/app/(app)/reports/dashboards/actions';
import { EmptyState, PageHeader } from '@/components/patterns';
import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Input } from '@/components/ui/shadcn/input';
import { FAMILIES, getCatalogEntry } from '@/lib/reports/catalog';
import type { GridPosition } from '@/lib/reports/dashboard-model';
import { notify } from '@/lib/toast';
import AiDashboardBuilder from './AiDashboardBuilder';
import LayoutThumbnail from './LayoutThumbnail';
import ReportsNav from './ReportsNav';
import { useConfirm } from './useConfirm';

export type HubDashboard = {
  id: string;
  name: string;
  description: string | null;
  visibility: 'PRIVATE' | 'TEAM' | 'PUBLIC';
  isDefault: boolean;
  widgetCount: number;
  metricKeys: string[];
  updatedAt: string;
  ownerName: string | null;
  mine: boolean;
};

export type HubTemplate = {
  id: string;
  name: string;
  description: string;
  audience: string;
  widgets: Array<{ metricKey: string; position: GridPosition }>;
};

const VISIBILITY = {
  PRIVATE: { label: 'Private', icon: Lock },
  TEAM: { label: 'Team', icon: Users },
  PUBLIC: { label: 'Workspace', icon: Globe2 },
} as const;

function families(metricKeys: string[]) {
  const seen = new Set(metricKeys.map(key => getCatalogEntry(key)?.family).filter(Boolean));
  return FAMILIES.filter(family => seen.has(family.id) && family.id !== 'layout').map(
    family => family.label
  );
}

function DashboardTile({
  dashboard,
  canManage,
  timeZone,
}: {
  dashboard: HubDashboard;
  canManage: boolean;
  timeZone: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, confirmDialog] = useConfirm();
  const Visibility = VISIBILITY[dashboard.visibility];
  const act = (
    work: () => Promise<{ ok: boolean; error?: string; id?: string }>,
    message: string,
    go?: boolean
  ) =>
    start(async () => {
      const result = await work();
      if (!result.ok) {
        notify.error(result.error ?? 'Something went wrong.');
        return;
      }
      notify.success(message);
      if (go && result.id) router.push(`/reports/dashboards/${result.id}?edit=1`);
      else router.refresh();
    });
  return (
    <li className="group relative flex flex-col rounded-lg border bg-card p-4 shadow-xs transition-shadow focus-within:ring-2 focus-within:ring-ring hover:shadow-md">
      {confirmDialog}
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-sm font-semibold">
          <Link
            href={`/reports/dashboards/${dashboard.id}`}
            className="after:absolute after:inset-0 focus-visible:outline-hidden"
          >
            <span className="line-clamp-1">{dashboard.name}</span>
          </Link>
        </h3>
        <div className="relative z-10 flex shrink-0 items-center gap-1">
          {dashboard.isDefault && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-2xs font-medium">
              <Star className="h-3 w-3" aria-hidden /> Default
            </span>
          )}
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Working" />
          ) : (
            canManage && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`${dashboard.name} options`}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() =>
                      act(() => duplicateDashboardAction(dashboard.id), 'Copy created', true)
                    }
                  >
                    <Copy className="mr-2 h-4 w-4" aria-hidden /> Duplicate
                  </DropdownMenuItem>
                  {dashboard.mine && (
                    <>
                      <DropdownMenuItem
                        onSelect={() =>
                          act(
                            () =>
                              setDefaultDashboardAction(dashboard.isDefault ? null : dashboard.id),
                            dashboard.isDefault ? 'No longer your default' : 'Set as your default'
                          )
                        }
                      >
                        <Star className="mr-2 h-4 w-4" aria-hidden />
                        {dashboard.isDefault ? 'Remove as default' : 'Make my default'}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() => {
                          void confirm({
                            title: `Delete “${dashboard.name}”?`,
                            message:
                              'Its schedules and share links stop too. This cannot be undone.',
                            confirmText: 'Delete',
                          }).then(sure => {
                            if (sure)
                              act(() => deleteDashboardAction(dashboard.id), 'Dashboard deleted');
                          });
                        }}
                      >
                        <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Delete
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )
          )}
        </div>
      </div>
      {dashboard.description && (
        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{dashboard.description}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-1">
        {families(dashboard.metricKeys)
          .slice(0, 4)
          .map(label => (
            <span
              key={label}
              className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground"
            >
              {label}
            </span>
          ))}
      </div>
      <p className="mt-auto flex flex-wrap items-center gap-x-2 pt-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Visibility.icon className="h-3 w-3" aria-hidden />
          {Visibility.label}
        </span>
        <span>· {dashboard.widgetCount} widgets</span>
        {!dashboard.mine && dashboard.ownerName && <span>· by {dashboard.ownerName}</span>}
        <span>
          · updated{' '}
          {new Intl.DateTimeFormat('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            timeZone,
          }).format(new Date(dashboard.updatedAt))}
        </span>
      </p>
    </li>
  );
}

export default function DashboardsHub({
  dashboards,
  templates,
  canManage,
  aiBuilder,
  timeZone = 'UTC',
}: {
  dashboards: HubDashboard[];
  templates: HubTemplate[];
  canManage: boolean;
  /** Whether the AI step of the dashboard builder is available (the keyword fallback always is). */
  aiBuilder: boolean;
  timeZone?: string;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [creating, start] = useTransition();
  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return dashboards.filter(dashboard =>
      words.every(word =>
        `${dashboard.name} ${dashboard.description ?? ''}`.toLowerCase().includes(word)
      )
    );
  }, [dashboards, query]);
  const mine = filtered.filter(dashboard => dashboard.mine);
  const shared = filtered.filter(dashboard => !dashboard.mine);

  const createBlank = () =>
    start(async () => {
      const result = await createDashboardAction({ name: 'Untitled dashboard' });
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      router.push(`/reports/dashboards/${result.id}?edit=1`);
    });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Analytics"
        title="Dashboards"
        description="Ready-made views for every audience, and your own, built from 70+ metrics across the platform."
        icon={LayoutDashboard}
        primaryAction={
          canManage ? (
            <Button
              size="sm"
              onClick={createBlank}
              disabled={creating}
              className="gap-1.5 bg-zinc-100 font-semibold text-zinc-950 shadow-2xs hover:bg-white dark:bg-zinc-200 dark:text-zinc-950 dark:hover:bg-zinc-100"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Plus className="h-4 w-4" aria-hidden />
              )}
              New dashboard
            </Button>
          ) : undefined
        }
      />

      <Suspense fallback={<div className="h-10 border-b border-border" aria-hidden />}>
        <ReportsNav />
      </Suspense>

      {canManage && aiBuilder && <AiDashboardBuilder aiAvailable={aiBuilder} />}

      <section aria-labelledby="mine-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="mine-heading" className="font-display text-lg font-semibold">
            Your dashboards
          </h2>
          {dashboards.length > 4 && (
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="Search dashboards"
                aria-label="Search dashboards"
                className="pl-9 pr-10"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear dashboard search"
                  className="absolute right-0.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
        {mine.length ? (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {mine.map(dashboard => (
              <DashboardTile
                key={dashboard.id}
                dashboard={dashboard}
                canManage={canManage}
                timeZone={timeZone}
              />
            ))}
          </ul>
        ) : (
          <EmptyState
            variant="dashed"
            size="sm"
            title={query ? 'No dashboards match' : 'No dashboards yet'}
            description={
              query
                ? 'Try a different name.'
                : canManage
                  ? 'Start from a ready-made dashboard below, describe one above, or build your own from scratch.'
                  : 'Dashboards shared with you appear here and below.'
            }
          />
        )}
      </section>

      {shared.length > 0 && (
        <section aria-labelledby="shared-heading" className="space-y-3">
          <h2 id="shared-heading" className="font-display text-lg font-semibold">
            Shared with you
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {shared.map(dashboard => (
              <DashboardTile
                key={dashboard.id}
                dashboard={dashboard}
                canManage={canManage}
                timeZone={timeZone}
              />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="templates-heading" className="space-y-3">
        <div>
          <h2 id="templates-heading" className="font-display text-lg font-semibold">
            Ready-made dashboards
          </h2>
          <p className="text-sm text-muted-foreground">
            Open one to see it with your data, then use it as is or copy it to change.
          </p>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {templates.map(template => (
            <li
              key={template.id}
              className="group relative flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs transition-shadow focus-within:ring-2 focus-within:ring-ring hover:shadow-md"
            >
              <LayoutThumbnail widgets={template.widgets} />
              <div>
                <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                  {template.audience}
                </p>
                <h3 className="text-sm font-semibold">
                  <Link
                    href={`/reports/dashboards/templates/${template.id}`}
                    className="after:absolute after:inset-0 focus-visible:outline-hidden"
                  >
                    {template.name}
                  </Link>
                </h3>
                <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                  {template.description}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
