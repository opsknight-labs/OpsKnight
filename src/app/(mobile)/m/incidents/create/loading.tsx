import { MobileFormSkeleton } from '@/components/mobile/MobileSkeleton';

export default function Loading() {
  return <MobileFormSkeleton label="Loading incident form" fields={4} />;
}
