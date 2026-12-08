import Link from 'next/link';
import { ChevronRight, Network } from 'lucide-react';
import EmptyState from '@/components/ui/EmptyState';
import { cn } from '@/lib/utils';

type PolicyItem = {
  id: string;
  name: string;
  description?: string | null;
  repeatCount?: number;
  services?: Array<{ id: string; name: string }>;
  _count?: {
    steps: number;
  };
};

type TeamLinkedPoliciesProps = {
  policies: PolicyItem[];
  className?: string;
};

/** Escalation policies attached to this team's services. */
export default function TeamLinkedPolicies({ policies, className }: TeamLinkedPoliciesProps) {
  if (policies.length === 0) {
    return (
      <EmptyState
        icon={<Network className="h-6 w-6 text-muted-foreground/70" />}
        title="No escalation policies linked"
        description="Escalation policies attached to this team's services route incidents to these members."
        size="sm"
        className={className}
      />
    );
  }

  return (
    <ul
      className={cn(
        'divide-y divide-border overflow-hidden rounded-lg border border-border bg-card',
        className
      )}
    >
      {policies.map(policy => {
        const steps = policy._count?.steps;
        const serviceCount = policy.services?.length ?? 0;
        return (
          <li key={policy.id}>
            <Link
              href={`/policies/${policy.id}`}
              className="group flex min-h-12 items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-hidden"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground transition-colors group-hover:text-foreground"
                >
                  <Network className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground group-hover:underline">
                    {policy.name}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                    {steps !== undefined && (
                      <span>
                        {steps} escalation {steps === 1 ? 'step' : 'steps'}
                      </span>
                    )}
                    {steps !== undefined && serviceCount > 0 && <span aria-hidden="true">·</span>}
                    {serviceCount > 0 && (
                      <span>
                        {serviceCount} {serviceCount === 1 ? 'service' : 'services'}
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <ChevronRight
                className="h-4 w-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                aria-hidden="true"
              />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
