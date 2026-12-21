'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/shadcn/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import { Check, ChevronsUpDown, Users, Calendar, Search } from 'lucide-react';
import UserAvatar from '@/components/UserAvatar';
import { cn } from '@/lib/utils';
import { TruncatedText, toneClasses } from '@/components/patterns';

export type UserTargetOption = {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  gender?: string | null;
};

export type GenericTargetOption = {
  id: string;
  name: string;
};

type PolicyTargetComboboxProps = {
  targetType: 'USER' | 'TEAM' | 'SCHEDULE';
  name: string;
  users?: UserTargetOption[];
  teams?: GenericTargetOption[];
  schedules?: GenericTargetOption[];
  selectedValue?: string;
  onSelect?: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  className?: string;
};

export default function PolicyTargetCombobox({
  targetType,
  name,
  users = [],
  teams = [],
  schedules = [],
  selectedValue,
  onSelect,
  disabled = false,
  required = false,
  className,
}: PolicyTargetComboboxProps) {
  const [open, setOpen] = useState(false);
  // Start empty: a preselected first entry gets saved as the target without anyone choosing it.
  const [internalValue, setInternalValue] = useState(selectedValue ?? '');

  const currentValue = selectedValue !== undefined ? selectedValue : internalValue;

  const handleSelect = (val: string) => {
    setInternalValue(val);
    if (onSelect) onSelect(val);
    setOpen(false);
  };

  // Find currently selected entity
  const selectedUser = targetType === 'USER' ? users.find(u => u.id === currentValue) : null;
  const selectedTeam = targetType === 'TEAM' ? teams.find(t => t.id === currentValue) : null;
  const selectedSchedule =
    targetType === 'SCHEDULE' ? schedules.find(s => s.id === currentValue) : null;

  return (
    <div className="relative">
      <input
        type="text"
        name={name}
        value={currentValue}
        onChange={() => {}}
        required={required}
        tabIndex={-1}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-0 opacity-0"
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-required={required || undefined}
            disabled={disabled}
            className={cn(
              'h-9 w-full justify-between border-border bg-card text-xs font-normal hover:border-primary/50 hover:bg-muted/50',
              !currentValue && 'text-muted-foreground',
              className
            )}
          >
            {targetType === 'USER' &&
              (selectedUser ? (
                <div className="flex min-w-0 items-center gap-2">
                  <UserAvatar
                    userId={selectedUser.id}
                    avatarUrl={selectedUser.avatarUrl}
                    name={selectedUser.name}
                    gender={selectedUser.gender}
                    size="xs"
                    className="shrink-0"
                    aria-hidden
                  />
                  <TruncatedText text={selectedUser.name} className="font-medium" />
                  <TruncatedText
                    text={`(${selectedUser.email})`}
                    className="text-[10px] text-muted-foreground"
                  />
                </div>
              ) : (
                <span className="text-muted-foreground flex items-center gap-1.5">
                  <Search className="h-3.5 w-3.5 opacity-50" /> Select a responder...
                </span>
              ))}

            {targetType === 'TEAM' &&
              (selectedTeam ? (
                <div className="flex min-w-0 items-center gap-2">
                  <div
                    className={cn(
                      'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border',
                      toneClasses('info').soft
                    )}
                  >
                    <Users className="h-3 w-3" />
                  </div>
                  <TruncatedText text={selectedTeam.name} className="font-medium" />
                </div>
              ) : (
                <span className="text-muted-foreground flex items-center gap-1.5">
                  <Search className="h-3.5 w-3.5 opacity-50" /> Select a team...
                </span>
              ))}

            {targetType === 'SCHEDULE' &&
              (selectedSchedule ? (
                <div className="flex min-w-0 items-center gap-2">
                  <div
                    className={cn(
                      'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border',
                      toneClasses('ok').soft
                    )}
                  >
                    <Calendar className="h-3 w-3" />
                  </div>
                  <TruncatedText text={selectedSchedule.name} className="font-medium" />
                </div>
              ) : (
                <span className="text-muted-foreground flex items-center gap-1.5">
                  <Search className="h-3.5 w-3.5 opacity-50" /> Select an on-call schedule...
                </span>
              ))}

            <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>

        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command>
            <CommandInput
              placeholder={
                targetType === 'USER'
                  ? 'Search user by name or email...'
                  : targetType === 'TEAM'
                    ? 'Search team name...'
                    : 'Search on-call schedule...'
              }
              className="text-xs h-9"
            />
            <CommandList className="max-h-[220px]">
              <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
                {targetType === 'USER'
                  ? 'No users found matching query.'
                  : targetType === 'TEAM'
                    ? 'No teams found matching query.'
                    : 'No schedules found matching query.'}
              </CommandEmpty>

              {targetType === 'USER' && (
                <CommandGroup>
                  {users.map(user => (
                    <CommandItem
                      key={user.id}
                      value={`${user.name} ${user.email}`}
                      onSelect={() => handleSelect(user.id)}
                      className="text-xs flex items-center justify-between cursor-pointer py-2"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <UserAvatar
                          userId={user.id}
                          avatarUrl={user.avatarUrl}
                          name={user.name}
                          gender={user.gender}
                          size="xs"
                          className="shrink-0"
                          aria-hidden
                        />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <TruncatedText text={user.name} side="right" className="font-medium" />
                          <TruncatedText
                            text={user.email}
                            side="right"
                            className="text-2xs text-muted-foreground"
                          />
                        </div>
                      </div>
                      <Check
                        className={cn(
                          'h-4 w-4 shrink-0 text-primary',
                          currentValue === user.id ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {targetType === 'TEAM' && (
                <CommandGroup>
                  {teams.map(team => (
                    <CommandItem
                      key={team.id}
                      value={team.name}
                      onSelect={() => handleSelect(team.id)}
                      className="text-xs flex items-center justify-between cursor-pointer py-2"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <div
                          className={cn(
                            'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border',
                            toneClasses('info').soft
                          )}
                        >
                          <Users className="h-3 w-3" aria-hidden />
                        </div>
                        <TruncatedText text={team.name} side="right" className="font-medium" />
                      </div>
                      <Check
                        className={cn(
                          'h-4 w-4 shrink-0 text-primary',
                          currentValue === team.id ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {targetType === 'SCHEDULE' && (
                <CommandGroup>
                  {schedules.map(schedule => (
                    <CommandItem
                      key={schedule.id}
                      value={schedule.name}
                      onSelect={() => handleSelect(schedule.id)}
                      className="text-xs flex items-center justify-between cursor-pointer py-2"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <div
                          className={cn(
                            'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border',
                            toneClasses('ok').soft
                          )}
                        >
                          <Calendar className="h-3 w-3" aria-hidden />
                        </div>
                        <TruncatedText text={schedule.name} side="right" className="font-medium" />
                      </div>
                      <Check
                        className={cn(
                          'h-4 w-4 shrink-0 text-primary',
                          currentValue === schedule.id ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
