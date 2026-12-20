'use client';

import { useState, useMemo } from 'react';
import { getAllTimeZones } from '@/lib/timezone';
import { Check, ChevronDown, Globe2 } from 'lucide-react';
import { cn } from '@/lib/utils';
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
import { Badge } from '@/components/ui/shadcn/badge';
import TruncatedText from '@/components/patterns/TruncatedText';

type ZoneOption = ReturnType<typeof getAllTimeZones>[number];

type TimeZoneSelectProps = {
  name: string;
  defaultValue?: string;
  id?: string;
  disabled?: boolean;
  onChange?: (value: string) => void;
};

export default function TimeZoneSelect({
  name,
  defaultValue = 'UTC',
  id,
  disabled,
  onChange,
}: TimeZoneSelectProps) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(defaultValue);
  const [syncedDefault, setSyncedDefault] = useState(defaultValue);
  if (syncedDefault !== defaultValue) {
    setSyncedDefault(defaultValue);
    setValue(defaultValue);
  }
  const [search, setSearch] = useState('');

  const localTimeZone =
    typeof Intl !== 'undefined' && Intl.DateTimeFormat
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : 'UTC';

  const zones = useMemo(() => getAllTimeZones(), []);

  // Group timezones by region (e.g., America, Europe) and add a "Common" group
  const groupedTimeZones = useMemo(() => {
    const groups = new Map<string, typeof zones>();

    zones.forEach(zone => {
      const parts = zone.value.split('/');
      const region = parts.length > 1 ? parts[0] : 'Others';
      const existing = groups.get(region);
      if (existing) {
        existing.push(zone);
      } else {
        groups.set(region, [zone]);
      }
    });

    // Sort regions alphabetically
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [zones]);

  const commonValues = Array.from(
    new Set([
      localTimeZone,
      'UTC',
      'America/New_York',
      'America/Chicago',
      'America/Denver',
      'America/Los_Angeles',
      'Europe/London',
      'Europe/Berlin',
      'Asia/Singapore',
      'Asia/Tokyo',
      'Asia/Kolkata',
      'Australia/Sydney',
    ])
  );

  const commonZones = useMemo(
    () =>
      commonValues
        .map(val => zones.find(z => z.value === val))
        .filter((z): z is (typeof zones)[number] => !!z),
    [commonValues, zones]
  );

  const handleSelect = (currentValue: string) => {
    setValue(currentValue);
    setOpen(false);
    if (onChange) {
      onChange(currentValue);
    }
  };

  // Find the label for the display button.
  // We flatten the groups again or simpler, just look it up.
  // Optimization: Just default to value if not found, but we want the nice label.
  const selectedLabel = useMemo(() => {
    for (const [_, zones] of groupedTimeZones) {
      const found = zones.find(z => z.value === value);
      if (found) return found.label;
    }
    return value;
  }, [groupedTimeZones, value]);

  const filteredCommon = useMemo(
    () => commonZones.filter(zone => matchesSearch(zone, search)),
    [commonZones, search]
  );

  const filteredGroups = useMemo(
    () =>
      groupedTimeZones
        .map(([region, z]) => [region, z.filter(zone => matchesSearch(zone, search))] as const)
        .filter(([, z]) => z.length > 0),
    [groupedTimeZones, search]
  );

  return (
    <div className="relative">
      {/* Hidden input for formData support */}
      <input type="hidden" name={name} value={value} />

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className={cn(
              'h-10 sm:h-9 w-full justify-between px-3 text-sm font-normal transition-colors hover:border-foreground/25',
              open && 'border-foreground/35 ring-2 ring-ring/15'
            )}
            disabled={disabled}
          >
            <TruncatedText
              text={value ? selectedLabel : 'Select timezone...'}
              className="font-medium text-foreground"
            />
            <ChevronDown
              className={cn(
                'ml-2 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                open && 'rotate-180 text-foreground'
              )}
            />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          sideOffset={6}
          align="start"
          className="pointer-events-auto w-(--radix-popover-trigger-width) min-w-[280px] overflow-hidden rounded-lg border border-border bg-popover p-0 text-popover-foreground shadow-xl"
        >
          <Command className="rounded-lg">
            <CommandInput
              placeholder="Search city, country, or offset..."
              value={search}
              onValueChange={setSearch}
              className="h-9 text-xs"
            />
            <CommandList
              className="max-h-[280px] overflow-y-auto overscroll-contain p-1"
              onWheel={event => event.stopPropagation()}
              onTouchMove={event => event.stopPropagation()}
            >
              <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
                No timezone found.
              </CommandEmpty>
              {filteredCommon.length > 0 && (
                <CommandGroup heading="Common">
                  {filteredCommon.map(zone => (
                    <CommandItem
                      key={`common-${zone.value}`}
                      value={zone.value}
                      onSelect={() => handleSelect(zone.value)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2"
                    >
                      <span className="flex min-w-0 flex-1 flex-col items-start">
                        <TruncatedText
                          text={zone.label}
                          side="right"
                          className="text-xs font-medium text-foreground"
                        />
                        {zone.description ? (
                          <TruncatedText
                            text={zone.description}
                            side="right"
                            className="text-2xs text-muted-foreground"
                          />
                        ) : null}
                      </span>
                      <Check
                        className={cn(
                          'h-3.5 w-3.5 shrink-0 text-foreground transition-opacity',
                          value === zone.value ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {filteredGroups.map(([region, zones]) => (
                <CommandGroup key={region} heading={region}>
                  {zones.map(zone => (
                    <CommandItem
                      key={zone.value}
                      value={zone.value}
                      onSelect={() => handleSelect(zone.value)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2"
                    >
                      <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                        <TruncatedText
                          text={zone.label}
                          side="right"
                          className="text-xs font-medium text-foreground"
                        />
                        <div className="flex min-w-0 w-full items-center gap-1.5 text-2xs text-muted-foreground">
                          <Globe2 className="h-3 w-3 shrink-0" />
                          <TruncatedText text={zone.description || zone.value} side="right" />
                          <Badge
                            variant="outline"
                            size="xs"
                            className="text-2xs px-1.5 py-0 shrink-0"
                          >
                            {zone.offsetLabel}
                          </Badge>
                        </div>
                      </div>
                      <Check
                        className={cn(
                          'h-3.5 w-3.5 shrink-0 text-foreground transition-opacity',
                          value === zone.value ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function normalize(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function matchesSearch(zone: ZoneOption, rawQuery: string): boolean {
  const query = normalize(rawQuery);
  if (!query) return true;

  const tokens = [
    zone.value,
    zone.label,
    zone.description,
    zone.countryName,
    ...(zone.mainCities || []),
    ...(zone.keywords || []),
  ]
    .filter((token): token is string => Boolean(token))
    .map(normalize);

  const haystack = tokens
    .join(' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const normalizedQuery = query.replace(/[^a-z0-9]+/g, ' ').trim();

  // exact word match (avoids "Indian/" zones for query "india")
  if (normalizedQuery && ` ${haystack} `.includes(` ${normalizedQuery} `)) return true;

  // short prefixes (<=4 chars) to support incremental typing like "kol" -> Kolkata
  if (query.length <= 4 && tokens.some(t => t.startsWith(query))) return true;

  return false;
}
