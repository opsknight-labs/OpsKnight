'use client';

import { useState, useEffect } from 'react';
import { useTimezone } from '@/contexts/TimezoneContext';
import { toneClasses } from '@/components/patterns';
import { cn } from '@/lib/utils';
import { Globe, Clock, ArrowRight, X, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/shadcn/badge';
import Link from 'next/link';

type ScheduleTimezoneNoticeProps = {
  scheduleTimeZone: string;
  className?: string;
};

const TZ_ALIAS_MAP = new Map<string, string>([
  ['Asia/Calcutta', 'Asia/Kolkata'],
  ['Asia/Saigon', 'Asia/Ho_Chi_Minh'],
  ['America/Buenos_Aires', 'America/Argentina/Buenos_Aires'],
  ['Europe/Kiev', 'Europe/Kyiv'],
  ['Asia/Katmandu', 'Asia/Kathmandu'],
  ['US/Eastern', 'America/New_York'],
  ['US/Central', 'America/Chicago'],
  ['US/Mountain', 'America/Denver'],
  ['US/Pacific', 'America/Los_Angeles'],
]);

function normalizeTimeZone(tz: string | null | undefined): string {
  if (!tz) return '';
  const mapped = TZ_ALIAS_MAP.get(tz) ?? tz;
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: mapped }).resolvedOptions()
      .timeZone;
    return TZ_ALIAS_MAP.get(resolved) ?? resolved;
  } catch {
    return mapped;
  }
}

export default function ScheduleTimezoneNotice({
  scheduleTimeZone,
  className,
}: ScheduleTimezoneNoticeProps) {
  const { userTimeZone, browserTimeZone } = useTimezone();
  const [isDismissed, setIsDismissed] = useState(false);
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const initialUpdate = window.setTimeout(() => setNow(new Date()), 0);
    const interval = setInterval(() => setNow(new Date()), 30000);
    return () => {
      window.clearTimeout(initialUpdate);
      clearInterval(interval);
    };
  }, []);

  const localTz = browserTimeZone || userTimeZone || 'UTC';
  const normalizedScheduleTz = normalizeTimeZone(scheduleTimeZone);
  const normalizedUserTz = normalizeTimeZone(userTimeZone);
  const normalizedLocalTz = normalizeTimeZone(localTz);

  const hasProfileMismatch = Boolean(normalizedUserTz && normalizedScheduleTz !== normalizedUserTz);
  const hasLocalMismatch = Boolean(normalizedLocalTz && normalizedScheduleTz !== normalizedLocalTz);

  const shouldShow = hasProfileMismatch || hasLocalMismatch;

  const storageKey = `dismissed_tz_${scheduleTimeZone}_${userTimeZone}_${browserTimeZone}`;

  useEffect(() => {
    const readDismissal = window.setTimeout(() => {
      try {
        if (sessionStorage.getItem(storageKey) === 'true') {
          setIsDismissed(true);
        }
      } catch {
        // Ignore sessionStorage errors
      }
    }, 0);
    return () => window.clearTimeout(readDismissal);
  }, [storageKey]);

  const handleDismiss = () => {
    setIsDismissed(true);
    try {
      sessionStorage.setItem(storageKey, 'true');
    } catch {
      // Ignore sessionStorage errors
    }
  };

  if (!shouldShow || isDismissed) {
    return null;
  }

  // Format current times in both timezones
  const formatTzTime = (date: Date | null, tz: string) => {
    if (!date) return '--:--';
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(date);
    } catch {
      return '--:--';
    }
  };

  const compareTz = hasLocalMismatch
    ? localTz
    : hasProfileMismatch && userTimeZone
      ? userTimeZone
      : localTz;
  const compareLabel =
    compareTz === 'UTC'
      ? 'Profile UTC'
      : compareTz.split('/').pop()?.replace(/_/g, ' ') || compareTz;
  const scheduleTimeStr = formatTzTime(now, scheduleTimeZone);
  const compareTimeStr = formatTzTime(now, compareTz);
  const tone = toneClasses(hasProfileMismatch ? 'elevated' : 'info');

  return (
    <div
      role="region"
      aria-label="Timezone Alignment Banner"
      className={cn(
        'relative overflow-hidden rounded-xl border p-3 sm:p-3.5 shadow-xs transition-all',
        tone.soft,
        className
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Left: Icon & Explainer */}
        <div className="flex min-w-0 items-start gap-3 sm:items-center">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-current/20 bg-background/60">
            {hasProfileMismatch ? (
              <AlertTriangle className="h-4 w-4" />
            ) : (
              <Globe className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                {hasProfileMismatch ? 'Timezone Mismatch' : 'Timezone Context'}
              </span>
              <span className="hidden text-xs text-muted-foreground md:inline">·</span>
              <span className="text-xs text-muted-foreground">
                All shifts &amp; handoffs use{' '}
                <strong className="font-semibold text-foreground">{scheduleTimeZone}</strong>
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {hasProfileMismatch && !hasLocalMismatch && userTimeZone
                ? `Your profile uses ${userTimeZone}, while this schedule and your browser use ${scheduleTimeZone}.`
                : 'Shift calculations, calendar timelines, and alert delivery follow the schedule timezone.'}
            </p>
          </div>
        </div>

        {/* Right: Live Clocks & Dismiss */}
        <div className="flex w-full min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs">
            <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 font-medium tabular-nums">
              <span className="font-semibold text-foreground">{scheduleTimeStr}</span>
              <Badge variant="secondary" size="xs" className="px-1.5 py-0 text-2xs font-semibold">
                {scheduleTimeZone}
              </Badge>
              <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground/60" />
              <span className="text-muted-foreground">{compareTimeStr}</span>
              <Badge variant="outline" size="xs" className="px-1.5 py-0 text-2xs">
                {compareLabel}
              </Badge>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {hasProfileMismatch && (
              <Link
                href="/settings/profile"
                className="px-1 text-xs font-medium text-foreground underline underline-offset-2 hover:opacity-80"
              >
                Sync Profile
              </Link>
            )}

            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss timezone notice"
              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title="Dismiss notice"
            >
              <X className="h-3.5 w-3.5 stroke-[2.25]" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
