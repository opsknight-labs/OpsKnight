import { DashboardPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return <DashboardPageSkeleton label="Loading executive report" stats={4} panels={3} />;
}
