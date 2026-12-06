import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  underlineTabItemClass,
  underlineTabListClass,
  underlineTabNavClass,
} from '@/components/ui/underline-tab-styles';
import { cn } from '@/lib/utils';
import { toneClasses } from '@/components/patterns/status-tone';

export type McpNavItem = {
  id: string;
  label: string;
  href: string;
  icon: ReactNode;
  count?: number;
  /** Draws attention to the count, e.g. pending approvals. */
  attention?: boolean;
};

/**
 * Section navigation for the MCP page. Plain links (one URL per section), so each section is
 * linkable, works without JavaScript and the server only loads what it shows.
 */
export default function McpSectionNav({
  items,
  current,
}: {
  items: McpNavItem[];
  current: string;
}) {
  return (
    <nav aria-label="MCP settings sections" className={cn('min-w-0 w-full', underlineTabNavClass)}>
      <ul className={underlineTabListClass}>
        {items.map(item => {
          const active = item.id === current;
          return (
            <li key={item.id} className="flex flex-1 shrink-0 p-0">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(underlineTabItemClass(active), 'min-h-11 rounded-none md:min-h-10')}
              >
                <span
                  className={cn(
                    'flex shrink-0 items-center [&_svg]:h-4 [&_svg]:w-4',
                    active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'
                  )}
                  aria-hidden="true"
                >
                  {item.icon}
                </span>
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-1.5 py-px text-xs font-medium leading-4 tabular-nums',
                      item.attention && item.count > 0
                        ? cn('border', toneClasses('elevated').soft)
                        : active
                          ? 'bg-primary/10 text-primary'
                          : 'bg-muted-foreground/12 text-ink-600 dark:text-muted-foreground'
                    )}
                  >
                    {item.attention && item.count > 0 && (
                      <span className="inline-block h-1.5 w-1.5 rounded-full bg-status-elevated motion-safe:animate-pulse" />
                    )}
                    {item.count}
                    {item.attention && item.count > 0 && <span className="sr-only"> pending</span>}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
