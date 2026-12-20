'use client';

import React, {
  useCallback,
  useMemo,
  useState,
  useEffect,
  useRef,
  useTransition,
  Suspense,
  type ReactNode,
} from 'react';
import { usePathname, useSearchParams, useRouter } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/shadcn/tabs';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { ChevronLeft, ChevronRight, ChevronsUpDown, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

function TabUrlSync({
  urlParamName,
  validTabIds,
  fallbackDefaultTab,
  onUrlTabChange,
}: {
  urlParamName: string;
  validTabIds: Set<string>;
  fallbackDefaultTab: string;
  onUrlTabChange: (tab: string) => void;
}) {
  const searchParams = useSearchParams();
  const lastParamRef = useRef<string | null>(null);
  const onUrlTabChangeRef = useRef(onUrlTabChange);
  useEffect(() => {
    onUrlTabChangeRef.current = onUrlTabChange;
  }, [onUrlTabChange]);

  useEffect(() => {
    if (!searchParams) return;
    const urlTab = searchParams.get(urlParamName);
    if (urlTab && validTabIds.has(urlTab) && urlTab !== lastParamRef.current) {
      lastParamRef.current = urlTab;
      onUrlTabChangeRef.current(urlTab);
    } else if (!urlTab && lastParamRef.current !== null) {
      lastParamRef.current = null;
      onUrlTabChangeRef.current(fallbackDefaultTab);
    }
  }, [searchParams, urlParamName, validTabIds, fallbackDefaultTab]);
  return null;
}

export type DetailTabItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  count?: number | string;
  /** `critical`: something is on fire (active incidents); `attention`: something needs setting up. */
  countTone?: 'neutral' | 'critical' | 'attention';
  badge?: ReactNode;
  content?: ReactNode;
  /** Keep the content mounted (hidden) while another tab is active, preserving unsaved state. */
  keepMounted?: boolean;
  disabled?: boolean;
};

export type DetailTabsProps = {
  tabs: DetailTabItem[];
  defaultTab?: string;
  activeTab?: string;
  onTabChange?: (tabId: string) => void;
  syncWithUrl?: boolean;
  /** How shallow URL sync updates browser history (`replace` keeps editor sub-tabs out of Back/Forward history). */
  historyMode?: 'push' | 'replace';
  navigationMode?: 'shallow' | 'server';
  urlParamName?: string;
  layout?: 'grid' | 'auto';
  className?: string;
  listClassName?: string;
  /** Names the tab list and the small-screen picker ("Section: Overview"). */
  label?: string;
  contentClassName?: string;
  actions?: ReactNode;
  children?: ReactNode;
};

const iconSlot = 'flex shrink-0 items-center [&_svg]:h-4 [&_svg]:w-4';

const COUNT_TONE = {
  neutral:
    'bg-muted-foreground/12 text-ink-600 group-data-[look=active]:bg-primary/10 group-data-[look=active]:text-primary',
  critical:
    'bg-status-critical-soft text-status-critical-deep dark:bg-status-critical/15 dark:text-rose-300',
  attention:
    'bg-status-elevated-soft text-status-elevated-deep dark:bg-status-elevated/15 dark:text-amber-300',
} as const;

function TabMeta({ tab }: { tab: DetailTabItem }) {
  return (
    <>
      {tab.count !== undefined && tab.count !== null && (
        <span
          className={cn(
            'rounded-full px-1.5 py-px text-xs font-medium leading-4 tabular-nums',
            tab.countTone === 'critical'
              ? COUNT_TONE.critical
              : tab.countTone === 'attention'
                ? COUNT_TONE.attention
                : COUNT_TONE.neutral
          )}
        >
          {tab.count}
        </span>
      )}
      {tab.badge && <span className="flex shrink-0 items-center">{tab.badge}</span>}
    </>
  );
}

/** The tab icon, or a spinner while that tab's data is on its way. */
function TabIcon({ tab, pending }: { tab: DetailTabItem; pending: boolean }) {
  if (pending) {
    return (
      <span className={iconSlot}>
        <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />
      </span>
    );
  }
  return tab.icon ? <span className={cn(iconSlot, 'transition-colors')}>{tab.icon}</span> : null;
}

/** Ctrl/Cmd/Shift-click and middle-click open the tab's URL in a new browser tab, as a link would. */
function openInNewTab(event: React.MouseEvent, href: string | undefined) {
  if (!href) return false;
  const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1;
  if (!modified) return false;
  event.preventDefault();
  window.open(href, '_blank', 'noopener');
  return true;
}

type TabListProps = {
  tabs: DetailTabItem[];
  /** The tab on screen, or the one being loaded. */
  shownTab: string;
  pendingTab: string | null;
  label: string;
  hrefFor?: (tabId: string) => string;
  onIntent?: (tabId: string) => void;
};

function SectionPicker({
  tabs,
  shownTab,
  pendingTab,
  label,
  hrefFor,
  onSelect,
}: TabListProps & { onSelect: (tabId: string) => void }) {
  const current = tabs.find(t => t.id === shownTab) ?? tabs[0];
  if (!current) return null;
  return (
    <div className="md:hidden">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`${label}: ${current.label}`}
            aria-busy={pendingTab ? true : undefined}
            className="flex h-11 w-full items-center gap-2 rounded-lg border border-border bg-card px-3 text-left text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex shrink-0 text-muted-foreground">
              <TabIcon tab={current} pending={pendingTab === current.id} />
            </span>
            <span className="min-w-0 truncate">{current.label}</span>
            <TabMeta tab={current} />
            <ChevronsUpDown
              aria-hidden="true"
              className="ml-auto h-4 w-4 shrink-0 text-muted-foreground"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-(--radix-dropdown-menu-trigger-width) max-w-[calc(100vw-2rem)]"
        >
          <DropdownMenuRadioGroup value={shownTab} onValueChange={onSelect}>
            {tabs.map(tab => (
              <DropdownMenuRadioItem
                key={tab.id}
                value={tab.id}
                disabled={tab.disabled}
                className="min-h-11 gap-2"
                onAuxClick={event => openInNewTab(event, hrefFor?.(tab.id))}
              >
                <span className="flex shrink-0 text-muted-foreground">
                  <TabIcon tab={tab} pending={false} />
                </span>
                <span className="min-w-0 flex-1 truncate">{tab.label}</span>
                <TabMeta tab={tab} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function ScrollableTabList({
  tabs,
  shownTab,
  pendingTab,
  layout,
  label,
  className,
  hrefFor,
  onIntent,
}: TabListProps & { layout: 'grid' | 'auto'; className?: string }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ left: false, right: false });

  const updateFade = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setFade(prev => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    updateFade();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateFade);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [updateFade]);

  // Keep the shown tab visible. Scroll only the strip (not scrollIntoView) so the page never jumps.
  useEffect(() => {
    const el = scrollerRef.current;
    const active = el?.querySelector<HTMLElement>('[role="tab"][data-look="active"]');
    if (!el || !active) return;
    const box = el.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.left < box.left) el.scrollLeft -= box.left - tab.left + 24;
    else if (tab.right > box.right) el.scrollLeft += tab.right - box.right + 24;
  }, [shownTab]);

  const scrollByOffset = (delta: number) => {
    scrollerRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <div className="relative hidden min-w-0 flex-1 md:block">
      <div
        ref={scrollerRef}
        onScroll={updateFade}
        className={cn(
          'overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden',
          fade.left && 'pl-7',
          fade.right && 'pr-7'
        )}
      >
        <TabsList
          aria-label={label}
          className={cn(
            'flex h-auto w-max min-w-full flex-nowrap items-stretch justify-start gap-1 rounded-none border-b border-border bg-transparent p-0',
            className
          )}
        >
          {tabs.map(tab => {
            const look = tab.id === shownTab ? 'active' : 'idle';
            const pending = tab.id === pendingTab;
            return (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                disabled={tab.disabled}
                data-look={look}
                aria-busy={pending ? true : undefined}
                onPointerEnter={() => onIntent?.(tab.id)}
                onFocus={() => onIntent?.(tab.id)}
                onMouseDown={event => {
                  // Radix selects on mousedown; a modified click opens a new browser tab instead.
                  if (hrefFor && (event.metaKey || event.ctrlKey || event.shiftKey)) {
                    event.preventDefault();
                  }
                }}
                onClick={event => openInNewTab(event, hrefFor?.(tab.id))}
                onAuxClick={event => openInNewTab(event, hrefFor?.(tab.id))}
                className={cn(
                  // Underline tabs: the bar carries no chrome, the shown tab gets a 2px primary rule.
                  'group relative -mb-px h-10 shrink-0 gap-2 rounded-none border-0 bg-transparent px-3 py-0 text-sm font-medium shadow-none ring-0',
                  'transition-colors duration-150 motion-reduce:transition-none',
                  'after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-transparent after:transition-colors',
                  'hover:text-foreground hover:after:bg-border',
                  'data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:ring-0',
                  'data-[look=idle]:text-ink-600 data-[look=idle]:data-[state=active]:text-ink-600',
                  'data-[look=active]:text-foreground data-[look=active]:after:bg-primary',
                  'focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:ring-offset-0',
                  layout === 'grid' && 'flex-1'
                )}
              >
                <span className="flex text-muted-foreground group-data-[look=active]:text-primary">
                  <TabIcon tab={tab} pending={pending} />
                </span>
                <span>{tab.label}</span>
                <TabMeta tab={tab} />
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>
      {fade.left && (
        <div className="pointer-events-none absolute bottom-px left-0 top-0 flex items-center bg-linear-to-r from-background via-background/95 to-transparent pr-3">
          <button
            type="button"
            onClick={() => scrollByOffset(-220)}
            aria-label="Scroll tabs left"
            className="pointer-events-auto inline-flex h-6 w-6 items-center justify-center rounded-md border border-border bg-card text-muted-foreground shadow-2xs transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
      {fade.right && (
        <div className="pointer-events-none absolute bottom-px right-0 top-0 flex items-center bg-linear-to-l from-background via-background/95 to-transparent pl-3">
          <button
            type="button"
            onClick={() => scrollByOffset(220)}
            aria-label="Scroll tabs right"
            className="pointer-events-auto inline-flex h-6 w-6 items-center justify-center rounded-md border border-border bg-card text-muted-foreground shadow-2xs transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function DetailTabs({
  tabs,
  defaultTab,
  activeTab: controlledActiveTab,
  onTabChange,
  syncWithUrl = true,
  historyMode = 'push',
  navigationMode = 'shallow',
  urlParamName = 'tab',
  layout = 'grid',
  className,
  listClassName,
  label,
  contentClassName,
  actions,
  children,
}: DetailTabsProps) {
  const router = useRouter();
  const pathname = usePathname();
  // Server navigation needs the URL; without it the tabs switch locally like shallow ones.
  const serverMode = navigationMode === 'server' && syncWithUrl;

  const validTabIds = useMemo(() => new Set(tabs.map(t => t.id)), [tabs]);
  const fallbackDefaultTab = tabs[0]?.id || 'overview';
  const initialTab = defaultTab && validTabIds.has(defaultTab) ? defaultTab : fallbackDefaultTab;

  // Shallow mode: local state switches the panel at once (every panel's content is already here).
  const [selectedTab, setSelectedTab] = useState(controlledActiveTab || initialTab);
  const selection = useRef(selectedTab);

  const [prevControlledActiveTab, setPrevControlledActiveTab] = useState(controlledActiveTab);
  if (controlledActiveTab !== prevControlledActiveTab) {
    setPrevControlledActiveTab(controlledActiveTab);
    if (controlledActiveTab) {
      setSelectedTab(controlledActiveTab);
    }
  }

  // Server mode: the page renders only the tab in the URL. Until the next one arrives, the current
  // panel stays on screen (dimmed) and the clicked tab shows a spinner, instead of an empty panel.
  const [isNavigating, startNavigation] = useTransition();
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const serverTab = controlledActiveTab || initialTab;
  const loadingTab = serverMode && isNavigating && pendingTab !== serverTab ? pendingTab : null;

  const popSyncRef = useRef({ urlParamName, validTabIds, initialTab, onTabChange });
  useEffect(() => {
    popSyncRef.current = { urlParamName, validTabIds, initialTab, onTabChange };
  }, [urlParamName, validTabIds, initialTab, onTabChange]);

  // Listen to popstate (browser back/forward) with a stable subscription so parent re-renders
  // during Next.js router transitions never tear down the listener mid-dispatch.
  useEffect(() => {
    if (!syncWithUrl || serverMode) return;

    const handlePopState = () => {
      if (typeof window !== 'undefined') {
        const {
          urlParamName: paramName,
          validTabIds: validIds,
          initialTab: defaultTabId,
          onTabChange: notifyChange,
        } = popSyncRef.current;
        const urlParams = new URLSearchParams(window.location.search);
        const urlTab = urlParams.get(paramName);
        const targetTab = urlTab && validIds.has(urlTab) ? urlTab : defaultTabId;
        selection.current = targetTab;
        setSelectedTab(targetTab);
        if (notifyChange) {
          notifyChange(targetTab);
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [syncWithUrl, serverMode]);

  const currentTab = serverMode ? serverTab : controlledActiveTab || selectedTab;

  useEffect(() => {
    selection.current = currentTab;
  }, [currentTab]);

  const hrefFor = useCallback(
    (tabId: string) => {
      const params = new URLSearchParams(
        typeof window === 'undefined' ? '' : window.location.search
      );
      if (tabId === fallbackDefaultTab) params.delete(urlParamName);
      else params.set(urlParamName, tabId);
      // Server mode: a section or page number belongs to the tab being left, not the one opened.
      if (serverMode && tabId !== currentTab) {
        for (const key of ['section', 'page']) if (key !== urlParamName) params.delete(key);
      }
      const query = params.toString();
      return query ? `${pathname}?${query}` : pathname;
    },
    [fallbackDefaultTab, urlParamName, pathname, serverMode, currentTab]
  );

  const prefetched = useRef(new Set<string>());
  const prefetch = useCallback(
    (tabId: string) => {
      if (!serverMode || tabId === currentTab) return;
      const href = hrefFor(tabId);
      if (prefetched.current.has(href)) return;
      prefetched.current.add(href);
      router.prefetch(href);
    },
    [serverMode, currentTab, hrefFor, router]
  );

  const handleTabChange = (nextTabId: string) => {
    const shown = loadingTab ?? currentTab;
    if (nextTabId === shown) return;
    // Debounce duplicate in-flight activations for the same pending tab
    if (nextTabId === selection.current && nextTabId !== currentTab) return;
    if (syncWithUrl && typeof window !== 'undefined') {
      const change = new CustomEvent('opsknight:settings-navigation', {
        cancelable: true,
        detail: { parameter: urlParamName, value: nextTabId },
      });
      if (!window.dispatchEvent(change)) return;
    }
    selection.current = nextTabId;
    onTabChange?.(nextTabId);

    if (serverMode && typeof window !== 'undefined') {
      setPendingTab(nextTabId);
      // push, so Back returns to the previous tab.
      startNavigation(() => {
        try {
          const result = router.push(hrefFor(nextTabId), { scroll: false }) as unknown;
          if (result && typeof (result as Promise<unknown>).catch === 'function') {
            return (result as Promise<unknown>).then(
              () => undefined,
              () => {
                if (selection.current === nextTabId) {
                  selection.current = currentTab;
                }
                setPendingTab(prev => (prev === nextTabId ? null : prev));
              }
            );
          }
          return undefined;
        } catch {
          if (selection.current === nextTabId) {
            selection.current = currentTab;
          }
          setPendingTab(prev => (prev === nextTabId ? null : prev));
          return undefined;
        }
      });
      return;
    }

    setSelectedTab(nextTabId);
    if (syncWithUrl && typeof window !== 'undefined') {
      // Shallow: push history by default so Back returns to the previous tab, or replace for nested editor tabs.
      const nextUrl = hrefFor(nextTabId);
      const currentUrl = `${window.location.pathname}${window.location.search}`;
      if (nextUrl !== currentUrl) {
        if (historyMode === 'replace') {
          window.history.replaceState(window.history.state, '', nextUrl);
        } else {
          window.history.pushState(window.history.state, '', nextUrl);
        }
      }
    }
  };

  const listProps: TabListProps = {
    tabs,
    shownTab: loadingTab ?? currentTab,
    pendingTab: loadingTab,
    label: label ?? 'Section',
    hrefFor: serverMode ? hrefFor : undefined,
    onIntent: prefetch,
  };

  return (
    <>
      {syncWithUrl && !serverMode && controlledActiveTab === undefined && (
        <Suspense fallback={null}>
          <TabUrlSync
            urlParamName={urlParamName}
            validTabIds={validTabIds}
            fallbackDefaultTab={initialTab}
            onUrlTabChange={tab => {
              selection.current = tab;
              setSelectedTab(tab);
              if (onTabChange) {
                onTabChange(tab);
              }
            }}
          />
        </Suspense>
      )}
      <Tabs
        value={currentTab}
        onValueChange={handleTabChange}
        className={cn('space-y-6', className)}
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          {/* Below md: one full-width section picker instead of a cramped/wrapping row. */}
          <SectionPicker {...listProps} onSelect={handleTabChange} />
          <ScrollableTabList
            {...listProps}
            label={label ?? 'Sections'}
            layout={layout}
            className={listClassName}
          />
          {actions && <div className="flex shrink-0 items-center gap-2 md:pb-1">{actions}</div>}
        </div>

        <div
          aria-busy={loadingTab ? true : undefined}
          className={cn(
            'transition-opacity motion-reduce:transition-none',
            // Dim only if the load is noticeable, so fast switches do not flicker.
            loadingTab ? 'opacity-55 delay-150 duration-200' : 'opacity-100 duration-100'
          )}
        >
          {children
            ? children
            : tabs.map(tab =>
                tab.content || (serverMode && tab.id === currentTab) ? (
                  <TabsContent
                    key={tab.id}
                    value={tab.id}
                    forceMount={tab.keepMounted ? true : undefined}
                    className={cn(
                      'focus-visible:outline-hidden data-[state=active]:animate-in data-[state=active]:fade-in-50 data-[state=active]:duration-200',
                      tab.keepMounted && 'data-[state=inactive]:hidden',
                      contentClassName
                    )}
                  >
                    {tab.content ?? (
                      <div
                        role="status"
                        aria-busy="true"
                        aria-label={`Loading ${tab.label}`}
                        className="h-40 animate-pulse rounded-lg border bg-muted/40"
                      />
                    )}
                  </TabsContent>
                ) : null
              )}
        </div>
      </Tabs>
    </>
  );
}

export { TabsContent as DetailTabContent };
