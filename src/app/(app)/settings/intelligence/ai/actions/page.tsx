import { History } from 'lucide-react';
import { requirePageAccess } from '@/lib/access/server';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { listSquireActionHistory } from '@/lib/intelligence/squire/actions/history';
import type { RouteSearchParams } from '@/lib/intelligence/settings/routes';
import { SettingsPageHeader } from '@/components/settings/layout/SettingsPageHeader';
import IntelligenceSubNav from '@/components/settings/layout/IntelligenceSubNav';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { SettingsSelect } from '@/components/settings/form-kit';
import EmptyState from '@/components/patterns/EmptyState';
import { Button } from '@/components/ui';
import SquireActionHistory from '@/components/squire/SquireActionHistory';
import { loadMoreSquireActions } from './history-actions';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Every action someone confirmed from a Squire card, with its outcome. Read-only. */
export default async function SquireActionHistoryPage({
  searchParams,
}: {
  searchParams?: Promise<RouteSearchParams>;
}) {
  await requirePageAccess('/settings/intelligence/ai/actions');
  const params = await searchParams;
  const status = one(params?.status);
  const incident = one(params?.incident);
  const page = await listSquireActionHistory(await getCurrentAuthorizationActor(), {
    scope: one(params?.scope),
    status,
    incident,
  });

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        eyebrow="AIOps Intelligence"
        title="Squire action history"
        description="What was confirmed from a Squire card, by whom, and how it turned out."
        icon={History}
        trail={[
          { label: 'Assistant', href: '/settings/intelligence/ai' },
          { label: 'Action history' },
        ]}
      />
      <IntelligenceSubNav />
      {page ? (
        <SettingsSection
          title={page.scope === 'everyone' ? 'Everyone’s actions' : 'Your actions'}
          description="Newest first. Actions on incidents you can no longer open are not listed."
          contentClassName="p-0"
          action={
            <form method="get" className="flex flex-wrap items-end gap-2">
              {incident && <input type="hidden" name="incident" value={incident} />}
              {page.canSeeEveryone && (
                <div className="flex flex-col gap-1 text-xs text-muted-foreground sm:w-[130px]">
                  <label htmlFor="actions-scope-filter">Show</label>
                  <SettingsSelect
                    id="actions-scope-filter"
                    name="scope"
                    defaultValue={page.scope}
                    submitOnChange
                    options={[
                      { value: 'mine', label: 'Mine' },
                      { value: 'everyone', label: 'Everyone' },
                    ]}
                  />
                </div>
              )}
              <div className="flex flex-col gap-1 text-xs text-muted-foreground sm:w-[140px]">
                <label htmlFor="actions-status-filter">Status</label>
                <SettingsSelect
                  id="actions-status-filter"
                  name="status"
                  defaultValue={status ?? ''}
                  submitOnChange
                  options={[
                    { value: '', label: 'Any' },
                    { value: 'SUCCEEDED', label: 'Succeeded' },
                    { value: 'FAILED', label: 'Failed' },
                    { value: 'UNKNOWN', label: 'Unknown' },
                  ]}
                />
              </div>
              <Button type="submit" variant="secondary" size="sm" className="sr-only">
                Apply
              </Button>
            </form>
          }
        >
          <SquireActionHistory
            key={`${page.scope}:${status ?? ''}:${incident ?? ''}`}
            initial={page}
            status={status}
            incident={incident}
            loadMore={loadMoreSquireActions}
          />
        </SettingsSection>
      ) : (
        <EmptyState
          title="Action history unavailable"
          description="Your role cannot use Squire suggestions, so there is no action history to show."
        />
      )}
    </div>
  );
}
