import Link from 'next/link';
import { ChevronRight, Plus, Server } from 'lucide-react';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import EmptyState from '@/components/ui/EmptyState';
import { toneClasses } from '@/components/patterns';
import { cn } from '@/lib/utils';

type ServiceItem = {
  id: string;
  name: string;
  description?: string | null;
  status?: string;
  policy?: { id: string; name: string } | null;
  openIncidentCount?: number;
};

type TeamOwnedServicesGridProps = {
  services: ServiceItem[];
  teamId?: string;
  canManage?: boolean;
  compact?: boolean;
  className?: string;
};

function serviceStatusTone(status?: string): { label: string; dot: string } | null {
  switch ((status ?? '').toUpperCase()) {
    case 'CRITICAL':
    case 'MAJOR_OUTAGE':
      return { label: 'Critical', dot: toneClasses('critical').solid };
    case 'DEGRADED':
    case 'PARTIAL_OUTAGE':
      return { label: 'Degraded', dot: toneClasses('elevated').solid };
    case 'MAINTENANCE':
      return { label: 'Maintenance', dot: toneClasses('info').solid };
    case 'OPERATIONAL':
      return { label: 'Operational', dot: toneClasses('ok').solid };
    default:
      return null;
  }
}

/** Owned service rows showing live health, attached escalation policy, and open incidents. */
export default function TeamOwnedServicesGrid({
  services,
  teamId: _teamId,
  canManage = false,
  compact = false,
  className,
}: TeamOwnedServicesGridProps) {
  if (services.length === 0) {
    if (compact) {
      return (
        <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground/70">
          <Server className="h-3 w-3" aria-hidden="true" /> No services
        </span>
      );
    }
    return (
      <EmptyState
        icon={<Server className="h-6 w-6 text-muted-foreground/70" />}
        title="No services assigned to this team"
        description="Assign services so this team handles escalation routing and incident ownership."
        size="sm"
        action={
          canManage ? (
            <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
              <Link href="/services">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Browse services
              </Link>
            </Button>
          ) : undefined
        }
      />
    );
  }

  if (compact) {
    const maxVisible = 2;
    const visibleServices = services.slice(0, maxVisible);
    const remainingCount = services.length - visibleServices.length;

    return (
      <div className={cn('flex flex-wrap items-center justify-end gap-1.5', className)}>
        {visibleServices.map(service => (
          <Link
            key={service.id}
            href={`/services/${service.id}`}
            className="group inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-foreground/25 hover:bg-muted/80"
          >
            <Server className="h-2.5 w-2.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
            <span className="max-w-[110px] truncate">{service.name}</span>
          </Link>
        ))}
        {remainingCount > 0 && (
          <Badge
            variant="secondary"
            size="xs"
            className="shrink-0 px-1.5 py-0.5 text-2xs font-medium tabular-nums"
          >
            +{remainingCount}
          </Badge>
        )}
      </div>
    );
  }

  return (
    <ul
      className={cn(
        'divide-y divide-border overflow-hidden rounded-lg border border-border bg-card',
        className
      )}
    >
      {services.map(service => {
        const statusMeta = serviceStatusTone(service.status);
        return (
          <li key={service.id}>
            <Link
              href={`/services/${service.id}`}
              className="group flex min-h-14 items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-hidden"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground transition-colors group-hover:text-foreground"
                >
                  <Server className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground group-hover:underline">
                    {service.name}
                  </p>
                  {(service.description || service.policy) && (
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {service.description && (
                        <span className="max-w-md truncate">{service.description}</span>
                      )}
                      {service.description && service.policy && <span aria-hidden="true">·</span>}
                      {service.policy && <span className="truncate">{service.policy.name}</span>}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                {typeof service.openIncidentCount === 'number' && service.openIncidentCount > 0 && (
                  <span className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-foreground">
                    {service.openIncidentCount} open
                  </span>
                )}
                {statusMeta && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className={cn('h-2 w-2 rounded-full', statusMeta.dot)}
                      aria-hidden="true"
                    />
                    <span className="hidden sm:inline">{statusMeta.label}</span>
                  </span>
                )}
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                  aria-hidden="true"
                />
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
