import { SettingsPageSkeleton } from '@/components/patterns';

export default function Loading() {
  return (
    <SettingsPageSkeleton
      label="Loading keyboard shortcuts"
      variant="table"
      sections={2}
      rows={6}
    />
  );
}
