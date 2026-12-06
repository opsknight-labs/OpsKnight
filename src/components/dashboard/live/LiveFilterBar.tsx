'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Briefcase, Check, ChevronDown, Search, SlidersHorizontal, Users, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toneClasses } from '@/components/patterns/status-tone';
import { Button } from '@/components/ui/shadcn/button';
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
import {
  LIVE_INCIDENT_VIEWS,
  liveViewLabel,
  type LiveFacetOption,
  type LiveIncidentQuery,
} from '@/lib/dashboard/live-incidents-shared';
import { useLiveDashboard } from './LiveDashboardProvider';

export type LiveDirectoryOption = { id: string; name: string };

const SEARCH_DEBOUNCE_MS = 250;
const controlClass =
  'h-8 rounded-md border-input bg-background px-2.5 text-xs shadow-2xs transition-colors hover:border-foreground/25 hover:bg-background';

/** Facet options with live counts first, then the rest of the viewer's directory at zero. */
function mergeOptions(directory: LiveDirectoryOption[], facets: LiveFacetOption[]) {
  const seen = new Set(facets.map(option => option.id));
  return [
    ...facets,
    ...directory
      .filter(entry => !seen.has(entry.id))
      .map(entry => ({ ...entry, count: 0, critical: 0 })),
  ];
}

function FacetCombobox({
  label,
  icon,
  testId,
  value,
  options,
  onChange,
  className,
  compactLabel = false,
}: {
  label: string;
  icon: React.ReactNode;
  testId: string;
  value: string | null;
  options: LiveFacetOption[];
  onChange: (id: string | null) => void;
  className?: string;
  compactLabel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find(option => option.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={`Filter live incidents by ${label.toLowerCase()}`}
          data-testid={testId}
          className={cn(
            controlClass,
            'justify-between gap-1.5 font-normal',
            value && 'border-primary/50 bg-primary/5 font-medium text-primary',
            className
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {icon}
            <span className="truncate">
              {selected?.name ?? (compactLabel ? label : `All ${label.toLowerCase()}s`)}
            </span>
          </span>
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 shrink-0 opacity-50 transition-transform duration-150',
              open && 'rotate-180'
            )}
            aria-hidden
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-84 overflow-hidden border p-0" align="start">
        <Command>
          <CommandInput placeholder={`Search ${label.toLowerCase()}s…`} />
          <CommandList className="max-h-[280px] p-1">
            <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
              No {label.toLowerCase()}s found.
            </CommandEmpty>
            <CommandGroup>
              <CommandItem
                value={`all ${label}`}
                onSelect={() => {
                  onChange(null);
                  setOpen(false);
                }}
                className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <span className="flex-1">All {label.toLowerCase()}s</span>
                <span className="flex h-3.5 w-3.5 items-center justify-center">
                  {!value && <Check className="h-3.5 w-3.5 text-primary" aria-hidden />}
                </span>
              </CommandItem>
              {options.map(option => (
                <CommandItem
                  key={option.id}
                  value={`${option.name} ${option.id}`}
                  data-testid={`${testId}-option`}
                  onSelect={() => {
                    onChange(option.id);
                    setOpen(false);
                  }}
                  className="group cursor-pointer px-2.5 py-1.5 text-xs"
                >
                  <span className="flex-1 truncate font-medium text-foreground">{option.name}</span>
                  <div className="flex shrink-0 items-center gap-1.5 pl-2">
                    {option.critical > 0 && (
                      <span
                        className={cn(
                          'rounded-sm border px-1.5 text-2xs font-semibold tabular-nums',
                          toneClasses('critical').soft
                        )}
                      >
                        {option.critical} crit
                      </span>
                    )}
                    <span
                      className={cn(
                        'min-w-5 rounded px-1 text-center font-mono text-2xs tabular-nums',
                        option.count > 0
                          ? 'bg-muted font-medium text-foreground'
                          : 'text-muted-foreground/60'
                      )}
                    >
                      {option.count}
                    </span>
                    <span className="flex h-3.5 w-3.5 items-center justify-center">
                      {option.id === value && (
                        <Check className="h-3.5 w-3.5 text-primary" aria-hidden />
                      )}
                    </span>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  testId,
  cols,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; count?: number }>;
  onChange: (value: T) => void;
  testId: string;
  cols?: string;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </legend>
      <div
        role="radiogroup"
        aria-label={label}
        className={cn(
          'grid gap-1 rounded-md border border-border bg-muted/30 p-1',
          cols ?? 'grid-cols-3'
        )}
        data-testid={testId}
      >
        {options.map(option => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              data-value={option.value}
              onClick={() => onChange(option.value)}
              className={cn(
                'flex items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-all outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                selected
                  ? 'border border-border bg-background font-semibold text-foreground shadow-2xs'
                  : 'border border-transparent text-muted-foreground hover:bg-background/40 hover:text-foreground'
              )}
            >
              <span>{option.label}</span>
              {option.count !== undefined && (
                <span
                  className={cn(
                    'font-mono text-2xs tabular-nums',
                    selected ? 'font-semibold text-primary' : 'text-muted-foreground/80'
                  )}
                >
                  {option.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** View picker for the Filters popover; every view stays one keyboard path away. */
function LiveViewPicker() {
  const { query, setQuery, snapshot } = useLiveDashboard();
  const counts = new Map(Object.entries(snapshot?.facets.views ?? {}));
  return (
    <fieldset>
      <legend className="mb-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
        View
      </legend>
      <div role="radiogroup" aria-label="Live incident view" className="grid grid-cols-2 gap-1.5">
        {LIVE_INCIDENT_VIEWS.map(view => {
          const active = query.view === view;
          const count = counts.get(view);
          return (
            <button
              key={view}
              type="button"
              role="radio"
              aria-checked={active}
              data-testid={`live-view-${view}`}
              onClick={() => setQuery({ view })}
              className={cn(
                'flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-all outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'border-primary/60 bg-primary/10 font-semibold text-primary shadow-2xs'
                  : 'border-border/70 bg-card text-foreground hover:border-border hover:bg-muted/60'
              )}
            >
              <span className="truncate">{liveViewLabel(view)}</span>
              {count !== undefined && (
                <span
                  className={cn(
                    'rounded px-1 font-mono text-2xs tabular-nums',
                    active
                      ? 'bg-primary/20 font-bold text-primary'
                      : 'bg-muted/60 text-muted-foreground'
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export function LiveToolbar({
  services,
  teams,
}: {
  services: LiveDirectoryOption[];
  teams: LiveDirectoryOption[];
}) {
  const { query, setQuery, snapshot } = useLiveDashboard();
  const facets = snapshot?.facets;
  const [search, setSearch] = useState(query.search);
  const [syncedSearch, setSyncedSearch] = useState(query.search);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  if (syncedSearch !== query.search) {
    setSyncedSearch(query.search);
    setSearch(query.search);
  }
  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    []
  );

  const serviceOptions = useMemo(
    () => mergeOptions(services, facets?.services ?? []),
    [services, facets?.services]
  );
  const teamOptions = useMemo(
    () => mergeOptions(teams, facets?.teams ?? []),
    [teams, facets?.teams]
  );

  const onSearch = (value: string) => {
    setSearch(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setQuery({ search: value }), SEARCH_DEBOUNCE_MS);
  };

  const moreCount =
    (query.teamId ? 1 : 0) +
    (query.status !== 'all' ? 1 : 0) +
    (query.urgency !== 'all' ? 1 : 0) +
    (query.assignment !== 'all' ? 1 : 0);

  return (
    <div className="flex min-w-0 flex-1 basis-full flex-wrap items-center justify-start gap-1.5 sm:basis-0 sm:flex-nowrap sm:justify-end">
      <div className="relative w-full min-w-32 sm:w-auto sm:max-w-[24rem] sm:flex-1">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          id="live-incident-search"
          data-testid="live-search"
          value={search}
          onChange={event => onSearch(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              onSearch('');
              (event.target as HTMLInputElement).blur();
            }
          }}
          placeholder="Filter live queue…"
          aria-label="Search live incidents by title or service"
          aria-keyshortcuts="/"
          className={cn(controlClass, 'w-full pl-8 pr-7')}
        />
        {search ? (
          <button
            type="button"
            onClick={() => onSearch('')}
            aria-label="Clear live queue search"
            data-testid="live-search-clear"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-border bg-muted px-1 font-mono text-2xs text-muted-foreground sm:block">
            /
          </kbd>
        )}
      </div>
      <FacetCombobox
        label="Service"
        testId="live-filter-service"
        icon={<Briefcase className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
        value={query.serviceId}
        options={serviceOptions}
        onChange={serviceId => setQuery({ serviceId })}
        className="max-w-44 shrink-0"
        compactLabel
      />
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            data-testid="live-more-filters"
            className={cn(
              controlClass,
              'gap-1.5 font-medium',
              moreCount > 0 && 'border-primary/50 bg-primary/5 text-primary'
            )}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Filters
            {moreCount > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-2xs font-bold text-primary-foreground">
                {moreCount}
              </span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          collisionPadding={12}
          className="max-h-[min(38rem,var(--radix-popover-content-available-height))] w-92 max-w-[calc(100vw-2rem)] space-y-3.5 overflow-y-auto overscroll-contain p-3.5 border"
        >
          <div className="flex items-center justify-between border-b border-border/60 pb-2.5">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              <span className="text-xs font-semibold tracking-tight text-foreground">
                Filter Incidents
              </span>
              {moreCount > 0 && (
                <span className="rounded-full bg-muted px-1.5 text-2xs font-semibold tabular-nums text-foreground">
                  {moreCount} active
                </span>
              )}
            </div>
            {moreCount > 0 && (
              <button
                type="button"
                onClick={() =>
                  setQuery({
                    teamId: null,
                    status: 'all',
                    urgency: 'all',
                    assignment: 'all',
                  })
                }
                className="text-2xs font-medium text-muted-foreground hover:text-foreground transition-colors outline-hidden focus-visible:underline"
              >
                Reset all
              </button>
            )}
          </div>
          <LiveViewPicker />
          <div>
            <p className="mb-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              Team
            </p>
            <FacetCombobox
              label="Team"
              testId="live-filter-team"
              icon={<Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
              value={query.teamId}
              options={teamOptions}
              onChange={teamId => setQuery({ teamId })}
              className="w-full"
            />
          </div>
          <Segmented
            label="Status"
            testId="live-filter-status"
            value={query.status}
            onChange={status => setQuery({ status })}
            options={[
              { value: 'all', label: 'Any' },
              { value: 'OPEN', label: 'Triggered', count: facets?.status.OPEN },
              { value: 'ACKNOWLEDGED', label: 'Acked', count: facets?.status.ACKNOWLEDGED },
            ]}
          />
          <Segmented
            label="Urgency"
            testId="live-filter-urgency"
            value={query.urgency}
            onChange={urgency => setQuery({ urgency })}
            cols="grid-cols-4"
            options={[
              { value: 'all', label: 'Any' },
              { value: 'HIGH', label: 'High', count: facets?.urgency.HIGH },
              { value: 'MEDIUM', label: 'Med', count: facets?.urgency.MEDIUM },
              { value: 'LOW', label: 'Low', count: facets?.urgency.LOW },
            ]}
          />
          <Segmented
            label="Assignment"
            testId="live-filter-assignment"
            value={query.assignment}
            onChange={assignment => setQuery({ assignment })}
            options={[
              { value: 'all', label: 'Anyone' },
              { value: 'unassigned', label: 'Unassigned', count: facets?.assignment.unassigned },
              { value: 'assigned', label: 'Assigned', count: facets?.assignment.assigned },
            ]}
          />
          <p className="border-t border-border/60 pt-2.5 text-2xs text-muted-foreground">
            Snoozed and suppressed incidents are not active.{' '}
            <Link
              href="/incidents?filter=muted"
              className="font-medium text-primary hover:underline"
            >
              View muted incidents
            </Link>
          </p>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** One-click preset strip above the queue so common triage slices never require a popover click. */
const QUICK_PRESETS = [
  { key: 'active', label: 'All Active', view: 'active' },
  { key: 'critical', label: 'Critical', view: 'critical' },
  { key: 'unassigned', label: 'Unassigned', view: 'unassigned' },
  { key: 'breaching', label: 'SLA Risk', view: 'breaching' },
  { key: 'mine', label: 'Mine', view: 'mine' },
] as const;

function facetCountForView(
  counts: Record<string, number> | undefined,
  view: string
): number | undefined {
  if (!counts) return undefined;
  switch (view) {
    case 'active':
      return counts.active;
    case 'critical':
      return counts.critical;
    case 'unassigned':
      return counts.unassigned;
    case 'breaching':
      return counts.breaching;
    case 'mine':
      return counts.mine;
    default:
      return undefined;
  }
}

export function LiveQuickViews() {
  const { query, setQuery, snapshot } = useLiveDashboard();
  const counts = snapshot?.facets.views;

  return (
    <div
      role="tablist"
      aria-label="Quick incident views"
      data-testid="live-quick-views"
      className="flex items-center gap-1 overflow-x-auto scrollbar-none py-0.5"
    >
      {QUICK_PRESETS.map(preset => {
        const active = query.view === preset.view;
        const count = facetCountForView(counts, preset.view);
        return (
          <button
            key={preset.key}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={`live-quick-view-${preset.key}`}
            onClick={() =>
              setQuery({
                view: active && preset.view !== 'active' ? 'active' : preset.view,
              })
            }
            className={cn(
              'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-2xs font-medium outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring cursor-pointer',
              active
                ? 'bg-muted text-foreground font-semibold ring-1 ring-inset ring-border'
                : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
            )}
          >
            <span>{preset.label}</span>
            {count !== undefined && count > 0 && (
              <span
                className={cn(
                  'rounded-full px-1 font-mono text-[10px] tabular-nums',
                  active ? 'bg-card text-foreground' : 'text-muted-foreground/80'
                )}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Removable chips for everything narrowing the feed, including a tile-selected view. */
export function LiveActiveFilters({
  services,
  teams,
}: {
  services: LiveDirectoryOption[];
  teams: LiveDirectoryOption[];
}) {
  const { query, setQuery, snapshot } = useLiveDashboard();
  const serviceName =
    snapshot?.facets.services.find(option => option.id === query.serviceId)?.name ??
    services.find(option => option.id === query.serviceId)?.name;
  const teamName =
    snapshot?.facets.teams.find(option => option.id === query.teamId)?.name ??
    teams.find(option => option.id === query.teamId)?.name;
  const chips: Array<{ key: string; label: string; clear: Partial<LiveIncidentQuery> }> = [];
  if (query.view !== 'active')
    chips.push({ key: 'view', label: liveViewLabel(query.view), clear: { view: 'active' } });
  if (query.serviceId)
    chips.push({ key: 'service', label: serviceName ?? 'Service', clear: { serviceId: null } });
  if (query.teamId)
    chips.push({ key: 'team', label: `Team: ${teamName ?? 'Selected'}`, clear: { teamId: null } });
  if (query.status !== 'all')
    chips.push({
      key: 'status',
      label: query.status === 'OPEN' ? 'Triggered' : 'Acknowledged',
      clear: { status: 'all' },
    });
  if (query.urgency !== 'all')
    chips.push({
      key: 'urgency',
      label: `${query.urgency.charAt(0)}${query.urgency.slice(1).toLowerCase()} urgency`,
      clear: { urgency: 'all' },
    });
  if (query.assignment !== 'all')
    chips.push({
      key: 'assignment',
      label: query.assignment === 'unassigned' ? 'Unassigned' : 'Assigned',
      clear: { assignment: 'all' },
    });
  if (query.search)
    chips.push({ key: 'search', label: `“${query.search}”`, clear: { search: '' } });
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="live-filter-chips">
      <span className="text-2xs font-medium text-muted-foreground">Filtered by</span>
      {chips.map(chip => (
        <button
          key={chip.key}
          type="button"
          onClick={() => setQuery(chip.clear)}
          className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/5 px-2 py-0.5 text-2xs font-medium text-foreground hover:bg-primary/10 outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Remove filter ${chip.label}`}
        >
          {chip.label}
          <X className="h-3 w-3 shrink-0" aria-hidden />
        </button>
      ))}
      {chips.length > 1 && (
        <button
          type="button"
          data-testid="live-clear-filters"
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
          className="text-2xs font-semibold text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Clear all
        </button>
      )}
    </div>
  );
}
