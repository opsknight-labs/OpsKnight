import { MobileListSkeleton } from '@/components/mobile/MobileSkeleton';

export default function Loading() {
  return <MobileListSkeleton label="Loading escalation policies" rows={5} />;
}
