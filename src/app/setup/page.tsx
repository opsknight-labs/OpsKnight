import prisma from '@/lib/prisma';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import Link from 'next/link';
import AuthBrand from '@/components/auth/AuthBrand';
import BootstrapSetupForm from '@/components/BootstrapSetupForm';
import { logger } from '@/lib/logger';
import { AuthLayout, AuthCard } from '@/components/auth/AuthLayout';
import { ShieldAlert } from 'lucide-react';
import { getAuthoritativeRequestOrigin } from '@/lib/request-host';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Setup | OpsKnight',
  description: 'Initialize your OpsKnight administrator account.',
  robots: {
    index: false,
    follow: false,
  },
};

const isNextRedirectError = (error: unknown) => {
  if (!error || typeof error !== 'object') return false;
  const digest = (error as { digest?: unknown }).digest;
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT');
};

export default async function SetupPage({
  searchParams,
}: {
  searchParams?: Promise<{ preview?: string }>;
}) {
  const headerStore = await headers();
  const requestId = headerStore.get('x-request-id') || 'unavailable';
  const params = searchParams ? await searchParams : {};
  const isDevPreview = process.env.NODE_ENV === 'development' && params.preview === 'true';

  try {
    if (!isDevPreview && (await prisma.user.count()) > 0) redirect('/login');
  } catch (error) {
    if (isNextRedirectError(error)) throw error;
    logger.error('[Setup Page] Database/setup initialization error', {
      component: 'setup-page',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    });

    return (
      <AuthLayout>
        <AuthCard>
          <div className="text-center mb-7">
            <div className="flex items-center justify-center mb-3.5 lg:hidden">
              <AuthBrand size="hero" />
            </div>
            <div className="mx-auto my-4 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-2xl sm:text-3xl 2xl:text-4xl font-bold text-foreground mb-2 tracking-tight min-h-[1.25em] flex items-center justify-center">
              Setup unavailable
            </h1>
            <p className="text-sm text-muted-foreground font-normal transition-colors duration-300">
              OpsKnight could not initialize the setup service. Check database connectivity and the
              server logs using the reference below.
            </p>
            <p className="mt-4 font-mono text-xs text-muted-foreground">
              Reference:{' '}
              <code className="select-all font-semibold text-foreground">{requestId}</code>
            </p>
            <div className="mt-5 flex justify-center">
              <Link
                href="/setup"
                className="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-background px-4 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Retry setup
              </Link>
            </div>
          </div>
        </AuthCard>
      </AuthLayout>
    );
  }

  const detectedAppUrl =
    getAuthoritativeRequestOrigin(headerStore) ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXTAUTH_URL ||
    'http://localhost:3000';

  return (
    <AuthLayout>
      <AuthCard>
        {/* Brand Header matching Login Card */}
        <div className="text-center mb-7">
          <div className="flex items-center justify-center mb-3.5 lg:hidden">
            <AuthBrand size="hero" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-muted text-muted-foreground mb-2">
            System initialization
          </div>
          <h1 className="text-2xl sm:text-3xl 2xl:text-4xl font-bold text-foreground mb-2 tracking-tight min-h-[1.25em] flex items-center justify-center">
            Welcome to OpsKnight
          </h1>
          <p className="text-sm text-muted-foreground font-normal transition-colors duration-300">
            Create your administrator account to get started.
          </p>
        </div>

        <BootstrapSetupForm initialAppUrl={detectedAppUrl} requiresSecret />
      </AuthCard>
    </AuthLayout>
  );
}
