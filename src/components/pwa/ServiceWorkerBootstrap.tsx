'use client';

import { useEffect } from 'react';
import { ensureHealthyServiceWorker } from '@/lib/service-worker-runtime';

/**
 * Single global authority for registering and reconciling the OpsKnight service worker.
 * Mounts once in the root layout, replacing next-pwa's automatic registration with
 * our serialized lifecycle manager.
 */
export default function ServiceWorkerBootstrap() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    if (process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_ENABLE_DEV_SW !== '1') {
      // Unregister any service worker left behind by a prior production run on this origin;
      // otherwise its CacheFirst static asset rule can serve stale chunks over unhashed dev assets.
      void navigator.serviceWorker
        .getRegistrations()
        .then(async registrations => {
          if (registrations.length === 0) return;
          await Promise.all(registrations.map(registration => registration.unregister()));
          if (typeof caches !== 'undefined') {
            const keys = await caches.keys();
            await Promise.all(keys.map(key => caches.delete(key)));
          }
        })
        .catch(() => {});
      return;
    }

    // Run non-destructive inspection to discover or register the service worker
    // on initial load without disrupting any existing active clients.
    void ensureHealthyServiceWorker({
      purpose: 'inspection',
      activationPolicy: 'preserve-active-client',
    }).catch(() => {
      // Global background bootstrap swallows errors; individual features (Push,
      // Offline queue) will display appropriate user-facing state when engaged.
    });
  }, []);

  return null;
}
