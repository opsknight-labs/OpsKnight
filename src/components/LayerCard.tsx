'use client';

import { useTransition, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import LayerEditSheet from './LayerEditSheet';
import ResponderCombobox, { type ResponderOption } from './ResponderCombobox';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import UserAvatar from '@/components/UserAvatar';
import type { RotationImpact } from '@/lib/schedules/rotation-change-preview';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import { Collapsible, CollapsibleContent } from '@/components/ui/shadcn/collapsible';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/shadcn/alert-dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/shadcn/tooltip';
import {
  Trash2,
  Edit3,
  Loader2,
  Users,
  Clock,
  ArrowUp,
  ArrowDown,
  Layers,
  Info,
  X,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { notify } from '@/lib/toast';

type LayerRestrictions = {
  daysOfWeek?: number[];
  startHour?: number;
  endHour?: number;
};

type LayerCardProps = {
  layer: {
    id: string;
    revision?: number;
    name: string;
    start: Date;
    end: Date | null;
    rotationLengthHours: number;
    shiftLengthHours?: number | null;
    priority?: number;
    restrictions?: LayerRestrictions | null;
    users: Array<{
      userId: string;
      position: number;
      user: { name: string; avatarUrl?: string | null; gender?: string | null };
    }>;
  };
  scheduleId: string;
  timeZone: string;
  users: ResponderOption[];
  canManageSchedules: boolean;
  updateLayer: (layerId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
  deleteLayer: (scheduleId: string, layerId: string) => Promise<{ error?: string } | undefined>;
  addLayerUser: (layerId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
  moveLayerUser: (
    layerId: string,
    userId: string,
    direction: 'up' | 'down'
  ) => Promise<{ error?: string } | undefined>;
  removeLayerUser: (
    layerId: string,
    userId: string,
    timing?: 'next-handoff' | 'now'
  ) => Promise<{ error?: string } | undefined>;
  previewLayerUserRemoval: (layerId: string, userId: string) => Promise<RotationImpact>;
  moveLayerPrecedence: (
    layerId: string,
    direction: 'higher' | 'lower'
  ) => Promise<{ error?: string } | undefined>;
  colorIndex?: number;
  layerPosition: number;
  layerCount: number;
};

const LAYER_COLORS = [
  {
    bg: 'bg-blue-500',
    light: 'bg-blue-500/10',
    text: 'text-blue-700 dark:text-blue-300',
    border: 'border-blue-500/40',
  },
  {
    bg: 'bg-violet-500',
    light: 'bg-violet-500/10',
    text: 'text-violet-700 dark:text-violet-300',
    border: 'border-violet-500/40',
  },
  {
    bg: 'bg-emerald-500',
    light: 'bg-emerald-500/10',
    text: 'text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-500/40',
  },
  {
    bg: 'bg-amber-500',
    light: 'bg-amber-500/10',
    text: 'text-amber-700 dark:text-amber-300',
    border: 'border-amber-500/40',
  },
  {
    bg: 'bg-rose-500',
    light: 'bg-rose-500/10',
    text: 'text-rose-700 dark:text-rose-300',
    border: 'border-rose-500/40',
  },
];

function formatShortTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(date);
}

function getDayName(day: number): string {
  switch (day) {
    case 0:
      return 'Sun';
    case 1:
      return 'Mon';
    case 2:
      return 'Tue';
    case 3:
      return 'Wed';
    case 4:
      return 'Thu';
    case 5:
      return 'Fri';
    case 6:
      return 'Sat';
    default:
      return '';
  }
}

function formatRestrictions(restrictions: LayerRestrictions | null | undefined): string[] {
  if (!restrictions) return [];

  const badges: string[] = [];
  if (restrictions.daysOfWeek && restrictions.daysOfWeek.length > 0) {
    const days = [...restrictions.daysOfWeek].sort((a, b) => a - b);
    const isWeekdays = days.length === 5 && [1, 2, 3, 4, 5].every(d => days.includes(d));
    const isWeekends = days.length === 2 && days.includes(0) && days.includes(6);

    if (isWeekdays) badges.push('Mon-Fri');
    else if (isWeekends) badges.push('Sat-Sun');
    else if (days.length <= 3)
      badges.push(
        days
          .map(d => getDayName(d))
          .filter(Boolean)
          .join(', ')
      );
    else badges.push(`${days.length} days`);
  }

  if (restrictions.startHour != null && restrictions.endHour != null) {
    const start = restrictions.startHour.toString().padStart(2, '0');
    const end = restrictions.endHour.toString().padStart(2, '0');
    badges.push(`${start}:00-${end}:00`);
  } else if (restrictions.startHour != null) {
    badges.push(`from ${restrictions.startHour.toString().padStart(2, '0')}:00`);
  } else if (restrictions.endHour != null) {
    badges.push(`until ${restrictions.endHour.toString().padStart(2, '0')}:00`);
  }

  return badges;
}

function HelpTip({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Layer help"
            className="inline-flex h-4 w-4 cursor-help items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Info className="h-3 w-3" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent
          side="right"
          className="max-w-[250px] border-border bg-popover text-xs text-popover-foreground"
        >
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export default function LayerCard({
  layer,
  scheduleId,
  timeZone,
  users,
  canManageSchedules,
  updateLayer,
  deleteLayer,
  addLayerUser,
  moveLayerUser,
  removeLayerUser,
  previewLayerUserRemoval,
  moveLayerPrecedence,
  colorIndex = 0,
  layerPosition,
  layerCount,
}: LayerCardProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeletingLayer, setIsDeletingLayer] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<{ userId: string; message: string } | null>(
    null
  );
  const [isExpanded, setIsExpanded] = useState(colorIndex === 0);

  const color = LAYER_COLORS[colorIndex % LAYER_COLORS.length];
  const hasResponders = layer.users.length > 0;
  const hasCoverageWindow = Boolean(
    layer.restrictions &&
    (layer.restrictions.daysOfWeek?.length ||
      layer.restrictions.startHour != null ||
      layer.restrictions.endHour != null)
  );
  const layerRole = hasCoverageWindow
    ? 'Business-hours coverage'
    : layerPosition === 0
      ? 'Primary escalation'
      : layerPosition === 1
        ? 'Fallback coverage'
        : `Fallback level ${layerPosition}`;

  const handleDelete = useCallback(() => {
    if (isDeletingLayer) return;
    setIsDeletingLayer(true);
    startTransition(async () => {
      try {
        const result = await deleteLayer(scheduleId, layer.id);
        if (result?.error) {
          notify.error(result.error);
          return;
        }
        notify.success('Layer deleted');
        setShowDeleteConfirm(false);
        router.refresh();
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'Failed to delete layer');
      } finally {
        setIsDeletingLayer(false);
      }
    });
  }, [scheduleId, layer.id, deleteLayer, isDeletingLayer, router]);

  const handleAddUser = useCallback(
    (userId: string) => {
      startTransition(async () => {
        try {
          const formData = new FormData();
          formData.set('userId', userId);
          const result = await addLayerUser(layer.id, formData);
          if (result?.error) {
            notify.error('Responder could not be added', { description: result.error });
          } else {
            notify.success('Responder added');
            router.refresh();
          }
        } catch (error) {
          notify.error(error instanceof Error ? error.message : 'Responder could not be added');
        }
      });
    },
    [layer.id, addLayerUser, router]
  );

  const handleMoveUser = useCallback(
    async (userId: string, direction: 'up' | 'down') => {
      startTransition(async () => {
        try {
          const result = await moveLayerUser(layer.id, userId, direction);
          if (result?.error) {
            notify.error(result.error);
          } else {
            router.refresh();
          }
        } catch (error) {
          notify.error(error instanceof Error ? error.message : 'Failed to reorder responder');
        }
      });
    },
    [layer.id, moveLayerUser, router]
  );

  const removeUser = useCallback(
    async (userId: string, timing: 'next-handoff' | 'now' = 'next-handoff') => {
      try {
        const result = await removeLayerUser(layer.id, userId, timing);
        if (result?.error) {
          notify.error(result.error);
        } else {
          notify.success(
            timing === 'now'
              ? 'Responder removed'
              : 'Responder leaves the rotation at the next handoff'
          );
          router.refresh();
        }
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'Failed to remove responder');
      }
    },
    [layer.id, removeLayerUser, router]
  );

  // Removing a member moves later rotation slots to other people: show that and ask first.
  const handleRemoveUser = useCallback(
    (userId: string) => {
      startTransition(async () => {
        const impact = await previewLayerUserRemoval(layer.id, userId).catch(
          (): RotationImpact => ({
            changed: true,
            message: 'The change to the on-call schedule could not be previewed. Remove anyway?',
          })
        );
        if (impact.changed) setPendingRemoval({ userId, message: impact.message });
        else await removeUser(userId);
      });
    },
    [layer.id, previewLayerUserRemoval, removeUser]
  );

  const handleMovePrecedence = useCallback(
    (direction: 'higher' | 'lower') => {
      startTransition(async () => {
        try {
          const result = await moveLayerPrecedence(layer.id, direction);
          if (result?.error) {
            notify.error(result.error);
            return;
          }
          notify.success('Layer precedence updated');
          router.refresh();
        } catch (error) {
          notify.error(
            error instanceof Error ? error.message : 'Failed to update layer precedence'
          );
        }
      });
    },
    [layer.id, moveLayerPrecedence, router]
  );

  // Parent pages should already supply schedule-wide assignable users. Keep a
  // local guard as defense in depth so this component never offers a current
  // layer member even if reused elsewhere.
  const availableUsers = users.filter(
    user => !layer.users.some(layerUser => layerUser.userId === user.id)
  );

  return (
    <>
      <Card
        id={`layer-${layer.id}`}
        className={cn(
          'overflow-hidden border-l-4 shadow-xs transition-shadow hover:shadow-md',
          color.border
        )}
      >
        <div className={cn('flex items-start justify-between gap-3 p-3', color.light)}>
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-background/70 shadow-xs ring-1 ring-inset ring-black/4 dark:ring-white/8">
              <Layers className={cn('h-4 w-4', color.text)} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-base font-semibold text-foreground">{layer.name}</h3>
                <HelpTip>
                  <p>
                    <strong>Layer:</strong> A rotation pattern that cycles through responders.
                    Multiple layers can run simultaneously.
                  </p>
                </HelpTip>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                <Badge variant="secondary" size="xs">
                  Changes every {layer.rotationLengthHours}h
                </Badge>
                {layer.shiftLengthHours && layer.shiftLengthHours !== layer.rotationLengthHours && (
                  <Badge
                    variant="outline"
                    size="xs"
                    className="border-orange-500/25 bg-orange-500/10 text-orange-700 dark:text-orange-300"
                  >
                    Active for {layer.shiftLengthHours}h
                  </Badge>
                )}
                {layer.restrictions &&
                  (layer.restrictions.daysOfWeek?.length || layer.restrictions.startHour != null) &&
                  formatRestrictions(layer.restrictions).map((badge, index) => (
                    <Badge
                      key={index}
                      variant="outline"
                      size="xs"
                      className="border-purple-500/25 bg-purple-500/10 text-purple-700 dark:text-purple-300"
                    >
                      {badge}
                    </Badge>
                  ))}
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {formatShortTime(new Date(layer.start), timeZone)}
                  {layer.end
                    ? ` - ${formatShortTime(new Date(layer.end), timeZone)}`
                    : ' - Open ended'}
                </span>
                <Badge variant={hasResponders ? 'success' : 'warning'} size="xs" className="gap-1">
                  {hasResponders ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : (
                    <AlertTriangle className="h-3 w-3" />
                  )}
                  {hasResponders ? 'Ready' : 'Needs responders'}
                </Badge>
              </div>
            </div>
          </div>

          {canManageSchedules && (
            <div className="flex items-center gap-1">
              {layerCount > 1 && (
                <div
                  className="mr-1 flex items-center rounded-md border bg-background p-0.5"
                  title="Higher layers take precedence when coverage overlaps"
                >
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleMovePrecedence('higher')}
                    disabled={layerPosition === 0 || isPending}
                    className="h-6 w-6"
                    aria-label={`Move ${layer.name} to higher coverage precedence`}
                  >
                    <ArrowUp className="h-3 w-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleMovePrecedence('lower')}
                    disabled={layerPosition === layerCount - 1 || isPending}
                    className="h-6 w-6"
                    aria-label={`Move ${layer.name} to lower coverage precedence`}
                  >
                    <ArrowDown className="h-3 w-3" />
                  </Button>
                </div>
              )}
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsEditOpen(!isEditOpen)}
                className={cn('h-7 w-7', isEditOpen && 'bg-muted')}
                aria-label={`Edit ${layer.name}`}
              >
                <Edit3 className="h-3 w-3" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setShowDeleteConfirm(true)}
                className="h-7 w-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label={`Delete ${layer.name}`}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
          )}
        </div>

        <CardContent className="p-0">
          {layerCount > 1 && (
            <div
              className={cn('border-t px-3 py-1.5 text-[11px] text-muted-foreground', color.light)}
            >
              <span className="font-medium text-foreground">{layerRole}</span>
              {' · '}precedence{' '}
              <span className="font-medium text-foreground">
                {layerPosition + 1} of {layerCount}
              </span>
              . Higher layers replace lower layers only when both are active.
            </div>
          )}
          <LayerEditSheet
            layer={{
              id: layer.id,
              revision: layer.revision,
              name: layer.name,
              start: new Date(layer.start),
              end: layer.end ? new Date(layer.end) : null,
              rotationLengthHours: layer.rotationLengthHours,
              shiftLengthHours: layer.shiftLengthHours,
              restrictions: layer.restrictions,
            }}
            timeZone={timeZone}
            updateLayer={updateLayer}
            open={isEditOpen}
            onOpenChange={setIsEditOpen}
          />

          <Collapsible open={isExpanded} onOpenChange={setIsExpanded} className="border-t">
            <div className="flex items-center justify-between gap-3 bg-muted/15 px-3 py-2.5">
              <button
                type="button"
                onClick={() => setIsExpanded(value => !value)}
                aria-expanded={isExpanded}
                aria-controls={`layer-responders-${layer.id}`}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left text-xs text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Users className="h-3.5 w-3.5 shrink-0" />
                <span className="font-medium text-foreground">Responders</span>
                <Badge variant="secondary" className="h-4 px-1.5 text-[9px]">
                  {layer.users.length}
                </Badge>
                {!isExpanded && layer.users.length > 0 && (
                  <span className="truncate text-[11px]">
                    {layer.users
                      .slice(0, 2)
                      .map(item => item.user.name)
                      .join(', ')}
                    {layer.users.length > 2 ? ` +${layer.users.length - 2}` : ''}
                  </span>
                )}
                <ChevronDown
                  className={cn(
                    'ml-auto h-4 w-4 shrink-0 transition-transform',
                    isExpanded && 'rotate-180'
                  )}
                />
              </button>
              <div className="ml-2 shrink-0">
                {canManageSchedules && (
                  <ResponderCombobox
                    users={availableUsers}
                    onSelect={handleAddUser}
                    disabled={isPending}
                  />
                )}
              </div>
            </div>

            <CollapsibleContent id={`layer-responders-${layer.id}`}>
              {layer.users.length === 0 ? (
                <div className="px-4 py-5 text-center">
                  <Users className="mx-auto mb-1.5 h-5 w-5 text-muted-foreground/40" />
                  <p className="text-xs font-medium text-muted-foreground">
                    No responders in this rotation
                  </p>
                  {canManageSchedules && (
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      Add an active responder to start coverage.
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-2 px-3 pb-3 pt-2">
                  {layer.users.map((layerUser, index) => (
                    <div
                      key={layerUser.userId}
                      className={cn(
                        'group flex items-center justify-between rounded-lg px-2 py-2 transition-colors hover:bg-muted/40',
                        isPending && 'opacity-50'
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            'flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-bold',
                            index === 0
                              ? `${color.light} ${color.text}`
                              : 'bg-muted text-muted-foreground'
                          )}
                        >
                          {index + 1}
                        </span>
                        <UserAvatar
                          userId={layerUser.userId}
                          name={layerUser.user.name}
                          gender={layerUser.user.gender}
                          avatarUrl={layerUser.user.avatarUrl}
                          size="xs"
                          className="h-6 w-6 shrink-0"
                          aria-hidden
                        />
                        <span className="truncate text-sm font-medium text-foreground">
                          {layerUser.user.name}
                        </span>
                      </div>
                      {canManageSchedules && (
                        <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity group-focus-within:opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleMoveUser(layerUser.userId, 'up')}
                            disabled={index === 0 || isPending}
                            className="h-7 w-7"
                            aria-label={`Move ${layerUser.user.name} up`}
                          >
                            <ArrowUp className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleMoveUser(layerUser.userId, 'down')}
                            disabled={index === layer.users.length - 1 || isPending}
                            className="h-7 w-7"
                            aria-label={`Move ${layerUser.user.name} down`}
                          >
                            <ArrowDown className="h-3 w-3" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleRemoveUser(layerUser.userId)}
                            disabled={isPending}
                            className="h-7 w-7 p-0 rounded-full bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-600 border border-slate-200/80 hover:border-rose-200 transition-colors cursor-pointer dark:bg-zinc-800 dark:hover:bg-rose-950/40 dark:text-zinc-400 dark:hover:text-rose-400 dark:border-zinc-700"
                            aria-label={`Remove ${layerUser.user.name} from ${layer.name}`}
                            title={`Remove ${layerUser.user.name}`}
                          >
                            <X className="h-3.5 w-3.5 stroke-[2.25]" />
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CollapsibleContent>
          </Collapsible>
        </CardContent>
      </Card>

      <AlertDialog
        open={pendingRemoval !== null}
        onOpenChange={open => {
          if (!open) setPendingRemoval(null);
        }}
      >
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove responder from rotation?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingRemoval?.message}
              <span className="mt-2 block">
                By default the person on call finishes their shift and the change starts at the next
                handoff. Remove now only if they cannot cover the current shift.
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="border border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10"
              onClick={() => {
                const userId = pendingRemoval?.userId;
                setPendingRemoval(null);
                if (userId) startTransition(() => removeUser(userId, 'now'));
              }}
            >
              Remove now
            </AlertDialogAction>
            <AlertDialogAction
              onClick={() => {
                const userId = pendingRemoval?.userId;
                setPendingRemoval(null);
                if (userId) startTransition(() => removeUser(userId, 'next-handoff'));
              }}
            >
              Remove at next handoff
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={showDeleteConfirm}
        onOpenChange={nextOpen => {
          if (!nextOpen && isDeletingLayer) return;
          setShowDeleteConfirm(nextOpen);
        }}
      >
        <AlertDialogContent className="max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-4 w-4" aria-hidden />
              Delete Layer
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm">
              Delete <strong>{layer.name}</strong>? This removes all responders from this layer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingLayer} className="h-8 text-xs">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeletingLayer}
              onClick={event => {
                event.preventDefault();
                handleDelete();
              }}
              className="h-8 gap-1.5 bg-destructive text-xs text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeletingLayer && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              {isDeletingLayer ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
