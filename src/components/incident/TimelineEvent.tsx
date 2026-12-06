'use client';

import { useTimezone } from '@/contexts/TimezoneContext';
import { formatDateTime } from '@/lib/timezone';
import { isRunbookEventType, runbookEventDisplay } from '@/lib/incidents/response-presentation';

type TimelineEventProps = {
  message: string;
  createdAt: Date;
  type?: string | null;
  isFirst?: boolean;
  isLast?: boolean;
};

export default function TimelineEvent({
  message,
  createdAt,
  type,
  isLast = false,
}: TimelineEventProps) {
  const { userTimeZone } = useTimezone();
  const runbookLabel = isRunbookEventType(type) ? runbookEventDisplay(type, message).label : null;
  return (
    <div className={isLast ? 'relative pl-6' : 'relative pl-6 pb-6'}>
      {/* Timeline line */}
      {!isLast && (
        <div aria-hidden="true" className="absolute left-2 top-4 -bottom-6 w-0.5 bg-border" />
      )}

      {/* Timeline dot */}
      <div
        aria-hidden="true"
        className="absolute left-1 top-1 z-1 h-3 w-3 rounded-full border-2 border-primary bg-card ring-4 ring-background"
      />

      {/* Event content */}
      <div className="-mt-1">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {formatDateTime(createdAt, userTimeZone, { format: 'time' })}
          <span className="ml-2 opacity-60">
            {formatDateTime(createdAt, userTimeZone, { format: 'short' })}
          </span>
          {runbookLabel && (
            <span className="ml-2" data-event-type={type}>
              · {runbookLabel}
            </span>
          )}
        </div>
        <div className="rounded-xl border border-border bg-card px-4 py-3.5 text-sm leading-relaxed text-card-foreground shadow-2xs">
          {message}
        </div>
      </div>
    </div>
  );
}
