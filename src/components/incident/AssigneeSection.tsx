'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { reassignIncidentFromPicker } from '@/app/(app)/incidents/actions';
import { useToast } from '@/hooks/use-product-notification';
import UserAvatar from '@/components/UserAvatar';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/shadcn/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import { Check, ChevronDown, Users as UsersIcon, User, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FIELD_SELECT_CLASS, FIELD_VALUE_CLASS } from '@/components/incident/field-styles';
import TruncatedText from '@/components/patterns/TruncatedText';

type AssigneeSectionProps = {
  assignee: {
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  team: { id: string; name: string } | null;
  assigneeId: string | null;
  teamId: string | null;
  users: Array<{
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
    role?: string;
  }>;
  teams: Array<{ id: string; name: string }>;
  incidentId: string;
  canManage: boolean;
  variant?: 'list' | 'detail' | 'header';
};

export default function AssigneeSection({
  assignee,
  team,
  assigneeId,
  teamId,
  users,
  teams = [],
  incidentId,
  canManage,
  variant = 'list',
}: AssigneeSectionProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [_isPending, startTransition] = useTransition();
  // A ref, not isPending: a double click fires twice before the pending render lands.
  const inFlightRef = useRef(false);

  const handleReassign = async (value: string) => {
    // Value format: "user:id", "team:id", or ""
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    startTransition(async () => {
      try {
        let newAssigneeId = '';
        let newTeamId = '';

        if (value.startsWith('user:')) {
          newAssigneeId = value.substring(5);
        } else if (value.startsWith('team:')) {
          newTeamId = value.substring(5);
        }

        // The owner this page showed: if someone else changed it meanwhile, refuse instead of overwriting.
        const result = await reassignIncidentFromPicker(incidentId, newAssigneeId, newTeamId, {
          assigneeId: assigneeId ?? null,
          teamId: teamId ?? null,
        });
        if (!result.ok) {
          // Someone else changed the owner: the refresh shows who owns it now.
          if (result.code === 'INCIDENT_STATE_CONFLICT') {
            showToast(
              'Someone else changed the owner of this incident. The page now shows the current owner.',
              'error'
            );
            setOpen(false);
            router.refresh();
            return;
          }
          showToast(result.error, 'error');
          return;
        }
        showToast(
          value ? 'Incident reassigned successfully' : 'Incident unassigned successfully',
          'success'
        );
        setOpen(false);
        router.refresh();
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Failed to reassign', 'error');
      } finally {
        inFlightRef.current = false;
      }
    });
  };

  const currentValue = teamId ? `team:${teamId}` : assigneeId ? `user:${assigneeId}` : '';

  const ReassignContent = (
    <AssigneePickerList
      users={users}
      teams={teams}
      value={currentValue}
      onSelect={handleReassign}
    />
  );

  // Header Variant - Button Trigger
  if (variant === 'header') {
    if (!canManage) {
      return (
        <div className={FIELD_VALUE_CLASS}>
          {team ? (
            <>
              <UsersIcon className="h-3.5 w-3.5 text-indigo-600 shrink-0 dark:text-indigo-400" />
              <TruncatedText text={team.name} className="max-w-48" />
            </>
          ) : assignee ? (
            <>
              <UserAvatar
                userId={assignee.id}
                name={assignee.name}
                gender={assignee.gender}
                avatarUrl={assignee.avatarUrl}
                size="xs"
                className="border-border/80 shrink-0 h-4 w-4 text-[9px]"
                aria-hidden
              />
              <TruncatedText text={assignee.name} className="max-w-48" />
            </>
          ) : (
            <>
              <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground font-medium">Unassigned</span>
            </>
          )}
        </div>
      );
    }

    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={FIELD_SELECT_CLASS}
            aria-label={`Change assignee (currently ${team?.name ?? assignee?.name ?? 'unassigned'})`}
          >
            {team ? (
              <>
                <UsersIcon className="h-3.5 w-3.5 text-indigo-600 shrink-0 dark:text-indigo-400" />
                <TruncatedText text={team.name} className="max-w-48" />
              </>
            ) : assignee ? (
              <>
                <UserAvatar
                  userId={assignee.id}
                  name={assignee.name}
                  gender={assignee.gender}
                  avatarUrl={assignee.avatarUrl}
                  size="xs"
                  className="border-border/80 shrink-0 h-4 w-4 text-[9px]"
                  aria-hidden
                />
                <TruncatedText text={assignee.name} className="max-w-48" />
              </>
            ) : (
              <>
                <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <span className="text-muted-foreground font-medium">Unassigned</span>
              </>
            )}
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground transition-colors shrink-0 ml-auto" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="p-0 w-64" align="start">
          {ReassignContent}
        </PopoverContent>
      </Popover>
    );
  }

  // List/Detail Variant - Display as Card/Row Item
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={!canManage}>
        <div
          data-no-row-nav="true"
          onClick={e => e.stopPropagation()}
          className={cn(
            'flex min-w-0 max-w-full items-center gap-2 px-2 py-1 rounded-lg transition-colors',
            canManage ? 'cursor-pointer hover:bg-muted/60' : 'cursor-default'
          )}
          role="button"
          tabIndex={canManage ? 0 : -1}
        >
          {assignee ? (
            <>
              <UserAvatar
                userId={assignee.id}
                name={assignee.name}
                gender={assignee.gender}
                avatarUrl={assignee.avatarUrl}
                size="xs"
                className="shrink-0 border-border/80"
                aria-hidden
              />
              <TruncatedText
                text={assignee.name}
                className="max-w-[140px] text-sm font-medium text-foreground"
              >
                {assignee.name.split(' ')[0]}
              </TruncatedText>
            </>
          ) : team ? (
            <>
              <div className="w-6 h-6 shrink-0 rounded-full bg-indigo-500/10 flex items-center justify-center border border-indigo-200/80 dark:border-indigo-800/60">
                <UsersIcon className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
              </div>
              <TruncatedText
                text={team.name}
                className="max-w-[140px] text-sm font-medium text-foreground"
              />
            </>
          ) : (
            <>
              <div className="w-6 h-6 shrink-0 rounded-full bg-muted flex items-center justify-center border border-border/80 text-muted-foreground">
                <User className="h-3 w-3" />
              </div>
              <span className="text-sm italic text-muted-foreground">Unassigned</span>
            </>
          )}
        </div>
      </PopoverTrigger>
      {canManage && (
        <PopoverContent className="p-0 w-64" align="start">
          {ReassignContent}
        </PopoverContent>
      )}
    </Popover>
  );
}

type AssigneePickerListProps = {
  users: AssigneeSectionProps['users'];
  teams: AssigneeSectionProps['teams'];
  /** "user:<id>", "team:<id>" or "" for the first row. */
  value: string;
  onSelect: (value: string) => void;
  /** Label of the first row, which selects "". */
  noneLabel?: string;
};

/** The searchable team and people list behind every assignee control (header, list, reopen dialog). */
/** Plain substring match on the name/email part of an option value ("team:<id>|name"), never the id. */
function matchAssigneeOption(value: string, search: string): number {
  const text = value.includes('|') ? value.slice(value.indexOf('|') + 1) : value;
  return text.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0;
}

export function AssigneePickerList({
  users,
  teams,
  value,
  onSelect,
  noneLabel = 'Unassigned',
}: AssigneePickerListProps) {
  return (
    <Command className="rounded-lg border shadow-md" filter={matchAssigneeOption}>
      <CommandInput placeholder="Search assignee..." className="border-none focus:ring-0" />
      <CommandList className="max-h-[300px]">
        <CommandEmpty className="py-6 text-center text-sm">No results found.</CommandEmpty>

        <CommandGroup heading="Actions" className="p-1.5">
          <CommandItem
            value="unassign"
            onSelect={() => onSelect('')}
            className="text-sm rounded-md aria-selected:bg-accent"
          >
            <div className="flex items-center justify-center w-8 h-8 rounded-full bg-ink-100 mr-2 border">
              <X className="h-4 w-4 text-ink-500" />
            </div>
            <span>{noneLabel}</span>
            <Check
              className={cn(
                'ml-auto h-4 w-4 text-primary',
                value === '' ? 'opacity-100' : 'opacity-0'
              )}
            />
          </CommandItem>
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Teams" className="p-1.5">
          {teams.map(t => (
            <CommandItem
              key={t.id}
              value={`team:${t.id}|${t.name}`} // Include name for better search
              onSelect={() => onSelect(`team:${t.id}`)}
              className="text-sm rounded-md aria-selected:bg-accent my-0.5"
            >
              <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center mr-2 border border-indigo-200 dark:bg-indigo-500/15 dark:border-indigo-500/30">
                <UsersIcon className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              </div>
              <div className="flex flex-col">
                <span className="font-medium">{t.name}</span>
                <span className="text-[10px] text-muted-foreground uppercase tracking-wider">
                  Team
                </span>
              </div>
              <Check
                className={cn(
                  'ml-auto h-4 w-4 text-primary',
                  value === `team:${t.id}` ? 'opacity-100' : 'opacity-0'
                )}
              />
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Users" className="p-1.5">
          {users.map(u => (
            <CommandItem
              key={u.id}
              value={`user:${u.id}|${u.name}|${u.email}`} // Include name/email for search
              onSelect={() => onSelect(`user:${u.id}`)}
              className="text-sm rounded-md aria-selected:bg-accent my-0 py-1.5"
            >
              <UserAvatar
                userId={u.id}
                name={u.name}
                gender={u.gender}
                avatarUrl={u.avatarUrl}
                size="sm"
                className="mr-2 border-ink-200"
                aria-hidden
              />
              <div className="flex flex-col min-w-0">
                <span className="font-medium truncate text-xs">{u.name}</span>
                <span className="text-[10px] text-muted-foreground truncate">{u.email}</span>
              </div>
              <Check
                className={cn(
                  'ml-auto h-4 w-4 text-primary shrink-0',
                  value === `user:${u.id}` ? 'opacity-100' : 'opacity-0'
                )}
              />
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}
