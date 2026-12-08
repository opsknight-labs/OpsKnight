import { SettingsPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return <SettingsPageSkeleton label="Loading webhook configuration" variant="form" sections={2} />;
}
