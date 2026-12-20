'use client';

import { useEffect, useState, useCallback } from 'react';
import { useSession, signOut } from 'next-auth/react';
import { appRoutes, isMobileRoute } from '@/lib/app-routes';
import { captureCurrentReturnTarget, currentClientCallbackUrl } from '@/lib/auth-return-target';

function sessionLoginUrl(options?: { expired?: boolean }): string {
  const surface =
    typeof window !== 'undefined' && isMobileRoute(window.location.pathname) ? 'mobile' : 'desktop';
  const callbackUrl = currentClientCallbackUrl();
  if (callbackUrl) captureCurrentReturnTarget();
  const base = appRoutes.login(surface, callbackUrl || undefined);
  if (!options?.expired) return base;
  return `${base}${base.includes('?') ? '&' : '?'}error=SessionExpired`;
}

interface SessionTimeoutWarningProps {
  /** Minutes before expiry to show warning (default: 5) */
  warningMinutes?: number;
  /** Callback when session is extended */
  onExtend?: () => void;
}

/** Tolerance window in seconds for comparing sessionExpiresAt vs absoluteExpiresAt. */
const HARD_CAP_TOLERANCE_S = 60;

export default function SessionTimeoutWarning({
  warningMinutes = 5,
  onExtend,
}: SessionTimeoutWarningProps) {
  const { data: session, update } = useSession();
  const [showWarning, setShowWarning] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(0);

  /**
   * True when the session is a Remember-Me session that has reached (or is within
   * HARD_CAP_TOLERANCE_S of) its 90-day absolute expiry.  In this state calling
   * extendSession will have no effect, so we must not show "Stay Signed In".
   */
  const isAtHardCap = (() => {
    if (!session?.absoluteExpiresAt || !session?.expires) return false;
    const sessionExpiresAtS = new Date(session.expires).getTime() / 1000;
    return Math.abs(sessionExpiresAtS - session.absoluteExpiresAt) <= HARD_CAP_TOLERANCE_S;
  })();

  const handleExtendSession = useCallback(async () => {
    try {
      // Trigger session update to refresh the JWT and extend session activity & expiry
      await update({ activity: true, extendSession: true });
      setShowWarning(false);
      onExtend?.();
    } catch (error) {
      console.error('Failed to extend session:', error);
    }
  }, [update, onExtend]);

  const handleLogout = useCallback(async () => {
    await signOut({ callbackUrl: sessionLoginUrl() });
  }, []);

  const handleReauthenticate = useCallback(async () => {
    await signOut({ callbackUrl: sessionLoginUrl() });
  }, []);

  useEffect(() => {
    if (!session?.expires) return;

    const checkExpiry = () => {
      const expiresAt = new Date(session.expires).getTime();
      const now = Date.now();
      const remaining = expiresAt - now;
      const warningThreshold = warningMinutes * 60 * 1000;

      if (remaining <= 0) {
        // Session expired, force logout
        signOut({ callbackUrl: sessionLoginUrl({ expired: true }) });
        return;
      }

      if (remaining <= warningThreshold && remaining > 0) {
        setShowWarning(true);
        setRemainingSeconds(Math.ceil(remaining / 1000));
      } else {
        setShowWarning(false);
      }
    };

    // Check immediately
    checkExpiry();

    // Check every second when warning is shown, otherwise every 30 seconds
    const interval = setInterval(checkExpiry, showWarning ? 1000 : 30000);

    return () => clearInterval(interval);
  }, [session?.expires, warningMinutes, showWarning]);

  // Update countdown
  useEffect(() => {
    if (!showWarning || remainingSeconds <= 0) return;

    const timer = setInterval(() => {
      setRemainingSeconds(prev => {
        if (prev <= 1) {
          signOut({ callbackUrl: sessionLoginUrl({ expired: true }) });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [showWarning, remainingSeconds]);

  if (!showWarning) return null;

  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const timeDisplay = minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs" />

      {/* Dialog */}
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div
          className="relative w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-card shadow-2xl"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="session-warning-title"
          aria-describedby="session-warning-description"
        >
          {/* Top accent */}
          <div className="absolute inset-x-0 top-0 h-1 bg-linear-to-r from-amber-600 via-amber-500 to-amber-600" />

          <div className="p-6">
            {/* Icon */}
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-status-elevated/15">
              <svg
                className="h-7 w-7 text-status-elevated"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            </div>

            {/* Content */}
            <div className="text-center">
              <h2 id="session-warning-title" className="text-xl font-semibold text-ink-900">
                Session Expiring Soon
              </h2>

              {isAtHardCap ? (
                /* Hard-cap mode: renewal would be a no-op — direct the user to sign in again */
                <p id="session-warning-description" className="mt-2 text-sm text-ink-500">
                  Your session expires in{' '}
                  <span className="font-semibold text-status-elevated">{timeDisplay}</span>. For
                  security, this trusted session has reached its maximum lifetime. Please sign in
                  again to continue.
                </p>
              ) : (
                /* Normal mode: renewal is possible */
                <p id="session-warning-description" className="mt-2 text-sm text-ink-500">
                  Your session will expire in{' '}
                  <span className="font-semibold text-status-elevated">{timeDisplay}</span>. Would
                  you like to stay signed in?
                </p>
              )}
            </div>

            {/* Actions */}
            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={handleLogout}
                className="flex-1 rounded-lg border border-ink-200 bg-card px-4 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-ink-50"
              >
                Sign Out
              </button>

              {isAtHardCap ? (
                <button
                  type="button"
                  onClick={handleReauthenticate}
                  className="flex-1 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
                  autoFocus
                >
                  Sign In Again
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleExtendSession}
                  className="flex-1 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
                  autoFocus
                >
                  Stay Signed In
                </button>
              )}
            </div>

            {/* Security note */}
            <p className="mt-4 text-center text-xs text-ink-400">
              {isAtHardCap
                ? 'Trusted device sessions have a 90-day security limit.'
                : 'For security, inactive sessions are automatically ended.'}
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
