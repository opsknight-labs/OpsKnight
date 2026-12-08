import { SettingsPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return (
    <SettingsPageSkeleton label="Loading business service setup" variant="cards" sections={2} />
  );
}
