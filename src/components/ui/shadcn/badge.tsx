import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center justify-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold leading-4 tracking-normal transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2',
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-primary text-primary-foreground hover:bg-primary/90 dark:border-zinc-700/75 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700/80',
        secondary:
          'border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/90',
        destructive:
          'border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90',
        outline: 'border-border text-foreground bg-transparent',
        neutral:
          'border-border bg-muted/70 text-foreground dark:border-zinc-700/65 dark:bg-zinc-800/75 dark:text-zinc-200 [.ok-inverse-surface_&]:border-zinc-700/70 [.ok-inverse-surface_&]:bg-zinc-800/75 [.ok-inverse-surface_&]:text-zinc-200',
        info: 'border-status-info-border/25 bg-status-info-soft text-status-info-deep dark:border-status-info/25 dark:bg-status-info/12 dark:text-blue-200/95 [.ok-inverse-surface_&]:border-status-info/30 [.ok-inverse-surface_&]:bg-status-info/12 [.ok-inverse-surface_&]:text-blue-200/95',
        success:
          'border-status-ok-border/30 bg-status-ok-soft text-status-ok-deep dark:border-status-ok/25 dark:bg-status-ok/12 dark:text-emerald-200/95 [.ok-inverse-surface_&]:border-status-ok/30 [.ok-inverse-surface_&]:bg-status-ok/12 [.ok-inverse-surface_&]:text-emerald-200/95',
        warning:
          'border-status-elevated-border/30 bg-status-elevated-soft text-status-elevated-deep dark:border-status-elevated/25 dark:bg-status-elevated/12 dark:text-amber-200/95 [.ok-inverse-surface_&]:border-status-elevated/30 [.ok-inverse-surface_&]:bg-status-elevated/12 [.ok-inverse-surface_&]:text-amber-200/95',
        danger:
          'border-status-critical-border/25 bg-status-critical-soft text-status-critical-deep dark:border-status-critical/25 dark:bg-status-critical/12 dark:text-rose-200/95 [.ok-inverse-surface_&]:border-status-critical/30 [.ok-inverse-surface_&]:bg-status-critical/12 [.ok-inverse-surface_&]:text-rose-200/95',
        shift:
          'border-status-shift-border/25 bg-status-shift-soft text-status-shift-deep dark:border-status-shift/25 dark:bg-status-shift/12 dark:text-violet-200/95 [.ok-inverse-surface_&]:border-status-shift/30 [.ok-inverse-surface_&]:bg-status-shift/12 [.ok-inverse-surface_&]:text-violet-200/95',
        // Sidebar variants - solid colors with white text for dark backgrounds
        'sidebar-danger': 'border-status-critical bg-status-critical text-white',
        'sidebar-info': 'border-status-info bg-status-info text-white',
        'sidebar-success': 'border-status-ok bg-status-ok text-white',
        'sidebar-warning': 'border-status-elevated bg-status-elevated text-white',
      },
      size: {
        xs: 'px-2 py-0.5 text-[11px]',
        sm: 'px-2.5 py-0.5 text-[11px]',
        md: 'px-3 py-1 text-xs',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'sm',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, size, ...props }: BadgeProps) {
  return (
    <div
      data-badge="true"
      data-variant={variant || 'default'}
      data-size={size || 'sm'}
      className={cn(badgeVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
