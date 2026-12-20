'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function ServicesError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView
      title="Services couldn't load"
      logScope="Services"
      error={error}
      reset={reset}
    />
  );
}
