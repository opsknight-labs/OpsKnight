import prisma from '@/lib/prisma';
import Link from 'next/link';
import type { Prisma } from '@prisma/client';
import { getUserTimeZone } from '@/lib/timezone';
import { Button } from '@/components/ui/shadcn/button';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/components/patterns';
import { pageHeaderActionClass } from '@/components/patterns/PageHeader';
import { Activity, FlaskConical } from 'lucide-react';
import { assertAdmin, getCurrentUser } from '@/lib/rbac';

import EventsListTable from '@/components/events/EventsListTable';
import { parsePageParam, calculatePaginationBounds } from '@/lib/pagination-parser';
import { requirePageAccess } from '@/lib/access/server';

export const dynamic = 'force-dynamic';

type EventLogsPageProps = {
  searchParams?: Promise<{
    page?: string;
    search?: string;
    service?: string;
  }>;
};

export default async function EventLogsPage({ searchParams }: EventLogsPageProps) {
  await requirePageAccess('/events');
  await assertAdmin();
  const [params, user] = await Promise.all([searchParams, getCurrentUser()]);
  const requestedPage = parsePageParam(params?.page);
  const pageSize = 50;
  const search = params?.search?.trim().slice(0, 200) || undefined;
  const service = params?.service?.trim().slice(0, 200) || undefined;
  const userTimeZone = getUserTimeZone(user ?? undefined);

  const filters: Prisma.IncidentEventWhereInput[] = [];
  // Keyed by service id so saved links survive a rename; links saved before that carry the name.
  if (service) {
    filters.push({
      incident: { OR: [{ serviceId: service }, { service: { name: service } }] },
    });
  }
  if (search) {
    // The table shows incidents as "#ABCDE"; a pasted "#" must still match the id.
    const idSearch = search.replace(/^#/, '');
    filters.push({
      OR: [
        { message: { contains: search, mode: 'insensitive' } },
        { incidentId: { contains: idSearch, mode: 'insensitive' } },
        { incident: { title: { contains: search, mode: 'insensitive' } } },
        { incident: { service: { name: { contains: search, mode: 'insensitive' } } } },
      ],
    });
  }
  const where: Prisma.IncidentEventWhereInput = filters.length > 0 ? { AND: filters } : {};

  const [totalEvents, services] = await Promise.all([
    prisma.incidentEvent.count({ where }),
    prisma.service.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);

  const pagination = calculatePaginationBounds({
    totalItems: totalEvents,
    page: requestedPage,
    pageSize,
  });
  const page = pagination.page;

  const events = await prisma.incidentEvent.findMany({
    where,
    include: {
      incident: {
        select: {
          id: true,
          title: true,
          service: { select: { name: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    skip: pagination.skip,
    take: pagination.take,
  });

  return (
    <div className="w-full space-y-5">
      <PageHeader
        eyebrow="Audit & Telemetry"
        title="Event Logs"
        icon={Activity}
        description="Every incident lifecycle event across services: triggers, acknowledgements, escalations and resolutions."
        primaryAction={
          <Button asChild size="sm" className={cn('gap-2', pageHeaderActionClass)}>
            <Link href="/events/test">
              <FlaskConical className="h-4 w-4" aria-hidden="true" />
              Send a test event
            </Link>
          </Button>
        }
        stats={[
          {
            label: search || service ? 'Matching events' : 'Events',
            value: totalEvents.toLocaleString(),
            icon: <Activity className="h-3.5 w-3.5" aria-hidden="true" />,
          },
        ]}
      />

      <EventsListTable
        initialEvents={events}
        userTimeZone={userTimeZone}
        currentSearch={search}
        currentService={service}
        services={services}
        page={page}
        totalCount={totalEvents}
        pageSize={pageSize}
      />
    </div>
  );
}
