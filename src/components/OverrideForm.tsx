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
import { Button } from '@/components/ui/shadcn/button';
import { Label } from '@/components/ui/shadcn/label';
import ResponderCombobox, { type ResponderOption } from './ResponderCombobox';
import OverrideCoverSuggestions from './OverrideCoverSuggestions';
import { formatDateForInput, formatDateTime, parseDateTimeInTimeZone } from '@/lib/timezone';
import { AlertCircle, Clock, Loader2, ShieldPlus, UserRoundCog } from 'lucide-react';
import { cn } from '@/lib/utils';

type OverrideFormProps = {
  scheduleId: string;
  users: ResponderOption[];
  canCreateOverride: boolean;
  createOverride: (
    scheduleId: string,
    formData: FormData
  ) => Promise<{ error?: string } | undefined>;
  scheduleTimeZone: string;
  /** Users on this schedule's rotation layers: the only ones a replacement can replace. */
  memberIds?: readonly string[];
};

type OverrideMode = 'replacement' | 'additive';

export default function OverrideForm({
  scheduleId,
  users,
  canCreateOverride,
  createOverride,
  scheduleTimeZone,
  memberIds,
}: OverrideFormProps) {
  const router = useRouter();
  const baseId = useId();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<OverrideMode>('replacement');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [replacesUserId, setReplacesUserId] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');

  const replacementCandidates = useMemo(
    () =>
      users.filter(
        user => user.id !== selectedUserId && (!memberIds || memberIds.includes(user.id))
      ),
    [memberIds, selectedUserId, users]
  );
  const startInstant = useMemo(
    () => parseDateTimeInTimeZone(startTime, scheduleTimeZone),
    [scheduleTimeZone, startTime]
  );
  const endInstant = useMemo(
    () => parseDateTimeInTimeZone(endTime, scheduleTimeZone),
    [endTime, scheduleTimeZone]
  );
  const hasValidRange = Boolean(startInstant && endInstant && endInstant > startInstant);
  const selectedResponder = users.find(user => user.id === selectedUserId);
  const replacedResponder = users.find(user => user.id === replacesUserId);

  const handleQuickDuration = (hours: number) => {
    const start = new Date();
    const minutesToQuarter = (15 - (start.getMinutes() % 15)) % 15;
    start.setMinutes(start.getMinutes() + minutesToQuarter, 0, 0);
    const end = new Date(start.getTime() + hours * 60 * 60 * 1000);
    setStartTime(formatDateForInput(start, scheduleTimeZone));
    setEndTime(formatDateForInput(end, scheduleTimeZone));
  };

  const reset = () => {
    setMode('replacement');
    setSelectedUserId('');
    setReplacesUserId('');
    setStartTime('');
    setEndTime('');
  };

  const handleSelectResponder = (userId: string) => {
    setSelectedUserId(userId);
    if (userId && userId === replacesUserId) {
      setReplacesUserId('');
    }
  };

  const handleSelectReplaced = (userId: string) => {
    if (userId && userId === selectedUserId) {
      notify.error('A responder cannot replace themselves.');
      return;
    }
    setReplacesUserId(userId);
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    if (!selectedUserId) return notify.error('Select the responder taking coverage.');
    if (mode === 'replacement' && !replacesUserId) {
      return notify.error('Select the responder being replaced.');
    }
    if (mode === 'replacement' && selectedUserId === replacesUserId) {
      return notify.error('A responder cannot replace themselves.');
    }
    if (!hasValidRange) {
      return notify.error('Enter a valid schedule-timezone range with end after start.');
    }

    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      try {
        const result = await createOverride(scheduleId, formData);
        if (result?.error) {
          notify.error(result.error);
          return;
        }
        notify.success(mode === 'replacement' ? 'Replacement created.' : 'Extra coverage added.');
        reset();
        setOpen(false);
        router.refresh();
      } catch {
        notify.error('Failed to create override.');
      }
    });
  };

  if (!canCreateOverride) return null;

  return (
    <Sheet
      open={open}
      onOpenChange={nextOpen => {
        if (!nextOpen && isPending) return;
        setOpen(nextOpen);
      }}
    >
      <SheetTrigger asChild>
        <Button className="gap-2">
          <ShieldPlus className="h-4 w-4" />
          Add override
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader className="border-b pb-4 text-left">
          <SheetTitle>Add coverage override</SheetTitle>
          <SheetDescription>
            Times are interpreted in {scheduleTimeZone}, regardless of your browser timezone.
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="space-y-6 py-5">
          <input type="hidden" name="userId" value={selectedUserId} />
          <input
            type="hidden"
            name="replacesUserId"
            value={mode === 'replacement' ? replacesUserId : ''}
          />
          <input type="hidden" name="start" value={startTime} />
          <input type="hidden" name="end" value={endTime} />

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">What should change?</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                {
                  value: 'replacement' as const,
                  title: 'Replace someone',
                  description: 'Swap one scheduled responder for another.',
                  icon: UserRoundCog,
                },
                {
                  value: 'additive' as const,
                  title: 'Add extra coverage',
                  description: 'Add a responder without removing anyone.',
                  icon: ShieldPlus,
                },
              ].map(option => (
                <button
                  key={option.value}
                  type="button"
                  disabled={isPending}
                  aria-pressed={mode === option.value}
                  onClick={() => {
                    setMode(option.value);
                    if (option.value === 'additive') setReplacesUserId('');
                  }}
                  className={cn(
                    'rounded-xl border p-4 text-left transition focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
                    mode === option.value
                      ? 'border-primary bg-primary/5 ring-1 ring-primary'
                      : 'hover:border-primary/50'
                  )}
                >
                  <option.icon className="mb-2 h-5 w-5 text-primary" aria-hidden />
                  <span className="block text-sm font-semibold">{option.title}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {option.description}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor={`${baseId}-responder`}>Responder taking coverage</Label>
            <ResponderCombobox
              id={`${baseId}-responder`}
              users={users}
              selectedUserId={selectedUserId}
              onSelect={handleSelectResponder}
              label="Select responder"
              className="w-full justify-between"
              disabled={isPending}
            />
          </div>

          {mode === 'replacement' && (
            <div className="space-y-2">
              <Label htmlFor={`${baseId}-replaces`}>Responder being replaced</Label>
              <ResponderCombobox
                id={`${baseId}-replaces`}
                users={replacementCandidates}
                selectedUserId={replacesUserId}
                onSelect={handleSelectReplaced}
                label="Select scheduled responder"
                className="w-full justify-between"
                disabled={isPending}
              />
            </div>
          )}

          <div className="space-y-3">
            <span className="text-sm font-medium leading-none block">Quick duration</span>
            <div className="grid grid-cols-4 gap-2" role="group" aria-label="Quick duration">
              {[1, 4, 8, 24].map(hours => (
                <Button
                  key={hours}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isPending}
                  onClick={() => handleQuickDuration(hours)}
                >
                  {hours}h
                </Button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="override-start">Starts</Label>
              <input
                id="override-start"
                type="datetime-local"
                value={startTime}
                onChange={event => setStartTime(event.target.value)}
                required
                disabled={isPending}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="override-end">Ends</Label>
              <input
                id="override-end"
                type="datetime-local"
                value={endTime}
                onChange={event => setEndTime(event.target.value)}
                required
                disabled={isPending}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>

          {startTime && endTime && (
            <div
              aria-live="polite"
              className={cn(
                'rounded-lg border p-3 text-sm',
                hasValidRange ? 'bg-muted/40' : 'border-destructive/40 bg-destructive/5'
              )}
            >
              <div className="flex items-center gap-2 font-medium">
                {hasValidRange ? (
                  <Clock className="h-4 w-4" aria-hidden />
                ) : (
                  <AlertCircle className="h-4 w-4 text-destructive" aria-hidden />
                )}
                {hasValidRange ? 'Schedule-timezone preview' : 'Invalid or ambiguous local time'}
              </div>
              {startInstant && endInstant && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatDateTime(startInstant, scheduleTimeZone, {
                    format: 'short',
                    includeTimeZone: true,
                  })}{' '}
                  →{' '}
                  {formatDateTime(endInstant, scheduleTimeZone, {
                    format: 'short',
                    includeTimeZone: true,
                  })}
                </p>
              )}
              {hasValidRange && selectedResponder && (
                <p className="mt-2 border-t pt-2 text-xs text-foreground">
                  {mode === 'replacement'
                    ? replacedResponder
                      ? `${selectedResponder.name} replaces ${replacedResponder.name} for this period.`
                      : 'Choose who is being replaced to complete this change.'
                    : `${selectedResponder.name} is added alongside the current effective responder.`}
                </p>
              )}
            </div>
          )}

          <OverrideCoverSuggestions
            scheduleId={scheduleId}
            start={startInstant}
            end={endInstant}
            replacesUserId={mode === 'replacement' && replacesUserId ? replacesUserId : null}
            selectedUserId={selectedUserId}
            onPick={handleSelectResponder}
            candidates={users}
          />

          <div className="flex justify-end gap-3 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                isPending ||
                !selectedUserId ||
                !hasValidRange ||
                (mode === 'replacement' && (!replacesUserId || replacesUserId === selectedUserId))
              }
            >
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {mode === 'replacement' ? 'Create replacement' : 'Add coverage'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
