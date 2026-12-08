import React, { Suspense } from 'react';
import MobileMoreContent from '@/components/mobile/MobileMoreContent';
import NoiseSettings from '@/components/settings/NoiseSettings';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { requirePageAccess } from '@/lib/access/server';
import { getRequestActorContext } from '@/lib/request-actor-context';

export const dynamic = 'force-dynamic';

export default async function MobileMorePage() {
  const [, context] = await Promise.all([requirePageAccess('/m/more'), getRequestActorContext()]);

  const user = context?.user ?? null;

  return (
    <MobileMoreContent
      userId={user?.id || ''}
      name={user?.name || 'User'}
      email={user?.email || ''}
      role={user?.role || 'User'}
      gender={user?.gender}
      avatarUrl={user?.avatarUrl}
      noise={
        user ? (
          <Suspense fallback={<Skeleton className="h-24 w-full rounded-xl" />}>
            <NoiseSettings viewer={{ id: user.id }} variant="mobile" />
          </Suspense>
        ) : null
      }
    />
  );
}
