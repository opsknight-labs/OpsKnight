'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import type { ScheduleActionState } from '@/lib/schedule-action-errors';
import type { OverrideStatus } from '@/lib/schedules/detail-view-model';
import { formatDateTime } from '@/lib/timezone';
import ConfirmDialog from './ConfirmDialog';
import UserAvatar from './UserAvatar';
import { Card } from '@/components/ui/shadcn/card';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { ArrowRight, Loader2, Plus, Repeat2, Trash2, CalendarClock } from 'lucide-react';
import EmptyState from '@/components/ui/EmptyState';
import { cn } from '@/lib/utils';

export type PresentedOverride = {
  id: string;
  start: Date;
  end: Date;
  userId: string;
  replacesUserId: string | null;
  user: { name: string; avatarUrl?: string | null; gender?: string | null };
  replacesUser: { name: string } | null;
};

type OverrideListProps = {
  overrides: PresentedOverride[];
  scheduleId: string;
  canDeleteOverride: boolean;
  deleteOverride: (
    scheduleId: string,
    overrideId: string
  ) => Promise<ScheduleActionState | undefined>;
  timeZone: string;
  status: OverrideStatus;
  emptyMessage: string;
};

// The past list sits right under the active one; a generic title there read as "nothing active".
function emptyTitle(status: OverrideStatus): string {
  if (status === 'ACTIVE') return 'No active overrides';
  if (status === 'UPCOMING') return 'No upcoming overrides';
  return 'No past overrides';
}

function getStatusVariant(status: OverrideStatus): 'success' | 'warning' | 'secondary' {
  if (status === 'ACTIVE') return 'success';
  if (status === 'UPCOMING') return 'warning';
  return 'secondary';
}

export default function OverrideList({
  overrides,
  scheduleId,
  canDeleteOverride,
  deleteOverride,
  timeZone,
  status,
  emptyMessage,
}: OverrideListProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [deleteOverrideId, setDeleteOverrideId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDelete = (overrideId: string) => {
    setDeleteOverrideId(null);
    setDeletingId(overrideId);
    startTransition(async () => {
      try {
        const result = await deleteOverride(scheduleId, overrideId);
        if (result?.error) {
          notify.error(result);
          return;
        }
        // An override that is already running is ended, not deleted (its past coverage stays in history).
        notify.success(
          status === 'ACTIVE' ? 'Override ended successfully.' : 'Override deleted successfully.'
        );
        router.refresh();
      } catch (error) {
        notify.error(error);
      } finally {
        setDeletingId(null);
      }
    });
  };

  if (overrides.length === 0) {
    return (
      <EmptyState
        icon={<CalendarClock className="h-6 w-6 text-muted-foreground/60" />}
        title={emptyTitle(status)}
        description={
          emptyMessage || 'Temporary coverage shifts and substitutions will appear here.'
        }
        size="sm"
      />
    );
  }

  return (
    <>
      <div className="space-y-3">
        {overrides.map(override => {
          const isReplacement = Boolean(override.replacesUserId);
          return (
            <Card
              key={override.id}
              className={cn(
                'border-l-4 p-4 shadow-xs transition-colors hover:bg-muted/20',
                status === 'ACTIVE' && 'border-l-emerald-500',
                status === 'UPCOMING' && 'border-l-amber-500',
                status === 'COMPLETED' && 'border-l-muted-foreground/30'
              )}
            >
              <div className="flex items-start gap-3">
                <UserAvatar
                  userId={override.userId}
                  avatarUrl={override.user.avatarUrl}
                  gender={override.user.gender}
                  name={override.user.name}
                  size="sm"
                  className="h-9 w-9"
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{override.user.name}</p>
                    <Badge variant={isReplacement ? 'outline' : 'secondary'} size="xs">
                      {isReplacement ? (
                        <span className="inline-flex items-center gap-1">
                          <Repeat2 className="h-3 w-3" /> Replacement
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <Plus className="h-3 w-3" /> Extra coverage
                        </span>
                      )}
                    </Badge>
                    <Badge variant={getStatusVariant(status)} size="xs">
                      {status.toLowerCase()}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatDateTime(override.start, timeZone, {
                      format: 'short',
                      includeTimeZone: true,
                    })}
                    <ArrowRight className="mx-1 inline h-3 w-3" aria-hidden />
                    {formatDateTime(override.end, timeZone, {
                      format: 'short',
                      includeTimeZone: true,
                    })}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {isReplacement
                      ? `${status === 'COMPLETED' ? 'Replaced' : 'Replaces'} ${override.replacesUser?.name ?? 'a scheduled responder'}`
                      : 'Adds coverage without removing scheduled responders'}
                  </p>
                </div>
                {/* A finished override is history: analytics and past on-call lookups read it. */}
                {canDeleteOverride && status !== 'COMPLETED' && (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setDeleteOverrideId(override.id)}
                    disabled={isPending}
                    aria-label={`${status === 'ACTIVE' ? 'End' : 'Delete'} override for ${override.user.name}`}
                    className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    {deletingId === override.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    ) : (
                      <Trash2 className="h-4 w-4" aria-hidden />
                    )}
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {deleteOverrideId && (
        <ConfirmDialog
          isOpen
          title={status === 'ACTIVE' ? 'End override now' : 'Delete override'}
          message={
            status === 'ACTIVE'
              ? 'End this override now? Coverage returns to the remaining schedule immediately, and the time it already covered stays in the schedule history.'
              : 'Delete this override? Effective coverage will immediately return to the remaining schedule.'
          }
          confirmText={status === 'ACTIVE' ? 'End override' : 'Delete override'}
          cancelText="Keep override"
          variant="danger"
          onConfirm={() => handleDelete(deleteOverrideId)}
          onCancel={() => setDeleteOverrideId(null)}
        />
      )}
    </>
  );
}
