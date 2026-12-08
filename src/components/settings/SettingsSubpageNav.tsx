'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronsUpDown, LayoutGrid } from 'lucide-react';
import { Breadcrumbs, type BreadcrumbItem } from '@/components/patterns/PageHeader';
import { buildSettingsBreadcrumbs } from '@/components/settings/settings-breadcrumbs';
import SettingsSearchTrigger from '@/components/settings/SettingsSearchTrigger';
import { usesContextualSectionRail } from '@/components/settings/layout/WorkspaceSettingsNav';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Button } from '@/components/ui/shadcn/button';
import { SETTINGS_NAV_SECTIONS } from '@/components/settings/navConfig';
import { getSettingsItemIcon } from '@/components/settings/settings-icons';
import { useEffectiveCapabilities } from '@/components/access/AccessProvider';
import { canAccessPath } from '@/lib/access/pages';
import { cn } from '@/lib/utils';

/** Quick grouped switcher so even Intelligence / deep child pages can jump anywhere in Settings. */
function QuickSettingsMenu({ pathname }: { pathname: string }) {
  const capabilities = useEffectiveCapabilities({});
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

  if (groups.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Switch setting"
          className="gap-1.5 text-muted-foreground hover:text-foreground"
        >
          <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Switch setting</span>
          <ChevronsUpDown className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] w-72 overflow-y-auto">
        <DropdownMenuItem asChild className="min-h-10 gap-2">
          <Link href="/settings">
            <LayoutGrid aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="font-medium">Settings Home</span>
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
              const active = pathname === item.href;
              return (
                <DropdownMenuItem key={item.id} asChild className="min-h-10 gap-2">
                  <Link href={item.href} className={cn(active && 'bg-muted font-medium')}>
                    <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </Link>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The breadcrumb row above every settings page header, with a quick area switcher and
 * settings-only search on the right. Rendered by `SettingsPageHeader`; returns nothing on `/settings`.
 */
export default function SettingsSubpageNav({
  currentLabel,
  trail,
  showSearch = true,
}: {
  /** Label for the last crumb on a detail route (usually the page title). */
  currentLabel?: string;
  /** Crumbs after the settings page (e.g. a status page name). */
  trail?: BreadcrumbItem[];
  showSearch?: boolean;
}) {
  const pathname = usePathname();
  if (!pathname || pathname === '/settings') return null;

  const crumbs = buildSettingsBreadcrumbs(pathname, { currentLabel, trail });

  return (
    <div className="flex items-center justify-between gap-3">
      <Breadcrumbs
        items={crumbs}
        className={cn(
          // Touch-target min-heights on phones make links taller than the text; keep it centred.
          'flex-1 [&_a]:inline-flex [&_a]:items-center',
          // On phones the section crumb is dropped so the trail stays on one line.
          crumbs.length > 2 && '[&_li:nth-child(2)]:hidden md:[&_li:nth-child(2)]:flex'
        )}
      />
      {showSearch && (
        <div className="flex shrink-0 items-center gap-2">
          {usesContextualSectionRail(pathname) && <QuickSettingsMenu pathname={pathname} />}
          <SettingsSearchTrigger className="shrink-0" />
        </div>
      )}
    </div>
  );
}
