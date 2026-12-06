'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { BarChart3, Boxes, CalendarClock, LayoutDashboard } from 'lucide-react';
import {
  underlineTabItemClass,
  underlineTabListClass,
  underlineTabNavClass,
} from '@/components/ui/underline-tab-styles';
import { cn } from '@/lib/utils';

const TABS = [
  {
    href: '/reports',
    label: 'Overview',
    icon: BarChart3,
    match: (path: string) => path === '/reports',
  },
  {
    href: '/reports/dashboards',
    label: 'Dashboards',
    icon: LayoutDashboard,
    match: (path: string) => path.startsWith('/reports/dashboards'),
  },
  {
    href: '/reports/business-impact',
    label: 'Business impact',
    icon: Boxes,
    match: (path: string) => path.startsWith('/reports/business-impact'),
  },
  {
    href: '/reports/schedules',
    label: 'Scheduled',
    icon: CalendarClock,
    match: (path: string) => path.startsWith('/reports/schedules'),
  },
];

/** Tabs across the Reports area. Hidden in TV presentation (?present=1). */
export default function ReportsNav() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (searchParams.get('present') === '1' || pathname.endsWith('/print')) return null;
  return (
    <nav aria-label="Analytics" className={cn('min-w-0 w-full', underlineTabNavClass)}>
      <ul className={underlineTabListClass}>
        {TABS.map(tab => {
          const active = tab.match(pathname);
          const Icon = tab.icon;
          return (
            <li key={tab.href} className="flex flex-1 shrink-0 p-0">
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={cn(underlineTabItemClass(active), 'min-h-11 rounded-none md:min-h-10')}
              >
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0',
                    active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'
                  )}
                  aria-hidden
                />
                <span>{tab.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
