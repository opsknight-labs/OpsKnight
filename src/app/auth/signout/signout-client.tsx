'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { useState } from 'react';
import { LogOut, ArrowLeft, AlertCircle } from 'lucide-react';
import { AuthLayout, AuthCard } from '@/components/auth/AuthLayout';
import AuthBrand from '@/components/auth/AuthBrand';
import Spinner from '@/components/ui/Spinner';
import { purgeBrowserAuthCaches } from '@/lib/auth-cache-purge';
import { signOutDestination } from '@/lib/app-routes';
import { clearStoredReturnTarget } from '@/lib/auth-return-target';

export default function SignOutClient() {
  const searchParams = useSearchParams();
  const destination = signOutDestination(new URLSearchParams(searchParams.toString()));
  // The sign-out APIs get only the path. Sending the full destination nests its
  // query a second time (`%252F`), which WAFs block as multiple URL encoding;
  // the browser goes to the full destination itself afterwards.
  const callbackUrl = destination.split(/[?#]/)[0];
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState('');

  const handleSignOut = async () => {
    setIsSigningOut(true);
    setError('');
    try {
      let providerLogoutUrl: string | null = null;
      try {
        const response = await fetch(
          `/api/auth/oidc/logout-url?callbackUrl=${encodeURIComponent(callbackUrl)}`,
          { cache: 'no-store' }
        );
        if (response.ok) {
          const payload = (await response.json()) as { url?: unknown };
          providerLogoutUrl = typeof payload.url === 'string' ? payload.url : null;
        }
      } catch {
        // Provider logout is best-effort; local logout remains authoritative.
      }
      try {
        await purgeBrowserAuthCaches({ releasePush: true });
      } catch {
        // Cache cleanup is defense-in-depth; it must never prevent server logout.
      }
      await signOut({ redirect: false, callbackUrl });
      if (!searchParams.get('error') && !searchParams.get('callbackUrl')) {
        clearStoredReturnTarget();
      }
      window.location.assign(providerLogoutUrl ?? destination);
    } catch {
      setError('Sign out could not be completed. Please try again.');
      setIsSigningOut(false);
    }
  };

  return (
    <AuthLayout>
      <AuthCard>
        <div className="mb-8 text-center">
          <AuthBrand className="mb-6" />
          <h1 className="font-display text-2xl font-bold text-foreground">Sign out?</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            End your current OpsKnight session.
          </p>
        </div>
        {error && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </div>
        )}
        <div className="space-y-3">
          <button
            onClick={handleSignOut}
            disabled={isSigningOut}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            {isSigningOut ? (
              <>
                <Spinner size="sm" variant="current" /> Signing out…
              </>
            ) : (
              <>
                <LogOut className="h-4 w-4" />
                Sign out
              </>
            )}
          </button>
          <Link
            href={destination}
            className="group flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-card py-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" />
            Return to app
          </Link>
        </div>
      </AuthCard>
    </AuthLayout>
  );
}
