import { DashboardPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return <DashboardPageSkeleton label="Loading printable dashboard" stats={3} panels={4} />;
}
