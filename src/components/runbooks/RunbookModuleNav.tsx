'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, BookOpen, Bot, Play } from 'lucide-react';
import {
  underlineTabItemClass,
  underlineTabListClass,
  underlineTabNavClass,
} from '@/components/ui/underline-tab-styles';
import { cn } from '@/lib/utils';

export type RunbookModuleNavProps = {
  summary?: import('@/lib/runbooks/presentation/contracts').NavigationSummary;
  className?: string;
  actions?: React.ReactNode;
};

const SECTION_ROOTS = ['/runbooks/executions', '/runbooks/agents', '/runbooks/health'];

export function isRunbookSectionActive(pathname: string, href: string) {
  const within = (target: string) => pathname === target || pathname.startsWith(`${target}/`);
  if (href !== '/runbooks') return within(href);
  // Library owns /runbooks and runbook detail routes, but not the other module sections.
  return within(href) && !SECTION_ROOTS.some(within);
}

export function RunbookModuleNav({ summary, className, actions: _actions }: RunbookModuleNavProps) {
  const pathname = usePathname() ?? '';
  const activeExecutions = summary?.activeExecutions;
  const health = summary?.health ?? 'UNKNOWN';

  const items: Array<{
    href: string;
    label: string;
    icon: typeof BookOpen;
    count?: number;
    live?: boolean;
    healthIndicator?: 'HEALTHY' | 'DEGRADED' | 'UNKNOWN';
  }> = [
    { href: '/runbooks', label: 'Library', icon: BookOpen },
    {
      href: '/runbooks/executions',
      label: 'Executions',
      icon: Play,
      count: activeExecutions,
      live: Boolean(activeExecutions && activeExecutions > 0),
    },
    { href: '/runbooks/agents', label: 'Agents', icon: Bot, count: summary?.onlineAgents },
    { href: '/runbooks/health', label: 'Health', icon: Activity, healthIndicator: health },
  ];

  return (
    <nav
      aria-label="Runbook navigation"
      className={cn('min-w-0 w-full', underlineTabNavClass, className)}
    >
      <div className={underlineTabListClass}>
        {items.map(item => {
          const isActive = isRunbookSectionActive(pathname, item.href);
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? 'page' : undefined}
              className={cn(underlineTabItemClass(isActive), 'min-h-11 rounded-none md:min-h-10')}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  'h-4 w-4 shrink-0',
                  isActive ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'
                )}
              />
              <span>{item.label}</span>

              {item.count !== undefined && item.count !== null && (
                <span
                  className={cn(
                    'ml-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-2xs font-semibold tabular-nums transition-colors',
                    isActive
                      ? 'bg-primary/10 text-primary'
                      : item.live
                        ? 'border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                        : 'bg-muted text-muted-foreground'
                  )}
                >
                  {item.live && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-sky-500 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  {item.count}
                </span>
              )}

              {item.healthIndicator && (
                <span
                  aria-label={`Health: ${item.healthIndicator.toLowerCase()}`}
                  className={cn(
                    'ml-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-2xs font-semibold',
                    item.healthIndicator === 'HEALTHY' &&
                      'border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                    item.healthIndicator === 'DEGRADED' &&
                      'border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                    item.healthIndicator === 'UNKNOWN' &&
                      'border border-border/80 bg-muted/80 text-muted-foreground'
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full shrink-0',
                      item.healthIndicator === 'HEALTHY' && 'bg-emerald-500',
                      item.healthIndicator === 'DEGRADED' && 'bg-amber-500',
                      item.healthIndicator === 'UNKNOWN' && 'bg-muted-foreground/40'
                    )}
                    aria-hidden="true"
                  />
                  <span className="hidden lg:inline capitalize">
                    {item.healthIndicator.toLowerCase()}
                  </span>
                </span>
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
