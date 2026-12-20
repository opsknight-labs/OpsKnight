'use client';

import Link from 'next/link';
import { CalendarClock, CheckCircle2 } from 'lucide-react';
import { toneClasses } from '@/components/patterns/status-tone';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import type { SquireCatchUp } from '@/lib/intelligence/squire/catch-up';
import { cn } from '@/lib/utils';

type ShiftHandoffTileProps = {
  catchUp: SquireCatchUp;
  squireEnabled: boolean;
  assistantName: string;
};

function formatShiftWindowHint(startIso: string, referenceIso: string): string {
  const diffMs = new Date(startIso).getTime() - new Date(referenceIso).getTime();
  if (diffMs <= 0) return 'Starting soon';
  const hours = Math.round(diffMs / 3_600_000);
  if (hours < 1) return 'Starts in <1h';
  if (hours < 24) return `Starts in ${hours}h`;
  return `Starts in ${Math.round(hours / 24)}d`;
}

export default function ShiftHandoffTile({
  catchUp,
  squireEnabled,
  assistantName,
}: ShiftHandoffTileProps) {
  const shiftTone = toneClasses(catchUp.onCallNow ? 'ok' : 'shift');
  const mineOpenDisplay =
    typeof catchUp.assignedToMeCount === 'number'
      ? String(catchUp.assignedToMeCount)
      : catchUp.truncated && catchUp.assignedToMe.length >= 5
        ? `${catchUp.assignedToMe.length}+`
        : String(catchUp.assignedToMe.length);

  return (
    <section
      className="border-t border-border px-3.5 py-2.5"
      data-testid="shift-handoff"
      aria-label="Shift handoff summary"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex shrink-0 items-center gap-1.5">
          <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          <h3 className="dash-eyebrow">Shift handoff</h3>
        </div>
        {catchUp.onCallNow ? (
          <span
            title={`On call · ${catchUp.onCallNow.scheduleName}`}
            className={cn(
              'inline-flex min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-2xs font-medium',
              shiftTone.soft
            )}
          >
            <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">On call · {catchUp.onCallNow.scheduleName}</span>
          </span>
        ) : catchUp.nextShift ? (
          <span
            className={cn(
              'inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-2xs font-medium tabular-nums',
              shiftTone.soft
            )}
          >
            {formatShiftWindowHint(catchUp.nextShift.start, catchUp.until)}
          </span>
        ) : null}
      </div>

      <dl className="grid grid-cols-3 gap-2 rounded-md border border-border bg-muted/20 px-2.5 py-2 text-center tabular-nums">
        <div>
          <dt className="text-2xs text-muted-foreground">Opened</dt>
          <dd className="text-sm font-semibold text-foreground">{catchUp.counts.opened}</dd>
        </div>
        <div>
          <dt className="text-2xs text-muted-foreground">Resolved</dt>
          <dd className="text-sm font-semibold text-foreground">{catchUp.counts.resolved}</dd>
        </div>
        <div>
          <dt className="text-2xs text-muted-foreground">Mine open</dt>
          <dd className="text-sm font-semibold text-foreground">{mineOpenDisplay}</dd>
        </div>
      </dl>

      {catchUp.notesMentioningMe.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          {catchUp.notesMentioningMe.length}{' '}
          {catchUp.notesMentioningMe.length === 1 ? 'note mentions' : 'notes mention'} you in this
          window.
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/incidents?status=OPEN"
          className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Open queue →
        </Link>
        {squireEnabled && (
          <AskSquireQuestion
            assistantName={assistantName}
            label={`Brief with ${assistantName}`}
            question="Catch me up on what opened, resolved, or was handed off since my last shift."
            className="h-7 px-2 text-2xs"
          />
        )}
      </div>
    </section>
  );
}
