'use client';

import { useEffect } from 'react';
import ErrorState from '@/components/patterns/ErrorState';
import { appRoutes } from '@/lib/app-routes';
import { logger } from '@/lib/logger';

export default function MobileError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    logger.error('Mobile error boundary triggered', { error });
  }, [error]);

  return (
    <ErrorState
      title="Something went wrong"
      message="We encountered an error while loading this page."
      errorCode={error.digest}
      onRetry={reset}
      retryText="Try again"
      backHref={appRoutes.home('mobile')}
      backLabel="Go home"
      className="min-h-[60vh]"
    />
  );
}
