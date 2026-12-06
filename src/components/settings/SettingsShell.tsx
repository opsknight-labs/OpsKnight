'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { CommandPalette } from '@/components/settings/layout/CommandPalette';
import {
  usesContextualSectionRail,
  WorkspaceSettingsNav,
} from '@/components/settings/layout/WorkspaceSettingsNav';

type Props = {
  isAdmin?: boolean;
  isResponderOrAbove?: boolean;
  isAuditor?: boolean;
  children: React.ReactNode;
};

/**
 * Page frame for every settings route: pairs WorkspaceSettingsNav (`240px` sticky rail on `lg+`,
 * grouped picker below `lg`) alongside page content, while delegating the rail slot cleanly to
 * Intelligence's own `SectionTabWorkspace` when inside `/settings/intelligence`.
 */
export default function SettingsShell({ children, isAdmin, isResponderOrAbove, isAuditor }: Props) {
  const pathname = usePathname();
  const hasContextualRail = usesContextualSectionRail(pathname);

  return (
    <div className="mx-auto w-full max-w-[1600px]">
      <CommandPalette
        isAdmin={isAdmin}
        isResponderOrAbove={isResponderOrAbove}
        isAuditor={isAuditor}
      />
      {hasContextualRail ? (
        children
      ) : (
        <div className="grid gap-5 lg:grid-cols-[228px_minmax(0,1fr)]">
          <aside className={pathname === '/settings' ? 'hidden min-w-0 lg:block' : 'min-w-0'}>
            <WorkspaceSettingsNav
              isAdmin={isAdmin}
              isResponderOrAbove={isResponderOrAbove}
              isAuditor={isAuditor}
            />
          </aside>
          <div className="min-w-0">{children}</div>
        </div>
      )}
    </div>
  );
}
