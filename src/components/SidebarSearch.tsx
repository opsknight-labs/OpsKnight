'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { Search as SearchIcon } from 'lucide-react';

// The palette (cmdk, dialog, command list) loads on first hover, focus or ⌘K, not with the shell.
const loadPalette = () => import('@/components/command-palette/CommandPalette');
const CommandPalette = dynamic(loadPalette, { ssr: false });

const emptySubscribe = () => () => {};

/** Topbar trigger for the ⌘K command palette. Owns the global ⌘K / Ctrl+K shortcut. */
export default function SidebarSearch() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const modKey = useSyncExternalStore(
    emptySubscribe,
    () =>
      /(Mac|iPhone|iPod|iPad)/i.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl',
    () => '⌘'
  );

  const show = (next: boolean) => {
    if (next) setMounted(true);
    setOpen(next);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        // Another modal or dropdown owns the keyboard: do not stack the palette over it.
        if (
          document.querySelector(
            '[role="dialog"]:not([data-command-palette]), [role="alertdialog"], [role="menu"]'
          )
        )
          return;
        event.preventDefault();
        setMounted(true);
        setOpen(prev => !prev);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => show(true)}
        onPointerEnter={() => void loadPalette()}
        onFocus={() => void loadPalette()}
        aria-label="Search or jump to…"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="Meta+K Control+K"
        className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04] text-zinc-300 shadow-2xs transition-colors hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-zinc-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring min-[769px]:w-full min-[769px]:min-w-0 min-[769px]:shrink min-[769px]:max-w-sm lg:max-w-md min-[769px]:justify-start min-[769px]:gap-2 min-[769px]:px-2.5 min-[769px]:text-xs"
      >
        <SearchIcon className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
        <span className="hidden min-[769px]:inline min-[880px]:hidden flex-1 truncate text-left text-zinc-400">
          Search…
        </span>
        <span className="hidden min-[880px]:inline flex-1 truncate text-left text-zinc-400">
          Search or jump to…
        </span>
        <kbd className="hidden min-[880px]:inline-flex h-5 shrink-0 items-center gap-0.5 rounded border border-white/[0.1] bg-white/[0.06] px-1.5 font-mono text-2xs font-medium text-zinc-400">
          {modKey}K
        </kbd>
      </button>
      {mounted && (
        <CommandPalette
          open={open}
          onOpenChange={show}
          returnFocusTo={triggerRef}
          modKey={modKey}
        />
      )}
    </>
  );
}
