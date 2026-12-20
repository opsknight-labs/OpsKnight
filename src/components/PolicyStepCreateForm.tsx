'use client';

import { useTransition, useState } from 'react';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/shadcn/sheet';
import { Clock, Plus } from 'lucide-react';
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import { toneClasses } from '@/components/patterns';
import { cn } from '@/lib/utils';
import PolicyTargetCombobox from '@/components/policies/PolicyTargetCombobox';
import EscalationConditionsEditor, {
  type EditableEscalationCondition,
} from '@/components/policies/EscalationConditionsEditor';

const DELAY_PRESETS = [0, 5, 10, 15, 30] as const;

type PolicyStepCreateFormProps = {
  policyId: string;
  users: Array<{
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  }>;
  teams: Array<{ id: string; name: string }>;
  schedules: Array<{ id: string; name: string }>;
  addStep: (policyId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
};

export default function PolicyStepCreateForm({
  policyId,
  users,
  teams,
  schedules,
  addStep,
}: PolicyStepCreateFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showForm, setShowForm] = useState(false);
  const [targetType, setTargetType] = useState<'USER' | 'TEAM' | 'SCHEDULE'>('USER');
  const [conditions, setConditions] = useState<EditableEscalationCondition[]>([]);
  const [targetId, setTargetId] = useState('');
  const [delayMinutes, setDelayMinutes] = useState(0);
  const [notifyOnlyTeamLead, setNotifyOnlyTeamLead] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    formData.set('conditions', JSON.stringify(conditions));
    formData.set('delayMinutes', String(delayMinutes));
    formData.set('notifyOnlyTeamLead', notifyOnlyTeamLead ? 'true' : 'false');
    startTransition(async () => {
      try {
        const result = await addStep(policyId, formData);
        if (result?.error) {
          notify.error(result.error);
        } else {
          notify.success('Escalation step added successfully');
          setShowForm(false);
          router.refresh();
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        notify.error(errorMessage || 'Failed to add step');
      }
    });
  };

  const handleOpenChange = (next: boolean) => {
    if (!next && isPending) return;
    setShowForm(next);
    if (next) {
      setTargetType('USER');
      setTargetId('');
      setDelayMinutes(0);
      setNotifyOnlyTeamLead(false);
      setConditions([]);
    }
  };

  return (
    <Sheet open={showForm} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        <Button type="button" size="sm" className="h-8 gap-1.5 text-xs">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add Escalation Step
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b border-border px-6 py-5 pr-12 text-left">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Clock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <SheetTitle className="text-lg font-semibold">Add escalation step</SheetTitle>
              <SheetDescription className="text-xs text-muted-foreground">
                Pick a target responder, delay window, and alert channels for this step.
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label htmlFor="create-step-target-type" className="text-xs font-semibold">
                Target Type
              </Label>
              <Select
                name="targetType"
                value={targetType}
                onValueChange={(val: 'USER' | 'TEAM' | 'SCHEDULE') => {
                  setTargetType(val);
                  setTargetId('');
                  if (val !== 'TEAM') setNotifyOnlyTeamLead(false);
                }}
                disabled={isPending}
              >
                <SelectTrigger id="create-step-target-type" className="h-9 bg-card text-xs">
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="USER" className="text-xs">
                    Specific User
                  </SelectItem>
                  <SelectItem value="TEAM" className="text-xs">
                    Team
                  </SelectItem>
                  <SelectItem value="SCHEDULE" className="text-xs">
                    On-Call Schedule
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {targetType === 'USER' && 'Page an individual responder'}
                {targetType === 'TEAM' && 'Page members of an operational team'}
                {targetType === 'SCHEDULE' && 'Page the responder currently on call'}
              </p>
            </div>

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
                  onSelect={setTargetId}
                  users={users}
                  disabled={isPending}
                  required
                />
              )}

              {targetType === 'TEAM' && (
                <div className="space-y-2.5">
                  <PolicyTargetCombobox
                    targetType="TEAM"
                    name="targetTeamId"
                    onSelect={setTargetId}
                    teams={teams}
                    disabled={isPending}
                    required
                  />
                  <div className="flex items-center gap-2 pt-0.5">
                    <Checkbox
                      id="create-notifyOnlyTeamLead"
                      checked={notifyOnlyTeamLead}
                      onCheckedChange={checked => setNotifyOnlyTeamLead(Boolean(checked))}
                      disabled={isPending}
                    />
                    <label
                      htmlFor="create-notifyOnlyTeamLead"
                      className="cursor-pointer text-xs text-muted-foreground"
                    >
                      Only notify the team lead instead of all team members
                    </label>
                  </div>
                </div>
              )}

              {targetType === 'SCHEDULE' && (
                <div className="space-y-1.5">
                  <PolicyTargetCombobox
                    targetType="SCHEDULE"
                    name="targetScheduleId"
                    onSelect={setTargetId}
                    schedules={schedules}
                    disabled={isPending}
                    required
                  />
                  <p className={cn('text-xs', toneClasses('elevated').text)}>
                    Schedule timezone controls shift handoff timing.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="create-step-delay-minutes" className="text-xs font-semibold">
                  Wait Time (Minutes)
                </Label>
                <span className="text-xs font-semibold text-primary">
                  {delayMinutes === 0 ? 'Immediately' : `+${delayMinutes}m wait`}
                </span>
              </div>
              <Input
                id="create-step-delay-minutes"
                name="delayMinutes"
                type="number"
                min="0"
                value={delayMinutes}
                onChange={e => setDelayMinutes(Math.max(0, parseInt(e.target.value, 10) || 0))}
                required
                disabled={isPending}
                className="h-9 bg-card text-xs tabular-nums"
              />
              <div className="flex flex-wrap gap-1.5">
                {DELAY_PRESETS.map(preset => (
                  <Button
                    key={preset}
                    type="button"
                    size="sm"
                    variant={delayMinutes === preset ? 'default' : 'outline'}
                    onClick={() => setDelayMinutes(preset)}
                    disabled={isPending}
                    className="h-7 rounded-md px-2.5 text-xs"
                  >
                    {preset === 0 ? '0m (Immediate)' : `${preset}m`}
                  </Button>
                ))}
              </div>
            </div>

            <EscalationConditionsEditor
              value={conditions}
              onChange={setConditions}
              disabled={isPending}
            />

            <div className="space-y-2">
              <Label className="text-xs font-semibold">Notification Channels</Label>
              <input type="hidden" name="notificationChannelsSubmitted" value="true" />
              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  ['EMAIL', 'Email'],
                  ['SMS', 'SMS'],
                  ['VOICE', 'Voice Call'],
                  ['PUSH', 'Push'],
                  ['WHATSAPP', 'WhatsApp'],
                ].map(([value, label]) => (
                  <label key={value} className="flex min-h-8 items-center gap-2">
                    <Checkbox
                      name="notificationChannels"
                      value={value}
                      defaultChecked
                      disabled={isPending}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Only channels also enabled by the responder will be used.
              </p>
            </div>
          </div>

          <SheetFooter className="flex-row gap-2 border-t border-border bg-card px-6 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowForm(false)}
              disabled={isPending}
              className="flex-1"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending || !targetId} className="flex-1">
              {isPending ? 'Adding...' : 'Add Step'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
