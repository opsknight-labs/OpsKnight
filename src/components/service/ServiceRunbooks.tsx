'use client';

import { useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Prisma, RunbookInput } from '@prisma/client';
import type { BindingReadiness } from '@/lib/runbooks/binding-readiness';
import {
  Activity,
  AlertCircle,
  Archive,
  BookOpen,
  Filter,
  Hand,
  Lightbulb,
  RefreshCw,
  ShieldCheck,
  Workflow,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { FilterBar, FilterChip, FilterField } from '@/components/patterns';
import { cn } from '@/lib/utils';
import { EmptyHint } from '@/components/runbooks/ui/primitives';
import type {
  BindingPresentation,
  RunbookResource,
} from '@/lib/runbooks/presentation/binding-contract';
import { ArchivedRuleCard, RuleCard } from './runbooks/RuleCard';
import { CreateRuleSheet } from './runbooks/CreateRuleSheet';
import type { AutomationContextSummary } from './runbooks/context-helpers';
import type { ServiceRunbookUnattendedWriteDetails } from './runbooks/RuleAutomationControls';

export type { ServiceRunbookUnattendedWriteDetails };

export type ServiceRunbookBinding = Prisma.ServiceAutomationRuleGetPayload<{
  include: {
    runbook: { include: { publishedVersion: { include: { inputs: true } } } };
    runbookVersion: { include: { inputs: true } };
    triggers: { include: { conditions: true } };
  };
}> & {
  presentation?: BindingPresentation;
  readiness?: BindingReadiness;
  unattendedWritesAuthorizedBy?: { name: string | null } | null;
  executions?: Array<{
    id: string;
    status: string;
    startedAt: Date | string | null;
    completedAt: Date | string | null;
    createdAt: Date | string;
  }>;
  _count?: {
    executions?: number;
  };
};

type CatalogVersion = {
  id: string;
  version: number;
  state: import('@prisma/client').RunbookVersionState;
  inputs?: RunbookInput[];
  definition?: unknown;
  hasAgentWrite?: boolean;
  metadataOnly?: boolean;
};

export type AvailableRunbook = {
  id: string;
  name: string;
  description: string;
  publishedVersionId: string | null;
  publishedVersion: CatalogVersion | null;
  versions: CatalogVersion[];
};

export type ServiceRunbookAgent = {
  id: string;
  name: string;
  hostname: string | null;
  status?: string;
};

export type ServiceRunbookAgentPool = {
  id: string;
  name: string;
  mode: string;
  _count?: { members: number };
};

type ModeFilter = 'ALL' | 'AUTOMATIC' | 'MANUAL' | 'SUGGESTED';

export default function ServiceRunbooks({
  serviceId,
  bindings,
  availableRunbooks,
  availableAgents,
  availableAgentPools,
  canManage,
  loadError,
  loadErrors = [],
  pagination,
  catalogQuery = '',
  targetQuery = '',
  rulesState = 'active',
  rulesSearch = '',
  userTimeZone,
  automationContext = null,
  unattendedWriteDetails = {},
  canAuthorizeUnattendedWrites = false,
}: {
  pagination?: { after?: string; nextCursor?: string; hasNext: boolean };
  catalogQuery?: string;
  targetQuery?: string;
  rulesState?: 'active' | 'archived';
  rulesSearch?: string;
  serviceId: string;
  bindings: ServiceRunbookBinding[];
  availableRunbooks: AvailableRunbook[];
  availableAgents: ServiceRunbookAgent[];
  availableAgentPools: ServiceRunbookAgentPool[];
  canManage: boolean;
  loadError?: boolean;
  loadErrors?: RunbookResource[];
  userTimeZone?: string;
  automationContext?: AutomationContextSummary | null;
  unattendedWriteDetails?: ServiceRunbookUnattendedWriteDetails;
  canAuthorizeUnattendedWrites?: boolean;
}) {
  const ids = useId();
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState(rulesSearch);
  const [selectedState, setSelectedState] = useState(rulesState);
  const [prevRulesSearch, setPrevRulesSearch] = useState(rulesSearch);
  const [prevRulesState, setPrevRulesState] = useState(rulesState);
  const [modeFilter, setModeFilter] = useState<ModeFilter>('ALL');

  if (rulesSearch !== prevRulesSearch) {
    setPrevRulesSearch(rulesSearch);
    setSearchQuery(rulesSearch);
  }

  if (rulesState !== prevRulesState) {
    setPrevRulesState(rulesState);
    setSelectedState(rulesState);
  }

  const filteredBindings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bindings.filter(binding => {
      if (modeFilter !== 'ALL' && binding.mode !== modeFilter) return false;
      if (!q) return true;
      const agent =
        availableAgents.find(a => a.id === binding.defaultAgentId)?.name?.toLowerCase() ?? '';
      return (
        `${binding.name ?? ''} ${binding.runbook?.name ?? ''}`.toLowerCase().includes(q) ||
        (binding.runbook?.description?.toLowerCase() ?? '').includes(q) ||
        agent.includes(q)
      );
    });
  }, [bindings, modeFilter, searchQuery, availableAgents]);

  const countMode = (mode: Exclude<ModeFilter, 'ALL'>) =>
    bindings.filter(b => b.enabled && b.mode === mode).length;

  const totalExecutions = bindings.reduce(
    (sum, b) => sum + (b._count?.executions ?? b.executions?.length ?? 0),
    0
  );

  const stats = [
    {
      label: 'Attached rules',
      value: bindings.length,
      icon: Workflow,
      hint: pagination ? 'This page' : 'Active rules',
      toneClass: 'border-border bg-muted/60 text-foreground/80',
      mode: 'ALL' as ModeFilter,
    },
    {
      label: 'Automatic',
      value: countMode('AUTOMATIC'),
      icon: Zap,
      hint: 'Runs on trigger',
      toneClass: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      mode: 'AUTOMATIC' as ModeFilter,
    },
    {
      label: 'Suggested',
      value: countMode('SUGGESTED'),
      icon: Lightbulb,
      hint: 'Incident triage',
      toneClass: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      mode: 'SUGGESTED' as ModeFilter,
    },
    {
      label: 'Manual',
      value: countMode('MANUAL'),
      icon: Hand,
      hint: 'On-demand run',
      toneClass: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
      mode: 'MANUAL' as ModeFilter,
    },
    {
      label: 'Executions',
      value: totalExecutions,
      icon: Activity,
      hint: 'Fleet runs',
      toneClass: 'border-primary/25 bg-primary/10 text-primary',
      mode: null,
    },
  ];

  const configurationAvailable = !loadErrors.some(resource =>
    ['library', 'agents', 'pools'].includes(resource)
  );

  const buildRunbooksHref = (overrides: Record<string, string | undefined> = {}) => {
    const merged: Record<string, string | undefined> = {
      tab: 'runbooks',
      rulesState: selectedState,
      rulesSearch: rulesSearch.trim() || undefined,
      ruleCatalog: catalogQuery || undefined,
      ruleTargets: targetQuery || undefined,
      ...overrides,
    };
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(merged)) {
      if (value) params.set(key, value);
    }
    return `/services/${serviceId}?${params.toString()}`;
  };

  const archived = rulesState === 'archived';
  const hasActiveFilters = Boolean(
    rulesSearch.trim() ||
    searchQuery.trim() ||
    modeFilter !== 'ALL' ||
    archived ||
    catalogQuery ||
    targetQuery
  );

  if (loadError || loadErrors.includes('bindings')) {
    return (
      <div className="flex flex-col items-center rounded-lg border border-destructive/30 bg-destructive/5 px-6 py-10 text-center shadow-xs">
        <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-destructive/10 text-destructive ring-1 ring-inset ring-destructive/20">
          <AlertCircle className="h-5 w-5" aria-hidden />
        </span>
        <h3 className="text-sm font-bold text-foreground">Service runbooks unavailable</h3>
        <p className="mt-1 max-w-md text-xs text-muted-foreground leading-relaxed">
          Attached workflows could not be retrieved from the database. Refresh to retry; telemetry
          has been logged.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-4 gap-1.5 shadow-2xs"
          onClick={() => window.location.reload()}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Retry Connection
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-4.5">
      {/* Dependency Warning if Agents or Library failed to load */}
      {loadErrors.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-status-elevated/10 p-3.5 text-sm text-foreground ring-1 ring-inset ring-status-elevated/40"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-status-elevated" aria-hidden />
            <div className="space-y-0.5">
              {loadErrors.includes('agents') && (
                <p className="font-semibold">
                  Agent inventory unavailable. Existing workflows remain visible.
                </p>
              )}
              {loadErrors.includes('pools') && (
                <p className="font-semibold">Pool inventory unavailable.</p>
              )}
              {loadErrors.includes('library') && (
                <p className="font-semibold">Runbook library unavailable.</p>
              )}
              <p className="text-muted-foreground">
                Configuration edits are temporarily locked until backend dependencies recover.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-10 gap-1 text-xs sm:h-8"
            onClick={() => window.location.reload()}
          >
            <RefreshCw className="h-3 w-3" aria-hidden />
            Retry
          </Button>
        </div>
      )}

      {/* Unified Runbooks Header & Compact Telemetry */}
      <section className="overflow-hidden rounded-xl border border-border/90 bg-card shadow-2xs">
        <header className="flex flex-col gap-3 border-b border-border/80 bg-muted/25 px-4 py-3.5 md:px-5 dark:bg-muted/15 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-background/90 text-muted-foreground shadow-2xs">
              <Workflow className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-foreground sm:text-base">
                  Runbooks
                </h2>
                {bindings.length > 0 && !archived && (
                  <span className="inline-flex items-center rounded-full border border-border/80 bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                    {filteredBindings.length === bindings.length
                      ? `${bindings.length} ${bindings.length === 1 ? 'rule' : 'rules'}`
                      : `${filteredBindings.length} of ${bindings.length} rules`}
                  </span>
                )}
              </div>
              <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                Workflows attached to incidents on this service.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 self-start sm:self-center">
            {bindings.length > 0 && !archived && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-9 gap-1.5 rounded-lg px-3 text-xs font-medium shadow-2xs"
              >
                <Link
                  href={buildRunbooksHref({
                    rulesCheck: '1',
                    rulesAfter: pagination?.after || undefined,
                  })}
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-status-ok" aria-hidden />
                  <span>Verify readiness</span>
                </Link>
              </Button>
            )}
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 rounded-lg px-3 text-xs font-medium shadow-2xs"
            >
              <Link href="/runbooks">
                <BookOpen className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                <span>Catalog</span>
              </Link>
            </Button>
            {canManage && configurationAvailable && availableRunbooks.length > 0 && (
              <CreateRuleSheet
                serviceId={serviceId}
                runbooks={availableRunbooks}
                agents={availableAgents}
                pools={availableAgentPools}
                automationContext={automationContext}
              />
            )}
          </div>
        </header>

        {/* Compact Single-Row Telemetry Strip */}
        {bindings.length > 0 && !archived && (
          <div className="grid grid-cols-2 divide-y divide-border/70 bg-muted/10 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
            {stats.map((stat, index) => {
              const Icon = stat.icon;
              return (
                <div
                  key={stat.label}
                  className={cn(
                    'flex items-center justify-between gap-2.5 px-4 py-2.5 text-left',
                    index === stats.length - 1 && 'col-span-2 sm:col-span-1'
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate text-xs font-medium text-muted-foreground">
                      {stat.label}
                    </span>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tracking-tight text-foreground tabular-nums">
                    {stat.value}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Unified Filter Bar */}
      {(bindings.length > 0 || hasActiveFilters || canManage) && (
        <FilterBar
          chips={
            <>
              <FilterChip
                active={modeFilter === 'ALL' && !archived}
                count={bindings.length}
                onClick={() => {
                  setModeFilter('ALL');
                  if (archived) {
                    router.push(buildRunbooksHref({ rulesState: 'active', rulesAfter: undefined }));
                  }
                }}
              >
                All rules
              </FilterChip>
              <FilterChip
                tone="ok"
                icon={<Zap />}
                active={modeFilter === 'AUTOMATIC' && !archived}
                count={countMode('AUTOMATIC')}
                onClick={() => {
                  setModeFilter(modeFilter === 'AUTOMATIC' ? 'ALL' : 'AUTOMATIC');
                  if (archived) {
                    router.push(buildRunbooksHref({ rulesState: 'active', rulesAfter: undefined }));
                  }
                }}
              >
                Automatic
              </FilterChip>
              <FilterChip
                tone="elevated"
                icon={<Lightbulb />}
                active={modeFilter === 'SUGGESTED' && !archived}
                count={countMode('SUGGESTED')}
                onClick={() => {
                  setModeFilter(modeFilter === 'SUGGESTED' ? 'ALL' : 'SUGGESTED');
                  if (archived) {
                    router.push(buildRunbooksHref({ rulesState: 'active', rulesAfter: undefined }));
                  }
                }}
              >
                Suggested
              </FilterChip>
              <FilterChip
                icon={<Hand />}
                active={modeFilter === 'MANUAL' && !archived}
                count={countMode('MANUAL')}
                onClick={() => {
                  setModeFilter(modeFilter === 'MANUAL' ? 'ALL' : 'MANUAL');
                  if (archived) {
                    router.push(buildRunbooksHref({ rulesState: 'active', rulesAfter: undefined }));
                  }
                }}
              >
                Manual
              </FilterChip>
              <FilterChip
                icon={<Archive />}
                active={archived}
                onClick={() =>
                  router.push(
                    buildRunbooksHref({
                      rulesState: archived ? 'active' : 'archived',
                      rulesAfter: undefined,
                    })
                  )
                }
              >
                Archived
              </FilterChip>
            </>
          }
          search={{
            id: `${ids}-search`,
            value: rulesSearch,
            onChange: value => {
              const trimmed = value.trim();
              setSearchQuery(trimmed);
              router.push(
                buildRunbooksHref({
                  rulesSearch: trimmed || undefined,
                  rulesAfter: undefined,
                }),
                { scroll: false }
              );
            },
            placeholder: 'Search rules by name, runbook, or target agent…',
            label: 'Search rules',
            debounceMs: 300,
          }}
          filters={
            <FilterField label="Rule history" htmlFor={`${ids}-state`}>
              <Select
                value={selectedState}
                onValueChange={value => {
                  const val = value === 'archived' ? 'archived' : 'active';
                  setSelectedState(val);
                  router.push(buildRunbooksHref({ rulesState: val, rulesAfter: undefined }));
                }}
              >
                <SelectTrigger
                  id={`${ids}-state`}
                  aria-label="Rule history"
                  className="h-9 w-[170px] text-sm"
                >
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <Activity className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <SelectValue />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Attached rules</SelectItem>
                  <SelectItem value="archived">Archived rules</SelectItem>
                </SelectContent>
              </Select>
            </FilterField>
          }
          advancedLabel="Scope"
          advancedActiveCount={Number(Boolean(catalogQuery)) + Number(Boolean(targetQuery))}
          defaultAdvancedOpen={canManage}
          advanced={
            canManage ? (
              <form
                method="get"
                className="col-span-full grid grid-cols-1 items-center gap-2 sm:grid-cols-12"
              >
                <input type="hidden" name="tab" value="runbooks" />
                <input type="hidden" name="rulesState" value={rulesState} />
                <input type="hidden" name="rulesSearch" value={rulesSearch} />
                <div className="relative sm:col-span-5">
                  <Label htmlFor={`${ids}-catalog`} className="sr-only">
                    Catalog Scope
                  </Label>
                  <BookOpen
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    id={`${ids}-catalog`}
                    name="ruleCatalog"
                    aria-label="Workflow search"
                    defaultValue={catalogQuery}
                    maxLength={100}
                    placeholder="Filter workflow creation list…"
                    className="h-8.5 bg-background pl-8 text-xs shadow-2xs"
                  />
                </div>
                <div className="relative sm:col-span-5">
                  <Label htmlFor={`${ids}-targets`} className="sr-only">
                    Target Scope
                  </Label>
                  <Workflow
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    id={`${ids}-targets`}
                    name="ruleTargets"
                    aria-label="Agent / pool search"
                    defaultValue={targetQuery}
                    maxLength={100}
                    placeholder="Filter target agents/pools…"
                    className="h-8.5 bg-background pl-8 text-xs shadow-2xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    aria-label="Search options"
                    className="h-8.5 w-full text-xs font-medium shadow-2xs"
                  >
                    Search options
                  </Button>
                </div>
              </form>
            ) : undefined
          }
          hasActiveFilters={hasActiveFilters}
          onClearAll={() => {
            setSearchQuery('');
            setModeFilter('ALL');
            router.push(`/services/${serviceId}?tab=runbooks`);
          }}
        />
      )}

      {/* Rules Grid List */}
      {filteredBindings.length > 0 && (
        <div className="space-y-3">
          {filteredBindings.map(binding =>
            binding.detachedAt ? (
              <ArchivedRuleCard key={binding.id} serviceId={serviceId} binding={binding} />
            ) : (
              <RuleCard
                key={binding.id}
                serviceId={serviceId}
                binding={binding}
                availableRunbooks={availableRunbooks}
                availableAgents={availableAgents}
                availableAgentPools={availableAgentPools}
                canManage={canManage}
                configurationAvailable={configurationAvailable}
                loadErrors={loadErrors}
                userTimeZone={userTimeZone}
                automationContext={automationContext}
                unattendedWriteDetails={unattendedWriteDetails[binding.id]}
                canAuthorizeUnattendedWrites={canAuthorizeUnattendedWrites}
              />
            )
          )}
        </div>
      )}

      {/* Empty State when no rules exist */}
      {bindings.length === 0 && (
        <EmptyHint
          icon={archived ? Archive : BookOpen}
          title={
            archived
              ? 'No archived rules'
              : rulesSearch
                ? 'No rules match your search'
                : 'No service runbooks attached'
          }
          description={
            archived
              ? 'Detached automation rules appear here with their retained execution audit history.'
              : rulesSearch
                ? 'Try a different keyword, or clear the search filter to display all rules.'
                : canManage
                  ? 'Attach an automated recovery runbook from the catalog to handle incidents automatically.'
                  : 'No recovery runbooks have been attached to this service yet.'
          }
          action={
            !archived && !rulesSearch && canManage && configurationAvailable ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {availableRunbooks.length > 0 && (
                  <CreateRuleSheet
                    serviceId={serviceId}
                    runbooks={availableRunbooks}
                    agents={availableAgents}
                    pools={availableAgentPools}
                    automationContext={automationContext}
                  />
                )}
                <Button asChild variant="outline" size="sm" className="h-9 gap-1.5 text-xs">
                  <Link href="/runbooks">
                    <BookOpen className="h-3.5 w-3.5" aria-hidden />
                    Browse catalog
                  </Link>
                </Button>
              </div>
            ) : undefined
          }
          className="border-border/80 bg-card/60 shadow-2xs"
        />
      )}

      {/* Empty State when filters return 0 results */}
      {bindings.length > 0 && filteredBindings.length === 0 && (
        <EmptyHint
          icon={Filter}
          title="No matching rules found"
          description="None of the attached rules match your current search query or execution mode filter."
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearchQuery('');
                setModeFilter('ALL');
                if (rulesSearch) {
                  router.push(
                    buildRunbooksHref({ rulesSearch: undefined, rulesAfter: undefined }),
                    { scroll: false }
                  );
                }
              }}
            >
              Reset Filters
            </Button>
          }
        />
      )}

      {/* Server-Side Pagination */}
      {pagination && (pagination.after || pagination.hasNext) && (
        <nav
          aria-label="Automation rule pages"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-border/80 pt-4 text-xs"
        >
          <span className="text-muted-foreground tabular-nums font-medium">
            {bindings.length} rules on this page
          </span>
          <div className="flex gap-2">
            {pagination.after && (
              <Button asChild variant="outline" size="sm" className="h-8 text-xs">
                <Link href={buildRunbooksHref({ rulesAfter: undefined })}>First rules</Link>
              </Button>
            )}
            {pagination.hasNext && (
              <Button asChild variant="outline" size="sm" className="h-8 text-xs">
                <Link href={buildRunbooksHref({ rulesAfter: pagination.nextCursor || undefined })}>
                  Next rules
                </Link>
              </Button>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
