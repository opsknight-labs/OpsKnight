'use client';

import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import MobileButton from '@/components/mobile/MobileButton';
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
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full border border-destructive/20 bg-destructive/10 text-destructive">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </div>
      <h2 className="text-xl font-bold text-(--text-primary)">Something went wrong</h2>
      <p className="max-w-[280px] text-sm text-(--text-muted)">
        We encountered an error while loading this page.
      </p>
      <MobileButton onClick={reset} variant="primary">
        Try Again
      </MobileButton>
    </div>
  );
}
