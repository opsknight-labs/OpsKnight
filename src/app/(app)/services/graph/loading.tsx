import { GraphSkeleton } from '@/components/patterns';

export default function ServiceGraphLoading() {
  return (
    <div className="page-bleed">
      <GraphSkeleton label="Loading service graph" />
    </div>
  );
}
