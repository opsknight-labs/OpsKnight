'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import { Input } from '@/components/ui/shadcn/input';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Label } from '@/components/ui/shadcn/label';
import { Button } from '@/components/ui/shadcn/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { Loader2, Save } from 'lucide-react';

type Member = {
  userId: string;
  role: string;
  user: {
    name: string;
    status?: string;
  };
};

type EditTeamFormProps = {
  team: {
    id: string;
    name: string;
    description?: string | null;
    teamLeadId?: string | null;
  };
  members: Member[];
  canUpdate: boolean;
  updateTeamAction: (teamId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
};

const NO_LEAD_VALUE = '__none__';

export default function EditTeamForm({
  team,
  members,
  canUpdate,
  updateTeamAction,
}: EditTeamFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description || '');
  const [teamLeadId, setTeamLeadId] = useState(team.teamLeadId || '');

  const snapshot = `${team.id}\0${team.name}\0${team.description || ''}\0${team.teamLeadId || ''}`;
  const [syncedSnapshot, setSyncedSnapshot] = useState(snapshot);
  if (syncedSnapshot !== snapshot) {
    setSyncedSnapshot(snapshot);
    setName(team.name);
    setDescription(team.description || '');
    setTeamLeadId(team.teamLeadId || '');
  }

  const isDirty =
    name !== team.name ||
    description !== (team.description || '') ||
    teamLeadId !== (team.teamLeadId || '');

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!name.trim()) {
      return notify.error('Team name is required.');
    }

    const formData = new FormData();
    formData.set('name', name.trim());
    formData.set('description', description.trim());
    formData.set('teamLeadId', teamLeadId);

    startTransition(async () => {
      try {
        const res = await updateTeamAction(team.id, formData);
        if (res?.error) {
          notify.error(res.error);
        } else {
          notify.success('Team details updated');
          router.refresh();
        }
      } catch {
        notify.error('Failed to update team details');
      }
    });
  };

  const handleDiscard = () => {
    setName(team.name);
    setDescription(team.description || '');
    setTeamLeadId(team.teamLeadId || '');
  };

  const eligibleLeads = members.filter(
    // A disabled member cannot be picked as lead; keep the current lead listed so the select shows who it is.
    member =>
      !member.user.status || member.user.status === 'ACTIVE' || member.userId === team.teamLeadId
  );

  return (
    <form onSubmit={handleSubmit} className="w-full space-y-4 text-xs">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="name" className="text-xs font-medium text-foreground">
            Team name <span className="text-destructive">*</span>
          </Label>
          <Input
            id="name"
            value={name}
            onChange={e => setName(e.target.value)}
            required
            disabled={!canUpdate || isPending}
            className="h-9 text-sm sm:text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="teamLeadId" className="text-xs font-medium text-foreground">
            Team lead
          </Label>
          <Select
            value={teamLeadId || NO_LEAD_VALUE}
            onValueChange={val => setTeamLeadId(val === NO_LEAD_VALUE ? '' : val)}
            disabled={!canUpdate || isPending}
          >
            <SelectTrigger id="teamLeadId" className="h-9 text-sm sm:text-xs">
              <SelectValue placeholder="No team lead assigned" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_LEAD_VALUE}>No team lead assigned</SelectItem>
              {eligibleLeads.map(member => (
                <SelectItem key={member.userId} value={member.userId}>
                  {member.user.name} ({member.role})
                  {member.user.status && member.user.status !== 'ACTIVE' ? ' · disabled' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="description" className="text-xs font-medium text-foreground">
          Description
        </Label>
        <Textarea
          id="description"
          value={description}
          onChange={e => setDescription(e.target.value)}
          rows={3}
          placeholder="What services or on-call domain does this team own?"
          disabled={!canUpdate || isPending}
          className="text-sm sm:text-xs"
        />
      </div>

      {canUpdate && (
        <div className="flex items-center gap-2 pt-2">
          <Button
            type="submit"
            disabled={!isDirty || isPending}
            size="sm"
            className="gap-1.5 text-xs font-medium"
          >
            {isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Saving…
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                Save changes
              </>
            )}
          </Button>

          {isDirty && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleDiscard}
              disabled={isPending}
              className="text-xs"
            >
              Discard
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
