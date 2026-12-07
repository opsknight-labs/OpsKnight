'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Layers,
  Settings2,
  ShieldAlert,
} from 'lucide-react';
import OnDemandExplain from '@/components/intelligence/OnDemandExplain';
import { toneClasses, type ToneKey } from '@/components/patterns/status-tone';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';
import { cn } from '@/lib/utils';

export type PolicyHealthStepInput = {
  id: string;
  delayMinutes: number;
  targetType: string;
  targetUserId?: string | null;
  targetTeamId?: string | null;
  targetScheduleId?: string | null;
};

type PolicyCheckFinding = {
  id: string;
  tone: ToneKey;
  title: string;
  description: string;
  href?: string;
  actionLabel?: string;
  icon: typeof AlertTriangle;
};

type PolicyHealthBannerProps = {
  policyId: string;
  policyName: string;
  repeatCount: number;
  steps: PolicyHealthStepInput[];
  services: Array<{ id: string; name: string; targetAckMinutes: number }>;
  totalDurationMinutes: number;
  helpersOn: boolean;
  squireEnabled: boolean;
  assistantName: string;
  canManageAi: boolean;
  explainAction: () => Promise<OnDemandDetail | null>;
};

export default function PolicyHealthBanner({
  policyId,
  policyName,
  repeatCount,
  steps,
  services,
  totalDurationMinutes,
  helpersOn,
  squireEnabled,
  assistantName,
  canManageAi,
  explainAction,
}: PolicyHealthBannerProps) {
  const { findings, strictestService } = useMemo(() => {
    const items: PolicyCheckFinding[] = [];
    const sortedServices = [...services].sort((a, b) => a.targetAckMinutes - b.targetAckMinutes);
    const strictest = sortedServices.at(0) ?? null;

    if (steps.length === 0) {
      items.push({
        id: 'no-steps',
        tone: 'critical',
        title: 'No escalation steps configured',
        description: 'Incidents routed to this policy will notify nobody until a step is added.',
        icon: ShieldAlert,
      });
    } else {
      const firstStep = steps.at(0);
      if (steps.length === 1 && firstStep?.targetType === 'USER') {
        items.push({
          id: 'single-user',
          tone: 'elevated',
          title: 'Single-person escalation with no backup',
          description: 'If this responder misses the page, no secondary person or schedule follows.',
          icon: AlertTriangle,
        });
      }

      if (repeatCount === 0 && steps.length === 1) {
        items.push({
          id: 'no-repeat',
          tone: 'elevated',
          title: 'Policy stops after 1 pass without repeating',
          description: 'Set repeats above 0 or add a backup step so unacknowledged pages retry.',
          href: `/policies/${policyId}?tab=settings`,
          actionLabel: 'Settings',
          icon: AlertCircle,
        });
      }

      if (strictest && totalDurationMinutes > strictest.targetAckMinutes) {
        items.push({
          id: 'sla-mismatch',
          tone: 'elevated',
          title: `Cycle time (~${totalDurationMinutes}m) exceeds ${strictest.name} ack target (${strictest.targetAckMinutes}m)`,
          description:
            'Late escalation levels may trigger after the service SLA acknowledgement target passes.',
          href: `/services/${strictest.id}`,
          actionLabel: 'View service',
          icon: Clock,
        });
      }

      for (let i = 0; i < steps.length - 1; i++) {
        const current = steps.at(i);
        const next = steps.at(i + 1);
        if (!current || !next) continue;
        const currentTarget =
          current.targetUserId ?? current.targetTeamId ?? current.targetScheduleId ?? '';
        const nextTarget = next.targetUserId ?? next.targetTeamId ?? next.targetScheduleId ?? '';
        if (current.targetType === next.targetType && currentTarget && currentTarget === nextTarget) {
          items.push({
            id: `dup-${current.id}`,
            tone: 'elevated',
            title: `Steps ${i + 1} and ${i + 2} target the same destination`,
            description: 'Escalating twice to the exact same target adds delay without backup.',
            icon: Layers,
          });
          break;
        }
      }
    }

    return { findings: items, strictestService: strictest };
  }, [policyId, repeatCount, services, steps, totalDurationMinutes]);

  const overallTone: ToneKey = findings.some(item => item.tone === 'critical')
    ? 'critical'
    : findings.some(item => item.tone === 'elevated')
      ? 'elevated'
      : 'ok';
  const badgeTone = toneClasses(overallTone);

  return (
    <section
      aria-labelledby="policy-health-heading"
      className="overflow-hidden rounded-lg border border-border bg-card shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-3 sm:px-5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="policy-health-heading" className="text-sm font-semibold text-foreground">
              Policy readiness
            </h3>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-2xs font-medium tabular-nums',
                badgeTone.soft
              )}
            >
              {overallTone === 'ok' ? (
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              )}
              {overallTone === 'ok'
                ? 'Ready'
                : `${findings.length} ${findings.length === 1 ? 'check' : 'checks'}`}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Automatic fallback, repeat, and service acknowledgement SLA alignment checks.
          </p>
        </div>

        {squireEnabled && (
          <AskSquireQuestion
            assistantName={assistantName}
            question={`Review escalation policy ${policyName} for timeout risks, single points of failure, and SLA alignment.`}
            subject={policyName}
          />
        )}
      </div>

      {findings.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs sm:px-5">
          <div className="flex items-center gap-2 text-foreground">
            <CheckCircle2 className={cn('h-4 w-4 shrink-0', toneClasses('ok').text)} aria-hidden="true" />
            <span className="tabular-nums">
              {steps.length} {steps.length === 1 ? 'step' : 'steps'} configured (~
              {totalDurationMinutes}m cycle{repeatCount > 0 ? `, repeats ${repeatCount}×` : ''})
              {services.length > 0
                ? ` across ${services.length} attached ${services.length === 1 ? 'service' : 'services'}.`
                : '.'}
            </span>
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {findings.map(finding => {
            const Icon = finding.icon;
            const itemTone = toneClasses(finding.tone);
            return (
              <li
                key={finding.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5"
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <Icon
                    className={cn('mt-0.5 h-4 w-4 shrink-0', itemTone.text)}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground">{finding.title}</p>
                    <p className="text-xs text-muted-foreground">{finding.description}</p>
                  </div>
                </div>
                {finding.href && finding.actionLabel && (
                  <Link
                    href={finding.href}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span>{finding.actionLabel}</span>
                    <ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/15 px-4 py-2.5 sm:px-5">
        {helpersOn ? (
          <div className="min-w-0 flex-1">
            <OnDemandExplain variant="inline" label="Review this policy" load={explainAction} />
          </div>
        ) : (
          <details className="min-w-0 flex-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none font-medium text-foreground/85 hover:text-foreground">
              Built-in policy summary
            </summary>
            <ul className="mt-2 space-y-1 tabular-nums">
              <li>
                • {steps.length} escalation {steps.length === 1 ? 'level' : 'levels'} with ~
                {totalDurationMinutes}m total wait cycle and{' '}
                {repeatCount > 0 ? `${repeatCount} repeat pass(es)` : 'no repeat'}.
              </li>
              <li>
                • {services.length} attached {services.length === 1 ? 'service' : 'services'}
                {strictestService
                  ? ` (tightest ack target: ${strictestService.targetAckMinutes}m on ${strictestService.name})`
                  : ''}
                .
              </li>
            </ul>
          </details>
        )}

        {!helpersOn && canManageAi && (
          <Link
            href="/settings/intelligence"
            className="inline-flex shrink-0 items-center gap-1.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
          >
            <Settings2 className="h-3 w-3" aria-hidden="true" />
            <span>Enable AI helpers</span>
          </Link>
        )}
      </div>
    </section>
  );
}
