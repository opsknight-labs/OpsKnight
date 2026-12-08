import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import PrintView from '@/components/reports/PrintView';
import { requirePageAccess } from '@/lib/access/server';
import { parseAnalyticsParams } from '@/lib/analytics/params';
import { getCurrentAuthorizationActor, getCurrentUser } from '@/lib/rbac';
import { canonicalFilters, getDashboard } from '@/lib/reports/dashboards';
import { resolveWidgets } from '@/lib/reports/resolve';
import { getUserTimeZone } from '@/lib/timezone';
import { filterQuery } from '../../load';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Print dashboard | OpsKnight' };

const RANGE_WORDS: Record<string, string> = {
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  '180d': 'Last 6 months',
  '365d': 'Last year',
  '730d': 'Last 2 years',
  '1095d': 'Last 3 years',
  custom: 'Custom period',
};

export default async function PrintDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/reports/dashboards/[id]/print');
  const [{ id }, raw, actor, user] = await Promise.all([
    params,
    searchParams,
    getCurrentAuthorizationActor(),
    getCurrentUser(),
  ]);
  const dashboard = await getDashboard(actor, id);
  if (!dashboard) notFound();
  const timeZone = getUserTimeZone(user);
  const query = filterQuery(raw ?? {});
  const filters = query ? canonicalFilters(query) : dashboard.filters;
  const results = await resolveWidgets(actor, filters, dashboard.widgets, timeZone);
  const range = parseAnalyticsParams(new URLSearchParams(filters)).range;
  return (
    <PrintView
      name={dashboard.name}
      // eslint-disable-next-line security/detect-object-injection -- range is a parsed preset key
      subtitle={`${RANGE_WORDS[range] ?? 'Selected period'} · ${timeZone} · printed ${new Date().toLocaleString('en-US', { timeZone })}`}
      widgets={dashboard.widgets}
      results={results}
      filters={filters}
    />
  );
}
