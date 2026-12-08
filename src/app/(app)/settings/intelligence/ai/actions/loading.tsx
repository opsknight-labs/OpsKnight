import { ListPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return <ListPageSkeleton label="Loading AI actions" stats={3} chips={2} rows={6} columns={4} />;
}
