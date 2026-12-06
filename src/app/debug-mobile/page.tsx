'use client';

import { useSyncExternalStore } from 'react';

const emptySubscribe = () => () => {};

export default function DebugPage() {
  // Browser-only values: null on the server, read once on the client.
  const ua = useSyncExternalStore(
    emptySubscribe,
    () => navigator.userAgent,
    () => null
  );
  const currentPath = useSyncExternalStore(
    emptySubscribe,
    () => window.location.pathname,
    () => ''
  );
  const cookieString = useSyncExternalStore(
    emptySubscribe,
    () => document.cookie,
    () => ''
  );

  const userAgent = ua ?? 'Loading...';
  const isMobile =
    ua === null
      ? null
      : /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|mobile|CriOS/i.test(
          ua
        );
  const cookies = cookieString
    .split(';')
    .map(c => c.trim())
    .filter(Boolean);

  return (
    <div style={{ padding: '2rem', fontFamily: 'monospace', maxWidth: '800px', margin: '0 auto' }}>
      <h1 style={{ marginBottom: '1rem' }}>Mobile Detection Debug</h1>

      <div style={{ marginBottom: '1.5rem' }}>
        <strong>User-Agent:</strong>
        <div
          style={{
            padding: '1rem',
            background: '#f0f0f0',
            borderRadius: '8px',
            marginTop: '0.5rem',
            wordBreak: 'break-all',
            fontSize: '0.9rem',
          }}
        >
          {userAgent}
        </div>
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <strong>Is Mobile Detected:</strong>
        <span
          style={{
            marginLeft: '0.5rem',
            padding: '0.25rem 0.75rem',
            borderRadius: '4px',
            background: isMobile ? '#d1fae5' : '#fee2e2',
            color: isMobile ? '#065f46' : '#991b1b',
            fontWeight: 'bold',
          }}
        >
          {isMobile === null ? '...' : isMobile ? 'YES ✓' : 'NO ✗'}
        </span>
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <strong>Current Path:</strong> {currentPath || 'Loading...'}
      </div>

      <div>
        <strong>Cookies:</strong>
        <div
          style={{
            padding: '1rem',
            background: '#f0f0f0',
            borderRadius: '8px',
            marginTop: '0.5rem',
            fontSize: '0.9rem',
          }}
        >
          {cookies.length > 0 ? (
            cookies.map((cookie, i) => <div key={i}>{cookie}</div>)
          ) : (
            <em>No cookies found</em>
          )}
        </div>
      </div>

      <div className="mt-8 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-200">
        <strong>Tip:</strong> If you&apos;re on mobile but it shows &quot;NO&quot;, try clearing
        your browser cache and cookies, then revisit this page.
      </div>
    </div>
  );
}
