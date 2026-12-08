import { DashboardPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return <DashboardPageSkeleton label="Loading status dashboard" stats={3} panels={3} />;
}
