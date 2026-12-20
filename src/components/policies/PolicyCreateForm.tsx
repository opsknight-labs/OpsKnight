'use client';

import { useActionState, useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { AlertCircle, Loader2, ShieldAlert } from 'lucide-react';
import type { PolicyFormState } from '@/app/(app)/policies/actions';
import { HeroCreateSheet, useCreateParamState } from '@/components/patterns/CreateSheet';

type PolicyCreateFormProps = {
  action: (prevState: PolicyFormState, formData: FormData) => Promise<PolicyFormState>;
  canCreate?: boolean;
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
        'Create Policy'
      )}
    </Button>
  );
}

export default function PolicyCreateForm({
  action,
  canCreate = true,
  defaultOpen = false,
}: PolicyCreateFormProps) {
  const [open, onOpenChange] = useCreateParamState(defaultOpen);
  const formRef = useRef<HTMLFormElement | null>(null);
  const router = useRouter();

  const handleAction = async (prevState: PolicyFormState, formData: FormData) => {
    const res = await action(prevState, formData);
    if (res?.success) {
      notify.success('Escalation policy created successfully');
      formRef.current?.reset();
      onOpenChange(false);
      if (res.policyId) {
        router.push(`/policies/${res.policyId}`);
      } else {
        router.refresh();
      }
    } else if (res?.error) {
      notify.error(res.error);
    }
    return res;
  };

  const [state, formAction, pending] = useActionState(handleAction, {
    error: null,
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
      triggerLabel="New policy"
      title="Create Escalation Policy"
      description="Configure policy details. Escalation steps and responder targets are configured next."
      icon={<ShieldAlert className="h-5 w-5" />}
    >
      <form ref={formRef} action={formAction} className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
          <div className="space-y-1.5">
            <Label htmlFor="name" className="text-xs font-medium text-foreground">
              Policy Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="name"
              name="name"
              placeholder="e.g. Tier 1 Critical Production Response"
              required
              maxLength={100}
              className="h-10 sm:h-9 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="description" className="text-xs font-medium text-foreground">
              Description <span className="text-2xs text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="description"
              name="description"
              placeholder="Describe when this policy should be used and which services it covers..."
              maxLength={500}
              className="resize-none rounded-md text-sm"
              rows={3}
            />
          </div>

          <p className="text-2xs text-muted-foreground">
            Escalation steps, delays, and target schedules are added after creating the policy.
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
