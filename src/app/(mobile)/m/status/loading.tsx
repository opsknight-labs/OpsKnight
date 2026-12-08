import { MobileListSkeleton } from '@/components/mobile/MobileSkeleton';

export default function Loading() {
  return <MobileListSkeleton label="Loading system status" rows={5} withFilterBar={false} />;
}
