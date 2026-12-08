import { memo, type CSSProperties, type ReactNode } from 'react';
import { badgeVariants } from './shadcn/badge';
import { cn } from '@/lib/utils';

import { toneClasses } from '@/components/patterns/status-tone';

type BadgeVariant = 'default' | 'primary' | 'success' | 'warning' | 'error' | 'danger' | 'info';
type BadgeSize = 'xs' | 'sm' | 'md' | 'lg';

interface BadgeProps {
  variant?: BadgeVariant;
  size?: BadgeSize;
  dot?: boolean;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

function variantClass(variant: BadgeVariant): string {
  switch (variant) {
    case 'primary':
      return 'border-transparent bg-primary text-primary-foreground shadow-2xs';
    case 'success':
      return toneClasses('ok').soft;
    case 'warning':
      return toneClasses('elevated').soft;
    case 'error':
    case 'danger':
      return toneClasses('critical').soft;
    case 'info':
      return toneClasses('info').soft;
    default:
      return toneClasses('neutral').soft;
  }
}

function sizeClass(size: BadgeSize): string {
  switch (size) {
    case 'xs':
      return 'h-5 px-1.5 text-2xs';
    case 'sm':
      return 'h-5.5 px-2 text-[11px]';
    case 'lg':
      return 'h-7 px-3.5 text-sm';
    default:
      return 'h-6 px-2.5 text-xs';
  }
}

/**
 * Compatibility wrapper over the canonical shadcn badge recipe
 * (`@/components/ui/shadcn/badge`). Renders a `span`, so it is valid inside text.
 *
 * @example
 * <Badge variant="success" size="md" dot>Active</Badge>
 */
function Badge({
  variant = 'default',
  size = 'md',
  dot = false,
  children,
  className,
  style,
}: BadgeProps) {
  return (
    <span
      data-badge="true"
      className={cn(
        badgeVariants({ variant: 'outline' }),
        'ui-badge gap-1.5 whitespace-nowrap rounded-md py-0 font-medium tabular-nums',
        `ui-badge-${variant} ui-badge-${size}`,
        sizeClass(size),
        variantClass(variant),
        className
      )}
      style={style}
    >
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export default memo(Badge);
