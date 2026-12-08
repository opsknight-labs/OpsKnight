'use client';

import type { ReactNode } from 'react';
import { useSidebar } from '@/contexts/SidebarContext';
import { cn } from '@/lib/utils';

/** Left header brand/toggle slot that matches the expanded desktop sidebar edge. */
export default function AppHeaderBrandSlot({ children }: { children: ReactNode }) {
  const { isCollapsed, isMobile } = useSidebar();
  const alignedWithSidebar = !isMobile && !isCollapsed;

  return (
    <div
      data-sidebar-aligned={alignedWithSidebar ? 'true' : 'false'}
      className={cn(
        'flex h-full shrink-0 items-center gap-1 sm:gap-1.5 pl-2.5 sm:pl-3.5 pr-1 sm:pr-2',
        alignedWithSidebar
          ? 'min-[769px]:min-w-(--sidebar-width) min-[769px]:justify-between min-[769px]:border-r min-[769px]:border-white/[0.08]'
          : 'sm:border-r sm:border-white/[0.08] sm:pr-2.5'
      )}
    >
      {children}
    </div>
  );
}
