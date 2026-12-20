'use client';

import { useActionState, useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import TimeZoneSelect from './TimeZoneSelect';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { AlertCircle, Calendar, Loader2 } from 'lucide-react';
import type { ScheduleActionState } from '@/lib/schedule-action-errors';
import { HeroCreateSheet, useCreateParamState } from '@/components/patterns/CreateSheet';

type ScheduleCreateFormProps = {
  action: (prevState: ScheduleActionState, formData: FormData) => Promise<ScheduleActionState>;
  canCreate: boolean;
  defaultOpen?: boolean;
};

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      size="sm"
      disabled={pending}
      className="h-9 px-4 text-xs font-semibold cursor-pointer"
    >
      {pending ? (
        <span className="flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Creating...
        </span>
      ) : (
        'Create Schedule'
      )}
    </Button>
  );
}

export default function ScheduleCreateForm({
  action,
  canCreate,
  defaultOpen = false,
}: ScheduleCreateFormProps) {
  const [open, onOpenChange] = useCreateParamState(defaultOpen);
  const formRef = useRef<HTMLFormElement | null>(null);
  const router = useRouter();

  const handleAction = async (prevState: ScheduleActionState, formData: FormData) => {
    const res = await action(prevState, formData);
    if (res?.success) {
      notify.success('Schedule created successfully');
      formRef.current?.reset();
      onOpenChange(false);
      router.refresh();
    } else if (res?.error) {
      notify.error(res.error);
    }
    return res;
  };

  const [state, formAction, pending] = useActionState<ScheduleActionState, FormData>(handleAction, {
    error: undefined,
    success: false,
  });

  if (!canCreate) {
    return null;
  }

  return (
    <HeroCreateSheet
      open={open}
      onOpenChange={onOpenChange}
      dismissDisabled={pending}
      triggerLabel="New schedule"
      title="Create New Schedule"
      description="Define rotation name and base timezone. Layers and participants can be added after creation."
      icon={<Calendar className="h-5 w-5" />}
    >
      <form ref={formRef} action={formAction} className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
          <div className="space-y-1.5">
            <Label htmlFor="name" className="text-xs font-medium text-foreground">
              Schedule Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="name"
              name="name"
              placeholder="e.g. Primary SRE Rotation"
              required
              maxLength={200}
              className="h-10 sm:h-9 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="timeZone" className="text-xs font-medium text-foreground">
              Base Time Zone <span className="text-destructive">*</span>
            </Label>
            <TimeZoneSelect id="timeZone" name="timeZone" defaultValue="UTC" />
          </div>

          <p className="text-2xs text-muted-foreground">
            Rotation layers, handoff windows, and responders are configured on the schedule page
            immediately after creation.
          </p>

          {state?.error && (
            <Alert variant="destructive" className="py-2 text-xs">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          )}
        </div>

        <div className="sticky bottom-0 z-10 flex shrink-0 items-center justify-end gap-2 border-t border-border bg-card px-5 py-3.5 sm:px-6">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => onOpenChange(false)}
            className="h-9 px-4 text-xs font-medium cursor-pointer"
          >
            Cancel
          </Button>
          <SubmitButton />
        </div>
      </form>
    </HeroCreateSheet>
  );
}
