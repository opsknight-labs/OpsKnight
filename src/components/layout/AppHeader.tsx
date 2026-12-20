'use client';

import React from 'react';
import { cn } from '@/lib/utils';

interface AppHeaderProps {
  children: React.ReactNode;
  className?: string;
}

export default function AppHeader({ children, className }: AppHeaderProps) {
  return (
    <header
      id="app-header"
      className={cn(
        // `transform-[translateZ(0)]` promotes to GPU layer in Safari; kept alongside backdrop-blur
        // since topbar menus portal outside the header.
        'app-header ok-inverse-surface fixed top-0 left-0 right-0 z-40 flex h-14 w-full items-center gap-0 border-b border-white/[0.08] bg-background/95 backdrop-blur-md pl-0 pr-2 pt-[env(safe-area-inset-top,0px)] sm:pr-4 select-none text-zinc-100 transform-[translateZ(0)]',
        className
      )}
    >
      {children}
    </header>
  );
}
