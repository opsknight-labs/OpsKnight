'use client';

import React, { useEffect, useRef, useState, useTransition } from 'react';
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
import { Label } from '@/components/ui/shadcn/label';
import Select from '@/components/ui/Select';
import { AlertCircle, ArrowUpCircle, Loader2 } from 'lucide-react';
import { useToast } from '@/hooks/use-product-notification';
import {
  escalateIncidentDetail,
  listEscalationTargetOptions,
  previewIncidentEscalationDetail,
} from './actions';
import type { ManualEscalationTarget } from '@/lib/escalation/manual-target';
import type { EscalationPreview } from '@/lib/escalation/preview';

type Option = { id: string; name: string; email?: string };
type Choice = 'NEXT_LEVEL' | 'PAGE' | 'POLICY';
type PageKind = 'USER' | 'TEAM' | 'SCHEDULE';

const CHOICES: Array<{ value: Choice; label: string }> = [
  { value: 'NEXT_LEVEL', label: 'Escalate to next level' },
  { value: 'PAGE', label: 'Page a person / team / on-call schedule' },
  { value: 'POLICY', label: 'Switch escalation policy' },
];

function buildTarget(choice: Choice, kind: PageKind, id: string): ManualEscalationTarget | null {
  if (choice === 'NEXT_LEVEL') return { type: 'NEXT_LEVEL' };
  if (!id) return null;
  if (choice === 'POLICY') return { type: 'POLICY', policyId: id };
  if (kind === 'USER') return { type: 'USER', userId: id };
  if (kind === 'TEAM') return { type: 'TEAM', teamId: id };
  return { type: 'SCHEDULE', scheduleId: id };
}

type EscalateIncidentDialogProps = {
  incidentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The assignee picker's people. */
  users: Option[];
};

export default function EscalateIncidentDialog({
  incidentId,
  open,
  onOpenChange,
  users,
}: EscalateIncidentDialogProps) {
  const [choice, setChoice] = useState<Choice>('NEXT_LEVEL');
  const [kind, setKind] = useState<PageKind>('USER');
  const [selectedId, setSelectedId] = useState('');
  const [options, setOptions] = useState<{
    teams: Option[];
    schedules: Option[];
    policies: Option[];
    currentPolicyId: string | null;
    canPage: boolean;
    canSwitchPolicy: boolean;
  } | null>(null);
  // Keyed by target so a stale answer is never shown for a newer choice.
  const [loaded, setLoaded] = useState<{
    key: string;
    preview?: EscalationPreview;
    error?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [optionsFailed, setOptionsFailed] = useState(false);
  // Bumped by "Try again" to re-run a failed preview for the same target.
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [isPending, startTransition] = useTransition();
  const requestKey = useRef<string | null>(null);
  const { showToast } = useToast();
  const router = useRouter();

  const target = buildTarget(choice, kind, selectedId);
  const targetKey = target ? JSON.stringify(target) : '';
  const current = loaded?.key === targetKey ? loaded : null;
  const preview = current?.preview ?? null;
  const previewError = current?.error ?? null;

  useEffect(() => {
    if (!open || options || optionsFailed) return;
    listEscalationTargetOptions(incidentId)
      .then(setOptions)
      .catch(() => setOptionsFailed(true));
  }, [open, options, optionsFailed, incidentId]);

  useEffect(() => {
    // A new target is a new confirmation: a retry of the same one replays instead of paging twice.
    requestKey.current = null;
    if (!open || !targetKey) return;
    let stale = false;
    previewIncidentEscalationDetail(incidentId, JSON.parse(targetKey))
      .then(
        result =>
          !stale &&
          setLoaded(
            result.ok
              ? { key: targetKey, preview: result.preview }
              : { key: targetKey, error: result.error }
          )
      )
      .catch(err => {
        if (stale) return;
        setLoaded({
          key: targetKey,
          error: err instanceof Error ? err.message : 'Preview failed.',
        });
      });
    return () => {
      stale = true;
    };
  }, [open, incidentId, targetKey, previewAttempt]);

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen && isPending) return;
    if (!nextOpen) {
      setChoice('NEXT_LEVEL');
      setKind('USER');
      setSelectedId('');
      setError(null);
      setLoaded(null);
      setOptionsFailed(false);
    }
    onOpenChange(nextOpen);
  };

  // Switching policy with nobody to page yet is still allowed; the reason is shown as a warning.
  const currentPolicyId = options?.currentPolicyId ?? null;
  const blocked =
    !preview ||
    (!preview.eligible && choice !== 'POLICY') ||
    (choice === 'POLICY' && selectedId === currentPolicyId);
  // Recipients the preview lists only because the app inbox always reaches them.
  const reachable = preview?.recipients.filter(
    recipient => !preview.unreachable.some(person => person.userId === recipient.userId)
  );

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (isPending || !target || blocked) return;
    setError(null);
    requestKey.current ??= crypto.randomUUID();
    const key = requestKey.current;
    startTransition(async () => {
      try {
        const result = await escalateIncidentDetail(incidentId, target, key);
        if (!result.ok) {
          // Refused before anything was paged: a retry is a new request.
          requestKey.current = null;
          setError(result.error);
          showToast(result.error, 'error');
          return;
        }
        const inAppOnly =
          result.escalated && choice === 'PAGE' && preview && reachable?.length === 0;
        showToast(
          inAppOnly
            ? `Notified ${preview.recipients.map(r => r.name).join(', ')} in the app only — no contact method is enabled`
            : result.message,
          inAppOnly ? 'info' : result.escalated ? 'success' : 'info'
        );
        handleClose(false);
        router.refresh();
      } catch (err) {
        // The server releases a failed request's key, so a retry runs it again rather than replaying.
        requestKey.current = null;
        const message =
          err instanceof Error ? err.message : 'Failed to escalate incident. Please try again.';
        setError(message);
        showToast(message, 'error');
      }
    });
  };

  const pagingPerson = choice === 'PAGE' && kind === 'USER';
  const pickList =
    choice === 'POLICY'
      ? options?.policies
      : kind === 'USER'
        ? users
        : kind === 'TEAM'
          ? options?.teams
          : options?.schedules;
  // Two people with one name are told apart by email, as the assignee picker shows it.
  const nameCounts = new Map<string, number>();
  for (const item of pickList ?? [])
    nameCounts.set(item.name, (nameCounts.get(item.name) ?? 0) + 1);
  const optionLabel = (item: Option) =>
    item.email && (nameCounts.get(item.name) ?? 0) > 1 ? `${item.name} (${item.email})` : item.name;

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md bg-card text-card-foreground border-border">
        <DialogHeader>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-8 h-8 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <ArrowUpCircle className="h-4 w-4" />
            </div>
            <DialogTitle className="text-lg font-bold text-foreground">
              Escalate Incident
            </DialogTitle>
          </div>
          <DialogDescription className="text-xs text-muted-foreground leading-normal">
            Page more people now. Check who will be notified before you confirm.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          <fieldset className="space-y-1.5">
            <legend className="sr-only">Escalation</legend>
            {/* Paging people and switching policy need incident manage; the next level does not. */}
            {CHOICES.filter(
              option =>
                option.value === 'NEXT_LEVEL' ||
                (option.value === 'PAGE' ? options?.canPage : options?.canSwitchPolicy)
            ).map(option => (
              <label
                key={option.value}
                className="flex items-center gap-2 rounded-md border border-border/60 px-3 py-2 text-sm cursor-pointer has-checked:border-primary/60 has-checked:bg-primary/5"
              >
                <input
                  type="radio"
                  name="escalation-choice"
                  value={option.value}
                  checked={choice === option.value}
                  onChange={() => {
                    setChoice(option.value);
                    setSelectedId('');
                  }}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          {optionsFailed && (
            <p className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
              Could not load teams, schedules and policies.
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7"
                onClick={() => setOptionsFailed(false)}
              >
                Try again
              </Button>
            </p>
          )}

          {choice === 'PAGE' && (
            <div className="space-y-2">
              <Label htmlFor="escalate-kind" className="text-xs font-semibold text-foreground">
                Who to page
              </Label>
              <Select
                id="escalate-kind"
                fullWidth
                size="sm"
                value={kind}
                onChange={e => {
                  setKind(e.target.value as PageKind);
                  setSelectedId('');
                }}
                options={[
                  { value: 'USER', label: 'A person' },
                  { value: 'TEAM', label: 'A team' },
                  { value: 'SCHEDULE', label: 'Whoever is on call for a schedule' },
                ]}
                className="h-9 rounded-sm bg-card dark:bg-background text-sm"
              />
            </div>
          )}

          {choice !== 'NEXT_LEVEL' && (
            <div className="space-y-2">
              <Label htmlFor="escalate-target" className="text-xs font-semibold text-foreground">
                {choice === 'POLICY'
                  ? 'Escalation policy'
                  : kind === 'USER'
                    ? 'Person'
                    : kind === 'TEAM'
                      ? 'Team'
                      : 'Schedule'}
              </Label>
              <Select
                id="escalate-target"
                fullWidth
                size="sm"
                value={selectedId}
                disabled={!pickList}
                placeholder={pickList ? 'Choose...' : 'Loading...'}
                onChange={e => setSelectedId(e.target.value)}
                options={(pickList ?? []).map(item => {
                  const isCurrent = choice === 'POLICY' && item.id === currentPolicyId;
                  return {
                    value: item.id,
                    label: isCurrent ? `${item.name} (current)` : optionLabel(item),
                    disabled: isCurrent,
                  };
                })}
                className="h-9 rounded-sm bg-card dark:bg-background text-sm"
              />
            </div>
          )}

          {target && (
            <div
              aria-live="polite"
              className="rounded-lg bg-muted/40 p-3 border border-border/60 space-y-2 text-xs [&_p]:text-xs"
            >
              {previewError ? (
                <p className="flex items-center gap-2 text-rose-700 dark:text-rose-300">
                  {previewError}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7"
                    onClick={() => {
                      setLoaded(null);
                      setPreviewAttempt(attempt => attempt + 1);
                    }}
                  >
                    Try again
                  </Button>
                </p>
              ) : !preview ? (
                <p className="flex items-center gap-1.5 text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking who this pages...
                </p>
              ) : (
                <>
                  {/* A paged person is already listed below; a heading would name them twice. */}
                  {(preview.stepLabel || (preview.targetName && !pagingPerson)) && (
                    <p className="font-semibold text-foreground">
                      {preview.stepLabel ?? preview.targetName}
                    </p>
                  )}
                  {choice === 'POLICY' && preview.delayMinutes !== null && (
                    <p className="text-muted-foreground">
                      Level 1{' '}
                      {preview.delayMinutes === 0
                        ? 'pages immediately.'
                        : `pages in ${preview.delayMinutes} min.`}
                    </p>
                  )}
                  {preview.willUnacknowledge && (
                    <p className="text-amber-700 dark:text-amber-300">
                      Your acknowledgement is withdrawn first.
                    </p>
                  )}
                  {!preview.eligible && preview.reason && (
                    <p
                      className={
                        choice === 'POLICY'
                          ? 'text-amber-700 dark:text-amber-300'
                          : 'text-rose-700 dark:text-rose-300'
                      }
                    >
                      {preview.reason}
                    </p>
                  )}
                  {preview.recipients.length > 0 && (
                    <ul className="space-y-1" aria-label="Will be notified">
                      {preview.recipients.map(recipient => (
                        <li key={recipient.userId}>
                          <span className="font-medium text-foreground">{recipient.name}</span>
                          {recipient.channels.length > 0 && (
                            <span className="text-muted-foreground">
                              {' '}
                              · {recipient.channels.join(', ')}
                            </span>
                          )}
                          {recipient.deferredChannels.length > 0 && (
                            <span className="text-muted-foreground">
                              {' '}
                              · held by quiet hours: {recipient.deferredChannels.join(', ')}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {preview.unreachable.length > 0 && (
                    <p className="text-muted-foreground">
                      Can&apos;t be reached:{' '}
                      {preview.unreachable
                        .map(person =>
                          person.reason ? `${person.name} (${person.reason})` : person.name
                        )
                        .join(', ')}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-md bg-rose-500/10 border border-rose-200 dark:border-rose-900/60 flex items-start gap-2 text-rose-700 dark:text-rose-300 text-xs">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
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
              disabled={isPending || blocked}
              className="h-9 gap-1.5 font-medium shadow-2xs"
            >
              {isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Escalating...</span>
                </>
              ) : (
                <>
                  <ArrowUpCircle className="h-3.5 w-3.5" />
                  <span>{choice === 'POLICY' ? 'Switch Policy' : 'Escalate'}</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
