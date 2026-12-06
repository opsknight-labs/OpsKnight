'use client';

import {
  type LucideIcon,
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  HelpCircle,
  XCircle,
} from 'lucide-react';
import { toneClasses, type ToneKey } from '@/components/patterns';
import { cn } from '@/lib/utils';
import HelpHint from '@/components/settings/authentication/HelpHint';

type Props = {
  stats: Record<string, number>;
  activeStatus: string;
  onStatusChange: (status: string) => void;
};

type Card = {
  status: string;
  label: string;
  value: number;
  hint: string;
  info: string;
  tone: ToneKey;
  icon: LucideIcon;
  className?: string;
};

export default function DeliveryStatusCards({ stats, activeStatus, onStatusChange }: Props) {
  const total = Object.values(stats).reduce((sum, v) => sum + v, 0);
  const delivered = stats.DELIVERED ?? 0;

  const cards: Card[] = [
    {
      status: 'all',
      label: 'Total Dispatched',
      value: total,
      hint: 'All logged operations',
      info: 'Every alert, incident update, and status-page broadcast queued or sent across all channels.',
      tone: 'neutral',
      icon: Activity,
    },
    {
      status: 'DELIVERED',
      label: 'Delivered',
      value: delivered,
      hint:
        total > 0
          ? `${Math.round((delivered / total) * 100)}% delivery rate`
          : 'Confirmed delivered',
      info: 'Confirmed delivered to the recipient inbox, device, or channel endpoint.',
      tone: 'ok',
      icon: CheckCircle2,
    },
    {
      status: 'SENT',
      label: 'Accepted',
      value: stats.SENT ?? 0,
      hint: 'Provider accepted',
      info: 'Handed off to your provider (for example SMTP or Twilio). A final delivery receipt may follow later.',
      tone: 'info',
      icon: CheckCircle2,
    },
    {
      status: 'PENDING',
      label: 'Pending Queue',
      value: stats.PENDING ?? 0,
      hint: 'Queued or retry backoff',
      info: 'Waiting in the background delivery queue or scheduled for an automatic retry after a temporary error.',
      tone: 'elevated',
      icon: Clock3,
    },
    {
      status: 'UNKNOWN',
      label: 'Unknown',
      value: stats.UNKNOWN ?? 0,
      hint: 'Awaiting reconciliation',
      info: 'Sent to the provider without a confirmed status yet. OpsKnight reconciles these automatically once webhooks report back.',
      tone: 'neutral',
      icon: HelpCircle,
    },
    {
      status: 'FAILED',
      label: 'Failed / Dead Letter',
      value: stats.FAILED ?? 0,
      hint: 'Permanent error or max retries',
      info: 'Delivery stopped after reaching max retries or a permanent provider error. Click to inspect the error or Requeue.',
      tone: 'critical',
      icon: AlertTriangle,
    },
    {
      status: 'SKIPPED',
      label: 'Suppressed / Skipped',
      value: stats.SKIPPED ?? 0,
      hint: 'Quiet hours or rate limits',
      info: 'Skipped intentionally due to user quiet hours, muted rules, or stale pre-update rows.',
      tone: 'neutral',
      icon: XCircle,
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {cards.map(({ status, label, value, hint, info, tone, icon: Icon, className }) => {
        const active = activeStatus === status;
        const recipe = toneClasses(tone);
        return (
          <div key={status} className={cn('relative', className)}>
            <button
              type="button"
              aria-pressed={active}
              // Total always resets; every other card toggles its own filter.
              onClick={() => onStatusChange(status === 'all' || active ? 'all' : status)}
              className={cn(
                'h-full w-full rounded-lg border p-4 text-left shadow-xs transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                active
                  ? recipe.soft
                  : cn('border-border bg-card hover:bg-muted/50', recipe.hoverBorder)
              )}
            >
              <div className="flex items-center justify-between pb-1.5">
                <span
                  className={cn('text-xs font-semibold', active ? 'text-current' : recipe.text)}
                >
                  {label}
                </span>
                <Icon
                  aria-hidden="true"
                  className={cn('h-4 w-4 shrink-0', active ? 'text-current' : recipe.text)}
                />
              </div>
              <div className="text-2xl font-bold tabular-nums tracking-tight text-foreground">
                {value}
              </div>
              <span className="block pr-6 text-2xs text-muted-foreground">{hint}</span>
            </button>
            <div className="absolute bottom-3 right-3">
              <HelpHint label={`About ${label}`} title={label}>
                {info}
              </HelpHint>
            </div>
          </div>
        );
      })}
    </div>
  );
}
