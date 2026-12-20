'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useCreateIncidentModal } from '@/contexts/IncidentCreationModalContext';
import { GLOBAL_NAVIGATION_SHORTCUTS, isShortcutBlocked } from '@/lib/keyboard-shortcuts';

type KeyboardHandlerProps = {
  onShortcutsToggle: () => void;
};

export { isTypingTarget } from '@/lib/keyboard-shortcuts';

export default function GlobalKeyboardHandler({ onShortcutsToggle }: KeyboardHandlerProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { openCreateIncident } = useCreateIncidentModal();
  const [gPressed, setGPressed] = useState(false);

  // Use refs to avoid re-attaching event listeners when state/callbacks change
  const gPressedRef = useRef(gPressed);
  const pathnameRef = useRef(pathname);
  const onShortcutsToggleRef = useRef(onShortcutsToggle);
  const openCreateIncidentRef = useRef(openCreateIncident);

  // Keep refs in sync
  useEffect(() => {
    gPressedRef.current = gPressed;
  }, [gPressed]);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    onShortcutsToggleRef.current = onShortcutsToggle;
  }, [onShortcutsToggle]);

  useEffect(() => {
    openCreateIncidentRef.current = openCreateIncident;
  }, [openCreateIncident]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore typing in text fields, pickers, menus and dialogs; checkboxes and buttons keep shortcuts working.
      if (isShortcutBlocked(e)) return;

      // G key for navigation (G+D, G+I, etc.)
      if (e.key === 'g' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        setGPressed(true);
        return;
      }

      // If G was pressed, handle navigation
      if (gPressedRef.current && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const key = e.key.toLowerCase();
        const destination = GLOBAL_NAVIGATION_SHORTCUTS.find(item => item.key === key);
        if (destination) {
          e.preventDefault();
          router.push(destination.href);
        }
        setGPressed(false);
        return;
      }

      // Reset G state if another key is pressed
      if (gPressedRef.current) {
        setGPressed(false);
      }

      // ? key for shortcuts
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        onShortcutsToggleRef.current();
      }

      // Plain 'c' (without Cmd/Ctrl/Alt/Shift) opens Quick Create; never hijack system Cmd+C / Ctrl+C copy.
      if (e.key === 'c' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('openQuickCreate'));
      }

      // N key for new incident (when on incidents page)
      if (
        e.key === 'n' &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        pathnameRef.current?.startsWith('/incidents')
      ) {
        e.preventDefault();
        openCreateIncidentRef.current();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [router]); // Only router is needed as dependency since we use refs for others

  // Reset G state after timeout
  useEffect(() => {
    if (gPressed) {
      const timeout = setTimeout(() => setGPressed(false), 1000);
      return () => clearTimeout(timeout);
    }
  }, [gPressed]);

  if (!gPressed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-[calc(var(--status-bar-height,0px)+0.75rem)] right-4 z-1035 hidden items-center gap-2 rounded-lg border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-lg sm:flex"
    >
      <span className="font-medium text-muted-foreground">Go to</span>
      <span className="flex items-center gap-1.5 font-mono text-2xs">
        {GLOBAL_NAVIGATION_SHORTCUTS.map(item => (
          <span key={item.key} className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border bg-muted px-1 py-0.5 uppercase">
              {item.key}
            </kbd>
            <span className="text-muted-foreground">
              {item.description.replace(/^Go to\s+/i, '')}
            </span>
          </span>
        ))}
      </span>
    </div>
  );
}
