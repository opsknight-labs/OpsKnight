'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { Session } from 'next-auth';
import { SessionProvider } from 'next-auth/react';
import ActivityTracker from '@/components/auth/ActivityTracker';
import { captureCurrentReturnTarget, currentClientCallbackUrl } from '@/lib/auth-return-target';
import { onSessionExpired } from '@/lib/client-auth-recovery';
import { installNavigationHistoryTracking } from '@/lib/client-navigation-guard';

function SessionExpirationWatcher() {
  const router = useRouter();

  useEffect(() => {
    return onSessionExpired(targetUrl => {
      if (typeof navigator !== 'undefined' && navigator.webdriver) return;
      captureCurrentReturnTarget();
      const callbackUrl = currentClientCallbackUrl();
      if (callbackUrl) {
        const next = new URL(targetUrl, window.location.origin);
        if (!next.searchParams.has('callbackUrl')) {
          next.searchParams.set('callbackUrl', callbackUrl);
        }
        router.push(`${next.pathname}${next.search}${next.hash}`);
        return;
      }
      router.push(targetUrl);
    });
  }, [router]);

  return null;
}

export default function AuthenticatedClientProviders({
  children,
  initialSession,
}: {
  children: React.ReactNode;
  initialSession?: Session | null;
}) {
  const pathname = usePathname();

  useEffect(installNavigationHistoryTracking, []);

  useEffect(() => {
    captureCurrentReturnTarget();
  }, [pathname]);

  useEffect(() => {
    const capture = () => captureCurrentReturnTarget();
    window.addEventListener('popstate', capture);
    window.addEventListener('hashchange', capture);
    window.addEventListener('opsknight:navigation-url-change', capture);
    return () => {
      window.removeEventListener('popstate', capture);
      window.removeEventListener('hashchange', capture);
      window.removeEventListener('opsknight:navigation-url-change', capture);
    };
  }, []);

  return (
    <SessionProvider session={initialSession} refetchInterval={0} refetchOnWindowFocus={false}>
      <ActivityTracker />
      <SessionExpirationWatcher />
      {children}
    </SessionProvider>
  );
}
