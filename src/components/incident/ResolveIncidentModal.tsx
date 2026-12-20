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
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Label } from '@/components/ui/shadcn/label';
import { toneClasses } from '@/components/patterns/status-tone';
import { CheckCircle2, FileText, Loader2, AlertCircle } from 'lucide-react';
import { resolveIncidentWithNote } from '@/app/(app)/incidents/actions';
import { draftIncidentResolutionAction } from '@/app/(app)/incidents/resolution-draft-action';
import { celebrateSquire } from '@/components/squire/squire-bus';
import { useToast } from '@/hooks/use-product-notification';
import { cn } from '@/lib/utils';

export type ResolvingIncidentData = {
  id: string;
  title: string;
  service?: { name: string } | null;
  priority?: string | null;
  /** When set, the dialog offers to open the postmortem right after resolving (on by default for P1/P2). */
  postmortemHref?: string | null;
};

type ResolveIncidentModalProps = {
  incident: ResolvingIncidentData | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (incidentId: string) => void;
};

const MIN_RESOLUTION_LENGTH = 10;
const MAX_RESOLUTION_LENGTH = 1000;

export default function ResolveIncidentModal({
  incident,
  open,
  onOpenChange,
  onSuccess,
}: ResolveIncidentModalProps) {
  const [resolutionNote, setResolutionNote] = useState('');
  const postmortemByDefault = incident?.priority === 'P1' || incident?.priority === 'P2';
  const [startPostmortem, setStartPostmortem] = useState(postmortemByDefault);
  const [draftFeedback, setDraftFeedback] = useState<string | null>(null);
  const [isDrafting, setIsDrafting] = useState(false);
  const draftSeqRef = useRef(0);
  const [error, setError] = useState<string | null>(null);
  // The modal stays mounted between openings: start every opening cleanly from priority defaults.
  const openedFor = open ? (incident?.id ?? null) : null;
  const [lastOpenedFor, setLastOpenedFor] = useState(openedFor);
  useEffect(
    () => () => {
      draftSeqRef.current += 1;
    },
    [openedFor]
  );

  if (openedFor !== lastOpenedFor) {
    setLastOpenedFor(openedFor);
    setStartPostmortem(postmortemByDefault);
    setResolutionNote('');
    setDraftFeedback(null);
    setIsDrafting(false);
    setError(null);
  }
  const [isPending, startTransition] = useTransition();
  const { showToast } = useToast();
  const router = useRouter();

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen && isPending) return;
    if (!nextOpen) {
      draftSeqRef.current += 1;
      setResolutionNote('');
      setDraftFeedback(null);
      setIsDrafting(false);
      setError(null);
    }
    onOpenChange(nextOpen);
  };

  const handleDraftResolution = async () => {
    if (!incident || isDrafting || isPending) return;
    const seq = ++draftSeqRef.current;
    const targetId = incident.id;
    setIsDrafting(true);
    setDraftFeedback(null);
    try {
      const result = await draftIncidentResolutionAction(targetId);
      if (draftSeqRef.current !== seq) return;
      if (result.ok) {
        setResolutionNote(result.text);
        setError(null);
        setDraftFeedback(
          result.source === 'ai'
            ? 'Drafted from timeline with AI — review and edit before resolving.'
            : 'Drafted from timeline facts (0 tokens) — review and edit before resolving.'
        );
      } else {
        setDraftFeedback(result.message);
      }
    } catch {
      if (draftSeqRef.current === seq) {
        setDraftFeedback('Unable to draft a resolution note right now.');
      }
    } finally {
      if (draftSeqRef.current === seq) {
        setIsDrafting(false);
      }
    }
  };

  const trimmed = resolutionNote.trim();
  const isTooShort = trimmed.length < MIN_RESOLUTION_LENGTH;
  const charsRemaining = MIN_RESOLUTION_LENGTH - trimmed.length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!incident || isTooShort || isPending) return;

    setError(null);
    startTransition(async () => {
      try {
        const result = await resolveIncidentWithNote(incident.id, trimmed);
        showToast(
          `Incident #${incident.id.slice(-5).toUpperCase()} resolved successfully`,
          'success'
        );
        if (result?.changed && !result?.replayed) {
          celebrateSquire({ reason: 'resolved', incidentId: incident.id, count: 1 });
        }
        draftSeqRef.current += 1;
        setResolutionNote('');
        setDraftFeedback(null);
        setIsDrafting(false);
        setError(null);
        onOpenChange(false);
        onSuccess?.(incident.id);
        if (startPostmortem && incident.postmortemHref) router.push(incident.postmortemHref);
        else router.refresh();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to resolve incident. Please try again.';
        setError(message);
        showToast(message, 'error');
      }
    });
  };

  const [lastIncident, setLastIncident] = useState<ResolvingIncidentData | null>(incident);
  if (incident && incident !== lastIncident) {
    setLastIncident(incident);
  }
  const activeIncident = incident ?? lastIncident;

  if (!activeIncident) return null;

  return (
    <Dialog open={open && Boolean(incident)} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md bg-card text-card-foreground border-border">
        <DialogHeader>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-8 h-8 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <DialogTitle className="text-lg font-bold text-foreground">
              Resolve Incident
            </DialogTitle>
          </div>
          <DialogDescription className="text-xs text-muted-foreground leading-normal">
            Mark incident{' '}
            <span className="font-mono font-semibold text-foreground">
              #{activeIncident.id.slice(-5).toUpperCase()}
            </span>{' '}
            as resolved. A resolution note is required to provide context for postmortems and team
            auditing.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          <div className="rounded-lg bg-muted/40 p-3 border border-border/60">
            <p className="text-xs font-semibold text-foreground line-clamp-1">
              {activeIncident.title}
            </p>
            {activeIncident.service?.name && (
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Service:{' '}
                <span className="font-medium text-foreground">{activeIncident.service.name}</span>
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="resolution-note" className="text-xs font-semibold text-foreground">
                Resolution Note <span className="text-destructive">*</span>
              </Label>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleDraftResolution()}
                  disabled={isDrafting || isPending}
                  className="h-7 gap-1 px-2 text-[11px] font-medium"
                >
                  {isDrafting ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <FileText className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span>{isDrafting ? 'Drafting…' : 'Draft from timeline'}</span>
                </Button>
                <span
                  className={cn(
                    'text-[10px] tabular-nums',
                    isTooShort ? toneClasses('elevated').text : 'text-muted-foreground'
                  )}
                >
                  {trimmed.length > 0 && isTooShort
                    ? `${charsRemaining} more char${charsRemaining > 1 ? 's' : ''} needed`
                    : `${trimmed.length}/${MAX_RESOLUTION_LENGTH}`}
                </span>
              </div>
            </div>

            <Textarea
              id="resolution-note"
              name="resolution"
              required
              minLength={MIN_RESOLUTION_LENGTH}
              maxLength={MAX_RESOLUTION_LENGTH}
              rows={4}
              value={resolutionNote}
              onChange={e => {
                draftSeqRef.current += 1;
                if (isDrafting) setIsDrafting(false);
                setResolutionNote(e.target.value);
                if (error) setError(null);
                if (draftFeedback) setDraftFeedback(null);
              }}
              placeholder="Describe the root cause, remediation steps, or permanent fix applied..."
              className="resize-none bg-background border-border text-sm focus-visible:ring-emerald-500"
              autoFocus
            />

            <p className="text-[11px] text-muted-foreground">
              {draftFeedback ??
                'Minimum 10 characters. Explain the solution applied so responders can reference it.'}
            </p>
          </div>

          {activeIncident.postmortemHref && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/70 bg-muted/20 px-3 py-2.5 text-xs text-foreground">
              <Checkbox
                checked={startPostmortem}
                onCheckedChange={checked => setStartPostmortem(checked === true)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">Start the postmortem next</span>
                <span className="block text-muted-foreground">
                  Opens the postmortem draft, filled from this incident&apos;s timeline and notes.
                </span>
              </span>
            </label>
          )}

          {error && (
            <div
              role="alert"
              className={cn(
                'p-2.5 rounded-md border flex items-start gap-2 text-xs',
                toneClasses('critical').soft
              )}
            >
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
              className="h-10 sm:h-9 border-border hover:bg-muted"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isTooShort || isPending}
              className={cn('h-10 sm:h-9 gap-1.5 font-medium shadow-2xs', toneClasses('ok').filled)}
            >
              {isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Resolving...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Resolve Incident</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
