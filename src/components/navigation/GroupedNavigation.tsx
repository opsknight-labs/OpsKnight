'use client';

import type { ComponentType, MouseEvent, ReactNode } from 'react';
import Link, { useLinkStatus } from 'next/link';
import { ChevronRight, ChevronsUpDown, Loader2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { cn } from '@/lib/utils';
import TruncatedText from '@/components/patterns/TruncatedText';

export type GroupedNavIcon = ComponentType<{
  className?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
}>;

export type GroupedNavBadgeTone = 'neutral' | 'attention' | 'positive' | 'outline';

/**
 * Shared badge pill rendered inside desktop settings rails, mobile pickers, and inline section tabs.
 */
export function GroupedNavBadge({
  label,
  tone = 'neutral',
  srPrefix,
  title,
  className,
}: {
  label: string;
  tone?: GroupedNavBadgeTone;
  srPrefix?: string;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'shrink-0 rounded-full px-1.5 py-px text-[11px] leading-4 font-semibold tabular-nums',
        tone === 'attention' &&
          'bg-status-elevated-soft text-status-elevated-deep dark:bg-status-elevated/15 dark:text-amber-300',
        tone === 'positive' && 'bg-status-ok-soft text-status-ok-deep dark:bg-status-ok/15',
        tone === 'outline' && 'border border-border text-muted-foreground',
        tone === 'neutral' && 'bg-muted text-muted-foreground',
        className
      )}
    >
      {label}
      {srPrefix && <span className="sr-only">: {srPrefix}</span>}
    </span>
  );
}

/** Shared CSS class builder for desktop grouped rail items so active and hover states match everywhere. */
export function groupedRailItemClass(active: boolean, danger = false) {
  return cn(
    'group relative flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] leading-5 transition-colors duration-150 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none lg:min-h-9',
    active
      ? 'bg-secondary font-medium text-foreground ring-1 ring-border/80'
      : 'text-foreground/75 hover:bg-muted/70 hover:text-foreground',
    danger && !active && 'hover:text-destructive'
  );
}

function GroupedRailActiveMark() {
  return (
    <span
      aria-hidden="true"
      className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r-full bg-primary"
    />
  );
}

function RailLinkPendingIcon({ Icon, active }: { Icon: GroupedNavIcon; active: boolean }) {
  const { pending } = useLinkStatus();
  return pending ? (
    <Loader2
      aria-hidden="true"
      className="h-4 w-4 shrink-0 text-muted-foreground motion-safe:animate-spin"
    />
  ) : (
    <Icon
      aria-hidden="true"
      className={cn(
        'h-4 w-4 shrink-0 transition-colors',
        active ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground'
      )}
    />
  );
}

/**
 * Framed sticky left rail (`lg+`) shared across Service Settings, Workspace Settings, and Intelligence workspaces.
 */
export function GroupedRailContainer({
  ariaLabel,
  header,
  footer,
  children,
  className,
}: {
  ariaLabel: string;
  /** Optional non-section link (such as a parent breadcrumb) rendered outside `<nav ariaLabel>`. */
  header?: ReactNode;
  /** Optional utility control (such as a view toggle) rendered below `<nav ariaLabel>`. */
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'hidden lg:sticky lg:top-4 lg:block lg:max-h-[calc(100dvh-var(--header-height,56px)-var(--status-bar-height,0px)-2rem)] lg:overflow-y-auto',
        className
      )}
    >
      <div className="space-y-3 rounded-xl border border-border bg-card p-2">
        {header}
        <nav aria-label={ariaLabel} className="space-y-3">
          {children}
        </nav>
        {footer}
      </div>
    </div>
  );
}

/**
 * Group heading (optionally divided and collapsible) inside a `GroupedRailContainer`.
 */
export function GroupedRailGroup({
  label,
  divided = false,
  collapsible = false,
  open = true,
  onToggle,
  count,
  containsActive = false,
  children,
}: {
  label: string;
  divided?: boolean;
  collapsible?: boolean;
  open?: boolean;
  onToggle?: () => void;
  count?: number;
  containsActive?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn('space-y-1', divided && 'border-t border-border/80 pt-3')}>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className={cn(
            'flex min-h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[12.5px] leading-4 font-semibold transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
            containsActive ? 'text-foreground' : 'text-foreground/75'
          )}
        >
          <TruncatedText text={label} side="right" />
          <span className="flex shrink-0 items-center gap-1.5">
            {count !== undefined && (
              <span className="text-[11px] leading-4 tabular-nums text-muted-foreground">
                {count}
              </span>
            )}
            <ChevronRight
              aria-hidden="true"
              className={cn(
                'h-3.5 w-3.5 transition-transform duration-150 motion-reduce:transition-none',
                open && 'rotate-90'
              )}
            />
          </span>
        </button>
      ) : (
        <p className="px-2 pb-0.5 text-[11px] leading-4 font-semibold uppercase tracking-wider text-muted-foreground">
          {label}
        </p>
      )}
      {open && <ul className="space-y-0.5">{children}</ul>}
    </div>
  );
}

/** Route-based navigation item for `GroupedRailContainer` using Next.js `Link` and pending feedback. */
export function GroupedRailNextLink({
  href,
  label,
  icon: Icon,
  active,
  badge,
  danger = false,
  scroll = true,
  prefetch = false,
}: {
  href: string;
  label: string;
  icon: GroupedNavIcon;
  active: boolean;
  badge?: ReactNode;
  danger?: boolean;
  scroll?: boolean;
  prefetch?: boolean;
}) {
  return (
    <li>
      <Link
        href={href}
        prefetch={prefetch}
        scroll={scroll}
        aria-current={active ? 'page' : undefined}
        className={groupedRailItemClass(active, danger)}
      >
        {active && <GroupedRailActiveMark />}
        <RailLinkPendingIcon Icon={Icon} active={active} />
        <TruncatedText text={label} side="right" className="flex-1" />
        {badge}
      </Link>
    </li>
  );
}

/** Hash/in-page section navigation item for `GroupedRailContainer`. */
export function GroupedRailAnchorLink({
  href,
  label,
  icon,
  active,
  badge,
  danger = false,
  onSelect,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  badge?: ReactNode;
  danger?: boolean;
  onSelect: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <li>
      <a
        href={href}
        onClick={onSelect}
        aria-current={active ? 'location' : undefined}
        className={groupedRailItemClass(active, danger)}
      >
        {active && <GroupedRailActiveMark />}
        {icon}
        <TruncatedText text={label} side="right" className="flex-1" />
        {badge}
      </a>
    </li>
  );
}

/**
 * Compact mobile/tablet dropdown switcher shared across Service Settings, Workspace Settings, and Section workspaces.
 */
export function GroupedMobilePicker({
  ariaLabel,
  eyebrow,
  label,
  icon,
  badge,
  open,
  onOpenChange,
  compact = false,
  children,
}: {
  ariaLabel: string;
  eyebrow?: string;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(
            'flex w-full items-center gap-3 rounded-xl border border-border bg-card px-3.5 text-left shadow-xs transition-colors hover:bg-muted/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
            compact ? 'min-h-11 gap-2 rounded-lg px-3' : 'min-h-12'
          )}
        >
          {icon}
          <span className="min-w-0 flex-1">
            {eyebrow && <TruncatedText text={eyebrow} className="text-xs text-muted-foreground" />}
            <TruncatedText text={label} className="text-sm font-medium text-foreground" />
          </span>
          {badge}
          <ChevronsUpDown aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        collisionPadding={12}
        className="max-h-[min(45vh,340px)] w-(--radix-dropdown-menu-trigger-width) max-w-[calc(100vw-2rem)] overflow-y-auto"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
