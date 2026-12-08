import { ListPageSkeleton } from '@/components/patterns';

export default function IncidentsLoading() {
  return <ListPageSkeleton label="Loading incidents" stats={5} chips={5} rows={8} columns={6} />;
}
