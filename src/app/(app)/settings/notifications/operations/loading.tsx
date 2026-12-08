import { SettingsPageSkeleton } from '@/components/patterns';

export default function NotificationOperationsLoading() {
  return (
    <SettingsPageSkeleton
      label="Loading notification operations"
      variant="table"
      statsCount={0}
      rows={5}
    />
  );
}
