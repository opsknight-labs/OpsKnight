'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutGrid } from 'lucide-react';
import {
  GroupedMobilePicker,
  GroupedNavBadge,
  GroupedRailContainer,
  GroupedRailGroup,
  GroupedRailNextLink,
} from '@/components/navigation/GroupedNavigation';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/shadcn/dropdown-menu';
import { useEffectiveCapabilities } from '@/components/access/AccessProvider';
import { canAccessPath } from '@/lib/access/pages';
import { SETTINGS_NAV_SECTIONS } from '@/components/settings/navConfig';
import { findSettingsNavMatch } from '@/components/settings/settings-breadcrumbs';
import {
  getSettingsItemIcon,
  type SettingsIconComponent,
} from '@/components/settings/settings-icons';
import { cn } from '@/lib/utils';

type WorkspaceNavProps = {
  isAdmin?: boolean;
  isResponderOrAbove?: boolean;
  isAuditor?: boolean;
};

/** Hides the global Settings rail on routes that own their own left section rail or focused OAuth screens. */
export function usesContextualSectionRail(pathname: string | null): boolean {
  if (!pathname) return false;
  if (pathname === '/settings/system') return true;
  if (pathname.startsWith('/settings/intelligence')) return true;
  if (pathname === '/settings/chatops/link') return true;
  if (pathname.startsWith('/settings/integrations/mcp/approvals')) return true;
  return false;
}

function PickerLeadingIcon({ Icon }: { Icon: SettingsIconComponent }) {
  return <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-foreground" />;
}

const SETTINGS_NAV_GROUPS_KEY = 'opsknight:settings-nav-groups';
const SETTINGS_NAV_LAST_SECTION_KEY = 'opsknight:settings-nav-last-section';
const SETTINGS_NAV_GROUPS_EVENT = 'opsknight:settings-nav-groups';

function subscribeSettingsNavGroups(listener: () => void) {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === SETTINGS_NAV_GROUPS_KEY || event.key === null) listener();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(SETTINGS_NAV_GROUPS_EVENT, listener);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(SETTINGS_NAV_GROUPS_EVENT, listener);
  };
}

function readSettingsNavGroupsRaw(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(SETTINGS_NAV_GROUPS_KEY) ?? '';
  } catch {
    return '';
  }
}

function serverSettingsNavGroupsRaw(): string {
  return '';
}

function parseGroupOverrides(raw: string): Map<string, boolean> {
  if (!raw) return new Map();
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map();
    const map = new Map<string, boolean>();
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'boolean') map.set(key, value);
    }
    return map;
  } catch {
    return new Map();
  }
}

function writeGroupOverrides(overrides: ReadonlyMap<string, boolean>) {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(Object.fromEntries(overrides.entries()));
    window.localStorage.setItem(SETTINGS_NAV_GROUPS_KEY, serialized);
    window.dispatchEvent(new Event(SETTINGS_NAV_GROUPS_EVENT));
  } catch {
    // Ignore storage errors (private browsing / quota).
  }
}

/**
 * Persistent grouped Settings navigation rail for workspace-wide Settings routes (`204px` sticky
 * rail on `lg+`, grouped picker on subpages below `lg`).
 */
export function WorkspaceSettingsNav({
  isAdmin,
  isResponderOrAbove,
  isAuditor,
}: WorkspaceNavProps) {
  const pathname = usePathname() ?? '/settings';
  const capabilities = useEffectiveCapabilities({ isAdmin, isAuditor, isResponderOrAbove });

  const groups = useMemo(
    () =>
      SETTINGS_NAV_SECTIONS.filter(section => section.id !== 'overview')
        .map(section => ({
          ...section,
          items: section.items.filter(item => canAccessPath(item.href, capabilities)),
        }))
        .filter(section => section.items.length > 0),
    [capabilities]
  );

  const match = findSettingsNavMatch(pathname);
  const activeHref = pathname === '/settings' ? '/settings' : (match?.item.href ?? null);
  const activeSectionId = match?.section.id ?? groups[0]?.id ?? null;

  const rawOverrides = useSyncExternalStore(
    subscribeSettingsNavGroups,
    readSettingsNavGroupsRaw,
    serverSettingsNavGroupsRaw
  );
  const groupOverrides = useMemo(() => parseGroupOverrides(rawOverrides), [rawOverrides]);

  // When navigating (forward or Back) into another section, reveal it if previously collapsed
  // while browsing elsewhere, keeping all other groups' expanded/collapsed states intact.
  useEffect(() => {
    if (!activeSectionId || typeof window === 'undefined') return;
    try {
      const prevSection = window.sessionStorage.getItem(SETTINGS_NAV_LAST_SECTION_KEY);
      if (prevSection !== activeSectionId) {
        window.sessionStorage.setItem(SETTINGS_NAV_LAST_SECTION_KEY, activeSectionId);
        if (groupOverrides.get(activeSectionId) === false) {
          const next = new Map(groupOverrides);
          next.delete(activeSectionId);
          writeGroupOverrides(next);
        }
      }
    } catch {
      // Ignore storage errors.
    }
  }, [activeSectionId, groupOverrides]);

  const isGroupOpen = (id: string) => groupOverrides.get(id) ?? id === activeSectionId;

  const toggleGroup = (id: string) => {
    const next = new Map(groupOverrides);
    next.set(id, !(groupOverrides.get(id) ?? id === activeSectionId));
    writeGroupOverrides(next);
  };

  const isHubHome = pathname === '/settings';
  const currentLabel = isHubHome ? 'Settings Home' : (match?.item.label ?? 'Settings');
  const currentGroupLabel = isHubHome ? 'Overview' : (match?.section.label ?? 'Workspace');
  const currentIcon = isHubHome
    ? LayoutGrid
    : match
      ? getSettingsItemIcon(match.item.id)
      : LayoutGrid;

  return (
    <>
      {/* Mobile / Tablet (<lg): omit redundant picker on /settings root where the directory grid is shown inline */}
      {!isHubHome && (
        <div className="lg:hidden">
          <GroupedMobilePicker
            ariaLabel={`Settings navigation: ${currentLabel}`}
            eyebrow={currentGroupLabel}
            label={currentLabel}
            icon={<PickerLeadingIcon Icon={currentIcon} />}
          >
            <DropdownMenuItem asChild className="min-h-11 gap-2.5">
              <Link href="/settings" prefetch={false}>
                <LayoutGrid aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">Settings Home</span>
              </Link>
            </DropdownMenuItem>
            {groups.map(group => (
              <DropdownMenuGroup key={group.id}>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                  {group.label}
                </DropdownMenuLabel>
                {group.items.map(item => {
                  const Icon = getSettingsItemIcon(item.id);
                  const active = item.href === activeHref;
                  return (
                    <DropdownMenuItem key={item.id} asChild className="min-h-11 gap-2.5">
                      <Link
                        href={item.href}
                        prefetch={false}
                        aria-current={active ? 'page' : undefined}
                        className={cn(active && 'bg-muted font-medium')}
                      >
                        <Icon
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.badge && <GroupedNavBadge label={item.badge} tone="outline" />}
                      </Link>
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuGroup>
            ))}
          </GroupedMobilePicker>
        </div>
      )}

      <GroupedRailContainer ariaLabel="Workspace settings">
        <ul className="space-y-0.5">
          <GroupedRailNextLink
            href="/settings"
            label="Settings Home"
            icon={LayoutGrid}
            active={isHubHome}
          />
        </ul>

        <div className="space-y-2 border-t border-border/80 pt-2.5">
          {groups.map(group => (
            <GroupedRailGroup
              key={group.id}
              label={group.label}
              collapsible
              open={isGroupOpen(group.id)}
              onToggle={() => toggleGroup(group.id)}
              count={group.items.length}
              containsActive={group.id === match?.section.id}
            >
              {group.items.map(item => (
                <GroupedRailNextLink
                  key={item.id}
                  href={item.href}
                  label={item.label}
                  icon={getSettingsItemIcon(item.id)}
                  active={item.href === activeHref}
                />
              ))}
            </GroupedRailGroup>
          ))}
        </div>
      </GroupedRailContainer>
    </>
  );
}
