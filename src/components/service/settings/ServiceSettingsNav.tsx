'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Search, X } from 'lucide-react';
import {
  GroupedMobilePicker,
  GroupedNavBadge,
  GroupedRailContainer,
  GroupedRailGroup,
  GroupedRailNextLink,
  type GroupedNavBadgeTone,
} from '@/components/navigation/GroupedNavigation';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/shadcn/dropdown-menu';
import { Input } from '@/components/ui/shadcn/input';
import { cn } from '@/lib/utils';
import {
  SERVICE_SETTINGS_GROUPS,
  serviceSettingsHref,
  type ServiceSettingsSection,
} from './sections';

export type ServiceSettingStatus = {
  label: string;
  tone?: GroupedNavBadgeTone;
};

/**
 * Grouped settings menu: a searchable sticky rail from `lg` up and a compact grouped picker below it.
 */
export function ServiceSettingsNav({
  serviceId,
  active,
  hidden = [],
  attention = {},
  statuses = {},
}: {
  serviceId: string;
  active: ServiceSettingsSection;
  hidden?: readonly ServiceSettingsSection[];
  attention?: Partial<Record<ServiceSettingsSection, string>>;
  statuses?: Partial<Record<ServiceSettingsSection, ServiceSettingStatus>>;
}) {
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLowerCase();

  const resolvedActive = active === 'access' ? 'general' : active;
  const visibleGroups = SERVICE_SETTINGS_GROUPS.map(group => ({
    ...group,
    sections: group.sections.filter(section => !hidden.includes(section.id)),
  })).filter(group => group.sections.length > 0);

  const filteredGroups = normalizedQuery
    ? visibleGroups
        .map(group => ({
          ...group,
          sections: group.sections.filter(
            section =>
              section.label.toLowerCase().includes(normalizedQuery) ||
              group.label.toLowerCase().includes(normalizedQuery)
          ),
        }))
        .filter(group => group.sections.length > 0)
    : visibleGroups;

  const attentionMap = new Map<string, string>(Object.entries(attention));
  const statusMap = new Map<string, ServiceSettingStatus>(Object.entries(statuses));

  const current = visibleGroups
    .flatMap(group => group.sections.map(section => ({ ...section, group: group.label })))
    .find(section => section.id === resolvedActive);
  const currentStatus = statusMap.get(resolvedActive);

  const resolveBadge = (sectionId: ServiceSettingsSection) => {
    const reason = attentionMap.get(sectionId);
    if (reason) {
      return <GroupedNavBadge label="Set up" tone="attention" srPrefix={reason} title={reason} />;
    }
    const status = statusMap.get(sectionId);
    if (status) {
      return <GroupedNavBadge label={status.label} tone={status.tone ?? 'neutral'} />;
    }
    return undefined;
  };

  return (
    <>
      <div className="lg:hidden">
        <GroupedMobilePicker
          ariaLabel={`Settings section: ${current?.label ?? 'General & visibility'}`}
          eyebrow={current?.group}
          label={current?.label ?? 'General & visibility'}
          icon={
            current ? (
              <current.icon aria-hidden="true" className="h-4 w-4 shrink-0 text-foreground" />
            ) : undefined
          }
          badge={
            currentStatus ? (
              <GroupedNavBadge label={currentStatus.label} tone={currentStatus.tone ?? 'neutral'} />
            ) : undefined
          }
        >
          {visibleGroups.map((group, index) => (
            <DropdownMenuGroup key={group.label}>
              {index > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                {group.label}
              </DropdownMenuLabel>
              {group.sections.map(section => {
                const isActive = section.id === resolvedActive;
                return (
                  <DropdownMenuItem key={section.id} asChild className="min-h-11 gap-2.5">
                    <Link
                      href={serviceSettingsHref(serviceId, section.id)}
                      prefetch={false}
                      scroll={false}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(isActive && 'bg-muted font-medium')}
                    >
                      <section.icon
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 flex-1 truncate">{section.label}</span>
                      {resolveBadge(section.id)}
                    </Link>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          ))}
        </GroupedMobilePicker>
      </div>

      <GroupedRailContainer ariaLabel="Service settings">
        <div className="relative px-0.5 pb-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground"
          />
          <Input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                setQuery('');
              }
            }}
            placeholder="Filter settings…"
            aria-label="Filter service settings"
            className="h-8 pl-8 pr-7 text-xs [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear settings filter"
              className="absolute right-2 top-1.5 flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>

        {filteredGroups.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-muted-foreground">
            No settings match &ldquo;{query.trim()}&rdquo;
          </p>
        ) : (
          filteredGroups.map(group => (
            <GroupedRailGroup
              key={group.label}
              label={group.label}
              divided={group.label === 'Advanced'}
            >
              {group.sections.map(section => (
                <GroupedRailNextLink
                  key={section.id}
                  href={serviceSettingsHref(serviceId, section.id)}
                  scroll={false}
                  label={section.label}
                  icon={section.icon}
                  active={section.id === resolvedActive}
                  danger={section.id === 'danger'}
                  badge={resolveBadge(section.id)}
                />
              ))}
            </GroupedRailGroup>
          ))
        )}
      </GroupedRailContainer>
    </>
  );
}
