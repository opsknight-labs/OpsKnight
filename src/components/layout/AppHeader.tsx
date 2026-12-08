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
        // `transform-[translateZ(0)]` promotes to GPU layer in Safari without
        // creating a new stacking context that would break position:fixed.
        // Do NOT add will-change:transform here — it breaks fixed in Safari.
        'app-header ok-inverse-surface fixed top-0 left-0 right-0 z-40 flex h-14 w-full items-center gap-0 border-b border-white/[0.08] bg-[#09090b]/95 backdrop-blur-md pl-0 pr-2 sm:pr-4 select-none text-zinc-100 transform-[translateZ(0)]',
        className
      )}
    >
      {children}
    </header>
  );
}
