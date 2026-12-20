'use client';

import { useState } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/shadcn/sheet';
import {
  MoreHorizontal,
  ArrowUpRight,
  AlertTriangle,
  Eye,
  Settings,
  Globe,
  Shield,
  Users,
  Server,
  Network,
  Plug,
  Wrench,
} from 'lucide-react';
import EmptyState from '@/components/ui/EmptyState';
import Pagination from '@/components/service/Pagination';
import ServiceIntelligenceBadges, {
  type ServiceIntelligenceBadgeData,
} from '@/components/service/ServiceIntelligenceBadges';
import { ServicesSortSelect, useServicesParams } from '@/components/service/ServicesFilters';
import {
  DirectoryCardGrid,
  DirectoryGuide,
  DirectoryHeader,
  DirectoryPrimaryCell,
  DirectoryTable,
  TruncatedText,
  toneClasses,
  useDirectoryColumns,
  useDirectoryView,
  type DirectoryColumn,
  type DirectorySort,
} from '@/components/patterns';

export type ServiceListItem = {
  id: string;
  name: string;
  description: string | null;
  region: string | null;
  slaTier: string | null;
  dynamicStatus: 'OPERATIONAL' | 'DEGRADED' | 'CRITICAL';
  openIncidentCount: number;
  hasCritical: boolean;
  incidentCount?: number;
  metricDataState?: 'available' | 'unavailable';
  /** Optional intelligence badges; absent when there is nothing to show or the viewer may not see them. */
  intelligenceBadges?: ServiceIntelligenceBadgeData;
  maintenanceTitle?: string | null;
  /** Why the service ranks high under the "Needs attention" sort; set only for that sort. */
  attentionReasons?: string[];
  team?: { id: string; name: string } | null;
  policy?: { id: string; name: string } | null;
  _count?: { incidents: number };
};

type ServicesListTableProps = {
  services: ServiceListItem[];
  canManageServices: boolean;
  showNoiseControls?: boolean;
  currentSort?: string;
  hasActiveFilters?: boolean;
  emptyState?: { title: string; description: string };
  pagination?: {
    currentPage: number;
    totalPages: number;
    totalItems: number;
    itemsPerPage: number;
  };
};

function serviceInitials(name: string): string {
  const words = name
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return name.trim().slice(0, 2).toUpperCase() || 'SV';
}

function monogramDotTone(status: string): string {
  switch (status) {
    case 'OPERATIONAL':
      return 'bg-status-ok';
    case 'DEGRADED':
      return 'bg-status-elevated';
    case 'CRITICAL':
      return 'bg-status-critical';
    default:
      return 'bg-muted-foreground';
  }
}

function ServiceMonogram({ name, status }: { name: string; status: string }) {
  return (
    <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 font-mono text-xs font-semibold text-foreground">
      {serviceInitials(name)}
      <span
        aria-hidden="true"
        className={cn(
          'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-card',
          monogramDotTone(status)
        )}
      />
    </span>
  );
}

function ServiceStatusBadge({ status }: { status: string }) {
  const dot = <span className="h-1.5 w-1.5 rounded-full bg-current shrink-0" aria-hidden="true" />;
  const base =
    'inline-flex h-5.5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 text-[11px] font-semibold leading-none tracking-[-0.005em] transition-colors';
  if (status === 'OPERATIONAL') {
    return (
      <span className={cn(base, toneClasses('ok').filled)}>
        {dot}
        Operational
      </span>
    );
  }
  if (status === 'DEGRADED') {
    return (
      <span className={cn(base, toneClasses('elevated').filled)}>
        {dot}
        Degraded
      </span>
    );
  }
  if (status === 'CRITICAL') {
    return (
      <span className={cn(base, toneClasses('critical').filled)}>
        {dot}
        Critical
      </span>
    );
  }
  return (
    <span className={cn(base, toneClasses('neutral').soft)}>
      {dot}
      Unknown
    </span>
  );
}

function resolveEffectiveBadges(
  service: ServiceListItem
): ServiceIntelligenceBadgeData | undefined {
  const effectiveBadges =
    service.maintenanceTitle && service.intelligenceBadges
      ? { ...service.intelligenceBadges, maintenance: undefined }
      : service.intelligenceBadges;
  if (
    !effectiveBadges ||
    (!effectiveBadges.maintenance && !effectiveBadges.sloBurning && !effectiveBadges.noiseMode)
  ) {
    return undefined;
  }
  return effectiveBadges;
}

function ServiceBadgesCell({ service }: { service: ServiceListItem }) {
  const effectiveBadges = resolveEffectiveBadges(service);
  if (!effectiveBadges) {
    return <span className="text-xs text-muted-foreground/50">—</span>;
  }
  return <ServiceIntelligenceBadges serviceId={service.id} badges={effectiveBadges} />;
}

function StatusCell({ service }: { service: ServiceListItem }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <ServiceStatusBadge status={service.dynamicStatus} />
      {service.maintenanceTitle ? (
        <Badge variant="info" size="xs" title={service.maintenanceTitle}>
          In maintenance
          {service.attentionReasons?.length ? ` +${service.attentionReasons.length}` : ''}
        </Badge>
      ) : service.attentionReasons?.length ? (
        // The top reason on the badge says why this row ranks where it does; the rest are in the title.
        <Badge variant="warning" size="xs" title={service.attentionReasons.join('. ')}>
          <span className="sr-only">Needs attention: </span>
          {service.attentionReasons[0]}
          {service.attentionReasons.length > 1 && (
            <>
              <span aria-hidden="true"> +{service.attentionReasons.length - 1}</span>
              <span className="sr-only">. {service.attentionReasons.slice(1).join('. ')}</span>
            </>
          )}
        </Badge>
      ) : null}
    </span>
  );
}

/** Active incident count; amber when open, red when any is high urgency. */
function OpenIncidents({ service, long = false }: { service: ServiceListItem; long?: boolean }) {
  if (service.metricDataState === 'unavailable') {
    return (
      <span className={cn('font-semibold', toneClasses('elevated').text)}>
        {long ? 'Metrics unavailable' : <span title="Metrics unavailable">—</span>}
      </span>
    );
  }
  const count = service.openIncidentCount;
  if (count === 0) {
    return (
      <span className={cn('tabular-nums', long ? toneClasses('ok').text : 'text-muted-foreground')}>
        {long ? 'No active incidents' : 0}
      </span>
    );
  }
  return (
    <span
      className={cn(
        'font-semibold tabular-nums',
        toneClasses(service.hasCritical ? 'critical' : 'elevated').text
      )}
      title={service.hasCritical ? 'Includes high-urgency incidents' : undefined}
    >
      {long ? `${count} active ${count === 1 ? 'incident' : 'incidents'}` : count}
    </span>
  );
}

function PolicyLink({ policy }: { policy?: ServiceListItem['policy'] }) {
  if (!policy) return <span className="text-muted-foreground">—</span>;
  return (
    <Link
      href={`/policies/${policy.id}`}
      className="relative z-10 inline-flex min-w-0 max-w-[148px] hover:underline"
    >
      <TruncatedText text={policy.name} />
    </Link>
  );
}

function ServiceActions({
  service,
  onInspect,
}: {
  service: ServiceListItem;
  onInspect?: (service: ServiceListItem) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-11 w-11 sm:h-8 sm:w-8 p-0 text-muted-foreground hover:text-foreground"
          aria-label={`Actions for ${service.name}`}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onInspect && (
          <>
            <DropdownMenuItem onClick={() => onInspect(service)} className="cursor-pointer">
              <Eye aria-hidden="true" />
              Quick inspect
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem asChild>
          <Link href={`/services/${service.id}`} className="flex cursor-pointer items-center gap-2">
            <ArrowUpRight aria-hidden="true" />
            View Details
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link
            href={`/services/${service.id}/settings`}
            className="flex cursor-pointer items-center gap-2"
          >
            <Settings aria-hidden="true" />
            Settings
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const muted = (value: string | null | undefined, maxWidth = 'max-w-[140px]') =>
  value ? (
    <TruncatedText text={value} className={maxWidth} />
  ) : (
    <span className="text-muted-foreground/60">—</span>
  );

function buildColumns(
  showSignalColumn: boolean,
  showNoiseControls: boolean
): DirectoryColumn<ServiceListItem>[] {
  return [
    {
      id: 'service',
      header: 'Service',
      sortKey: 'name',
      className: 'w-full max-w-0 min-w-[180px]',
      cell: s => (
        <DirectoryPrimaryCell
          href={`/services/${s.id}`}
          title={s.name}
          subtitle={s.description ?? undefined}
          leading={<ServiceMonogram name={s.name} status={s.dynamicStatus} />}
        />
      ),
    },
    { id: 'status', header: 'Status', hideable: true, cell: s => <StatusCell service={s} /> },
    ...(showSignalColumn
      ? [
          {
            id: 'signals',
            header: showNoiseControls ? 'Noise & signals' : 'Signals',
            hideable: true,
            className: 'hidden sm:table-cell whitespace-nowrap',
            cell: (s: ServiceListItem) => <ServiceBadgesCell service={s} />,
          },
        ]
      : []),
    {
      id: 'team',
      header: 'Team',
      hideable: true,
      className: 'hidden w-32 max-w-32 md:table-cell',
      cell: s => muted(s.team?.name, 'max-w-[120px]'),
    },
    {
      id: 'incidents',
      header: 'Open incidents',
      sortKey: 'incidents',
      hideable: true,
      className: 'w-28 whitespace-nowrap text-right',
      cell: s => <OpenIncidents service={s} />,
    },
    {
      id: 'policy',
      header: 'Escalation policy',
      hideable: true,
      className: 'hidden w-40 max-w-40 lg:table-cell',
      cell: s => <PolicyLink policy={s.policy} />,
    },
    {
      id: 'sla',
      header: 'SLA tier',
      hideable: true,
      className: 'hidden w-24 whitespace-nowrap xl:table-cell',
      cell: s =>
        s.slaTier ? (
          <Badge variant="neutral" size="xs" className="max-w-[84px] truncate font-medium">
            {s.slaTier}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground/50">—</span>
        ),
    },
    {
      id: 'region',
      header: 'Region',
      hideable: true,
      className: 'hidden w-32 max-w-32 xl:table-cell',
      cell: s => muted(s.region, 'max-w-[120px]'),
    },
  ];
}

function mobileRow(s: ServiceListItem) {
  const effectiveBadges = resolveEffectiveBadges(s);
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <ServiceMonogram name={s.name} status={s.dynamicStatus} />
          <Link
            href={`/services/${s.id}`}
            className="min-w-0 text-sm font-semibold text-foreground hover:underline"
          >
            <TruncatedText text={s.name} />
          </Link>
        </div>
        <ServiceStatusBadge status={s.dynamicStatus} />
      </div>
      {effectiveBadges && (
        <div className="pl-10">
          <ServiceIntelligenceBadges serviceId={s.id} badges={effectiveBadges} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-10 text-xs text-muted-foreground">
        {s.team && (
          <TruncatedText
            text={s.team.name}
            className="max-w-[160px] font-medium text-foreground/80"
          />
        )}
        {s.team && <span aria-hidden="true">·</span>}
        <span className="shrink-0">
          <OpenIncidents service={s} long />
        </span>
        {s.slaTier && (
          <>
            <span aria-hidden="true">·</span>
            <span>{s.slaTier}</span>
          </>
        )}
        {s.region && (
          <>
            <span aria-hidden="true">·</span>
            <TruncatedText text={s.region} className="max-w-[140px]" />
          </>
        )}
      </div>
    </div>
  );
}

function ServiceCard({
  service,
  canManageServices,
  onInspect,
}: {
  service: ServiceListItem;
  canManageServices: boolean;
  onInspect: (service: ServiceListItem) => void;
}) {
  const effectiveBadges = resolveEffectiveBadges(service);
  return (
    <div className="group relative flex flex-col justify-between overflow-hidden rounded-lg border border-border bg-card shadow-xs transition-colors hover:border-foreground/25 hover:bg-muted/20 focus-within:ring-2 focus-within:ring-ring">
      <div className="space-y-2.5 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <ServiceMonogram name={service.name} status={service.dynamicStatus} />
            <div className="min-w-0">
              {/* Stretched link: the whole card opens the service. */}
              <Link
                href={`/services/${service.id}`}
                className="block min-w-0 text-sm font-semibold text-foreground after:absolute after:inset-0 after:content-[''] hover:text-primary focus-visible:outline-hidden"
              >
                <TruncatedText text={service.name} className="relative z-10" />
              </Link>
              <div className="mt-1">
                <StatusCell service={service} />
              </div>
            </div>
          </div>
          {canManageServices ? (
            <div className="relative z-10 -mr-1.5 -mt-1.5 shrink-0">
              <ServiceActions service={service} onInspect={onInspect} />
            </div>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onInspect(service)}
              aria-label={`Inspect ${service.name}`}
              className="relative z-10 -mr-1.5 -mt-1.5 h-11 w-11 sm:h-8 sm:w-8 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>
        {service.description && (
          <TruncatedText
            as="p"
            lines={2}
            text={service.description}
            className="text-xs leading-relaxed text-muted-foreground"
          />
        )}
        {effectiveBadges && (
          <div className="relative z-10 pt-0.5">
            <ServiceIntelligenceBadges serviceId={service.id} badges={effectiveBadges} />
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border bg-muted/20 px-3.5 py-2 text-xs text-muted-foreground">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {service.team && (
            <span className="relative z-10 flex min-w-0 items-center gap-1">
              <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
              <TruncatedText text={service.team.name} className="max-w-[140px]" />
            </span>
          )}
          {service.region && (
            <span className="flex items-center gap-1">
              <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
              {service.region}
            </span>
          )}
          {service.slaTier && (
            <span className="flex items-center gap-1">
              <Shield className="h-3 w-3 shrink-0" aria-hidden="true" />
              {service.slaTier}
            </span>
          )}
          {service.policy && (
            <span className="relative z-10 flex min-w-0 items-center gap-1">
              <Network className="h-3 w-3 shrink-0" aria-hidden="true" />
              <PolicyLink policy={service.policy} />
            </span>
          )}
        </div>
        <div className="shrink-0">
          <OpenIncidents service={service} long />
        </div>
      </div>
    </div>
  );
}

function ServiceInspectSheet({
  service,
  onClose,
}: {
  service: ServiceListItem | null;
  onClose: () => void;
}) {
  const effectiveBadges = service ? resolveEffectiveBadges(service) : undefined;
  return (
    <Sheet open={Boolean(service)} onOpenChange={open => !open && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        {service && (
          <>
            <SheetHeader className="border-b border-border px-6 py-5 pr-12 text-left">
              <div className="flex items-center gap-3">
                <ServiceMonogram name={service.name} status={service.dynamicStatus} />
                <div className="min-w-0">
                  <SheetTitle className="text-base font-semibold wrap-break-word">
                    <TruncatedText text={service.name} lines={2} />
                  </SheetTitle>
                  <SheetDescription className="text-xs text-muted-foreground">
                    Service health & routing snapshot
                  </SheetDescription>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-2">
                <StatusCell service={service} />
                {effectiveBadges && (
                  <ServiceIntelligenceBadges serviceId={service.id} badges={effectiveBadges} />
                )}
              </div>
            </SheetHeader>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm">
              {service.description && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {service.description}
                </p>
              )}

              {service.maintenanceTitle && (
                <div className="flex items-start gap-2.5 rounded-lg border border-status-info-border/30 bg-status-info-soft p-3 text-xs text-status-info-deep dark:border-status-info/40 dark:bg-status-info/15 dark:text-blue-300">
                  <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="font-semibold">Scheduled Maintenance</div>
                    <div className="mt-0.5 opacity-90">{service.maintenanceTitle}</div>
                  </div>
                </div>
              )}

              {service.attentionReasons && service.attentionReasons.length > 0 && (
                <div className="flex items-start gap-2.5 rounded-lg border border-status-elevated-border/30 bg-status-elevated-soft p-3 text-xs text-status-elevated-deep dark:border-status-elevated/40 dark:bg-status-elevated/15 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <div className="space-y-1">
                    <div className="font-semibold">Attention Required</div>
                    <ul className="list-inside list-disc space-y-0.5 opacity-90">
                      {service.attentionReasons.map(reason => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              <dl className="divide-y divide-border rounded-lg border border-border bg-muted/20">
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                  <dt className="text-muted-foreground">Open incidents</dt>
                  <dd>
                    <OpenIncidents service={service} long />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                  <dt className="text-muted-foreground">Owning team</dt>
                  <dd className="font-medium text-foreground">
                    {service.team?.name ?? 'Unassigned'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                  <dt className="text-muted-foreground">Escalation policy</dt>
                  <dd className="font-medium text-foreground">
                    {service.policy ? (
                      <Link href={`/policies/${service.policy.id}`} className="hover:underline">
                        {service.policy.name}
                      </Link>
                    ) : (
                      'None'
                    )}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                  <dt className="text-muted-foreground">SLA tier</dt>
                  <dd className="font-medium text-foreground">{service.slaTier ?? '—'}</dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                  <dt className="text-muted-foreground">Region</dt>
                  <dd className="font-medium text-foreground">{service.region ?? '—'}</dd>
                </div>
              </dl>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-6 py-3.5">
              <div className="flex items-center gap-2">
                <Button asChild variant="outline" size="sm" className="h-8 text-xs">
                  <Link href={`/services/${service.id}/integrations`}>Integrations</Link>
                </Button>
                <Button asChild variant="outline" size="sm" className="h-8 text-xs">
                  <Link href={`/services/${service.id}/settings`}>Settings</Link>
                </Button>
              </div>
              <Button asChild size="sm" className="h-8 gap-1.5 text-xs">
                <Link href={`/services/${service.id}`}>
                  <span>Open Service</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

const GUIDE_STEPS = [
  {
    title: 'Create a service',
    description: 'Name it, pick the owning team and set its service tier.',
  },
  {
    title: 'Connect alert sources',
    description:
      'Add an integration on the service’s Integrations tab. Alerts sent to it open incidents on the service.',
  },
  {
    title: 'Attach an escalation policy',
    description: 'Incidents on the service page responders through its escalation policy.',
  },
];

const GUIDE_LINKS = [
  {
    label: 'Escalation Policies',
    href: '/policies',
    icon: <Network className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    label: 'Integrations',
    href: '/settings/integrations',
    icon: <Plug className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    label: 'Team Directory',
    href: '/teams',
    icon: <Users className="h-3.5 w-3.5" aria-hidden="true" />,
  },
];

export default function ServicesListTable({
  services,
  canManageServices,
  showNoiseControls = false,
  currentSort,
  hasActiveFilters = false,
  pagination,
  emptyState,
}: ServicesListTableProps) {
  const showSignalColumn = showNoiseControls || services.some(s => Boolean(s.intelligenceBadges));
  const tableColumns = buildColumns(showSignalColumn, showNoiseControls);
  const [view, setView] = useDirectoryView('services');
  const columnVisibility = useDirectoryColumns('services', tableColumns);
  const { updateParams } = useServicesParams();
  const [inspectedService, setInspectedService] = useState<ServiceListItem | null>(null);
  // The URL sort is `<key>_<direction>` (e.g. incidents_desc); "status" has no column.
  const [sortKey, sortDirection] = (currentSort ?? 'name_asc').split('_');
  const sort: DirectorySort | null =
    sortDirection === 'asc' || sortDirection === 'desc'
      ? { key: sortKey, direction: sortDirection }
      : null;

  const totalItems = pagination?.totalItems ?? services.length;
  const showingFrom =
    pagination && totalItems > 0
      ? (pagination.currentPage - 1) * pagination.itemsPerPage + 1
      : totalItems > 0
        ? 1
        : 0;
  const showingTo = pagination
    ? Math.min(pagination.currentPage * pagination.itemsPerPage, totalItems)
    : services.length;

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card shadow-xs">
      <DirectoryHeader
        title="Service directory"
        summary={`Showing ${showingFrom}–${showingTo} of ${totalItems}`}
        sort={<ServicesSortSelect currentSort={currentSort} />}
        columns={columnVisibility}
        density
        view={{ value: view, onChange: setView }}
        guide={<DirectoryGuide title="How services work" steps={GUIDE_STEPS} links={GUIDE_LINKS} />}
      />

      {services.some(service => service.metricDataState === 'unavailable') && (
        <div
          className={cn('border-b px-4 py-2 text-sm', toneClasses('elevated').soft)}
          role="alert"
        >
          Live service incident statistics are unavailable. Zero counts are hidden until metrics
          recover.
        </div>
      )}

      {services.length === 0 ? (
        <EmptyState
          icon={<Server className="h-6 w-6 text-muted-foreground" />}
          title={emptyState?.title ?? 'No services found'}
          description={
            emptyState?.description ??
            (hasActiveFilters
              ? 'Try adjusting your search query or filters to find services.'
              : 'Create a service to configure escalation policies, integrations, and health monitoring.')
          }
          size="md"
          action={
            hasActiveFilters ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/services">Clear filters</Link>
              </Button>
            ) : canManageServices ? (
              <Button asChild size="sm">
                <Link href="/services?create=1">Create first service</Link>
              </Button>
            ) : undefined
          }
        />
      ) : view === 'table' ? (
        <DirectoryTable
          rows={services}
          getRowId={s => s.id}
          columns={tableColumns}
          label="Services"
          hiddenColumns={columnVisibility.hidden}
          sort={sort}
          onSortChange={next => updateParams({ sort: `${next.key}_${next.direction}` })}
          onInspect={setInspectedService}
          inspectLabel={s => `Inspect ${s.name}`}
          rowActions={
            canManageServices
              ? s => <ServiceActions service={s} onInspect={setInspectedService} />
              : undefined
          }
          mobileRow={mobileRow}
        />
      ) : (
        <DirectoryCardGrid>
          {services.map(service => (
            <ServiceCard
              key={service.id}
              service={service}
              canManageServices={canManageServices}
              onInspect={setInspectedService}
            />
          ))}
        </DirectoryCardGrid>
      )}

      {pagination && (
        <Pagination
          currentPage={pagination.currentPage}
          totalPages={pagination.totalPages}
          totalItems={pagination.totalItems}
          itemsPerPage={pagination.itemsPerPage}
          itemLabel="service"
          keyboardHint="j/k navigate · o inspect · Enter open"
        />
      )}

      <ServiceInspectSheet service={inspectedService} onClose={() => setInspectedService(null)} />
    </div>
  );
}
