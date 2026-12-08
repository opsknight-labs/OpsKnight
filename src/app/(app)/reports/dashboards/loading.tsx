import { DashboardPageSkeleton } from '@/components/patterns';

export default function DashboardsHubLoading() {
  return <DashboardPageSkeleton label="Loading dashboards" stats={0} actions panels={6} />;
}
