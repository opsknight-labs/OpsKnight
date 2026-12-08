import { MobileListSkeleton } from '@/components/mobile/MobileSkeleton';

export default function Loading() {
  return (
    <MobileListSkeleton label="Loading intelligence overview" rows={4} withFilterBar={false} />
  );
}
