'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, Loader2, Pencil, Trash2, X } from 'lucide-react';
import { deleteScheduleAction, saveScheduleAction } from '@/app/(app)/reports/dashboards/actions';
import { Button } from '@/components/ui/shadcn/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Switch } from '@/components/ui/shadcn/switch';
import Select from '@/components/ui/Select';
import { notify } from '@/lib/toast';
import { useConfirm } from './useConfirm';

export type ScheduleSummary = {
  id: string;
  cadence: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  hour: number;
  weekday: number;
  dayOfMonth: number;
  timeZone: string;
  filters: string;
  recipients: Array<{ id: string; name: string }>;
  chatChannel: 'SLACK' | 'MICROSOFT_TEAMS' | null;
  enabled: boolean;
  aiSummary: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  mine: boolean;
};

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const PERIODS = [
  { value: '', label: 'Same as the dashboard' },
  { value: 'range=24h', label: 'Last 24 hours' },
  { value: 'range=7d', label: 'Last 7 days' },
  { value: 'range=30d', label: 'Last 30 days' },
  { value: 'range=90d', label: 'Last 90 days' },
];

type Form = {
  cadence: ScheduleSummary['cadence'];
  hour: number;
  weekday: number;
  dayOfMonth: number;
  timeZone: string;
  filters: string;
  recipientUserIds: string[];
  chatChannel: '' | 'SLACK' | 'MICROSOFT_TEAMS';
  chatUrl: string;
  enabled: boolean;
  aiSummary: boolean;
};

function describe(
  schedule: Pick<ScheduleSummary, 'cadence' | 'hour' | 'weekday' | 'dayOfMonth' | 'timeZone'>
) {
  const time = `${String(schedule.hour).padStart(2, '0')}:00`;
  const when =
    schedule.cadence === 'DAILY'
      ? `Every day at ${time}`
      : schedule.cadence === 'WEEKLY'
        ? `Every ${WEEKDAYS[schedule.weekday - 1]} at ${time}`
        : `Day ${schedule.dayOfMonth} of each month at ${time}`;
  return `${when} (${schedule.timeZone})`;
}

export default function ScheduleDialog({
  open,
  onOpenChange,
  dashboardId,
  dashboardName,
  schedules,
  people,
  initialEditingId = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dashboardId: string;
  dashboardName: string;
  filters: string;
  schedules: ScheduleSummary[];
  people: Array<{ id: string; name: string }>;
  initialEditingId?: string | 'new' | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, confirmDialog] = useConfirm();
  const [query, setQuery] = useState('');
  const browserZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);
  const blank: Form = {
    cadence: 'WEEKLY',
    hour: 9,
    weekday: 1,
    dayOfMonth: 1,
    timeZone: browserZone,
    filters: '',
    recipientUserIds: [],
    chatChannel: '',
    chatUrl: '',
    enabled: true,
    aiSummary: false,
  };
  const scheduleForForm = (schedule: ScheduleSummary | null | undefined): Form =>
    schedule
      ? {
          cadence: schedule.cadence,
          hour: schedule.hour,
          weekday: schedule.weekday,
          dayOfMonth: schedule.dayOfMonth,
          timeZone: schedule.timeZone,
          filters: schedule.filters,
          recipientUserIds: schedule.recipients.map(person => person.id),
          chatChannel: schedule.chatChannel ?? '',
          chatUrl: '',
          enabled: schedule.enabled,
          aiSummary: schedule.aiSummary,
        }
      : blank;
  const initialSchedule =
    initialEditingId && initialEditingId !== 'new'
      ? schedules.find(schedule => schedule.id === initialEditingId)
      : null;
  const [editingId, setEditingId] = useState<string | 'new' | null>(initialEditingId);
  const [form, setForm] = useState<Form>(() => scheduleForForm(initialSchedule));
  const [prevOpen, setPrevOpen] = useState(open);
  const [prevInitialEditingId, setPrevInitialEditingId] = useState(initialEditingId);
  if (open !== prevOpen || initialEditingId !== prevInitialEditingId) {
    setPrevOpen(open);
    setPrevInitialEditingId(initialEditingId);
    if (open || prevOpen) {
      setEditingId(initialEditingId);
      setForm(scheduleForForm(initialSchedule));
      setQuery('');
    }
  }
  const mine = schedules.filter(schedule => schedule.mine);

  const edit = (schedule: ScheduleSummary | null) => {
    setEditingId(schedule?.id ?? 'new');
    setForm(scheduleForForm(schedule));
  };

  const save = () =>
    start(async () => {
      const existing = schedules.find(schedule => schedule.id === editingId);
      const result = await saveScheduleAction(dashboardId, editingId === 'new' ? null : editingId, {
        cadence: form.cadence,
        hour: form.hour,
        weekday: form.weekday,
        dayOfMonth: form.dayOfMonth,
        timeZone: form.timeZone,
        filters: form.filters,
        recipientUserIds: form.recipientUserIds,
        chat: form.chatChannel
          ? {
              channel: form.chatChannel,
              // Blank on edit keeps the stored webhook when the channel type is unchanged.
              url: form.chatUrl || (existing?.chatChannel === form.chatChannel ? undefined : ''),
            }
          : null,
        enabled: form.enabled,
        aiSummary: form.aiSummary,
      });
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      notify.success('Schedule saved');
      setEditingId(null);
      router.refresh();
    });

  // Ask first: a dialog opened inside a transition would not render until the transition ends.
  const remove = async (id: string) => {
    const sure = await confirm({
      title: 'Delete this schedule?',
      message: 'Nobody on it will get this report any more.',
      confirmText: 'Delete schedule',
    });
    if (!sure) return;
    start(async () => {
      const result = await deleteScheduleAction(id);
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      notify.success('Schedule deleted');
      router.refresh();
    });
  };

  const matches = people
    .filter(person => !form.recipientUserIds.includes(person.id))
    .filter(person => person.name.toLowerCase().includes(query.trim().toLowerCase()))
    .slice(0, 6);
  const nameOf = new Map(people.map(person => [person.id, person.name]));

  return (
    <>
      {confirmDialog}
      <Dialog
        open={open}
        onOpenChange={nextOpen => {
          if (!nextOpen && pending) return;
          onOpenChange(nextOpen);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Schedule “{dashboardName}”</DialogTitle>
            <DialogDescription>
              Send a summary by email, Slack or Teams. Each person gets the numbers they are allowed
              to see; a channel gets the numbers as you see them.
            </DialogDescription>
          </DialogHeader>

          {editingId === null ? (
            <>
              {mine.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                  <CalendarClock className="mx-auto mb-2 h-5 w-5" aria-hidden />
                  No schedules yet.
                </div>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {mine.map(schedule => (
                    <li
                      key={schedule.id}
                      className="flex items-start justify-between gap-3 p-3 text-sm"
                    >
                      <span className="min-w-0">
                        <span className="block font-medium">{describe(schedule)}</span>
                        <span className="block text-xs text-muted-foreground">
                          {[
                            schedule.recipients.length
                              ? `${schedule.recipients.length} ${schedule.recipients.length === 1 ? 'person' : 'people'}`
                              : null,
                            schedule.chatChannel === 'SLACK'
                              ? 'Slack channel'
                              : schedule.chatChannel === 'MICROSOFT_TEAMS'
                                ? 'Teams channel'
                                : null,
                            schedule.enabled
                              ? `next ${new Date(schedule.nextRunAt).toLocaleString('en-US')}`
                              : 'paused',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                        {schedule.lastStatus === 'FAILED' && schedule.lastError && (
                          <span className="mt-1 block text-xs text-destructive">
                            Last run failed: {schedule.lastError}
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0">
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label="Edit schedule"
                          disabled={pending}
                          onClick={() => edit(schedule)}
                        >
                          <Pencil className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label="Delete schedule"
                          disabled={pending}
                          onClick={() => void remove(schedule.id)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <DialogFooter>
                <Button disabled={pending} onClick={() => edit(null)}>
                  <CalendarClock className="h-4 w-4" aria-hidden /> New schedule
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="schedule-cadence">Repeat</Label>
                    <Select
                      id="schedule-cadence"
                      size="sm"
                      fullWidth
                      className="h-9"
                      value={form.cadence}
                      onChange={event =>
                        setForm({ ...form, cadence: event.target.value as Form['cadence'] })
                      }
                      options={[
                        { value: 'DAILY', label: 'Daily' },
                        { value: 'WEEKLY', label: 'Weekly' },
                        { value: 'MONTHLY', label: 'Monthly' },
                      ]}
                    />
                  </div>
                  {form.cadence === 'WEEKLY' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="schedule-weekday">On</Label>
                      <Select
                        id="schedule-weekday"
                        size="sm"
                        fullWidth
                        className="h-9"
                        value={String(form.weekday)}
                        onChange={event =>
                          setForm({ ...form, weekday: Number(event.target.value) })
                        }
                        options={WEEKDAYS.map((day, index) => ({
                          value: String(index + 1),
                          label: day,
                        }))}
                      />
                    </div>
                  )}
                  {form.cadence === 'MONTHLY' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="schedule-day">Day</Label>
                      <Select
                        id="schedule-day"
                        size="sm"
                        fullWidth
                        className="h-9"
                        value={String(form.dayOfMonth)}
                        onChange={event =>
                          setForm({ ...form, dayOfMonth: Number(event.target.value) })
                        }
                        options={Array.from({ length: 28 }, (_, index) => ({
                          value: String(index + 1),
                          label: String(index + 1),
                        }))}
                      />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="schedule-hour">At</Label>
                    <Select
                      id="schedule-hour"
                      size="sm"
                      fullWidth
                      className="h-9"
                      value={String(form.hour)}
                      onChange={event => setForm({ ...form, hour: Number(event.target.value) })}
                      options={Array.from({ length: 24 }, (_, hour) => ({
                        value: String(hour),
                        label: `${String(hour).padStart(2, '0')}:00`,
                      }))}
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="schedule-zone">Timezone</Label>
                    <Input
                      id="schedule-zone"
                      value={form.timeZone}
                      onChange={event => setForm({ ...form, timeZone: event.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="schedule-period">Period covered</Label>
                    <Select
                      id="schedule-period"
                      size="sm"
                      fullWidth
                      className="h-9"
                      value={form.filters}
                      onChange={event => setForm({ ...form, filters: event.target.value })}
                      options={PERIODS}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="schedule-people">Email to</Label>
                  {form.recipientUserIds.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5">
                      {form.recipientUserIds.map(id => (
                        <li
                          key={id}
                          className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs"
                        >
                          {nameOf.get(id) ?? 'Someone'}
                          <button
                            type="button"
                            aria-label={`Remove ${nameOf.get(id) ?? 'person'}`}
                            onClick={() =>
                              setForm({
                                ...form,
                                recipientUserIds: form.recipientUserIds.filter(item => item !== id),
                              })
                            }
                            className="rounded-full hover:text-foreground"
                          >
                            <X className="h-3 w-3" aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Input
                    id="schedule-people"
                    value={query}
                    placeholder="Search people in the workspace"
                    onChange={event => setQuery(event.target.value)}
                  />
                  {query.trim() && (
                    <ul className="rounded-md border text-sm">
                      {matches.length === 0 ? (
                        <li className="px-3 py-2 text-muted-foreground">Nobody matches.</li>
                      ) : (
                        matches.map(person => (
                          <li key={person.id}>
                            <button
                              type="button"
                              className="w-full px-3 py-2 text-left hover:bg-muted"
                              onClick={() => {
                                setForm({
                                  ...form,
                                  recipientUserIds: [...form.recipientUserIds, person.id],
                                });
                                setQuery('');
                              }}
                            >
                              {person.name}
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                  )}
                  <p className="text-xs text-muted-foreground">
                    People who cannot open this dashboard are skipped. Share it with them first.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="schedule-chat">Post to a channel</Label>
                  <Select
                    id="schedule-chat"
                    size="sm"
                    fullWidth
                    className="h-9"
                    value={form.chatChannel}
                    onChange={event =>
                      setForm({ ...form, chatChannel: event.target.value as Form['chatChannel'] })
                    }
                    options={[
                      { value: '', label: 'No channel' },
                      { value: 'SLACK', label: 'Slack (incoming webhook)' },
                      {
                        value: 'MICROSOFT_TEAMS',
                        label: 'Microsoft Teams (incoming webhook or Workflows)',
                      },
                    ]}
                  />
                  {form.chatChannel && (
                    <Input
                      aria-label="Webhook URL"
                      type="url"
                      value={form.chatUrl}
                      onChange={event => setForm({ ...form, chatUrl: event.target.value })}
                      placeholder={
                        schedules.find(schedule => schedule.id === editingId)?.chatChannel ===
                        form.chatChannel
                          ? 'Leave blank to keep the current webhook'
                          : form.chatChannel === 'SLACK'
                            ? 'https://hooks.slack.com/services/…'
                            : 'https://….webhook.office.com/…'
                      }
                    />
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                  <Label htmlFor="schedule-ai-summary" className="font-normal">
                    Include an AI summary
                    <span className="block text-xs text-muted-foreground">
                      A short paragraph above the numbers, written from each person’s own numbers.
                      Sent only while AI helpers are on; it uses the AI budget.
                    </span>
                  </Label>
                  <Switch
                    id="schedule-ai-summary"
                    checked={form.aiSummary}
                    onCheckedChange={checked => setForm({ ...form, aiSummary: checked })}
                  />
                </div>

                <div className="flex items-center justify-between rounded-md border px-3 py-2">
                  <Label htmlFor="schedule-enabled" className="font-normal">
                    Active
                  </Label>
                  <Switch
                    id="schedule-enabled"
                    checked={form.enabled}
                    onCheckedChange={checked => setForm({ ...form, enabled: checked })}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" disabled={pending} onClick={() => setEditingId(null)}>
                  Back
                </Button>
                <Button onClick={save} disabled={pending}>
                  {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  Save schedule
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
