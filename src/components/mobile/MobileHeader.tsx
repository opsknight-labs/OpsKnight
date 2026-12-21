'use client';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowLeft,
  CircleAlert,
  CircleCheck,
  MinusCircle,
  Plus,
  TriangleAlert,
} from 'lucide-react';
import MobileHeaderAction from '@/components/mobile/MobileHeaderAction';
import MobileQuickSwitcher from '@/components/mobile/MobileQuickSwitcher';

function getListTitle(pathname: string): string {
  switch (pathname) {
    case '/m/incidents':
      return 'Incidents';
    case '/m/services':
      return 'Services';
    case '/m/notifications':
      return 'Alerts';
    case '/m/schedules':
      return 'On-call';
    case '/m/teams':
      return 'Teams';
    case '/m/users':
      return 'Users';
    case '/m/policies':
      return 'Policies';
    case '/m/intelligence':
      return 'AIOps';
    case '/m/postmortems':
      return 'Postmortems';
    case '/m/status':
      return 'System health';
    case '/m/more':
      return 'More';
    default:
      return 'OpsKnight';
  }
}

const DETAIL_ROUTES = [
  { prefix: '/m/incidents/', title: 'Incident', backHref: '/m/incidents' },
  { prefix: '/m/services/', title: 'Service', backHref: '/m/services' },
  { prefix: '/m/schedules/', title: 'Schedule', backHref: '/m/schedules' },
  { prefix: '/m/teams/', title: 'Team', backHref: '/m/teams' },
  { prefix: '/m/users/', title: 'User', backHref: '/m/users' },
  { prefix: '/m/policies/', title: 'Policy', backHref: '/m/policies' },
  { prefix: '/m/postmortems/', title: 'Postmortem', backHref: '/m/postmortems' },
] as const;

type MobileHeaderProps = {
  systemStatus?: 'neutral' | 'ok' | 'warning' | 'danger';
  canCreateIncident?: boolean;
};

function routeContext(pathname: string) {
  if (pathname === '/m') return { home: true, title: 'OpsKnight' } as const;
  if (pathname === '/m/incidents/create') {
    return { home: false, title: 'New incident', backHref: '/m/incidents' } as const;
  }
  const automationMatch = pathname.match(/^\/m\/services\/([^/]+)\/automation(?:\/|$)/);
  if (automationMatch) {
    return {
      home: false,
      title: 'Automation',
      backHref: `/m/services/${automationMatch[1]}`,
    } as const;
  }
  const detail = DETAIL_ROUTES.find(route => pathname.startsWith(route.prefix));
  if (detail) return { home: false, title: detail.title, backHref: detail.backHref } as const;
  return { home: false, title: getListTitle(pathname) } as const;
}

export default function MobileHeader({
  systemStatus = 'neutral',
  canCreateIncident = false,
}: MobileHeaderProps) {
  const pathname = usePathname() || '/m';
  const route = routeContext(pathname);
  const status =
    systemStatus === 'neutral'
      ? { label: 'No operational scope', Icon: MinusCircle }
      : systemStatus === 'danger'
        ? { label: 'Critical issues', Icon: CircleAlert }
        : systemStatus === 'warning'
          ? { label: 'Degraded performance', Icon: TriangleAlert }
          : { label: 'All systems operational', Icon: CircleCheck };
  const StatusIcon = status.Icon;

  return (
    <header className="mobile-header">
      <div className="mobile-header-primary">
        {route.home ? (
          <Link href="/m" className="mobile-header-brand" aria-label="OpsKnight home">
            <Image src="/logo.svg" alt="" width={28} height={28} aria-hidden="true" priority />
            <span>OpsKnight</span>
          </Link>
        ) : route.backHref ? (
          <>
            <MobileHeaderAction
              href={route.backHref}
              icon={<ArrowLeft className="h-5 w-5" aria-hidden="true" />}
              label={`Back to ${route.backHref.split('/').pop() || 'previous page'}`}
            />
            <span className="mobile-header-page-title">{route.title}</span>
          </>
        ) : (
          <span className="mobile-header-page-title">{route.title}</span>
        )}
      </div>

      <div className="mobile-header-actions">
        {pathname === '/m/incidents' && canCreateIncident && (
          <MobileHeaderAction
            href="/m/incidents/create"
            icon={<Plus className="h-5 w-5" aria-hidden="true" />}
            label="Create incident"
          />
        )}
        <MobileQuickSwitcher />
        <MobileHeaderAction
          href="/m/status"
          icon={<StatusIcon className="h-5 w-5" aria-hidden="true" />}
          label={`System status: ${status.label}`}
          title={status.label}
          tone={systemStatus}
        />
      </div>
    </header>
  );
}
