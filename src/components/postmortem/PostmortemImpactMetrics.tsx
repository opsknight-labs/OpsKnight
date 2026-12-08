'use client';

import { Server } from 'lucide-react';
import { ImpactMetrics } from './PostmortemImpactInput';
import { Badge } from '@/components/ui/shadcn/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/shadcn/card';
import { toneClasses, type ToneKey } from '@/components/patterns/status-tone';
import { cn } from '@/lib/utils';

interface PostmortemImpactMetricsProps {
  metrics: ImpactMetrics;
}

interface SummaryStat {
  label: string;
  value: string;
  tone: ToneKey;
}

function formatDowntime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${mins}m`;
}

export default function PostmortemImpactMetrics({ metrics }: PostmortemImpactMetricsProps) {
  if (!metrics || Object.keys(metrics).length === 0) {
    return (
      <Card className="border-border bg-card shadow-xs">
        <CardContent className="py-8 text-center">
          <p className="text-sm text-muted-foreground">No impact metrics recorded</p>
        </CardContent>
      </Card>
    );
  }

  const primaryStats: SummaryStat[] = [
    metrics.usersAffected != null && metrics.usersAffected > 0
      ? {
          label: 'Users Affected',
          value: metrics.usersAffected.toLocaleString(),
          tone: 'info' as ToneKey,
        }
      : null,
    metrics.downtimeMinutes != null && metrics.downtimeMinutes > 0
      ? {
          label: 'Downtime',
          value: formatDowntime(metrics.downtimeMinutes),
          tone: 'elevated' as ToneKey,
        }
      : null,
    metrics.errorRate != null && metrics.errorRate > 0
      ? {
          label: 'Peak Error Rate',
          value: `${metrics.errorRate.toFixed(1)}%`,
          tone: 'critical' as ToneKey,
        }
      : null,
    metrics.slaBreaches != null && metrics.slaBreaches > 0
      ? {
          label: 'SLA Breaches',
          value: metrics.slaBreaches.toLocaleString(),
          tone: 'critical' as ToneKey,
        }
      : null,
  ].filter((stat): stat is SummaryStat => stat !== null);

  const secondaryStats: SummaryStat[] = [
    metrics.apiErrors != null && metrics.apiErrors > 0
      ? {
          label: 'API Errors',
          value: metrics.apiErrors.toLocaleString(),
          tone: 'elevated' as ToneKey,
        }
      : null,
    metrics.performanceDegradation != null && metrics.performanceDegradation > 0
      ? {
          label: 'Performance Impact',
          value: `${metrics.performanceDegradation.toFixed(1)}%`,
          tone: 'critical' as ToneKey,
        }
      : null,
    metrics.revenueImpact != null && metrics.revenueImpact > 0
      ? {
          label: 'Revenue Impact',
          value: `$${metrics.revenueImpact.toLocaleString()}`,
          tone: 'critical' as ToneKey,
        }
      : null,
  ].filter((stat): stat is SummaryStat => stat !== null);

  const servicesAffected = metrics.servicesAffected?.filter(Boolean) ?? [];
  const allStats = [...primaryStats, ...secondaryStats];

  return (
    <Card className="border-border bg-card shadow-xs">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base font-semibold">Impact Metrics</CardTitle>
          {servicesAffected.length > 0 && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {servicesAffected.length} {servicesAffected.length === 1 ? 'service' : 'services'}{' '}
              impacted
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {allStats.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-border rounded-lg border border-border bg-muted/20 overflow-hidden">
            {allStats.map(stat => (
              <div key={stat.label} className="px-4 py-3 min-w-0">
                <div className="text-xs font-medium text-muted-foreground truncate">
                  {stat.label}
                </div>
                <div
                  className={cn(
                    'mt-1 text-xl font-semibold tracking-tight tabular-nums',
                    toneClasses(stat.tone).text
                  )}
                >
                  {stat.value}
                </div>
              </div>
            ))}
          </div>
        )}

        {servicesAffected.length > 0 && (
          <div className="rounded-lg border border-border bg-background/60 px-4 py-3">
            <div className="text-xs font-medium text-muted-foreground mb-2">Services Affected</div>
            <div className="flex flex-wrap gap-1.5">
              {servicesAffected.map(service => (
                <Badge
                  key={service}
                  variant="outline"
                  className="gap-1.5 bg-card font-normal text-foreground"
                >
                  <Server className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                  <span>{service}</span>
                </Badge>
              ))}
            </div>
          </div>
        )}

        {allStats.length === 0 && servicesAffected.length === 0 && (
          <p className="text-sm text-muted-foreground">No quantifiable impact recorded.</p>
        )}
      </CardContent>
    </Card>
  );
}
