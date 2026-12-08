import { ListPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return <ListPageSkeleton label="Loading AI feedback" stats={3} chips={3} rows={6} columns={4} />;
}
