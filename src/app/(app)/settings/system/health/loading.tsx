import { SettingsPageSkeleton } from '@/components/patterns';

export default function SystemHealthLoading() {
  return (
    <SettingsPageSkeleton label="Loading system health" variant="cards" statsCount={0} rows={4} />
  );
}
