'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/shadcn/sheet';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import { Calendar, Clock, ShieldAlert, User, Users } from 'lucide-react';
import PolicyTargetCombobox from './PolicyTargetCombobox';
import EscalationConditionsEditor, {
  type EditableEscalationCondition,
} from './EscalationConditionsEditor';

type EscalationStep = {
  id: string;
  stepOrder: number;
  delayMinutes: number;
  targetType: 'USER' | 'TEAM' | 'SCHEDULE';
  targetUserId?: string | null;
  targetTeamId?: string | null;
  targetScheduleId?: string | null;
  targetUser?: {
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  targetTeam?: {
    id: string;
    name: string;
    teamLead?: { id: string; name: string; email: string } | null;
  } | null;
  targetSchedule?: { id: string; name: string } | null;
  notifyOnlyTeamLead: boolean;
  notificationChannels: string[];
  conditions?: EditableEscalationCondition[];
};

type EscalationStepEditModalProps = {
  step: EscalationStep;
  isOpen: boolean;
  onClose: () => void;
  users: Array<{
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  }>;
  teams: Array<{ id: string; name: string }>;
  schedules: Array<{ id: string; name: string }>;
  updateStep: (stepId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
};

const DELAY_PRESETS = [0, 5, 10, 15, 20, 30];
const PERSONAL_NOTIFICATION_CHANNELS = ['EMAIL', 'SMS', 'VOICE', 'PUSH', 'WHATSAPP'] as const;

export default function EscalationStepEditModal({
  step,
  isOpen,
  onClose,
  users,
  teams,
  schedules,
  updateStep,
}: EscalationStepEditModalProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [targetType, setTargetType] = useState<'USER' | 'TEAM' | 'SCHEDULE'>(step.targetType);
  const [targetUserId, setTargetUserId] = useState<string>(
    step.targetUserId || step.targetUser?.id || ''
  );
  const [targetTeamId, setTargetTeamId] = useState<string>(
    step.targetTeamId || step.targetTeam?.id || ''
  );
  const [targetScheduleId, setTargetScheduleId] = useState<string>(
    step.targetScheduleId || step.targetSchedule?.id || ''
  );
  const hasSelectedTarget =
    (targetType === 'USER' && Boolean(targetUserId)) ||
    (targetType === 'TEAM' && Boolean(targetTeamId)) ||
    (targetType === 'SCHEDULE' && Boolean(targetScheduleId));
  const [delayMinutes, setDelayMinutes] = useState<number>(step.delayMinutes);
  const [notifyOnlyTeamLead, setNotifyOnlyTeamLead] = useState<boolean>(step.notifyOnlyTeamLead);
  const [notificationChannels, setNotificationChannels] = useState<string[]>(
    step.notificationChannels?.length > 0
      ? step.notificationChannels
      : [...PERSONAL_NOTIFICATION_CHANNELS]
  );
  const [conditions, setConditions] = useState<EditableEscalationCondition[]>(
    step.conditions ?? []
  );

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData();
    formData.append('targetType', targetType);
    if (targetType === 'USER') formData.append('targetUserId', targetUserId);
    if (targetType === 'TEAM') {
      formData.append('targetTeamId', targetTeamId);
      formData.append('notifyOnlyTeamLead', notifyOnlyTeamLead ? 'true' : 'false');
    }
    if (targetType === 'SCHEDULE') formData.append('targetScheduleId', targetScheduleId);
    formData.append('delayMinutes', String(delayMinutes));
    formData.append('notificationChannelsSubmitted', 'true');
    notificationChannels.forEach(channel => formData.append('notificationChannels', channel));
    formData.append('conditionsSubmitted', 'true');
    formData.append('conditions', JSON.stringify(conditions));

    startTransition(async () => {
      try {
        const result = await updateStep(step.id, formData);
        if (result?.error) {
          notify.error(result.error);
        } else {
          notify.success(`Step ${step.stepOrder + 1} updated successfully`);
          onClose();
          router.refresh();
        }
      } catch (error) {
        notify.error(error instanceof Error ? error.message : 'Failed to update step');
      }
    });
  };

  return (
    <Sheet open={isOpen} onOpenChange={open => !open && !isPending && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b border-border px-6 py-5 pr-12 text-left">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <SheetTitle className="text-base font-bold">
                Edit Escalation Step {step.stepOrder + 1}
              </SheetTitle>
              <SheetDescription className="text-xs text-muted-foreground">
                Configure who gets notified and the wait before this step. Conditions that fail or
                targets without eligible responders skip immediately.
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            {/* Target Type */}
            <div className="space-y-1.5">
              <Label htmlFor={`edit-step-target-type-${step.id}`} className="text-xs font-semibold">
                Target Type
              </Label>
              <Select
                value={targetType}
                onValueChange={(val: 'USER' | 'TEAM' | 'SCHEDULE') => setTargetType(val)}
                disabled={isPending}
              >
                <SelectTrigger id={`edit-step-target-type-${step.id}`} className="h-9 text-xs">
                  <SelectValue placeholder="Select target type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="USER">
                    <div className="flex items-center gap-2">
                      <User className="h-3.5 w-3.5 text-blue-500" />
                      Specific User
                    </div>
                  </SelectItem>
                  <SelectItem value="TEAM">
                    <div className="flex items-center gap-2">
                      <Users className="h-3.5 w-3.5 text-purple-500" />
                      Team
                    </div>
                  </SelectItem>
                  <SelectItem value="SCHEDULE">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-3.5 w-3.5 text-emerald-500" />
                      On-Call Schedule
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Target Selector */}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                {targetType === 'USER' && 'Responder'}
                {targetType === 'TEAM' && 'Team'}
                {targetType === 'SCHEDULE' && 'On-Call Schedule'}
              </Label>

              {targetType === 'USER' && (
                <PolicyTargetCombobox
                  targetType="USER"
                  name="targetUserId"
                  users={users}
                  selectedValue={targetUserId}
                  onSelect={setTargetUserId}
                  disabled={isPending}
                  required
                />
              )}

              {targetType === 'TEAM' && (
                <div className="space-y-2.5">
                  <PolicyTargetCombobox
                    targetType="TEAM"
                    name="targetTeamId"
                    teams={teams}
                    selectedValue={targetTeamId}
                    onSelect={setTargetTeamId}
                    disabled={isPending}
                    required
                  />

                  <div className="flex items-center space-x-2 pt-1">
                    <Checkbox
                      id="notifyOnlyTeamLead"
                      checked={notifyOnlyTeamLead}
                      onCheckedChange={checked => setNotifyOnlyTeamLead(Boolean(checked))}
                      disabled={isPending}
                    />
                    <label
                      htmlFor="notifyOnlyTeamLead"
                      className="cursor-pointer text-xs font-normal leading-none text-muted-foreground"
                    >
                      Only notify the team lead instead of all team members
                    </label>
                  </div>
                </div>
              )}

              {targetType === 'SCHEDULE' && (
                <PolicyTargetCombobox
                  targetType="SCHEDULE"
                  name="targetScheduleId"
                  schedules={schedules}
                  selectedValue={targetScheduleId}
                  onSelect={setTargetScheduleId}
                  disabled={isPending}
                  required
                />
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Notification Channels</Label>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {PERSONAL_NOTIFICATION_CHANNELS.map(value => (
                  <label key={value} className="flex items-center gap-2">
                    <Checkbox
                      checked={notificationChannels.includes(value)}
                      onCheckedChange={checked =>
                        setNotificationChannels(current =>
                          checked
                            ? [...new Set([...current, value])]
                            : current.filter(item => item !== value)
                        )
                      }
                      disabled={isPending}
                    />
                    {value === 'VOICE'
                      ? 'Voice Call'
                      : value === 'WHATSAPP'
                        ? 'WhatsApp'
                        : value === 'SMS'
                          ? 'SMS'
                          : value[0] + value.slice(1).toLowerCase()}
                  </label>
                ))}
              </div>
            </div>

            {/* Delay Minutes & Quick Presets */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <Label
                  htmlFor={`edit-step-delay-${step.id}`}
                  className="flex items-center gap-1.5 text-xs font-semibold"
                >
                  <Clock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  Wait Time (Minutes)
                </Label>
                <span className="text-xs font-semibold text-primary">
                  {delayMinutes === 0 ? 'Immediately' : `+${delayMinutes}m wait`}
                </span>
              </div>

              <Input
                id={`edit-step-delay-${step.id}`}
                type="number"
                min="0"
                value={delayMinutes}
                onChange={e => setDelayMinutes(Math.max(0, parseInt(e.target.value) || 0))}
                required
                disabled={isPending}
                className="h-9 text-xs"
              />

              {/* Quick Preset Buttons */}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {DELAY_PRESETS.map(preset => (
                  <Button
                    key={preset}
                    type="button"
                    size="sm"
                    disabled={isPending}
                    variant={delayMinutes === preset ? 'default' : 'outline'}
                    className="h-7 rounded-lg px-2.5 text-xs"
                    onClick={() => setDelayMinutes(preset)}
                  >
                    {preset === 0 ? '0m (Immediate)' : `${preset}m`}
                  </Button>
                ))}
              </div>
              <p className="text-2xs text-muted-foreground">
                {step.stepOrder === 0
                  ? 'Step 1 triggers immediately upon incident creation when set to 0m.'
                  : `Responders at this step are notified after ${delayMinutes} minutes if previous steps are unacknowledged.`}
              </p>
            </div>

            <EscalationConditionsEditor
              value={conditions}
              onChange={setConditions}
              disabled={isPending}
            />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border bg-muted/30 px-6 py-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={isPending}
              className="h-9 text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isPending || !hasSelectedTarget}
              className="h-9 text-xs font-medium"
            >
              {isPending ? 'Saving...' : 'Save Step Changes'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
