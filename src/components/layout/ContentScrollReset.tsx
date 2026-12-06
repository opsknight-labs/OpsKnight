'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

// Last scroll position per path, so Back/Forward returns where the user was.
const positions = new Map<string, number>();

export default function ContentScrollReset() {
  const pathname = usePathname();
  const historyNavigation = useRef(false);
  const lastLocation = useRef({ pathname: '', search: '', hash: '' });

  useEffect(() => {
    const syncLocation = () => {
      lastLocation.current = {
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
      };
    };
    syncLocation();
    const onPopState = () => {
      const prev = lastLocation.current;
      const samePathOnlyQueryOrHash =
        window.location.pathname === prev.pathname &&
        (window.location.search !== prev.search || window.location.hash !== prev.hash);
      syncLocation();
      if (!samePathOnlyQueryOrHash) {
        historyNavigation.current = true;
      }
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', syncLocation);
    window.addEventListener('opsknight:navigation-url-change', syncLocation);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', syncLocation);
      window.removeEventListener('opsknight:navigation-url-change', syncLocation);
    };
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      lastLocation.current = {
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
      };
    }
    const contentShell = document.querySelector<HTMLElement>('.content-shell');
    if (!contentShell) return;

    if (historyNavigation.current) {
      historyNavigation.current = false;
      contentShell.scrollTop = positions.get(pathname) ?? 0;
    } else if (!window.location.hash) {
      // An in-page hash anchor (e.g. #section-id) keeps the browser's own scroll handling.
      contentShell.scrollTop = 0;
    }

    const remember = () => positions.set(pathname, contentShell.scrollTop);
    contentShell.addEventListener('scroll', remember, { passive: true });
    return () => contentShell.removeEventListener('scroll', remember);
  }, [pathname]);

  return null;
}
