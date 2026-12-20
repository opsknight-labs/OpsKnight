'use client';

import { useId, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/shadcn/sheet';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { Label } from '@/components/ui/shadcn/label';
import { Textarea } from '@/components/ui/shadcn/textarea';
import ResponderCombobox, { type ResponderOption } from '@/components/ResponderCombobox';
import OverrideCoverSuggestions from '@/components/OverrideCoverSuggestions';
import { formatDateForInput, formatDateTime, parseDateTimeInTimeZone } from '@/lib/timezone';
import { cn } from '@/lib/utils';
import { ArrowLeftRight, Loader2, UserRound, Users } from 'lucide-react';
import type { ScheduleActionState } from '@/lib/schedule-action-errors';

export type CoverRequestItem = {
  id: string;
  requesterId: string;
  targetUserId: string | null;
  start: Date | string;
  end: Date | string;
  note: string | null;
  requester: { name: string };
  targetUser: { name: string } | null;
};

type Props = {
  scheduleId: string;
  timeZone: string;
  viewerId: string;
  /** Viewer is an operator assigned to this schedule: may ask for cover and take open requests. */
  isScheduleResponder: boolean;
  /** Viewer's role may take on-call coverage; Accept is hidden otherwise. */
  canTakeCover: boolean;
  teammates: ResponderOption[];
  requests: CoverRequestItem[];
  requestCover: (formData: FormData) => Promise<ScheduleActionState>;
  respondToCoverRequest: (
    scheduleId: string,
    requestId: string,
    response: 'accept' | 'decline' | 'cancel'
  ) => Promise<ScheduleActionState>;
};

const NOTE_MAX = 500;

export default function CoverRequestsPanel({
  scheduleId,
  timeZone,
  viewerId,
  isScheduleResponder,
  canTakeCover,
  teammates,
  requests,
  requestCover,
  respondToCoverRequest,
}: Props) {
  const router = useRouter();
  const [pendingAction, setPendingAction] = useState<{
    id: string;
    kind: 'accept' | 'decline' | 'cancel';
  } | null>(null);
  const [, startTransition] = useTransition();

  if (!isScheduleResponder && requests.length === 0) return null;

  const respond = (requestId: string, response: 'accept' | 'decline' | 'cancel') => {
    setPendingAction({ id: requestId, kind: response });
    startTransition(async () => {
      try {
        const result = await respondToCoverRequest(scheduleId, requestId, response);
        if (result.error) {
          notify.error(result.error);
        } else {
          notify.success(
            response === 'accept'
              ? 'You are covering this shift. An override was added.'
              : response === 'decline'
                ? 'Cover request declined.'
                : 'Cover request cancelled.'
          );
        }
        router.refresh();
      } catch {
        notify.error('Failed to update the cover request.');
      } finally {
        setPendingAction(null);
      }
    });
  };

  return (
    <section id="cover-requests" className="space-y-3" aria-labelledby="cover-requests-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 id="cover-requests-title" className="text-sm font-semibold">
            Cover requests
          </h3>
          <Badge variant="outline" size="xs">
            {requests.length} open
          </Badge>
        </div>
        {isScheduleResponder && (
          <RequestCoverSheet
            scheduleId={scheduleId}
            timeZone={timeZone}
            viewerId={viewerId}
            teammates={teammates.filter(user => user.id !== viewerId)}
            requestCover={requestCover}
          />
        )}
      </div>

      {requests.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
          No open cover requests. Ask a teammate to take part of your shift, or ask everyone on this
          schedule.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {requests.map(request => {
            const isRequester = request.requesterId === viewerId;
            const isTarget = request.targetUserId === viewerId;
            const canAccept =
              canTakeCover &&
              (isTarget || (!request.targetUserId && !isRequester && isScheduleResponder));
            const busy = pendingAction?.id === request.id;
            return (
              <li
                key={request.id}
                className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium">
                    {request.requester.name}
                    <span className="text-muted-foreground"> needs cover · </span>
                    {request.targetUser ? (
                      <span className="inline-flex items-center gap-1">
                        <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
                        asked {isTarget ? 'you' : request.targetUser.name}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        open to everyone on this schedule
                      </span>
                    )}
                  </p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {formatDateTime(request.start, timeZone, { format: 'short' })} →{' '}
                    {formatDateTime(request.end, timeZone, {
                      format: 'short',
                      includeTimeZone: true,
                    })}
                  </p>
                  {request.note && (
                    <p className="break-words text-xs text-foreground/80">“{request.note}”</p>
                  )}
                </div>
                <div className="flex shrink-0 gap-2">
                  {canAccept && (
                    <Button size="sm" disabled={busy} onClick={() => respond(request.id, 'accept')}>
                      {busy && pendingAction?.kind === 'accept' && (
                        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" aria-hidden />
                      )}
                      Accept
                    </Button>
                  )}
                  {isTarget && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => respond(request.id, 'decline')}
                    >
                      {busy && pendingAction?.kind === 'decline' && (
                        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" aria-hidden />
                      )}
                      Decline
                    </Button>
                  )}
                  {isRequester && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => respond(request.id, 'cancel')}
                      aria-label={`Cancel cover request starting ${formatDateTime(request.start, timeZone, { format: 'short', includeTimeZone: true })}`}
                    >
                      {busy && pendingAction?.kind === 'cancel' && (
                        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" aria-hidden />
                      )}
                      Cancel request
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RequestCoverSheet({
  scheduleId,
  timeZone,
  viewerId,
  teammates,
  requestCover,
}: {
  scheduleId: string;
  timeZone: string;
  viewerId: string;
  teammates: ResponderOption[];
  requestCover: Props['requestCover'];
}) {
  const router = useRouter();
  const teammateTriggerId = useId();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [audience, setAudience] = useState<'person' | 'anyone'>('person');
  const [targetUserId, setTargetUserId] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [note, setNote] = useState('');
  // Refreshed whenever the start changes; the server re-checks against its own clock.
  const [checkedAt, setCheckedAt] = useState(0);
  const changeStart = (value: string) => {
    setCheckedAt(new Date().getTime());
    setStartTime(value);
  };

  const startInstant = useMemo(
    () => parseDateTimeInTimeZone(startTime, timeZone),
    [startTime, timeZone]
  );
  const endInstant = useMemo(() => parseDateTimeInTimeZone(endTime, timeZone), [endTime, timeZone]);
  const hasValidRange = Boolean(startInstant && endInstant && endInstant > startInstant);
  const startsInFuture = Boolean(startInstant && startInstant.getTime() > checkedAt);
  const canSubmit =
    hasValidRange && startsInFuture && (audience === 'anyone' || Boolean(targetUserId));

  const setDuration = (hours: number) => {
    const start = startInstant && startsInFuture ? new Date(startInstant) : new Date();
    if (!startInstant || !startsInFuture) {
      // Next quarter hour, so the request is in the future when it reaches the server.
      start.setMinutes(start.getMinutes() + 15 - (start.getMinutes() % 15), 0, 0);
      changeStart(formatDateForInput(start, timeZone));
    }
    setEndTime(formatDateForInput(new Date(start.getTime() + hours * 3_600_000), timeZone));
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      try {
        const result = await requestCover(formData);
        if (result.error) {
          notify.error(result.error);
          return;
        }
        notify.success(
          audience === 'anyone'
            ? 'Cover requested from everyone on this schedule.'
            : 'Cover requested.'
        );
        setOpen(false);
        setTargetUserId('');
        setStartTime('');
        setEndTime('');
        setNote('');
        router.refresh();
      } catch {
        notify.error('Failed to request cover.');
      }
    });
  };

  return (
    <Sheet
      open={open}
      onOpenChange={nextOpen => {
        if (!nextOpen && isPending) return;
        setOpen(nextOpen);
      }}
    >
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2">
          <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
          Request cover
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader className="border-b pb-4 text-left">
          <SheetTitle>Request cover</SheetTitle>
          <SheetDescription>
            Your teammate gets a notification to accept or decline. When someone accepts, an
            override puts them on call in your place. Times are in {timeZone}. The request expires
            if no one accepts before it starts.
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={submit} className="space-y-6 py-5">
          <input type="hidden" name="scheduleId" value={scheduleId} />
          <input
            type="hidden"
            name="targetUserId"
            value={audience === 'person' ? targetUserId : ''}
          />
          <input type="hidden" name="start" value={startTime} />
          <input type="hidden" name="end" value={endTime} />

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Who should cover?</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                {
                  value: 'person' as const,
                  title: 'A specific teammate',
                  description: 'Only they can accept or decline.',
                  icon: UserRound,
                },
                {
                  value: 'anyone' as const,
                  title: 'Anyone on this schedule',
                  description: 'The first responder to accept covers you.',
                  icon: Users,
                },
              ].map(option => (
                <button
                  key={option.value}
                  type="button"
                  disabled={isPending}
                  aria-pressed={audience === option.value}
                  onClick={() => setAudience(option.value)}
                  className={cn(
                    'rounded-xl border p-4 text-left transition focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
                    audience === option.value
                      ? 'border-primary bg-primary/5 ring-1 ring-primary'
                      : 'hover:border-primary/50'
                  )}
                >
                  <option.icon className="mb-2 h-5 w-5 text-primary" aria-hidden="true" />
                  <span className="block text-sm font-semibold">{option.title}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {option.description}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>

          {audience === 'person' && (
            <div className="space-y-2">
              <Label htmlFor={teammateTriggerId}>Teammate</Label>
              <ResponderCombobox
                id={teammateTriggerId}
                users={teammates}
                selectedUserId={targetUserId}
                onSelect={setTargetUserId}
                label="Select teammate"
                ariaLabel="Teammate to ask for cover"
                className="w-full justify-between"
                disabled={isPending}
              />
            </div>
          )}

          <div className="space-y-3">
            <span className="block text-sm font-medium leading-none">Quick duration</span>
            <div className="grid grid-cols-4 gap-2" role="group" aria-label="Quick duration">
              {[1, 4, 8, 24].map(hours => (
                <Button
                  key={hours}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isPending}
                  onClick={() => setDuration(hours)}
                >
                  {hours}h
                </Button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="cover-start">Starts</Label>
              <input
                id="cover-start"
                type="datetime-local"
                value={startTime}
                onChange={event => changeStart(event.target.value)}
                required
                disabled={isPending}
                aria-invalid={Boolean(startTime) && !startsInFuture}
                aria-describedby="cover-range-hint"
                className="h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cover-end">Ends</Label>
              <input
                id="cover-end"
                type="datetime-local"
                value={endTime}
                onChange={event => setEndTime(event.target.value)}
                required
                disabled={isPending}
                aria-invalid={Boolean(startTime && endTime) && !hasValidRange}
                aria-describedby="cover-range-hint"
                className="h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>
          <p id="cover-range-hint" className="text-xs text-muted-foreground" aria-live="polite">
            {startTime && !startsInFuture
              ? 'The start must be in the future. For cover that starts now, add an override.'
              : startTime && endTime && !hasValidRange
                ? 'The end must be after the start.'
                : startInstant && endInstant
                  ? `${formatDateTime(startInstant, timeZone, { format: 'short', includeTimeZone: true })} → ${formatDateTime(endInstant, timeZone, { format: 'short', includeTimeZone: true })}`
                  : 'Pick the period you need covered.'}
          </p>

          {audience === 'person' && (
            <OverrideCoverSuggestions
              scheduleId={scheduleId}
              start={startInstant}
              end={endInstant}
              replacesUserId={viewerId}
              selectedUserId={targetUserId}
              onPick={setTargetUserId}
              candidates={teammates}
            />
          )}

          <div className="space-y-2">
            <Label htmlFor="cover-note">Note (optional)</Label>
            <Textarea
              id="cover-note"
              name="note"
              value={note}
              maxLength={NOTE_MAX}
              onChange={event => setNote(event.target.value)}
              placeholder="e.g. Flight on Friday evening"
              disabled={isPending}
              rows={3}
            />
          </div>

          <div className="flex justify-end gap-3 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending || !canSubmit}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Send request
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
