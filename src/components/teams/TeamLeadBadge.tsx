import { AlertTriangle } from 'lucide-react';
import UserAvatar from '@/components/UserAvatar';
import { toneClasses } from '@/components/patterns';
import { cn } from '@/lib/utils';

type TeamLeadBadgeProps = {
  lead?: {
    id: string;
    name: string;
    email?: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  className?: string;
  size?: 'sm' | 'md';
};

/** Lead avatar + name pill, or an elevated "No lead" indicator when unassigned. */
export default function TeamLeadBadge({ lead, className, size = 'sm' }: TeamLeadBadgeProps) {
  if (!lead) {
    return (
      <span
        className={cn(
          'inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-semibold',
          toneClasses('elevated').soft,
          className
        )}
      >
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
        No lead
      </span>
    );
  }

  const isSmall = size === 'sm';

  return (
    <div
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 rounded-full border border-border bg-muted/40 py-0.5 pl-0.5 pr-2.5 shrink-0',
        isSmall ? 'text-xs' : 'text-xs',
        className
      )}
    >
      <UserAvatar
        userId={lead.id}
        avatarUrl={lead.avatarUrl}
        name={lead.name}
        gender={lead.gender}
        size="xs"
        aria-hidden
        className={cn(isSmall ? 'h-5 w-5' : 'h-6 w-6', 'shrink-0')}
      />
      <span className="truncate font-medium text-foreground max-w-[140px] sm:max-w-[180px]">
        {lead.name}
      </span>
      <span className="shrink-0 text-[11px] text-muted-foreground">· Lead</span>
    </div>
  );
}
