'use client';

import { useEffect } from 'react';
import { logger } from '@/lib/logger';
import { toUserFacingError, isChunkLoadError } from '@/lib/user-facing-error';
import { purgeCachesAndReload } from '@/components/ChunkLoadErrorHandler';
import ErrorState from '@/components/patterns/ErrorState';
import { Lock, RefreshCw, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import Link from 'next/link';

export default function AppRootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    logger.error('[App Root] Render error', {
      message: error.message,
      stack: error.stack,
      name: error.name,
      digest: error.digest,
    });
  }, [error]);

  const userFacing = toUserFacingError(error);
  const isChunk = isChunkLoadError(error);

  if (!isChunk && userFacing.category === 'authorization') {
    return (
      <div className="flex w-full justify-center px-4 py-12">
        <div
          role="alert"
          className="w-full max-w-lg space-y-4 rounded-xl border border-amber-200 bg-amber-50/60 p-6 text-center dark:border-amber-900/50 dark:bg-amber-950/20"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/40">
            <Lock className="h-6 w-6 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-foreground">{userFacing.title}</h2>
            {userFacing.description && (
              <p className="mt-1 text-sm text-muted-foreground">{userFacing.description}</p>
            )}
          </div>
          <div className="flex items-center justify-center gap-3">
            <Button asChild size="sm">
              <Link href="/settings/access">See your access and request more</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (isChunk) {
    return (
      <div className="flex w-full justify-center px-4 py-12">
        <div
          role="alert"
          className="w-full max-w-lg space-y-4 rounded-xl border border-destructive/25 bg-destructive/5 p-6 text-center"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10">
            <RefreshCw className="h-6 w-6 text-destructive" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-foreground">Application Update Available</h2>
            <p className="mt-1 text-sm text-muted-foreground">{userFacing.description}</p>
          </div>
          <div className="flex items-center justify-center gap-3">
            <Button type="button" size="sm" onClick={() => purgeCachesAndReload()}>
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Reload page
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={reset}>
              <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Try again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ErrorState
      title="Dashboard couldn't load"
      message={userFacing.title}
      errorCode={error.digest}
      onRetry={reset}
      backHref="/incidents"
      backLabel="View incidents"
    />
  );
}
