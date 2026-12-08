'use client';

import { useState } from 'react';
import UserAvatar from '@/components/UserAvatar';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import EmptyState from '@/components/ui/EmptyState';
import { Activity, ChevronDown, ChevronUp, Clock, History } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ActivityTimelineItem = {
  id: string;
  action: string;
  createdAt: Date | string;
  actor?: {
    id?: string;
    name?: string | null;
    email?: string | null;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  details?: unknown;
};

export type ActivityTimelineProps = {
  items: ActivityTimelineItem[];
  emptyTitle?: string;
  emptyDescription?: string;
  className?: string;
  limit?: number;
};

type ActionMeta = {
  label: string;
  variant:
    'default' | 'secondary' | 'outline' | 'danger' | 'success' | 'warning' | 'neutral' | 'info';
  dotClass: string;
};

const KNOWN_ACTION_LABELS = new Map<string, string>([
  ['team.member.added', 'Added team member'],
  ['team.member.removed', 'Removed team member'],
  ['team.member.role.updated', 'Updated member role'],
  ['team.member.notifications.updated', 'Updated alert settings'],
  ['team.lead_updated', 'Updated team lead'],
  ['team.services_assigned', 'Updated service ownership'],
  ['team.updated', 'Updated team details'],
  ['team.created', 'Created team'],
]);

function formatActionMeta(action: string): ActionMeta {
  const normalized = action.toLowerCase();
  const knownLabel = KNOWN_ACTION_LABELS.get(action);
  const label =
    knownLabel ||
    (() => {
      const cleaned = action.replace(/[._-]+/g, ' ').trim();
      return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase() : action;
    })();

  if (normalized.includes('create') || normalized.includes('add')) {
    return { label, variant: 'success', dotClass: 'bg-status-ok' };
  }
  if (normalized.includes('delete') || normalized.includes('remove')) {
    return { label, variant: 'danger', dotClass: 'bg-status-critical' };
  }
  if (
    normalized.includes('update') ||
    normalized.includes('edit') ||
    normalized.includes('change') ||
    normalized.includes('assign')
  ) {
    return { label, variant: 'info', dotClass: 'bg-status-info' };
  }
  return { label, variant: 'secondary', dotClass: 'bg-muted-foreground/50' };
}

function summarizeDetails(details: unknown): string | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
  const parts: string[] = [];
  for (const [key, value] of Object.entries(details)) {
    if (value === null || value === undefined) continue;
    if (key === 'role' && typeof value === 'string') {
      parts.push(`Role: ${value}`);
    } else if (key === 'name' && typeof value === 'string') {
      parts.push(`"${value}"`);
    } else if (key === 'receiveTeamNotifications' && typeof value === 'boolean') {
      parts.push(value ? 'Alerts enabled' : 'Alerts muted');
    } else if (key === 'serviceIds' && Array.isArray(value)) {
      parts.push(`${value.length} ${value.length === 1 ? 'service' : 'services'}`);
    }
    if (parts.length >= 2) break;
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export default function ActivityTimeline({
  items,
  emptyTitle = 'No activity recorded',
  emptyDescription = 'Activity and audit logs will appear here when changes occur.',
  className,
  limit,
}: ActivityTimelineProps) {
  const [expandedItemIds, setExpandedItemIds] = useState<Set<string>>(new Set());

  const toggleExpand = (id: string) => {
    setExpandedItemIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const displayItems = limit ? items.slice(0, limit) : items;

  if (displayItems.length === 0) {
    return (
      <EmptyState
        icon={<History className="h-6 w-6" />}
        title={emptyTitle}
        description={emptyDescription}
        className={className}
      />
    );
  }

  return (
    <ul className={cn('divide-y divide-border/70', className)}>
      {displayItems.map(item => {
        const meta = formatActionMeta(item.action);
        const isExpanded = expandedItemIds.has(item.id);
        const hasDetails = item.details !== null && item.details !== undefined;
        const detailPreview = summarizeDetails(item.details);
        const formattedDate = new Date(item.createdAt).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
        const actorName = item.actor?.name || item.actor?.email || 'System';

        return (
          <li key={item.id} className="px-4 py-2.5 transition-colors hover:bg-muted/30 sm:px-5">
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-x-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={cn('h-1.5 w-1.5 shrink-0 rounded-full', meta.dotClass)}
                />
                {item.actor ? (
                  <UserAvatar
                    userId={item.actor.id || ''}
                    name={actorName}
                    avatarUrl={item.actor.avatarUrl}
                    gender={item.actor.gender}
                    size="xs"
                    className="h-6 w-6 shrink-0"
                    aria-hidden
                  />
                ) : (
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <Activity className="h-3 w-3" aria-hidden="true" />
                  </span>
                )}

                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate text-xs font-semibold text-foreground">
                    {actorName}
                  </span>
                  <Badge variant={meta.variant} size="xs" className="whitespace-nowrap">
                    {meta.label}
                  </Badge>
                  {detailPreview && (
                    <span className="truncate text-xs text-muted-foreground">{detailPreview}</span>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-between gap-2 pl-10 text-xs text-muted-foreground tabular-nums sm:justify-end sm:pl-0">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  {formattedDate}
                </span>
                {hasDetails && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => toggleExpand(item.id)}
                    aria-expanded={isExpanded}
                    className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    <span>Payload</span>
                    {isExpanded ? (
                      <ChevronUp className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3 w-3" aria-hidden="true" />
                    )}
                  </Button>
                )}
              </div>
            </div>

            {isExpanded && hasDetails && (
              <div className="mt-2 ml-10 overflow-x-auto rounded-lg border border-border/60 bg-muted/40 p-2.5 font-mono text-[11px] text-muted-foreground sm:ml-4">
                <pre className="whitespace-pre-wrap break-all">
                  {typeof item.details === 'object'
                    ? JSON.stringify(item.details, null, 2)
                    : String(item.details)}
                </pre>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
