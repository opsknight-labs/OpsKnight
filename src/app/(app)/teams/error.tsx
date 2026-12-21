'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function TeamsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorView title="Teams couldn't load" logScope="Teams" error={error} reset={reset} />
  );
}
