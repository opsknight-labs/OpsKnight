'use client';

import React, { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog';
import { Button } from '@/components/ui/shadcn/button';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Label } from '@/components/ui/shadcn/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import { AlertCircle, ChevronDown, Loader2, RotateCcw } from 'lucide-react';
import { AssigneePickerList } from '@/components/incident/AssigneeSection';
import { FIELD_SELECT_CLASS } from '@/components/incident/field-styles';
import { useToast } from '@/hooks/use-product-notification';
import { MAX_REOPEN_REASON_LENGTH } from '@/lib/incidents/reopen-reason';

type PickerUser = {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  gender?: string | null;
};

export type ReopenIncidentInput = { reason?: string; assigneeId?: string; teamId?: string };

type ReopenIncidentDialogProps = {
  incident: { id: string; title: string; serviceName?: string | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReopen: (
    input: ReopenIncidentInput
  ) => Promise<{ ok: true; changed: boolean } | { ok: false; error: string }>;
  /** Empty when the viewer may not reassign: the owner picker is then hidden. */
  users: PickerUser[];
  teams: Array<{ id: string; name: string }>;
};

export default function ReopenIncidentDialog({
  incident,
  open,
  onOpenChange,
  onReopen,
  users,
  teams,
}: ReopenIncidentDialogProps) {
  const [reason, setReason] = useState('');
  // "", "user:<id>" or "team:<id>"; "" keeps the current owner.
  const [owner, setOwner] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const ownerTriggerId = useId();
  const { showToast } = useToast();
  const router = useRouter();
  const shortId = `#${incident.id.slice(-5).toUpperCase()}`;
  const canPickOwner = users.length > 0 || teams.length > 0;
  const ownerLabel = owner.startsWith('user:')
    ? users.find(user => `user:${user.id}` === owner)?.name
    : owner.startsWith('team:')
      ? teams.find(team => `team:${team.id}` === owner)?.name
      : null;

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen && isPending) return;
    if (!nextOpen) {
      setReason('');
      setOwner('');
      setError(null);
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (isPending) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await onReopen({
          ...(reason.trim() ? { reason: reason.trim() } : {}),
          ...(owner.startsWith('user:') ? { assigneeId: owner.slice(5) } : {}),
          ...(owner.startsWith('team:') ? { teamId: owner.slice(5) } : {}),
        });
        if (!result.ok) {
          setError(result.error);
          showToast(result.error, 'error');
          return;
        }
        showToast(
          result.changed
            ? `Incident ${shortId} reopened`
            : owner
              ? `Incident ${shortId} was already reopened by someone else; the owner you chose was not applied`
              : `Incident ${shortId} was already reopened by someone else`,
          result.changed ? 'success' : 'info'
        );
        handleClose(false);
        router.refresh();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to reopen incident. Please try again.';
        setError(message);
        showToast(message, 'error');
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md bg-card text-card-foreground border-border">
        <DialogHeader>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-8 h-8 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <RotateCcw className="h-4 w-4" />
            </div>
            <DialogTitle className="text-lg font-bold text-foreground">Reopen Incident</DialogTitle>
          </div>
          <DialogDescription className="text-xs text-muted-foreground leading-normal">
            Reopen <span className="font-mono font-semibold text-foreground">{shortId}</span>.
            Escalation starts again from the first level and responders are notified. The time it
            spent resolved does not count against its SLA.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          <div className="rounded-lg bg-muted/40 p-3 border border-border/60">
            <p className="text-xs font-semibold text-foreground line-clamp-1">{incident.title}</p>
            {incident.serviceName && (
              <p className="text-xs text-muted-foreground mt-0.5">
                Service: <span className="font-medium text-foreground">{incident.serviceName}</span>
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="reopen-reason" className="text-xs font-semibold text-foreground">
                Reason <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <span className="text-2xs tabular-nums text-muted-foreground">
                {reason.trim().length}/{MAX_REOPEN_REASON_LENGTH}
              </span>
            </div>
            <Textarea
              id="reopen-reason"
              name="reason"
              aria-label="Reopen reason"
              maxLength={MAX_REOPEN_REASON_LENGTH}
              rows={3}
              value={reason}
              onChange={event => {
                setReason(event.target.value);
                if (error) setError(null);
              }}
              placeholder="What came back, or why it was closed too early..."
              className="resize-none bg-background border-border text-sm"
              autoFocus
            />
          </div>

          {canPickOwner && (
            <div className="space-y-2">
              <Label htmlFor={ownerTriggerId} className="text-xs font-semibold text-foreground">
                Assign to <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                <PopoverTrigger asChild>
                  <button
                    id={ownerTriggerId}
                    type="button"
                    disabled={isPending}
                    className={FIELD_SELECT_CLASS}
                    aria-label={
                      ownerLabel ? `Assign to ${ownerLabel}` : 'Assign to: keep the current owner'
                    }
                  >
                    <span className={ownerLabel ? 'truncate' : 'truncate text-muted-foreground'}>
                      {ownerLabel ?? 'Keep the current owner'}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0 ml-auto" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="p-0 w-64" align="start">
                  <AssigneePickerList
                    users={users}
                    teams={teams}
                    value={owner}
                    noneLabel="Keep the current owner"
                    onSelect={value => {
                      setOwner(value);
                      setPickerOpen(false);
                    }}
                  />
                </PopoverContent>
              </Popover>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-2.5 rounded-md bg-rose-500/10 border border-rose-200 dark:border-rose-900/60 flex items-start gap-2 text-rose-700 dark:text-rose-300 text-xs"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
              <span>{error}</span>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleClose(false)}
              disabled={isPending}
              className="h-9 border-border hover:bg-muted"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isPending}
              className="h-9 gap-1.5 font-medium shadow-2xs"
            >
              {isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Reopening...</span>
                </>
              ) : (
                <>
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reopen Incident</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
