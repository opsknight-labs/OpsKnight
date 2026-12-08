import { Suspense } from 'react';
import MobileSquireMount from '@/components/squire/MobileSquireMount';
import prisma from '@/lib/prisma';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import UserAvatar from '@/components/UserAvatar';
import MobileCard from '@/components/mobile/MobileCard';
import { ArrowLeft, Calendar, Clock, Globe, Users } from 'lucide-react';
import { getActiveOnCallShifts } from '@/lib/oncall-shifts';
import { assertCanViewSchedule } from '@/lib/rbac';
import { requirePageAccess } from '@/lib/access/server';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ id: string }>;
};

export default async function MobileScheduleDetailPage({ params }: PageProps) {
  await requirePageAccess('/m/schedules/[id]');
  const { id } = await params;
  try {
    await assertCanViewSchedule(id);
  } catch {
    notFound();
  }

  const [schedule, activeShifts] = await Promise.all([
    prisma.onCallSchedule.findUnique({
      where: { id },
      include: {
        layers: {
          include: {
            users: {
              include: {
                user: {
                  select: {
                    id: true,
                    name: true,
                    email: true,
                    avatarUrl: true,
                    gender: true,
                  },
                },
              },
              orderBy: { position: 'asc' },
            },
          },
          orderBy: { name: 'asc' },
        },
      },
    }),
    getActiveOnCallShifts(new Date(), id),
  ]);

  if (!schedule) {
    notFound();
  }

  const currentOnCall = activeShifts.map(shift => ({
    id: shift.user.id,
    name: shift.user.name,
    email: '',
    avatarUrl: shift.user.avatarUrl,
    gender: shift.user.gender ?? null,
  }));
  const totalParticipants = schedule.layers.reduce((acc, layer) => acc + layer.users.length, 0);

  return (
    <div className="flex flex-col gap-4 p-4 pb-24">
      {/* Back Button */}
      <Link
        href="/m/schedules"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Schedules
      </Link>

      {/* Schedule Header */}
      <MobileCard padding="lg">
        <div className="space-y-2">
          <h1 className="text-lg font-bold text-(--text-primary)">{schedule.name}</h1>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-(--text-muted)">
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              {schedule.layers.length} layer{schedule.layers.length !== 1 ? 's' : ''}
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              {totalParticipants} participant{totalParticipants !== 1 ? 's' : ''}
            </span>
          </p>
          {schedule.timeZone && (
            <p className="flex items-center gap-1 text-2xs text-(--text-muted)">
              <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Timezone: {schedule.timeZone}</span>
            </p>
          )}
        </div>

        {/* Current On-Call */}
        {currentOnCall.length > 0 && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 dark:border-emerald-900/40 dark:bg-emerald-950/40">
            <div className="text-2xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
              CURRENTLY ON-CALL
            </div>
            <div className="mt-2 space-y-2">
              {currentOnCall.map(responder => (
                <div key={responder.id} className="flex items-center gap-2">
                  <UserAvatar
                    userId={responder.id}
                    avatarUrl={responder.avatarUrl}
                    name={responder.name || responder.email}
                    gender={responder.gender}
                    size="sm"
                    aria-hidden
                  />
                  <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                    {responder.name || responder.email}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </MobileCard>

      {/* Layers Section */}
      <div className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
          Rotation Layers
        </h3>
        <div className="flex flex-col gap-3">
          {schedule.layers.map((layer, index) => (
            <MobileCard key={layer.id} padding="md">
              <div className="mb-3">
                <div className="text-sm font-semibold text-(--text-primary)">
                  {layer.name || `Layer ${index + 1}`}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-2xs text-(--text-muted)">
                  <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    {layer.rotationLengthHours}h rotation · {layer.users.length} participants
                  </span>
                </div>
              </div>

              {/* Layer Participants */}
              <div className="flex flex-col gap-2">
                {layer.users.map((layerUser, userIndex) => (
                  <div
                    key={layerUser.id}
                    className="flex items-center gap-2 rounded-lg bg-(--bg-secondary) px-2.5 py-2"
                  >
                    <span className="w-6 text-2xs font-semibold text-(--text-muted)">
                      #{userIndex + 1}
                    </span>
                    <UserAvatar
                      userId={layerUser.user.id}
                      avatarUrl={layerUser.user.avatarUrl}
                      name={layerUser.user.name || layerUser.user.email}
                      gender={layerUser.user.gender}
                      size="sm"
                      aria-hidden
                    />
                    <span className="text-sm text-(--text-primary)">
                      {layerUser.user.name || layerUser.user.email}
                    </span>
                  </div>
                ))}
              </div>
            </MobileCard>
          ))}
        </div>
      </div>

      {/* View on Desktop Link */}
      <div className="pt-2 text-center">
        <Link href={`/schedules/${schedule.id}`} className="text-sm font-semibold text-primary">
          View full schedule on desktop →
        </Link>
      </div>
      {/* The assistant: optional and off by default; never delays or breaks the page. */}
      <Suspense fallback={null}>
        <MobileSquireMount />
      </Suspense>
    </div>
  );
}
