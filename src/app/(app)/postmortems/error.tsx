'use client';

import RouteErrorView from '@/components/patterns/RouteErrorView';

export default function PostmortemsError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteErrorView title="Postmortems couldn't load" logScope="Postmortems" {...props} />;
}
