import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CalendarClock } from 'lucide-react';
import { PageHeader } from '@/components/patterns';
import ReportsNav from '@/components/reports/ReportsNav';
import SchedulesList from '@/components/reports/SchedulesList';
import { requirePageAccess } from '@/lib/access/server';
import { dashboardReadWhere } from '@/lib/api-v2/dashboards';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';
import { dashboardUserReadWhere } from '@/lib/authorization-filters';
import prisma from '@/lib/prisma';
import { getCurrentAuthorizationActor, getCurrentUser } from '@/lib/rbac';
import { cadenceLabel, listSchedules } from '@/lib/reports/schedules';
import { isShareLinksEnabled } from '@/lib/reports/share-links';
import { getUserTimeZone } from '@/lib/timezone';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Scheduled reports | OpsKnight' };

export default async function SchedulesPage() {
  await requirePageAccess('/reports/schedules');
  const actor = await getCurrentAuthorizationActor();
  const canSchedule = actorHasCapability(actor, CAPABILITIES.REPORT_MANAGE);
  const [schedules, views, linksEnabled, dashboards, people, user] = await Promise.all([
    listSchedules(actor),
    prisma.analyticsView.findMany({
      where: { userId: actor.id, emailWeekly: true },
      select: { id: true, name: true, query: true },
      orderBy: { name: 'asc' },
    }),
    isShareLinksEnabled(),
    canSchedule
      ? prisma.dashboard.findMany({
          where: { AND: [{ isTemplate: false }, dashboardReadWhere(actor)] },
          select: { id: true, name: true },
          orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
          take: 50,
        })
      : Promise.resolve([]),
    canSchedule
      ? prisma.user.findMany({
          where: { AND: [{ status: 'ACTIVE' }, dashboardUserReadWhere(actor)] },
          select: { id: true, name: true, email: true },
          orderBy: { name: 'asc' },
          take: 500,
        })
      : Promise.resolve([]),
    getCurrentUser(),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Analytics"
        title="Scheduled"
        description="Dashboards and views delivered by email, Slack and Teams."
        icon={CalendarClock}
      />
      <Suspense fallback={<div className="h-10 border-b border-border" aria-hidden />}>
        <ReportsNav />
      </Suspense>
      <SchedulesList
        schedules={schedules.map(schedule => ({
          ...schedule,
          description: `${cadenceLabel(schedule)} · ${schedule.timeZone}`,
        }))}
        views={views}
        isAdmin={actorHasCapability(actor, CAPABILITIES.ADMIN_MANAGE)}
        linksEnabled={linksEnabled}
        canSchedule={canSchedule}
        dashboards={dashboards}
        people={people.map(person => ({ id: person.id, name: person.name || person.email }))}
        timeZone={getUserTimeZone(user ?? undefined)}
      />
    </div>
  );
}
