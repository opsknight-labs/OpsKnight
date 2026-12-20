'use client';

import { useState, useTransition } from 'react';
import { cn } from '@/lib/utils';
import { toneClasses } from '@/components/patterns';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import {
  MoreHorizontal,
  Clock,
  User,
  Users,
  Calendar,
  ArrowDown,
  Trash2,
  ArrowUp,
  Edit2,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { notify } from '@/lib/toast';
import UserAvatar from '@/components/UserAvatar';
import EscalationStepEditModal from './EscalationStepEditModal';
import StepOutcomeStrip from './StepOutcomeStrip';
import type { PolicyStepStat } from '@/lib/intelligence/ops-insights/policy-intelligence';
import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';
import { inFlightDeleteNotice } from './InFlightEscalationConfirm';
import { useInFlightEscalationGuard } from './useInFlightEscalationGuard';

type EscalationStep = {
  id: string;
  stepOrder: number;
  delayMinutes: number;
  targetType: 'USER' | 'TEAM' | 'SCHEDULE';
  targetUserId?: string | null;
  targetTeamId?: string | null;
  targetScheduleId?: string | null;
  targetUser: {
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  targetTeam: {
    id: string;
    name: string;
    teamLead?: { id: string; name: string; email: string } | null;
  } | null;
  targetSchedule: { id: string; name: string } | null;
  notifyOnlyTeamLead: boolean;
  notificationChannels: string[];
  conditions?: import('./EscalationConditionsEditor').EditableEscalationCondition[];
};

type EscalationStepItemProps = {
  step: EscalationStep;
  policyId: string;
  canManage: boolean;
  isFirst: boolean;
  isLast: boolean;
  updateStep: (stepId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
  deleteStep: (stepId: string) => Promise<{ error?: string } | undefined>;
  moveStep: (stepId: string, direction: 'up' | 'down') => Promise<{ error?: string } | undefined>;
  /** Open incidents mid-escalation on this policy, read when the operator moves or deletes a step. */
  countInFlight: () => Promise<number>;
  users?: Array<{
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  }>;
  teams?: Array<{ id: string; name: string }>;
  schedules?: Array<{ id: string; name: string }>;
  /** Last 30 days at this step, from escalation insights; absent while they are off. */
  stat?: PolicyStepStat;
  /** "Apply suggestion": open the editor once with this wait filled in. Nothing saves until the person does. */
  suggestedDelayMinutes?: number;
  cumulativeMinutes?: number;
};

function formatConditionSummary(
  condition: NonNullable<EscalationStep['conditions']>[number]
): string {
  const field =
    condition.field === 'SUPPORT_HOURS_STATE'
      ? 'Hours'
      : condition.field === 'PRIORITY'
        ? 'Priority'
        : 'Urgency';
  const op = condition.operator === 'NOT_IN' || condition.operator === 'NOT_EQUALS' ? '≠' : '=';
  return `${field} ${op} ${condition.values.join(', ')}`;
}

function formatChannelLabel(channel: string): string {
  switch (channel) {
    case 'VOICE':
      return 'Voice';
    case 'WHATSAPP':
      return 'WhatsApp';
    case 'SMS':
      return 'SMS';
    case 'PUSH':
      return 'Push';
    case 'EMAIL':
    default:
      return 'Email';
  }
}

export default function EscalationStepItem({
  step,
  policyId: _policyId,
  canManage,
  isFirst,
  isLast,
  updateStep,
  deleteStep,
  moveStep,
  countInFlight,
  users = [],
  teams = [],
  schedules = [],
  stat,
  suggestedDelayMinutes,
  cumulativeMinutes,
}: EscalationStepItemProps) {
  const [isPending, startTransition] = useTransition();
  const [suggestion, setSuggestion] = useState(canManage ? suggestedDelayMinutes : undefined);
  const [isEditOpen, setIsEditOpen] = useState(suggestion !== undefined);

  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [inFlight, setInFlight] = useState(0);
  const { guard, dialog: inFlightDialog } = useInFlightEscalationGuard(countInFlight);

  const runMove = (direction: 'up' | 'down') => {
    startTransition(async () => {
      const res = await moveStep(step.id, direction);
      if (res?.error) {
        notify.error(res.error);
      }
    });
  };
  const handleMove = (direction: 'up' | 'down') => {
    startTransition(() => guard('move', () => runMove(direction)));
  };
  const [loadingDelete, setLoadingDelete] = useState(false);
  const openDelete = async () => {
    if (isPending || loadingDelete) return;
    setLoadingDelete(true);
    try {
      setInFlight(await countInFlight());
    } catch {
      setInFlight(0);
    } finally {
      setLoadingDelete(false);
    }
    setIsDeleteOpen(true);
  };

  // Helper to get target label and icon
  const getTargetInfo = () => {
    if (step.targetType === 'USER' && step.targetUser) {
      return {
        icon: <User className="h-4 w-4" />,
        label: step.targetUser.name,
        subLabel: step.targetUser.email,
      };
    }
    if (step.targetType === 'TEAM' && step.targetTeam) {
      return {
        icon: <Users className="h-4 w-4" />,
        label: step.targetTeam.name,
        subLabel: step.notifyOnlyTeamLead ? 'Notify Team Lead Only' : 'Notify All Members',
      };
    }
    if (step.targetType === 'SCHEDULE' && step.targetSchedule) {
      return {
        icon: <Calendar className="h-4 w-4" />,
        label: step.targetSchedule.name,
        subLabel: 'On-Call Schedule',
      };
    }
    return {
      icon: <Clock className="h-4 w-4" />,
      label: 'Unknown Target',
      subLabel: 'Configuration error',
    };
  };

  const { icon, label, subLabel } = getTargetInfo();
  const hasCustomChannels =
    step.notificationChannels.length > 0 && step.notificationChannels.length < 5;
  const hasConditions = (step.conditions?.length ?? 0) > 0;

  return (
    <>
      <div className="flex items-stretch gap-3.5 sm:gap-4">
        {/* Step Number Circle + per-step connector (stops cleanly at the last step) */}
        <div className="relative flex w-8 shrink-0 flex-col items-center pt-4">
          <div
            className={cn(
              'relative z-10 flex h-8 w-8 items-center justify-center rounded-full border bg-card text-sm font-bold shadow-2xs',
              step.stepOrder === 0
                ? 'border-primary text-primary'
                : 'border-border text-muted-foreground'
            )}
          >
            {step.stepOrder + 1}
          </div>
          {!isLast && (
            <span
              aria-hidden="true"
              className="absolute top-12 -bottom-8 left-1/2 w-px -translate-x-1/2 bg-border"
            />
          )}
        </div>

        {/* Card Content */}
        <div
          className={cn(
            'group relative flex-1 rounded-xl border border-border bg-card shadow-2xs transition-colors',
            'hover:border-foreground/25'
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 md:p-4">
            <div className="flex min-w-0 items-center gap-3.5 sm:gap-4">
              {/* Avatar/Icon */}
              <div className="shrink-0">
                {step.targetType === 'USER' && step.targetUser ? (
                  <UserAvatar
                    userId={step.targetUser.id}
                    name={step.targetUser.name}
                    avatarUrl={step.targetUser.avatarUrl}
                    gender={step.targetUser.gender}
                    size="md"
                    aria-hidden
                  />
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    {icon}
                  </div>
                )}
              </div>

              {/* Info */}
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold leading-tight text-foreground">
                  {label}
                </div>
                <div className="mt-0.5 truncate text-xs text-muted-foreground">{subLabel}</div>
                {(hasConditions || hasCustomChannels) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {step.conditions?.map((cond, condIdx) => (
                      <span
                        key={`${cond.field}-${condIdx}`}
                        className={cn(
                          'inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium',
                          toneClasses('info').soft
                        )}
                      >
                        {formatConditionSummary(cond)}
                      </span>
                    ))}
                    {hasCustomChannels && (
                      <span className="inline-flex items-center rounded-md border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        Channels: {step.notificationChannels.map(formatChannelLabel).join(', ')}
                      </span>
                    )}
                  </div>
                )}
                <StepOutcomeStrip stat={stat} />
              </div>
            </div>

            {/* Meta & Actions */}
            <div className="flex items-center gap-2 sm:gap-3">
              {typeof cumulativeMinutes === 'number' && cumulativeMinutes > step.delayMinutes && (
                <span className="hidden text-[11px] font-medium text-muted-foreground tabular-nums sm:inline">
                  T+{cumulativeMinutes}m
                </span>
              )}
              {/* Delay Badge */}
              {canManage ? (
                <button
                  type="button"
                  onClick={() => setIsEditOpen(true)}
                  aria-label={
                    step.delayMinutes > 0
                      ? `Edit delay (currently wait ${step.delayMinutes} minutes)`
                      : 'Edit delay (currently immediate)'
                  }
                  title="Click to edit step delay"
                  className="inline-flex items-center rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {step.delayMinutes > 0 ? (
                    <Badge
                      variant="outline"
                      className="cursor-pointer border-border bg-muted/50 font-normal text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <Clock className="mr-1.5 h-3 w-3 text-muted-foreground" aria-hidden="true" />
                      Wait {step.delayMinutes}m
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className={cn(
                        'cursor-pointer font-medium transition-colors hover:opacity-90',
                        toneClasses('ok').soft
                      )}
                    >
                      Immediately
                    </Badge>
                  )}
                </button>
              ) : step.delayMinutes > 0 ? (
                <Badge
                  variant="outline"
                  className="border-border bg-muted/50 font-normal text-muted-foreground"
                >
                  <Clock className="mr-1.5 h-3 w-3 text-muted-foreground" aria-hidden="true" />
                  Wait {step.delayMinutes}m
                </Badge>
              ) : (
                <Badge variant="outline" className={cn('font-medium', toneClasses('ok').soft)}>
                  Immediately
                </Badge>
              )}

              {canManage && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 p-0 rounded-full text-muted-foreground hover:text-foreground"
                      aria-label={`Actions for step ${step.stepOrder + 1}`}
                    >
                      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setIsEditOpen(true)}>
                      <Edit2 /> Edit Step
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={isFirst || isPending}
                      onClick={() => handleMove('up')}
                    >
                      <ArrowUp /> Move Up
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={isLast || isPending}
                      onClick={() => handleMove('down')}
                    >
                      <ArrowDown /> Move Down
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => void openDelete()}>
                      <Trash2 /> Delete Step
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
        </div>
      </div>

      <DeleteConfirmDialog
        open={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
        title={`Delete step ${step.stepOrder + 1}?`}
        description={`Incidents on this policy will no longer escalate to this step's target. This cannot be undone.${
          inFlight > 0 ? ` ${inFlightDeleteNotice(inFlight)}` : ''
        }`}
        confirmText="Delete step"
        onConfirm={() => deleteStep(step.id)}
      />

      {inFlightDialog}

      {/* Edit Modal */}
      {isEditOpen && (
        <EscalationStepEditModal
          step={suggestion === undefined ? step : { ...step, delayMinutes: suggestion }}
          isOpen={isEditOpen}
          onClose={() => {
            setIsEditOpen(false);
            setSuggestion(undefined);
          }}
          users={users}
          teams={teams}
          schedules={schedules}
          updateStep={updateStep}
        />
      )}
    </>
  );
}
