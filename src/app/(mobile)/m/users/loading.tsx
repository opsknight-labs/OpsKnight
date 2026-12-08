import { MobileListSkeleton } from '@/components/mobile/MobileSkeleton';

export default function Loading() {
  return <MobileListSkeleton label="Loading users" rows={6} />;
}
