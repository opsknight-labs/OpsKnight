'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function ActionItemsError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteErrorView title="Action items couldn't load" logScope="ActionItems" {...props} />;
}
