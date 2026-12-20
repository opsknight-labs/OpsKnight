import type { Metadata } from 'next';
import DashboardsHub from '@/components/reports/DashboardsHub';
import { requirePageAccess } from '@/lib/access/server';
import { getAiSettings } from '@/lib/intelligence/ai/settings';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';
import { getCurrentAuthorizationActor, getCurrentUser } from '@/lib/rbac';
import { getCatalogEntry } from '@/lib/reports/catalog';
import { DASHBOARD_TEMPLATES } from '@/lib/reports/dashboard-templates';
import { listDashboards } from '@/lib/reports/dashboards';
import { canSeeAccess } from '@/lib/reports/resolve';
import { getUserTimeZone } from '@/lib/timezone';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Dashboards | OpsKnight',
  description: 'Ready-made and custom reliability dashboards.',
};

export default async function DashboardsPage() {
  await requirePageAccess('/reports/dashboards');
  const actor = await getCurrentAuthorizationActor();
  const [dashboards, ai, helpersOn, user] = await Promise.all([
    listDashboards(actor),
    getAiSettings().catch(() => ({ enabled: false })),
    opsHelpersOn().catch(() => false),
    getCurrentUser(),
  ]);
  // Offer a ready-made dashboard when most of it would render for this person.
  const templates = DASHBOARD_TEMPLATES.filter(template => {
    const visible = template.widgets.filter(widget => {
      const entry = getCatalogEntry(widget.metricKey);
      return entry && canSeeAccess(actor, entry.access);
    });
    return visible.length >= template.widgets.length * 0.6;
  });
  return (
    <DashboardsHub
      dashboards={dashboards.map(dashboard => ({
        ...dashboard,
        updatedAt: dashboard.updatedAt.toISOString(),
        ownerName: dashboard.owner.name,
      }))}
      templates={templates.map(({ id, name, description, audience, widgets }) => ({
        id,
        name,
        description,
        audience,
        widgets: widgets.map(({ metricKey, position }) => ({ metricKey, position })),
      }))}
      canManage={actorHasCapability(actor, CAPABILITIES.REPORT_MANAGE)}
      aiBuilder={Boolean(ai.enabled) && helpersOn}
      timeZone={getUserTimeZone(user ?? undefined)}
    />
  );
}
