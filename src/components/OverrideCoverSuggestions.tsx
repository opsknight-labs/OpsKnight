'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { Check, Moon, Sun } from 'lucide-react';
import { suggestOverrideCover } from '@/app/(app)/schedules/cover-actions';
import { toneClasses } from '@/components/patterns/status-tone';
import type { ResponderOption } from '@/components/ResponderCombobox';
import type { CoverSuggestions } from '@/lib/intelligence/people/cover';
import { isDaytimeFor } from '@/lib/intelligence/people/cover-rank';
import { cn } from '@/lib/utils';

type DisplayedCandidate = {
  userId: string;
  name: string;
  daytime: boolean;
  pages: number | null;
  nightPages: number | null;
  timeZoneLabel?: string | null;
};

/**
 * Ranked cover candidates under the override or request-cover window. Calls the people-insights helper
 * once the window is valid (debounced); when insights are off and candidate timezones are supplied,
 * falls back to zero-token local daytime checks so responders still see who is awake before picking.
 */
export default function OverrideCoverSuggestions({
  scheduleId,
  start,
  end,
  replacesUserId,
  selectedUserId,
  onPick,
  candidates,
}: {
  scheduleId: string;
  start: Date | null;
  end: Date | null;
  replacesUserId: string | null;
  selectedUserId: string;
  onPick: (userId: string) => void;
  /** Optional eligible teammates used for built-in local-hour sorting when insights are off. */
  candidates?: readonly ResponderOption[];
}) {
  const titleId = useId();
  const startIso = start?.toISOString() ?? null;
  const endIso = end?.toISOString() ?? null;
  // Answers are keyed by the request, so a changed window never shows the previous window's people.
  const requestKey = `${scheduleId}|${startIso}|${endIso}|${replacesUserId}`;
  const [answer, setAnswer] = useState<{ key: string; result: CoverSuggestions | null } | null>(
    null
  );
  const settled = answer?.key === requestKey;
  const result = settled ? answer.result : null;

  useEffect(() => {
    if (!startIso || !endIso || endIso <= startIso) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      suggestOverrideCover({ scheduleId, start: startIso, end: endIso, replacesUserId })
        .then(next => {
          if (!cancelled) setAnswer({ key: requestKey, result: next });
        })
        .catch(() => {
          if (!cancelled) setAnswer({ key: requestKey, result: null });
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [scheduleId, startIso, endIso, replacesUserId, requestKey]);

  const fallbackList = useMemo<DisplayedCandidate[]>(() => {
    if (!settled || result || !candidates?.length || !start || !end || end <= start) return [];
    const eligible = candidates.filter(
      candidate => candidate.id !== replacesUserId && Boolean(candidate.timeZone)
    );
    if (!eligible.length) return [];
    const mapped = eligible.map(candidate => ({
      userId: candidate.id,
      name: candidate.name,
      daytime: isDaytimeFor(start, end, candidate.timeZone),
      pages: null,
      nightPages: null,
      timeZoneLabel: candidate.timeZone ?? null,
    }));
    mapped.sort((a, b) => Number(b.daytime) - Number(a.daytime) || a.name.localeCompare(b.name));
    return mapped.slice(0, 3);
  }, [candidates, end, replacesUserId, result, settled, start]);

  const rows: DisplayedCandidate[] = result?.candidates.length ? result.candidates : fallbackList;
  if (rows.length === 0) return null;

  const isInsightRanked = Boolean(result?.candidates.length);
  const dayTone = toneClasses('ok');

  return (
    <section
      aria-labelledby={titleId}
      className="overflow-hidden rounded-lg border border-border bg-card"
    >
      <div className="border-b border-border bg-muted/30 px-3 py-2">
        <h3 id={titleId} className="text-xs font-semibold text-foreground">
          Suggested cover
        </h3>
        <p className="mt-0.5 text-2xs text-muted-foreground">
          {isInsightRanked ? (
            <>
              {result?.gap ? 'Part of this window has nobody on call. ' : ''}
              Not on call then; lightest load over the last {result?.windowDays} days first.
            </>
          ) : (
            'Sorted by teammate local hours (08:00–22:00 first).'
          )}
        </p>
      </div>
      <ul className="divide-y divide-border">
        {rows.map(candidate => {
          const picked = candidate.userId === selectedUserId;
          return (
            <li key={candidate.userId}>
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => onPick(candidate.userId)}
                className={cn(
                  'flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                  picked ? 'bg-accent/60' : 'hover:bg-muted/40'
                )}
              >
                <span className="min-w-0 space-y-0.5">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium text-foreground">{candidate.name}</span>
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-2xs font-medium',
                        candidate.daytime
                          ? dayTone.soft
                          : 'border-border bg-muted/40 text-muted-foreground'
                      )}
                    >
                      {candidate.daytime ? (
                        <Sun className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Moon className="h-3 w-3" aria-hidden="true" />
                      )}
                      {candidate.daytime ? 'Daytime' : 'Off-hours'}
                    </span>
                  </span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {candidate.pages !== null
                      ? `${candidate.pages} pages, ${candidate.nightPages} at night`
                      : candidate.timeZoneLabel
                        ? candidate.timeZoneLabel
                        : candidate.daytime
                          ? '08:00–22:00 local time'
                          : 'Outside 08:00–22:00 local time'}
                  </span>
                </span>
                {picked && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
