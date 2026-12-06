import { Suspense } from 'react';
import MobileSquireMount from '@/components/squire/MobileSquireMount';
import prisma from '@/lib/prisma';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import UserAvatar from '@/components/UserAvatar';
import MobileCard from '@/components/mobile/MobileCard';
import { ArrowLeft, Users } from 'lucide-react';
import { activeIncidentStatuses } from '@/lib/incident-status';
import { assertCanViewTeam } from '@/lib/rbac';
import { requirePageAccess } from '@/lib/access/server';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ id: string }>;
};

export default async function MobileTeamDetailPage({ params }: PageProps) {
  await requirePageAccess('/m/teams/[id]');
  const { id } = await params;
  await assertCanViewTeam(id);

  const team = await prisma.team.findUnique({
    where: { id },
    include: {
      members: {
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              avatarUrl: true,
              gender: true,
            },
          },
        },
      },
      _count: {
        select: {
          incidents: {
            where: { status: { in: activeIncidentStatuses() } },
          },
        },
      },
    },
  });

  if (!team) {
    notFound();
  }

  return (
    <div className="flex flex-col gap-4 p-4 pb-24">
      {/* Header */}
      <div className="space-y-3">
        <Link
          href="/m/teams"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Teams
        </Link>

        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary text-lg font-bold text-primary-foreground">
            {team.name.charAt(0).toUpperCase()}
          </div>
          <div>
            <h1 className="text-lg font-bold text-(--text-primary)">{team.name}</h1>
            {team.description && (
              <p className="mt-1 text-xs text-(--text-muted)">{team.description}</p>
            )}
            <div className="mt-2 flex items-center gap-1.5 text-2xs text-(--text-muted)">
              <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {team.members.length} member{team.members.length !== 1 ? 's' : ''}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex flex-col gap-3">
        {/* Team Members */}
        <div className="flex flex-col gap-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-(--text-muted)">
            Members
          </h3>
          <div className="flex flex-col gap-2">
            {team.members.map(member => (
              <MobileCard key={member.id} padding="sm">
                <div className="flex items-center gap-3">
                  <UserAvatar
                    userId={member.user.id}
                    avatarUrl={member.user.avatarUrl}
                    name={member.user.name || member.user.email}
                    gender={member.user.gender}
                    size="sm"
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-(--text-primary)">
                      {member.user.name || 'Unknown'}
                    </div>
                    <div className="truncate text-[11px] text-(--text-muted)">
                      {member.role || 'Member'}
                    </div>
                  </div>
                </div>
              </MobileCard>
            ))}
          </div>
        </div>
      </div>
      {/* The assistant: optional and off by default; never delays or breaks the page. */}
      <Suspense fallback={null}>
        <MobileSquireMount />
      </Suspense>
    </div>
  );
}
