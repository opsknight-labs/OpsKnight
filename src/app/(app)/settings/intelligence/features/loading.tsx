import { SettingsPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return (
    <SettingsPageSkeleton label="Loading Intelligence features" variant="cards" sections={3} />
  );
}
