'use client';

import { useActionState, useState } from 'react';
import { unstable_rethrow } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { AlertCircle, Loader2, Server } from 'lucide-react';
import EscalationPolicyCombobox from '@/components/service/EscalationPolicyCombobox';
import { HeroCreateSheet, useCreateParamState } from '@/components/patterns/CreateSheet';

type CreateServiceFormProps = {
  teams: Array<{ id: string; name: string }>;
  policies: Array<{ id: string; name: string }>;
  createAction: (formData: FormData) => void | Promise<void>;
  defaultOpen?: boolean;
};

export default function CreateServiceForm({
  teams,
  policies,
  createAction,
  defaultOpen = false,
}: CreateServiceFormProps) {
  const [open, onOpenChange] = useCreateParamState(defaultOpen);
  const [teamId, setTeamId] = useState('');
  const [slaTier, setSlaTier] = useState('');
  const [escalationPolicyId, setEscalationPolicyId] = useState('');

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setTeamId('');
      setSlaTier('');
      setEscalationPolicyId('');
    }
    onOpenChange(next);
  };

  const [state, formAction, pending] = useActionState<{ error?: string | null }, FormData>(
    async (_prevState, formData) => {
      try {
        await createAction(formData);
        handleOpenChange(false);
        return { error: null };
      } catch (error) {
        unstable_rethrow(error);
        return {
          error: error instanceof Error ? error.message : 'Could not create service.',
        };
      }
    },
    { error: null }
  );

  return (
    <HeroCreateSheet
      open={open}
      onOpenChange={handleOpenChange}
      dismissDisabled={pending}
      triggerLabel="New service"
      title="Create New Service"
      description="Register a service to route incidents, assign an escalation policy, and track reliability."
      icon={<Server className="h-5 w-5" />}
    >
      <form action={formAction} className="flex min-h-0 flex-1 flex-col">
        <input type="hidden" name="teamId" value={teamId === 'unassigned' ? '' : teamId} />
        <input type="hidden" name="slaTier" value={slaTier} />
        <input
          type="hidden"
          name="escalationPolicyId"
          value={escalationPolicyId === 'none' ? '' : escalationPolicyId}
        />

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
          <div className="space-y-1.5">
            <Label htmlFor="name" className="text-xs font-medium text-foreground">
              Service Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="name"
              name="name"
              required
              placeholder="e.g. API Gateway"
              className="h-10 sm:h-9 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="teamId" className="text-xs font-medium text-foreground">
              Owner Team
            </Label>
            <Select value={teamId} onValueChange={setTeamId}>
              <SelectTrigger id="teamId" className="h-10 sm:h-9 text-sm">
                <SelectValue placeholder="Unassigned" />
              </SelectTrigger>
              <SelectContent className="pointer-events-auto">
                <SelectItem value="unassigned">Unassigned</SelectItem>
                {teams.map(team => (
                  <SelectItem key={team.id} value={team.id}>
                    {team.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="description" className="text-xs font-medium text-foreground">
              Description
            </Label>
            <Input
              id="description"
              name="description"
              placeholder="Brief description of the service"
              className="h-10 sm:h-9 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="region" className="text-xs font-medium text-foreground">
              Region
            </Label>
            <Input
              id="region"
              name="region"
              list="regions-list"
              placeholder="Select or enter region"
              className="h-10 sm:h-9 text-sm"
            />
            <datalist id="regions-list">
              <option value="Global" />
              <option value="US" />
              <option value="US-East (N. Virginia)" />
              <option value="US-East (Ohio)" />
              <option value="US-West (Oregon)" />
              <option value="US-West (N. California)" />
              <option value="US-Central" />
              <option value="CA (Canada)" />
              <option value="EU" />
              <option value="EU-West (Ireland)" />
              <option value="EU-West (London)" />
              <option value="EU-West (Paris)" />
              <option value="EU-Central (Frankfurt)" />
              <option value="EU-North (Stockholm)" />
              <option value="EU-South (Milan)" />
              <option value="APAC" />
              <option value="Asia Pacific (Tokyo)" />
              <option value="Asia Pacific (Singapore)" />
              <option value="Asia Pacific (Sydney)" />
              <option value="Asia Pacific (Seoul)" />
              <option value="Asia Pacific (Mumbai)" />
              <option value="Asia Pacific (Hong Kong)" />
              <option value="SA (South America)" />
              <option value="SA-East (Sao Paulo)" />
              <option value="ME (Middle East)" />
              <option value="AF (Africa)" />
            </datalist>
            <p className="text-2xs text-muted-foreground">
              Optional. Used to display impacted regions.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="slaTier" className="text-xs font-medium text-foreground">
              Service Tier
            </Label>
            <Select value={slaTier} onValueChange={setSlaTier}>
              <SelectTrigger id="slaTier" className="h-10 sm:h-9 text-sm">
                <SelectValue placeholder="Select Tier" />
              </SelectTrigger>
              <SelectContent className="pointer-events-auto">
                <SelectItem value="Platinum">Platinum (99.99%)</SelectItem>
                <SelectItem value="Gold">Gold (99.9%)</SelectItem>
                <SelectItem value="Silver">Silver (99.5%)</SelectItem>
                <SelectItem value="Bronze">Bronze (99.0%)</SelectItem>
                <SelectItem value="Internal">Internal (Best Effort)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-2xs text-muted-foreground">
              Informational availability tier. Does not control incident response SLA.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label
                htmlFor="createServiceEscalationPolicyId"
                className="text-xs font-medium text-foreground"
              >
                Escalation Policy
              </Label>
              <Link
                href="/policies"
                className="text-2xs font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                Manage policies
              </Link>
            </div>
            <EscalationPolicyCombobox
              policies={policies}
              value={escalationPolicyId}
              onChange={setEscalationPolicyId}
              id="createServiceEscalationPolicyId"
              name=""
              placeholder="No escalation policy"
            />
            <p className="text-2xs text-muted-foreground">
              Slack, Teams, and webhook channels can be configured in service settings after
              creation.
            </p>
          </div>

          {state?.error && (
            <Alert variant="destructive" className="py-2 text-xs">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          )}
        </div>

        <div className="sticky bottom-0 z-10 flex shrink-0 items-center justify-end gap-2 border-t border-border bg-card px-5 py-3.5 sm:px-6">
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => handleOpenChange(false)}
            type="button"
            className="h-9 px-4 text-xs font-medium cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={pending}
            className="h-9 px-4 text-xs font-semibold cursor-pointer"
          >
            {pending ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Creating...
              </span>
            ) : (
              'Create Service'
            )}
          </Button>
        </div>
      </form>
    </HeroCreateSheet>
  );
}
