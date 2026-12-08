import { redirect } from 'next/navigation';
import MobileNotificationsClient from '@/components/mobile/MobileNotificationsClient';
import { requirePageAccess } from '@/lib/access/server';
import { getRequestActorContext } from '@/lib/request-actor-context';

export default async function MobileNotificationsPage() {
  const [, context] = await Promise.all([
    requirePageAccess('/m/notifications'),
    getRequestActorContext(),
  ]);
  if (!context) {
    redirect('/m/login');
  }

  return <MobileNotificationsClient />;
}
