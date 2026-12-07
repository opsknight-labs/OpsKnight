'use client';

import { useMemo } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Clock,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import CompactHealthStrip, { type CompactFinding } from '@/components/patterns/CompactHealthStrip';
import type { ToneKey } from '@/components/patterns/status-tone';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

export type PolicyHealthStepInput = {
  id: string;
  delayMinutes: number;
  targetType: string;
  targetUserId?: string | null;
  targetTeamId?: string | null;
  targetScheduleId?: string | null;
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
    const items: CompactFinding[] = [];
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

  return (
    <CompactHealthStrip
      headingId="policy-health-heading"
      title="Policy readiness"
      statusLabel={
        overallTone === 'ok'
          ? 'Ready'
          : `${findings.length} ${findings.length === 1 ? 'check' : 'checks'}`
      }
      overallTone={overallTone}
      healthySummary={
        <>
          {steps.length} {steps.length === 1 ? 'step' : 'steps'} · ~{totalDurationMinutes}m cycle
          {repeatCount > 0 ? ` · ${repeatCount}× repeat` : ''} · {services.length}{' '}
          {services.length === 1 ? 'service' : 'services'}
        </>
      }
      findings={findings}
      factsSummaryLabel="Built-in policy summary"
      facts={[
        <span key="levels">
          {steps.length} escalation {steps.length === 1 ? 'level' : 'levels'} with ~
          {totalDurationMinutes}m total wait cycle and{' '}
          {repeatCount > 0 ? `${repeatCount} repeat pass(es)` : 'no repeat'}.
        </span>,
        <span key="services">
          {services.length} attached {services.length === 1 ? 'service' : 'services'}
          {strictestService
            ? ` (tightest ack target: ${strictestService.targetAckMinutes}m on ${strictestService.name})`
            : ''}
          .
        </span>,
      ]}
      helpersOn={helpersOn}
      explainLabel="Review this policy"
      explainAction={explainAction}
      squireEnabled={squireEnabled}
      assistantName={assistantName}
      squireQuestion={`Review escalation policy ${policyName} for timeout risks, single points of failure, and SLA alignment.`}
      squireSubject={policyName}
      canManageAi={canManageAi}
    />
  );
}
