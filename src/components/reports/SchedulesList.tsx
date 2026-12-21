'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, Loader2, Mail, MessageSquare, Plus } from 'lucide-react';
import {
  deleteScheduleAction,
  leaveScheduleAction,
  setShareLinksEnabledAction,
} from '@/app/(app)/reports/dashboards/actions';
import { EmptyState } from '@/components/patterns';
import { Button } from '@/components/ui/shadcn/button';
import Select from '@/components/ui/Select';
import { Switch } from '@/components/ui/shadcn/switch';
import { notify } from '@/lib/toast';
import ScheduleDialog, { type ScheduleSummary } from './ScheduleDialog';
import { useConfirm } from './useConfirm';

type Row = ScheduleSummary & { dashboardId: string; dashboardName: string; description: string };

export default function SchedulesList({
  schedules,
  views,
  isAdmin,
  linksEnabled,
  canSchedule = false,
  dashboards = [],
  people = [],
  timeZone = 'UTC',
}: {
  schedules: Row[];
  views: Array<{ id: string; name: string; query: string }>;
  isAdmin: boolean;
  linksEnabled: boolean;
  canSchedule?: boolean;
  dashboards?: Array<{ id: string; name: string }>;
  people?: Array<{ id: string; name: string }>;
  timeZone?: string;
}) {
  const formatTimestamp = (iso: string) =>
    new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(new Date(iso));
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, confirmDialog] = useConfirm();
  const [selectedDashboardId, setSelectedDashboardId] = useState(dashboards[0]?.id ?? '');
  const [dialogTarget, setDialogTarget] = useState<{
    dashboardId: string;
    dashboardName: string;
    mode: string | 'new';
  } | null>(null);

  const activeDashboard =
    dashboards.find(dashboard => dashboard.id === selectedDashboardId) ?? dashboards[0] ?? null;

  const act = (work: () => Promise<{ ok: boolean; error?: string }>, message: string) =>
    start(async () => {
      const result = await work();
      if (!result.ok) {
        notify.error(result.error ?? 'Something went wrong.');
        return;
      }
      notify.success(message);
      router.refresh();
    });

  return (
    <div className="space-y-6">
      {confirmDialog}
      {dialogTarget && (
        <ScheduleDialog
          key={`${dialogTarget.dashboardId}-${dialogTarget.mode}`}
          open
          onOpenChange={open => {
            if (!open) setDialogTarget(null);
          }}
          dashboardId={dialogTarget.dashboardId}
          dashboardName={dialogTarget.dashboardName}
          filters=""
          schedules={schedules.filter(
            schedule => schedule.dashboardId === dialogTarget.dashboardId
          )}
          people={people}
          initialEditingId={dialogTarget.mode}
        />
      )}
      <section aria-labelledby="schedules-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="schedules-heading" className="font-display text-lg font-semibold">
              Dashboard deliveries
            </h2>
            <p className="text-sm text-muted-foreground">
              Schedules you set up and ones that send to you.
            </p>
          </div>
          {canSchedule && activeDashboard && (
            <div className="flex flex-wrap items-center gap-2">
              {dashboards.length > 1 && (
                <Select
                  size="sm"
                  aria-label="Dashboard to schedule"
                  className="h-9 min-w-[200px]"
                  value={activeDashboard.id}
                  options={dashboards.map(dashboard => ({
                    value: dashboard.id,
                    label: dashboard.name,
                  }))}
                  onChange={event => setSelectedDashboardId(event.target.value)}
                />
              )}
              <Button
                type="button"
                size="sm"
                className="h-9 gap-1.5"
                onClick={() =>
                  setDialogTarget({
                    dashboardId: activeDashboard.id,
                    dashboardName: activeDashboard.name,
                    mode: 'new',
                  })
                }
              >
                <Plus className="h-4 w-4" aria-hidden />
                New schedule
              </Button>
            </div>
          )}
        </div>
        {/* Open when there is nothing yet: that is when people look for how to start. */}
        <details
          open={schedules.length === 0 && (!canSchedule || !activeDashboard)}
          className="group rounded-lg border bg-card px-4 py-3 text-sm"
        >
          <summary className="cursor-pointer select-none font-medium">
            How to schedule a dashboard
          </summary>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-muted-foreground">
            <li>
              Open a dashboard you saved under{' '}
              <Link href="/reports/dashboards" className="font-medium text-foreground underline">
                Dashboards
              </Link>
              . A ready-made dashboard is copied first: open it and choose{' '}
              <span className="font-medium text-foreground">⋯ → Copy and schedule</span>.
            </li>
            <li>
              Open the <span className="font-medium text-foreground">⋯</span> menu and choose{' '}
              <span className="font-medium text-foreground">Schedule delivery</span>, then{' '}
              <span className="font-medium text-foreground">New schedule</span>.
            </li>
            <li>
              Pick how often and when, the period it covers, the people to email (each sees only
              their own numbers) and, if you like, a Slack or Teams channel or an AI summary.
            </li>
            <li>
              Select <span className="font-medium text-foreground">Save schedule</span>. It appears
              here with its next send time.
            </li>
          </ol>
          <p className="mt-3 text-xs text-muted-foreground">
            Scheduling needs permission to manage reports. People can leave a schedule that sends to
            them from this page.
          </p>
        </details>
        {schedules.length === 0 ? (
          <EmptyState
            variant="dashed"
            size="sm"
            icon={<CalendarClock className="h-5 w-5" aria-hidden />}
            title="No scheduled dashboards"
            description="Schedule a saved dashboard delivery to email a summary or post it to Slack or Teams."
            action={
              canSchedule && activeDashboard ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      setDialogTarget({
                        dashboardId: activeDashboard.id,
                        dashboardName: activeDashboard.name,
                        mode: 'new',
                      })
                    }
                  >
                    <Plus className="h-4 w-4" aria-hidden />
                    Schedule {activeDashboard.name}
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link href="/reports/dashboards">Browse dashboards</Link>
                  </Button>
                </div>
              ) : (
                <Button asChild variant="outline" size="sm">
                  <Link href="/reports/dashboards">Browse dashboards</Link>
                </Button>
              )
            }
          />
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {schedules.map(schedule => (
              <li
                key={schedule.id}
                className="flex flex-wrap items-start justify-between gap-3 p-4"
              >
                <div className="min-w-0 space-y-1">
                  <Link
                    href={`/reports/dashboards/${schedule.dashboardId}`}
                    className="text-sm font-semibold hover:underline"
                  >
                    {schedule.dashboardName}
                  </Link>
                  <p className="text-sm">{schedule.description}</p>
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {schedule.recipients.length > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <Mail className="h-3 w-3" aria-hidden />
                        {schedule.recipients.map(person => person.name).join(', ')}
                      </span>
                    )}
                    {schedule.chatChannel && (
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="h-3 w-3" aria-hidden />
                        {schedule.chatChannel === 'SLACK' ? 'Slack channel' : 'Teams channel'}
                      </span>
                    )}
                    <span>
                      {schedule.enabled ? (
                        `Next ${formatTimestamp(schedule.nextRunAt)}`
                      ) : (
                        <span className="inline-flex items-center rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0 text-2xs font-medium text-amber-700 dark:text-amber-300">
                          Paused
                        </span>
                      )}
                    </span>
                    {schedule.lastRunAt && (
                      <span>
                        Last {formatTimestamp(schedule.lastRunAt)} ·{' '}
                        {schedule.lastStatus === 'FAILED'
                          ? 'failed'
                          : schedule.lastStatus === 'SKIPPED'
                            ? 'nothing sent'
                            : 'sent'}
                      </span>
                    )}
                  </p>
                  {schedule.lastError && (
                    <p className="text-xs text-destructive">{schedule.lastError}</p>
                  )}
                </div>
                {schedule.mine ? (
                  <div className="flex shrink-0 items-center gap-1">
                    {canSchedule && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() =>
                          setDialogTarget({
                            dashboardId: schedule.dashboardId,
                            dashboardName: schedule.dashboardName,
                            mode: schedule.id,
                          })
                        }
                      >
                        Edit
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => {
                        void confirm({
                          title: 'Delete this schedule?',
                          message: 'Nobody on it will get this report any more.',
                          confirmText: 'Delete schedule',
                        }).then(sure => {
                          if (sure)
                            act(() => deleteScheduleAction(schedule.id), 'Schedule deleted');
                        });
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() =>
                      act(
                        () => leaveScheduleAction(schedule.id),
                        'You will no longer get this report'
                      )
                    }
                  >
                    Stop sending to me
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="views-heading" className="space-y-3">
        <div>
          <h2 id="views-heading" className="font-display text-lg font-semibold">
            Weekly overview emails
          </h2>
          <p className="text-sm text-muted-foreground">
            Saved Overview views you get by email every Monday. Change them from the Overview’s
            Views menu; the default weekly summary is in your profile settings.
          </p>
        </div>
        {views.length === 0 ? (
          <p className="text-sm text-muted-foreground">None of your saved views are emailed.</p>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {views.map(view => (
              <li key={view.id} className="flex items-center justify-between gap-3 p-4 text-sm">
                <span className="font-medium">{view.name}</span>
                <Link
                  href={view.query ? `/reports?${view.query}` : '/reports'}
                  className="text-xs underline underline-offset-2"
                >
                  Open
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {isAdmin && (
        <section
          aria-labelledby="links-heading"
          className="space-y-3 rounded-lg border bg-card p-4"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="links-heading" className="text-sm font-semibold">
                Public dashboard links
              </h2>
              <p className="text-sm text-muted-foreground">
                Let dashboard owners create read-only links for wallboards and people without a
                login. Links never show names of people, incident titles or admin-only numbers, and
                they expire within 90 days. Turning this off revokes every existing link.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              <Switch
                aria-label="Allow public dashboard links"
                checked={linksEnabled}
                disabled={pending}
                onCheckedChange={checked =>
                  act(
                    () => setShareLinksEnabledAction(checked),
                    checked ? 'Public links allowed' : 'Public links turned off'
                  )
                }
              />
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
