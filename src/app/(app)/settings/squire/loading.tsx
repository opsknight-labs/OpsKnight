import { SettingsPageSkeleton } from '@/components/patterns';

export default function SquireSettingsLoading() {
  return (
    <SettingsPageSkeleton
      label="Loading Squire configuration"
      variant="form"
      statsCount={0}
      sections={3}
    />
  );
}
