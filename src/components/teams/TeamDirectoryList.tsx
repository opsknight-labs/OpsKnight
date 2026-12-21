'use client';

import { useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePendingQueryParams } from '@/hooks/usePendingQueryParams';
import { Button } from '@/components/ui/shadcn/button';
import { AlertTriangle, CheckCircle2, ChevronRight, SearchX, Server, Users } from 'lucide-react';
import {
  DirectoryCardGrid,
  DirectoryGuide,
  DirectoryGuideSteps,
  DirectoryHeader,
  DirectoryPrimaryCell,
  DirectoryTable,
  EmptyState,
  FilterBar,
  FilterChip,
  TruncatedText,
  useDirectoryColumns,
  useDirectoryView,
  type DirectoryColumn,
} from '@/components/patterns';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { cn } from '@/lib/utils';
import Pagination from '@/components/service/Pagination';
import TeamDirectoryCard, { TeamLead, plural } from './TeamDirectoryCard';
import TeamAvatarStack from './TeamAvatarStack';

type TeamItem = {
  id: string;
  name: string;
  description?: string | null;
  teamLead?: {
    id: string;
    name: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  members: Array<{
    userId: string;
    role: string;
    user: {
      id?: string;
      name: string;
      avatarUrl?: string | null;
      gender?: string | null;
    };
  }>;
  services: Array<{
    id: string;
    name: string;
  }>;
  _count: {
    members: number;
    services: number;
  };
};

const GUIDE_STEPS = [
  {
    title: 'Assign a team lead',
    description: 'Set a single owner to receive escalated alerts.',
  },
  {
    title: 'Add responders',
    description: 'Assign owners, admins, and members to the team roster.',
  },
  {
    title: 'Link services',
    description: 'Connect owned services so incidents route to this team.',
  },
];

const GUIDE_LINKS = [
  {
    label: 'All responders',
    href: '/users',
    icon: <Users className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    label: 'Service catalog',
    href: '/services',
    icon: <Server className="h-3.5 w-3.5" aria-hidden="true" />,
  },
];

function ServicesSummary({ team }: { team: TeamItem }) {
  const [first, ...rest] = team.services;
  if (!first) return <span className="text-xs text-muted-foreground">None</span>;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <Server className="h-3.5 w-3.5 shrink-0 text-muted-foreground/80" aria-hidden="true" />
      <Link
        href={`/services/${first.id}`}
        className="min-w-0 font-medium text-foreground hover:underline focus-visible:rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <TruncatedText text={first.name} />
      </Link>
      {rest.length > 0 && (
        <span
          className="shrink-0 rounded-full border border-border bg-muted/50 px-1.5 py-0 text-2xs font-medium tabular-nums text-muted-foreground"
          title={team.services.map(service => service.name).join(', ')}
        >
          +{team._count.services - 1}
        </span>
      )}
    </span>
  );
}

const columns: DirectoryColumn<TeamItem>[] = [
  {
    id: 'team',
    header: 'Team',
    className: 'w-[34%] max-w-0',
    cell: team => (
      <DirectoryPrimaryCell
        href={`/teams/${team.id}`}
        title={team.name}
        subtitle={team.description ?? undefined}
        leading={
          <span className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground">
            <Users className="h-4 w-4" aria-hidden="true" />
          </span>
        }
      />
    ),
  },
  {
    id: 'lead',
    hideable: true,
    header: 'Lead',
    className: 'w-[20%] max-w-0',
    cell: team => <TeamLead lead={team.teamLead} />,
  },
  {
    id: 'members',
    hideable: true,
    header: 'Members',
    className: 'w-[15%]',
    cell: team =>
      team.members.length > 0 ? (
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <TeamAvatarStack members={team.members} maxVisible={4} size="sm" />
          <span className="tabular-nums">{team._count.members}</span>
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">None</span>
      ),
  },
  {
    id: 'services',
    hideable: true,
    header: 'Services',
    className: 'w-[24%] max-w-0',
    cell: team => <ServicesSummary team={team} />,
  },
];

function mobileRow(team: TeamItem) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex items-center gap-2">
        <Link
          href={`/teams/${team.id}`}
          className="min-w-0 flex-1 text-sm font-medium text-foreground hover:underline focus-visible:rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <TruncatedText text={team.name} />
        </Link>
        <TeamLead lead={team.teamLead} className="max-w-[45%]" />
      </div>
      <p className="truncate text-xs text-muted-foreground">
        {plural(team._count.members, 'member')} ·{' '}
        {team.services[0]
          ? `${team.services[0].name}${team._count.services > 1 ? ` +${team._count.services - 1}` : ''}`
          : 'No services'}
      </p>
    </div>
  );
}

function manageAction(team: TeamItem) {
  return (
    <Button
      asChild
      variant="ghost"
      size="sm"
      className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
    >
      <Link href={`/teams/${team.id}`} aria-label={`Manage ${team.name}`}>
        <span className="max-sm:sr-only">Open</span>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    </Button>
  );
}

type TeamDirectoryListProps = {
  teams: TeamItem[];
  pagination?: {
    currentPage: number;
    totalPages: number;
    totalItems: number;
    itemsPerPage: number;
  };
  filterCounts?: {
    total: number;
    configured: number;
    needsLead: number;
  };
  currentSearch?: string;
  currentStatus?: string;
};

export default function TeamDirectoryList({
  teams,
  pagination,
  filterCounts,
  currentSearch = '',
  currentStatus = 'all',
}: TeamDirectoryListProps) {
  const router = useRouter();
  const { searchParams, buildQuery, resetPendingQuery } = usePendingQueryParams();
  const [isPending, startTransition] = useTransition();
  const [view, setView] = useDirectoryView('teams');
  const columnVisibility = useDirectoryColumns('teams', columns);

  const updateFilters = (newParams: { q?: string; status?: string }) => {
    const { prevQuery, nextQuery } = buildQuery(params => {
      if (newParams.q !== undefined) {
        // Keep the raw text so a trailing space survives the debounce; the page trims it.
        if (newParams.q.trim()) params.set('q', newParams.q);
        else params.delete('q');
        params.delete('search');
      }
      if (newParams.status !== undefined) {
        if (newParams.status && newParams.status !== 'all') params.set('status', newParams.status);
        else params.delete('status');
      }
      params.delete('page');
    });
    if (nextQuery === prevQuery) return;
    startTransition(() => {
      router.push(nextQuery ? `/teams?${nextQuery}` : '/teams');
    });
  };

  const toggleStatus = (value: string) =>
    updateFilters({ status: currentStatus === value ? 'all' : value });
  const clearFilters = () => {
    resetPendingQuery();
    startTransition(() => router.push('/teams'));
  };

  const totalCount = filterCounts?.total ?? pagination?.totalItems ?? teams.length;
  const configuredCount = filterCounts?.configured ?? 0;
  const needsLeadCount = filterCounts?.needsLead ?? 0;
  const hasActiveFilter = Boolean(currentSearch || (currentStatus && currentStatus !== 'all'));
  const shownTotal = pagination?.totalItems ?? teams.length;
  const from =
    shownTotal === 0
      ? 0
      : pagination
        ? (pagination.currentPage - 1) * pagination.itemsPerPage + 1
        : 1;
  const to = pagination
    ? Math.min(pagination.currentPage * pagination.itemsPerPage, shownTotal)
    : shownTotal;

  // Zero-teams total onboarding empty state (only when there are no teams at all across the tenant)
  if (totalCount === 0 && !hasActiveFilter) {
    return (
      <EmptyState
        icon={<Users />}
        title="Welcome to Teams"
        description={
          <div className="space-y-4">
            <p>
              Teams group engineers, define incident escalation hierarchies, and attach service
              ownership. Create your first team above to get started.
            </p>
            <DirectoryGuideSteps steps={GUIDE_STEPS} className="mx-auto max-w-sm" />
          </div>
        }
        size="lg"
      />
    );
  }

  return (
    <div className="space-y-3">
      <FilterBar
        search={{
          value: searchParams.get('q') ?? currentSearch,
          onChange: value => updateFilters({ q: value }),
          placeholder: 'Search teams, members, or services…',
          label: 'Search teams',
          debounceMs: 300,
        }}
        chips={
          <>
            <FilterChip
              active={currentStatus === 'all'}
              onClick={() => updateFilters({ status: 'all' })}
              count={totalCount}
            >
              All
            </FilterChip>
            <FilterChip
              tone="ok"
              icon={<CheckCircle2 />}
              active={currentStatus === 'configured'}
              onClick={() => toggleStatus('configured')}
              count={configuredCount}
            >
              Configured
            </FilterChip>
            <FilterChip
              tone="elevated"
              icon={<AlertTriangle />}
              active={currentStatus === 'needs-lead'}
              onClick={() => toggleStatus('needs-lead')}
              count={needsLeadCount}
            >
              Needs lead
            </FilterChip>
          </>
        }
        hasActiveFilters={hasActiveFilter}
        onClearAll={clearFilters}
      />

      {needsLeadCount > 0 && currentStatus !== 'needs-lead' && (
        <InlineNotice tone="warning" className="items-center py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs sm:text-sm">
              {needsLeadCount === 1 ? '1 team has' : `${needsLeadCount} teams have`} no lead
              assigned for escalated alerts.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => updateFilters({ status: 'needs-lead' })}
              className="h-7 shrink-0 px-2.5 text-xs"
            >
              Show teams without a lead
            </Button>
          </div>
        </InlineNotice>
      )}

      <div className="overflow-hidden rounded-lg border border-border bg-card shadow-xs">
        <DirectoryHeader
          title="Team directory"
          summary={`Showing ${from}–${to} of ${shownTotal}`}
          columns={view === 'table' ? columnVisibility : undefined}
          density={view === 'table'}
          view={{ value: view, onChange: setView }}
          guide={
            <DirectoryGuide title="Team setup guide" steps={GUIDE_STEPS} links={GUIDE_LINKS} />
          }
        />
        <div aria-busy={isPending} className={cn('transition-opacity', isPending && 'opacity-60')}>
          {teams.length === 0 ? (
            <EmptyState
              variant="simple"
              className="py-10"
              icon={<SearchX />}
              title="No matching teams"
              description={
                currentSearch
                  ? `No teams matched "${currentSearch}". Try a different name, member, or service.`
                  : 'No teams match the selected filter.'
              }
              action={
                hasActiveFilter ? (
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : view === 'table' ? (
            <DirectoryTable
              rows={teams}
              getRowId={team => team.id}
              columns={columns}
              hiddenColumns={columnVisibility.hidden}
              label="Teams"
              rowActions={manageAction}
              mobileRow={mobileRow}
            />
          ) : (
            <DirectoryCardGrid>
              {teams.map(team => (
                <TeamDirectoryCard key={team.id} team={team} />
              ))}
            </DirectoryCardGrid>
          )}
        </div>
        {pagination && (
          <Pagination
            currentPage={pagination.currentPage}
            totalPages={pagination.totalPages}
            totalItems={pagination.totalItems}
            itemsPerPage={pagination.itemsPerPage}
            itemLabel="team"
          />
        )}
      </div>
    </div>
  );
}
