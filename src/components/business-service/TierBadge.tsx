/* eslint-disable security/detect-object-injection -- lookups are keyed by closed BusinessServiceTier enum values */
import type { BusinessServiceTier } from '@prisma/client';
import { CRITICALITY_HINT, CRITICALITY_LABEL } from '@/components/business-service/HealthBadge';
import { cn } from '@/lib/utils';

export type TierBadgeSize = 'xs' | 'sm';

const TIER_BARS: Readonly<Record<BusinessServiceTier, 0 | 1 | 2 | 3>> = {
  TIER_0: 3,
  TIER_1: 2,
  TIER_2: 1,
  TIER_3: 0,
};

const TIER_STYLES: Readonly<Record<BusinessServiceTier, string>> = {
  TIER_0: 'border-foreground/30 bg-foreground/[0.08] text-foreground shadow-2xs',
  TIER_1: 'border-border bg-muted/75 text-foreground',
  TIER_2: 'border-border/80 bg-muted/40 text-muted-foreground',
  TIER_3: 'border-border/70 bg-transparent text-muted-foreground',
};

const SIZE_CLASSES: Readonly<Record<TierBadgeSize, string>> = {
  xs: 'gap-1 rounded-md px-1.5 py-0.5 text-[11px] leading-3.5',
  sm: 'gap-1.5 rounded-md px-2 py-0.5 text-xs leading-4',
};

function TierBars({ filled, size }: { filled: 0 | 1 | 2 | 3; size: TierBadgeSize }) {
  const px = size === 'xs' ? 10 : 12;
  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="1"
        y="6.5"
        width="2.2"
        height="4.5"
        rx="0.75"
        fill="currentColor"
        opacity={filled >= 1 ? 1 : 0.25}
      />
      <rect
        x="4.9"
        y="4"
        width="2.2"
        height="7"
        rx="0.75"
        fill="currentColor"
        opacity={filled >= 2 ? 1 : 0.25}
      />
      <rect
        x="8.8"
        y="1.5"
        width="2.2"
        height="9.5"
        rx="0.75"
        fill="currentColor"
        opacity={filled >= 3 ? 1 : 0.25}
      />
    </svg>
  );
}

/**
 * Criticality tier tag (`Tier 0` .. `Tier 3`) with a 3-bar visual rank indicator. Uses subtle
 * neutral contrast layers instead of harsh solid black/white fills so dimmed graph nodes and dark
 * headers keep crisp readability without conflicting with incident/health status hues.
 */
export default function TierBadge({
  tier,
  size = 'sm',
  showHint = false,
  className,
}: {
  tier: BusinessServiceTier;
  size?: TierBadgeSize;
  showHint?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'sg-tier-badge inline-flex shrink-0 items-center whitespace-nowrap border font-semibold tracking-[-0.01em] tabular-nums transition-colors',
        SIZE_CLASSES[size],
        TIER_STYLES[tier],
        className
      )}
      title={showHint ? undefined : `${CRITICALITY_LABEL[tier]} · ${CRITICALITY_HINT[tier]}`}
    >
      <TierBars filled={TIER_BARS[tier]} size={size} />
      {showHint
        ? `${CRITICALITY_LABEL[tier]} · ${CRITICALITY_HINT[tier]}`
        : CRITICALITY_LABEL[tier]}
    </span>
  );
}
