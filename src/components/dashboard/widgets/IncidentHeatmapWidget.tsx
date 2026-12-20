'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { cn } from '@/lib/utils';
import { Activity } from 'lucide-react';
import { useTimezone } from '@/contexts/TimezoneContext';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/shadcn/tooltip';

/**
 * 365-day incident intensity matrix using the sequential chart tokens (--chart-seq-0..5)
 * so density reads cleanly across light and dark modes without competing with status colors.
 */
const HEAT_TOKENS = [
  'var(--chart-seq-0)',
  'var(--chart-seq-1)',
  'var(--chart-seq-2)',
  'var(--chart-seq-4)',
  'var(--chart-seq-5)',
] as const;

const WEEKDAY_AXIS = ['', 'Mon', '', 'Wed', '', 'Fri', ''] as const;

interface HeatmapDataPoint {
  date: string; // YYYY-MM-DD, a calendar day in the viewer's time zone
  count: number;
}

interface IncidentHeatmapWidgetProps {
  data?: HeatmapDataPoint[];
  variant?: 'dashboard' | 'analytics';
}

const DAY_MS = 86_400_000;
/** The window the server feeds the heatmap: the last 365 days, ending today. */
const WINDOW_DAYS = 365;

/** Today's calendar date in `timeZone`, as milliseconds at that date's UTC midnight. */
function todayInZone(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day'));
}

export function IncidentHeatmapWidget({
  data = [],
  variant = 'dashboard',
}: IncidentHeatmapWidgetProps) {
  const { userTimeZone } = useTimezone();
  const {
    weeks,
    monthLabels,
    totalCount,
    activeDays,
    peakCount,
    maxCount,
    todayMs,
    windowStartMs,
  } = useMemo(() => {
    const map = new Map<string, number>();
    data.forEach(d => map.set(d.date, (map.get(d.date) || 0) + d.count));

    // Calendar arithmetic on UTC midnights, so the grid is the viewer's days whatever the browser zone.
    const todayMs = todayInZone(userTimeZone);
    const windowStartMs = todayMs - WINDOW_DAYS * DAY_MS;
    // align to Sunday → Saturday (GitHub style)
    const startMs = windowStartMs - new Date(windowStartMs).getUTCDay() * DAY_MS;
    const endMs = todayMs + (6 - new Date(todayMs).getUTCDay()) * DAY_MS;

    const days: { ms: number; count: number }[] = [];
    let total = 0;
    let active = 0;
    let max = 0;
    for (let ms = startMs; ms <= endMs; ms += DAY_MS) {
      const count = map.get(new Date(ms).toISOString().slice(0, 10)) || 0;
      days.push({ ms, count });
      if (ms >= windowStartMs && ms <= todayMs) {
        total += count;
        if (count > 0) active += 1;
        max = Math.max(max, count);
      }
    }

    const weeks: (typeof days)[] = [];
    for (let i = 0; i < days.length; i += 7) {
      weeks.push(days.slice(i, i + 7));
    }

    const monthLabels = weeks
      .map((week, i) => {
        const d = new Date(week[0].ms);
        return d.getUTCDate() <= 7
          ? { label: d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), index: i }
          : null;
      })
      .filter(Boolean) as { label: string; index: number }[];

    return {
      weeks,
      monthLabels,
      totalCount: total,
      activeDays: active,
      peakCount: max,
      maxCount: max || 1,
      todayMs,
      windowStartMs,
    };
  }, [data, userTimeZone]);

  const scrollRef = useRef<HTMLDivElement>(null);
  // On narrow screens the grid scrolls horizontally; start at the most recent weeks.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
  }, [weeks]);

  const getHeatToken = useCallback(
    (count: number) => {
      if (count === 0) return HEAT_TOKENS[0];
      const v = count / Math.max(maxCount, 4);
      return HEAT_TOKENS[v <= 0.25 ? 1 : v <= 0.5 ? 2 : v <= 0.75 ? 3 : 4];
    },
    [maxCount]
  );

  return (
    <TooltipProvider>
      <div
        className={cn(
          'group relative overflow-hidden p-4 sm:p-5',
          variant === 'dashboard'
            ? 'rounded-lg border border-border bg-card shadow-xs'
            : 'rounded-lg border border-border bg-muted/40'
        )}
      >
        {/* Header */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-7 w-7 items-center justify-center rounded-md bg-muted text-muted-foreground"
              aria-hidden
            >
              <Activity className="h-3.5 w-3.5" />
            </div>
            <div>
              <h3 className="dash-heading-sm">Incident activity</h3>
              <p className="text-xs text-muted-foreground tabular-nums">
                {totalCount.toLocaleString()} incidents in the last {WINDOW_DAYS} days
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs tabular-nums text-muted-foreground">
            <span>
              <span className="font-semibold text-foreground">{activeDays}</span> active{' '}
              {activeDays === 1 ? 'day' : 'days'}
            </span>
            <span className="text-border" aria-hidden>
              |
            </span>
            <span>
              Peak <span className="font-semibold text-foreground">{peakCount} / day</span>
            </span>
          </div>
        </div>

        <div className="flex items-end gap-2">
          <div
            aria-hidden
            className="hidden sm:grid grid-rows-7 gap-[2px] pb-1 text-right font-mono text-[10px] leading-none text-muted-foreground select-none"
          >
            {WEEKDAY_AXIS.map((label, idx) => (
              <span key={idx} className="flex h-2.5 items-center justify-end pr-0.5">
                {label}
              </span>
            ))}
          </div>

          <div
            ref={scrollRef}
            className="-mx-1 min-w-0 flex-1 overflow-x-auto px-1 pb-1 scrollbar-thin"
          >
            <div className="min-w-160">
              {/* Month labels */}
              <div
                className="grid mb-1.5 text-[10px] font-medium text-muted-foreground"
                style={{
                  gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`,
                }}
              >
                {monthLabels.map((m, i) => (
                  <div key={i} style={{ gridColumnStart: m.index + 1 }}>
                    {m.label}
                  </div>
                ))}
              </div>

              {/* Heatmap */}
              <div
                className="grid grid-rows-7 grid-flow-col gap-[2px]"
                style={{
                  gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`,
                }}
              >
                {weeks.map((week, w) =>
                  week.map((day, d) => {
                    const dateLabel = new Date(day.ms).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      timeZone: 'UTC',
                    });
                    const dayLabel = `${day.count} incident${day.count === 1 ? '' : 's'} on ${dateLabel}`;
                    return (
                      <Tooltip key={`${w}-${d}`} delayDuration={0}>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label={dayLabel}
                            className={cn(
                              'w-full min-h-0 min-w-0 p-0 cursor-pointer rounded-[2px] ring-1 ring-inset ring-black/[0.04] dark:ring-white/[0.05] transition-shadow duration-150 hover:ring-foreground/45 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                              (day.ms > todayMs || day.ms < windowStartMs) && 'opacity-35'
                            )}
                            style={{
                              aspectRatio: '1 / 1',
                              minWidth: '6px',
                              minHeight: '6px',
                              backgroundColor: getHeatToken(day.count),
                            }}
                          />
                        </TooltipTrigger>
                        <TooltipContent className="text-xs font-medium tabular-nums">
                          <span className="font-semibold">{day.count}</span> incident
                          {day.count === 1 ? '' : 's'} · {dateLabel}
                        </TooltipContent>
                      </Tooltip>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Legend */}
        <div className="mt-2.5 flex items-center justify-end gap-2 text-2xs text-muted-foreground">
          <span>Fewer</span>
          <div className="flex items-center gap-1" aria-hidden>
            {HEAT_TOKENS.map(token => (
              <div
                key={token}
                className="h-2.5 w-2.5 rounded-[2px] ring-1 ring-inset ring-black/[0.05] dark:ring-white/[0.06]"
                style={{ backgroundColor: token }}
              />
            ))}
          </div>
          <span>More</span>
        </div>
      </div>
    </TooltipProvider>
  );
}
