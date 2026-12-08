import { DashboardPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return <DashboardPageSkeleton label="Loading response metrics" stats={4} panels={3} />;
}
