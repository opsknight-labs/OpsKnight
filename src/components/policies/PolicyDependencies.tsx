import Link from 'next/link';
import prisma from '@/lib/prisma';
import { assertCanViewPolicy } from '@/lib/rbac';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/shadcn/card';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { toneClasses } from '@/components/patterns';
import { cn } from '@/lib/utils';
import { ArrowUpRight, GitBranch, Layers, Server, Shield } from 'lucide-react';
import PolicyArchiveControl from './PolicyArchiveControl';
import { z } from 'zod/v3';

export default async function PolicyDependencies({
  policyId,
  archived,
  canManage,
  mobile = false,
  page = 1,
}: {
  policyId: string;
  archived: boolean;
  canManage: boolean;
  mobile?: boolean;
  page?: number;
}) {
  await assertCanViewPolicy(policyId);
  const currentPage = Number.isSafeInteger(page) && page > 0 ? Math.min(page, 100000) : 1;
  const take = 20;
  const skip = (currentPage - 1) * take;
  const currentWhere = { escalationPolicyId: policyId, version: { activeConfig: { isNot: null } } };
  const historyWhere = { escalationPolicyId: policyId, version: { activeConfig: { is: null } } };
  const selection = {
    versionId: true,
    ruleReferences: true,
    version: {
      select: {
        serviceId: true,
        versionNumber: true,
        service: { select: { id: true, name: true } },
        activeConfig: { select: { serviceId: true } },
      },
    },
  } as const;
  const [services, current, history, serviceCount, currentCount, historyCount, pinned] =
    await Promise.all([
      prisma.service.findMany({
        where: { escalationPolicyId: policyId },
        select: { id: true, name: true },
        orderBy: { id: 'asc' },
        take,
        skip,
      }),
      prisma.automationVersionPolicyRef.findMany({
        where: currentWhere,
        select: selection,
        orderBy: { versionId: 'asc' },
        take,
        skip,
      }),
      prisma.automationVersionPolicyRef.findMany({
        where: historyWhere,
        select: selection,
        orderBy: { versionId: 'asc' },
        take,
        skip,
      }),
      prisma.service.count({ where: { escalationPolicyId: policyId } }),
      prisma.automationVersionPolicyRef.count({ where: currentWhere }),
      prisma.automationVersionPolicyRef.count({ where: historyWhere }),
      prisma.incidentAutomationDecision.count({ where: { escalationPolicyId: policyId } }),
    ]);

  const refs = [...current, ...history];
  const ruleSchema = z.array(z.object({ id: z.string(), name: z.string(), enabled: z.boolean() }));
  const href = (value: number) =>
    `${mobile ? '/m' : ''}/policies/${policyId}?tab=dependencies&depPage=${value}`;
  const hasMore = Math.max(serviceCount, currentCount, historyCount) > skip + take;
  const hasAnyRefs = services.length > 0 || refs.length > 0;

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden border-border bg-card shadow-2xs">
        <CardHeader className="border-b border-border px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h2
                  aria-label={`Policy Dependencies · ${archived ? 'Archived' : 'Active'}`}
                  className="tracking-tight text-sm font-semibold"
                >
                  Policy Dependencies
                </h2>
                <span
                  className={cn(
                    'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium',
                    toneClasses(archived ? 'neutral' : 'ok').soft
                  )}
                >
                  {archived ? 'Archived' : 'Active'}
                </span>
              </div>
              <CardDescription className="text-xs">
                Services, automation versions, and pinned incident decisions referencing this
                policy.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <p className="sr-only">
            {`${serviceCount} service defaults, ${currentCount} active versions, ${historyCount} historical versions, ${pinned} pinned decisions.`}
          </p>
          {/* Summary KPI strip */}
          <dl className="grid grid-cols-2 divide-x divide-y divide-border border-b border-border sm:grid-cols-4 sm:divide-y-0">
            <div className="px-4 py-3">
              <dt className="text-[11px] font-medium text-muted-foreground">Service defaults</dt>
              <dd className="mt-0.5 text-lg font-semibold text-foreground tabular-nums">
                {serviceCount}
              </dd>
            </div>
            <div className="px-4 py-3">
              <dt className="text-[11px] font-medium text-muted-foreground">Active versions</dt>
              <dd className="mt-0.5 text-lg font-semibold text-foreground tabular-nums">
                {currentCount}
              </dd>
            </div>
            <div className="px-4 py-3">
              <dt className="text-[11px] font-medium text-muted-foreground">Historical versions</dt>
              <dd className="mt-0.5 text-lg font-semibold text-foreground tabular-nums">
                {historyCount}
              </dd>
            </div>
            <div className="px-4 py-3">
              <dt className="text-[11px] font-medium text-muted-foreground">Pinned decisions</dt>
              <dd className="mt-0.5 text-lg font-semibold text-foreground tabular-nums">
                {pinned}
              </dd>
            </div>
          </dl>

          {hasAnyRefs ? (
            <ul className="divide-y divide-border/70">
              {services.map(s => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 transition-colors hover:bg-muted/30 sm:px-5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Server className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <Link
                      href={`${mobile ? '/m' : ''}/services/${s.id}`}
                      className="inline-flex items-center gap-1 truncate text-xs font-semibold text-foreground hover:underline"
                    >
                      <span className="truncate">{s.name}</span>
                      <ArrowUpRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                    </Link>
                  </div>
                  <Badge variant="outline" size="xs">
                    Default policy
                  </Badge>
                </li>
              ))}

              {refs.map(r => {
                const parsed = ruleSchema.safeParse(r.ruleReferences);
                const rules = parsed.success ? parsed.data : [];
                const isCurrent = Boolean(r.version.activeConfig);

                return (
                  <li
                    key={r.versionId}
                    className="space-y-2 px-4 py-3 transition-colors hover:bg-muted/30 sm:px-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Layers
                          className="h-4 w-4 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <Link
                          href={
                            mobile
                              ? `/m/services/${r.version.serviceId}/automation`
                              : `/services/${r.version.serviceId}?tab=automation`
                          }
                          className="inline-flex items-center gap-1.5 truncate text-xs font-semibold text-foreground hover:underline"
                        >
                          <span className="truncate">{r.version.service.name}</span>
                          <span className="font-mono text-[11px] font-medium text-muted-foreground">
                            v{r.version.versionNumber}
                          </span>
                          <ArrowUpRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                        </Link>
                      </div>

                      <span
                        className={cn(
                          'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium',
                          toneClasses(isCurrent ? 'info' : 'neutral').soft
                        )}
                      >
                        {isCurrent ? 'Current version' : 'Historical (immutable)'}
                      </span>
                    </div>

                    {rules.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pl-6">
                        {rules.map(rule => (
                          <span
                            key={rule.id}
                            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground"
                          >
                            <span
                              className={cn(
                                'h-1.5 w-1.5 rounded-full',
                                rule.enabled ? 'bg-status-ok' : 'bg-muted-foreground/40'
                              )}
                              aria-hidden="true"
                            />
                            <span className="font-medium text-foreground">{rule.name}</span>
                            <span>· {rule.enabled ? 'Enabled' : 'Disabled'}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-4 py-6 text-center text-xs text-muted-foreground sm:px-5">
              No services or automation rules currently reference this policy.
            </div>
          )}

          {(currentPage > 1 || hasMore) && (
            <nav
              aria-label="Dependency pages"
              className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5"
            >
              <span>Page {currentPage} · Up to 20 references per category</span>
              <div className="flex items-center gap-2">
                {currentPage > 1 && (
                  <Button asChild variant="outline" size="sm" className="h-7 text-xs">
                    <Link href={href(currentPage - 1)}>Previous dependencies</Link>
                  </Button>
                )}
                {hasMore && (
                  <Button asChild variant="outline" size="sm" className="h-7 text-xs">
                    <Link href={href(currentPage + 1)}>More dependencies</Link>
                  </Button>
                )}
              </div>
            </nav>
          )}
        </CardContent>
      </Card>

      {canManage && (
        <Card className="border-border bg-card shadow-2xs">
          <CardHeader className="border-b border-border px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <CardTitle className="text-sm font-semibold">Archive Lifecycle</CardTitle>
            </div>
            <CardDescription className="text-xs">
              Archiving hides this policy from new routing choices while keeping historical audit
              records intact.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            <PolicyArchiveControl
              policyId={policyId}
              archived={archived}
              blocked={serviceCount > 0 || currentCount > 0}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
