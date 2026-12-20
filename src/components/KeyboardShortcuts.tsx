'use client';

import { useEffect, useRef, useState, useMemo } from 'react';
import { Keyboard, X, Sparkles, Command as CommandIcon, ArrowRight } from 'lucide-react';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/shadcn/dialog';
import { EmptyState } from '@/components/patterns';
import { Input } from '@/components/ui/shadcn/input';
import Link from 'next/link';
import {
  KEYBOARD_SHORTCUTS,
  type KeyboardShortcutCategory,
  type KeyboardShortcutDefinition,
} from '@/lib/keyboard-shortcuts';

const CATEGORIES: ('All' | KeyboardShortcutCategory)[] = [
  'All',
  'Incident Triage',
  'Navigation',
  'Actions',
];

export default function KeyboardShortcuts({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [filterCategory, setFilterCategory] = useState<'All' | KeyboardShortcutCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Prevent shortcut recursion while modal is open
      if (e.key === '?' || ((e.metaKey || e.ctrlKey) && e.key === '/')) {
        e.preventDefault();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const filteredShortcuts = useMemo(() => {
    return KEYBOARD_SHORTCUTS.filter(shortcut => {
      const matchesCategory = filterCategory === 'All' || shortcut.category === filterCategory;
      if (!matchesCategory) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      return (
        shortcut.description.toLowerCase().includes(q) ||
        shortcut.category.toLowerCase().includes(q) ||
        shortcut.keys.some(k => k.toLowerCase().includes(q))
      );
    });
  }, [filterCategory, searchQuery]);

  const grouped = useMemo(() => {
    return filteredShortcuts.reduce(
      (acc, shortcut) => {
        if (!acc[shortcut.category]) {
          acc[shortcut.category] = [];
        }
        acc[shortcut.category].push(shortcut);
        return acc;
      },
      {} as Record<string, KeyboardShortcutDefinition[]>
    );
  }, [filteredShortcuts]);

  const clearFilters = () => {
    setFilterCategory('All');
    setSearchQuery('');
    searchInputRef.current?.focus();
  };

  return (
    <Dialog open={isOpen} onOpenChange={open => !open && onClose()}>
      <DialogContent
        onOpenAutoFocus={event => {
          event.preventDefault();
          searchInputRef.current?.focus();
        }}
        className="w-[calc(100vw-2rem)] sm:max-w-2xl bg-card border-border/80 rounded-2xl p-0 sm:p-0 gap-0 overflow-hidden flex flex-col max-h-[85dvh] [&>button:last-child]:top-4 [&>button:last-child]:right-4 [&>button:last-child]:h-11 [&>button:last-child]:w-11 sm:[&>button:last-child]:h-8 sm:[&>button:last-child]:w-8"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 pr-16 border-b border-border/70 bg-muted/20">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary border border-primary/20 shadow-2xs">
              <Keyboard className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <DialogTitle className="text-lg font-semibold tracking-tight text-foreground pr-0">
                  Keyboard Shortcuts
                </DialogTitle>
                <Badge variant="outline" className="text-2xs font-mono px-1.5 py-0">
                  {KEYBOARD_SHORTCUTS.length} shortcuts
                </Badge>
              </div>
              <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                Press{' '}
                <kbd className="px-1.5 py-0.5 text-2xs font-mono font-semibold bg-muted border border-border rounded">
                  Esc
                </kbd>{' '}
                anytime to dismiss
              </DialogDescription>
            </div>
          </div>
        </div>

        {/* Toolbar: Search & Category Filter Pills */}
        <div className="px-6 py-3.5 border-b border-border/60 bg-card/60 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Input
              ref={searchInputRef}
              type="text"
              aria-label="Filter shortcuts by key or action"
              placeholder="Filter shortcuts by key or action…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="h-9 pl-3 pr-8 text-xs bg-background"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear shortcut filter"
                onClick={() => {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
            {CATEGORIES.map(category => {
              const active = filterCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilterCategory(category)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-all focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring ${
                    active
                      ? 'bg-primary text-primary-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>
        </div>

        {/* Content list */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-6">
          {Object.keys(grouped).length === 0 ? (
            <EmptyState
              variant="simple"
              icon={<Keyboard aria-hidden="true" />}
              title="No shortcuts found"
              description="Try searching for a different action or clearing filters."
              action={
                <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            Object.entries(grouped).map(([category, items]) => (
              <div key={category} className="space-y-2">
                <div className="flex items-center justify-between pb-1.5 border-b border-border/50">
                  <div className="flex items-center gap-2">
                    <CommandIcon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {category}
                    </h3>
                  </div>
                  <span className="text-2xs text-muted-foreground/70 font-mono tabular-nums">
                    {items.length} {items.length === 1 ? 'shortcut' : 'shortcuts'}
                  </span>
                </div>

                <div className="grid gap-1.5 sm:grid-cols-1">
                  {items.map((shortcut, idx) => (
                    <div
                      key={idx}
                      className="group flex items-center justify-between px-3 py-2 rounded-xl border border-transparent hover:border-border/60 hover:bg-muted/40 transition-colors"
                    >
                      <span className="text-xs sm:text-sm font-medium text-foreground/90">
                        {shortcut.description}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {shortcut.keys.map((key, keyIndex) => (
                          <kbd
                            key={keyIndex}
                            className="flex items-center justify-center min-w-[26px] h-6 px-1.5 text-xs font-mono font-semibold rounded-md border border-border/80 bg-muted text-foreground shadow-2xs group-hover:border-border"
                          >
                            {key}
                          </kbd>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-border/70 bg-muted/20 flex items-center justify-between text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span className="hidden sm:inline">Shortcuts are disabled when typing in inputs</span>
            <span className="sm:hidden">Disabled in input fields</span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/shortcuts"
              onClick={onClose}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring rounded"
            >
              Full guide
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              className="h-8 text-xs px-2.5"
            >
              Close
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
