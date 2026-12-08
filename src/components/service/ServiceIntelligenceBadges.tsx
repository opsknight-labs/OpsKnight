import { Eye, Flame, ShieldCheck, ShieldOff, Wrench } from 'lucide-react';
import type { ServiceListBadges } from '@/lib/intelligence/surfaces/service-list-badges';
import { NOISE_DECISION_LABELS } from '@/lib/intelligence/incident-ux/explain';
import { cn } from '@/lib/utils';

export type ServiceIntelligenceBadgeData = ServiceListBadges;

export type NoiseControlBadgeMode = 'ON' | 'SHADOW' | 'OFF';

const chip =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium leading-4 tracking-[-0.005em] shadow-2xs transition-colors';

const NOISE_MODE_STYLES: Record<
  NoiseControlBadgeMode,
  { container: string; iconClass: string; defaultLabel: string; title: string }
> = {
  ON: {
    container:
      'border-status-ok-border/35 bg-status-ok-soft text-status-ok-deep dark:border-status-ok/30 dark:bg-status-ok/12 dark:text-emerald-200 [.ok-inverse-surface_&]:border-status-ok/35 [.ok-inverse-surface_&]:bg-status-ok/15 [.ok-inverse-surface_&]:text-emerald-200',
    iconClass: 'text-status-ok dark:text-emerald-300 [.ok-inverse-surface_&]:text-emerald-300',
    defaultLabel: 'Noise controls on',
    title: 'Noise controls are on for this service',
  },
  SHADOW: {
    container:
      'border-status-info-border/30 bg-status-info-soft text-status-info-deep dark:border-status-info/30 dark:bg-status-info/12 dark:text-blue-200 [.ok-inverse-surface_&]:border-status-info/35 [.ok-inverse-surface_&]:bg-status-info/15 [.ok-inverse-surface_&]:text-blue-200',
    iconClass: 'text-status-info dark:text-blue-300 [.ok-inverse-surface_&]:text-blue-300',
    defaultLabel: 'Noise controls: shadow',
    title: 'Noise controls are in shadow: decisions are recorded but nothing is held back',
  },
  OFF: {
    container:
      'border-border bg-muted/50 text-muted-foreground shadow-none [.ok-inverse-surface_&]:border-zinc-700/70 [.ok-inverse-surface_&]:bg-zinc-800/75 [.ok-inverse-surface_&]:text-zinc-300',
    iconClass: 'text-muted-foreground [.ok-inverse-surface_&]:text-zinc-400',
    defaultLabel: 'Noise controls: off',
    title: 'Noise controls are off for this service',
  },
};

/** Status pill communicating whether pre-paging noise controls are actively filtering, watching, or off. */
export function NoiseModeBadge({
  mode,
  label,
  showOff = false,
  className,
}: {
  mode: NoiseControlBadgeMode;
  label?: string;
  showOff?: boolean;
  className?: string;
}) {
  if (mode === 'OFF' && !showOff) return null;
  // eslint-disable-next-line security/detect-object-injection -- mode is a closed union
  const style = NOISE_MODE_STYLES[mode];
  const Icon = mode === 'ON' ? ShieldCheck : mode === 'SHADOW' ? Eye : ShieldOff;

  return (
    <span className={cn(chip, style.container, className)} title={style.title}>
      <Icon className={cn('h-3.5 w-3.5 shrink-0', style.iconClass)} aria-hidden="true" />
      {label ?? style.defaultLabel}
    </span>
  );
}

/**
 * Up to three small badges on a service row: in maintenance, SLO burning, noise controls on or in
 * shadow. Each carries an icon and words, so the colour is never the only signal. Renders nothing at all
 * when the service has none, which is the common case.
 */
export default function ServiceIntelligenceBadges({
  serviceId,
  badges,
}: {
  serviceId: string;
  badges?: ServiceIntelligenceBadgeData;
}) {
  if (!badges || (!badges.maintenance && !badges.sloBurning && !badges.noiseMode)) return null;
  return (
    <span
      className="inline-flex flex-wrap items-center gap-1.5"
      data-testid={`service-intelligence-badges-${serviceId}`}
    >
      {badges.maintenance && (
        <span
          className={cn(
            chip,
            'border-status-info-border/30 bg-status-info-soft text-status-info-deep dark:border-status-info/30 dark:bg-status-info/12 dark:text-blue-200 [.ok-inverse-surface_&]:border-status-info/35 [.ok-inverse-surface_&]:bg-status-info/15 [.ok-inverse-surface_&]:text-blue-200'
          )}
          title={`Maintenance window: ${badges.maintenance.name}`}
        >
          <Wrench
            className="h-3.5 w-3.5 shrink-0 text-status-info dark:text-blue-300 [.ok-inverse-surface_&]:text-blue-300"
            aria-hidden="true"
          />
          {NOISE_DECISION_LABELS.maintenance}
        </span>
      )}
      {badges.sloBurning && (
        <span
          className={cn(
            chip,
            badges.sloBurning === 'critical'
              ? 'border-status-critical-border/30 bg-status-critical-soft text-status-critical-deep dark:border-status-critical/30 dark:bg-status-critical/12 dark:text-rose-200 [.ok-inverse-surface_&]:border-status-critical/35 [.ok-inverse-surface_&]:bg-status-critical/15 [.ok-inverse-surface_&]:text-rose-200'
              : 'border-status-elevated-border/35 bg-status-elevated-soft text-status-elevated-deep dark:border-status-elevated/30 dark:bg-status-elevated/12 dark:text-amber-200 [.ok-inverse-surface_&]:border-status-elevated/35 [.ok-inverse-surface_&]:bg-status-elevated/15 [.ok-inverse-surface_&]:text-amber-200'
          )}
          title={
            badges.sloBurning === 'critical'
              ? 'The availability error budget is burning at a paging rate'
              : 'The availability error budget is burning faster than planned'
          }
        >
          <Flame
            className={cn(
              'h-3.5 w-3.5 shrink-0',
              badges.sloBurning === 'critical'
                ? 'text-status-critical dark:text-rose-300 [.ok-inverse-surface_&]:text-rose-300'
                : 'text-status-elevated dark:text-amber-300 [.ok-inverse-surface_&]:text-amber-300'
            )}
            aria-hidden="true"
          />
          {badges.sloBurning === 'critical' ? 'SLO burning fast' : 'SLO burning'}
        </span>
      )}
      {badges.noiseMode && <NoiseModeBadge mode={badges.noiseMode} />}
    </span>
  );
}
