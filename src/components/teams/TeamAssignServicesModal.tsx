'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/shadcn/dialog';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Check, Loader2, Plus, Search, Server, X } from 'lucide-react';
import { cn } from '@/lib/utils';

type ServiceOption = {
  id: string;
  name: string;
  description?: string | null;
  teamId?: string | null;
  team?: { name: string } | null;
};

type TeamAssignServicesModalProps = {
  teamId: string;
  teamName: string;
  availableServices: ServiceOption[];
  canManage: boolean;
  assignServicesAction: (
    teamId: string,
    serviceIds: string[]
  ) => Promise<{ error?: string } | undefined>;
};

export default function TeamAssignServicesModal({
  teamId,
  teamName,
  availableServices,
  canManage,
  assignServicesAction,
}: TeamAssignServicesModalProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [isPending, startTransition] = useTransition();

  const filteredServices = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return availableServices;
    return availableServices.filter(
      service =>
        service.name.toLowerCase().includes(query) ||
        service.team?.name.toLowerCase().includes(query)
    );
  }, [availableServices, search]);

  if (!canManage) return null;

  const toggleService = (serviceId: string) => {
    setSelectedIds(prev =>
      prev.includes(serviceId) ? prev.filter(id => id !== serviceId) : [...prev, serviceId]
    );
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setSearch('');
      setSelectedIds([]);
    }
  };

  const handleAssign = () => {
    if (selectedIds.length === 0) {
      return notify.error('Please select at least one service');
    }

    startTransition(async () => {
      try {
        const res = await assignServicesAction(teamId, selectedIds);
        if (res?.error) {
          notify.error(res.error);
        } else {
          notify.success(
            `Assigned ${selectedIds.length} service${selectedIds.length === 1 ? '' : 's'} to ${teamName}`
          );
          setSelectedIds([]);
          setSearch('');
          setOpen(false);
          router.refresh();
        }
      } catch {
        notify.error('Failed to assign services');
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" className="h-8 gap-1.5 text-xs font-medium shadow-2xs">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Assign Services
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Server className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Assign services to {teamName}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Select services to route incident escalation and ownership to this team.
          </DialogDescription>
        </DialogHeader>

        {availableServices.length === 0 ? (
          <div className="rounded-lg border border-dashed py-6 text-center text-xs text-muted-foreground">
            All services are already assigned to this team.
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Filter services…"
                aria-label="Filter available services"
                className="h-8.5 pl-8 pr-8 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear filter"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {filteredServices.length === 0 ? (
              <div className="rounded-lg border border-dashed py-6 text-center text-xs text-muted-foreground">
                No services match &ldquo;{search}&rdquo;.
              </div>
            ) : (
              <div className="max-h-72 divide-y divide-border/70 overflow-y-auto rounded-lg border border-border">
                {filteredServices.map(service => {
                  const isSelected = selectedIds.includes(service.id);
                  return (
                    <button
                      key={service.id}
                      type="button"
                      role="checkbox"
                      aria-checked={isSelected}
                      onClick={() => toggleService(service.id)}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                        isSelected
                          ? 'bg-muted/60 font-medium text-foreground'
                          : 'text-foreground hover:bg-muted/35'
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Server
                          className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="truncate font-medium">{service.name}</p>
                          {service.team && (
                            <p className="truncate text-[11px] text-muted-foreground">
                              Currently: {service.team.name}
                            </p>
                          )}
                        </div>
                      </div>

                      <span
                        aria-hidden="true"
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                          isSelected
                            ? 'border-foreground bg-foreground text-background'
                            : 'border-muted-foreground/40 bg-background'
                        )}
                      >
                        {isSelected && <Check className="h-3 w-3 stroke-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 border-t pt-3 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleOpenChange(false)}
            className="text-xs"
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isPending || selectedIds.length === 0}
            onClick={handleAssign}
            className="gap-1.5 text-xs"
          >
            {isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Assigning…
              </>
            ) : (
              `Assign (${selectedIds.length})`
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
