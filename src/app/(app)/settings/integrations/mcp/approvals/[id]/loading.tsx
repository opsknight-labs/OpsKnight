import { DetailPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return <DetailPageSkeleton label="Loading MCP runbook approval" stats={2} tabs={2} />;
}
