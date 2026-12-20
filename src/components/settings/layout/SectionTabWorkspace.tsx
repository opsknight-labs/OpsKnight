'use client';

import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Coins,
  Cpu,
  Database,
  FileText,
  Filter,
  Gauge,
  GitBranch,
  Globe,
  HeartPulse,
  History,
  KeyRound,
  Layers,
  LayoutList,
  Link2,
  ListChecks,
  Lock,
  Mail,
  Network,
  Play,
  Plug,
  Route,
  Scale,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  TrendingUp,
  UserCheck,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  GroupedMobilePicker,
  GroupedNavBadge,
  GroupedRailAnchorLink,
  GroupedRailContainer,
  GroupedRailGroup,
  type GroupedNavBadgeTone,
} from '@/components/navigation/GroupedNavigation';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/shadcn/dropdown-menu';
import { Button } from '@/components/ui/shadcn/button';
import {
  underlineTabItemClass,
  underlineTabListClass,
  underlineTabNavClass,
} from '@/components/ui/underline-tab-styles';
import { cn } from '@/lib/utils';

export type WorkspaceSectionIconName =
  | 'activity'
  | 'bar-chart'
  | 'bell'
  | 'book'
  | 'bot'
  | 'calendar'
  | 'check'
  | 'clipboard'
  | 'coins'
  | 'cpu'
  | 'database'
  | 'file-text'
  | 'filter'
  | 'gauge'
  | 'git-branch'
  | 'globe'
  | 'heart'
  | 'history'
  | 'key'
  | 'layers'
  | 'layout-list'
  | 'link'
  | 'list-checks'
  | 'lock'
  | 'mail'
  | 'network'
  | 'play'
  | 'plug'
  | 'route'
  | 'scale'
  | 'server'
  | 'settings'
  | 'shield'
  | 'shield-alert'
  | 'sliders'
  | 'sparkles'
  | 'terminal'
  | 'trending'
  | 'user-check'
  | 'wrench'
  | 'zap';

export type WorkspaceSectionBadgeTone = Extract<
  GroupedNavBadgeTone,
  'neutral' | 'attention' | 'positive'
>;

export type WorkspaceSectionItem = {
  id: string;
  label: string;
  icon: WorkspaceSectionIconName;
  /** Additional `#hash` anchors that live inside this section (e.g. `ai-model` -> `providers`). */
  aliases?: readonly string[];
  badge?: string;
  badgeTone?: WorkspaceSectionBadgeTone;
};

export type WorkspaceSectionGroup = {
  label: string;
  sections: readonly WorkspaceSectionItem[];
};

type SectionWorkspaceContextValue = {
  activeId: string;
  setActiveId: (id: string) => void;
  showAll: boolean;
  setShowAll: (showAll: boolean) => void;
};

const SectionWorkspaceContext = createContext<SectionWorkspaceContextValue | null>(null);

export function useSectionWorkspaceOptional() {
  return useContext(SectionWorkspaceContext);
}

function WorkspaceSectionIcon({
  name,
  className,
}: {
  name?: WorkspaceSectionIconName;
  className?: string;
}) {
  const props = { 'aria-hidden': true as const, className };
  switch (name) {
    case 'activity':
      return <Activity {...props} />;
    case 'bar-chart':
      return <BarChart3 {...props} />;
    case 'bell':
      return <Bell {...props} />;
    case 'book':
      return <BookOpen {...props} />;
    case 'bot':
      return <Bot {...props} />;
    case 'calendar':
      return <CalendarClock {...props} />;
    case 'check':
      return <CheckCircle2 {...props} />;
    case 'clipboard':
      return <ClipboardCheck {...props} />;
    case 'coins':
      return <Coins {...props} />;
    case 'cpu':
      return <Cpu {...props} />;
    case 'database':
      return <Database {...props} />;
    case 'file-text':
      return <FileText {...props} />;
    case 'filter':
      return <Filter {...props} />;
    case 'gauge':
      return <Gauge {...props} />;
    case 'git-branch':
      return <GitBranch {...props} />;
    case 'globe':
      return <Globe {...props} />;
    case 'heart':
      return <HeartPulse {...props} />;
    case 'history':
      return <History {...props} />;
    case 'key':
      return <KeyRound {...props} />;
    case 'layers':
      return <Layers {...props} />;
    case 'layout-list':
      return <LayoutList {...props} />;
    case 'link':
      return <Link2 {...props} />;
    case 'list-checks':
      return <ListChecks {...props} />;
    case 'lock':
      return <Lock {...props} />;
    case 'mail':
      return <Mail {...props} />;
    case 'network':
      return <Network {...props} />;
    case 'play':
      return <Play {...props} />;
    case 'plug':
      return <Plug {...props} />;
    case 'route':
      return <Route {...props} />;
    case 'scale':
      return <Scale {...props} />;
    case 'server':
      return <Server {...props} />;
    case 'shield':
      return <Shield {...props} />;
    case 'shield-alert':
      return <ShieldAlert {...props} />;
    case 'sliders':
      return <SlidersHorizontal {...props} />;
    case 'sparkles':
      return <Sparkles {...props} />;
    case 'terminal':
      return <Terminal {...props} />;
    case 'trending':
      return <TrendingUp {...props} />;
    case 'user-check':
      return <UserCheck {...props} />;
    case 'wrench':
      return <Wrench {...props} />;
    case 'zap':
      return <Zap {...props} />;
    default:
      return <Settings {...props} />;
  }
}

function SectionBadge({ label, tone }: { label: string; tone: WorkspaceSectionBadgeTone }) {
  return <GroupedNavBadge label={label} tone={tone} />;
}

function SectionQuerySync({
  resolveId,
  onSectionQuery,
}: {
  resolveId: (candidate: string | null | undefined) => string | null;
  onSectionQuery: (id: string) => void;
}) {
  const searchParams = useSearchParams();
  const sectionParam = searchParams?.get('section') ?? null;

  useEffect(() => {
    const resolved = resolveId(sectionParam);
    if (resolved) onSectionQuery(resolved);
  }, [sectionParam, resolveId, onSectionQuery]);

  return null;
}

function pushSectionHistoryUrl(nextUrl: string) {
  if (typeof window === 'undefined') return;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (currentUrl !== nextUrl) {
    window.history.pushState(window.history.state, '', nextUrl);
  }
}

/**
 * Service-Settings-inspired grouped left navigation rail + single active panel workspace.
 * Keeps existing `#section` hash and `?section=` links working while showing one clean section at a time.
 */
export function SectionTabWorkspace({
  groups,
  navLabel = 'On this page',
  defaultSectionId,
  backHref,
  backLabel = 'All settings',
  children,
}: {
  groups: readonly WorkspaceSectionGroup[];
  navLabel?: string;
  defaultSectionId?: string;
  backHref?: string;
  backLabel?: string;
  children: ReactNode;
}) {
  const flatSections = useMemo(() => groups.flatMap(group => group.sections), [groups]);

  const resolveId = useCallback(
    (candidate: string | null | undefined): string | null => {
      if (!candidate) return null;
      const clean = candidate.replace(/^#/, '');
      const exact = flatSections.find(item => item.id === clean || item.aliases?.includes(clean));
      return exact?.id ?? null;
    },
    [flatSections]
  );

  const fallbackId =
    defaultSectionId && resolveId(defaultSectionId)
      ? resolveId(defaultSectionId)!
      : (flatSections[0]?.id ?? '');

  const [activeId, setActiveIdState] = useState<string>(fallbackId);
  const [showAll, setShowAll] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const workspaceRef = useRef<HTMLDivElement>(null);

  const applySectionFromUrl = useCallback((resolved: string) => {
    setActiveIdState(resolved);
    setShowAll(false);
  }, []);

  // Sync with `?section=` and `#hash` on mount, hashchange, and popstate so deep links and Back always open the right panel.
  useEffect(() => {
    const pickFromLocation = () => {
      const fromHash = resolveId(window.location.hash);
      if (fromHash) {
        applySectionFromUrl(fromHash);
        return;
      }
      const fromQuery = resolveId(new URLSearchParams(window.location.search).get('section'));
      if (fromQuery) {
        applySectionFromUrl(fromQuery);
        return;
      }
      applySectionFromUrl(fallbackId);
    };
    pickFromLocation();
    window.addEventListener('hashchange', pickFromLocation);
    window.addEventListener('popstate', pickFromLocation);
    return () => {
      window.removeEventListener('hashchange', pickFromLocation);
      window.removeEventListener('popstate', pickFromLocation);
    };
  }, [resolveId, fallbackId, applySectionFromUrl]);

  const setActiveId = useCallback(
    (nextId: string, updateUrl = true) => {
      const resolved = resolveId(nextId) ?? nextId;
      setActiveIdState(resolved);
      setShowAll(false);
      if (updateUrl && typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        if (params.has('section')) params.set('section', resolved);
        const query = params.toString();
        const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}#${resolved}`;
        pushSectionHistoryUrl(nextUrl);
      }
    },
    [resolveId]
  );

  const currentIndex = flatSections.findIndex(item => item.id === activeId);
  const currentGroup =
    groups.find(group => group.sections.some(item => item.id === activeId)) ?? groups[0];
  const current =
    (currentIndex >= 0 ? flatSections.at(currentIndex) : undefined) ?? flatSections[0];
  const prevSection = currentIndex > 0 ? (flatSections.at(currentIndex - 1) ?? null) : null;
  const nextSection =
    currentIndex >= 0 && currentIndex < flatSections.length - 1
      ? (flatSections.at(currentIndex + 1) ?? null)
      : null;

  const attentionCount = flatSections.filter(item => item.badgeTone === 'attention').length;

  const handleSelectSection = (id: string) => {
    setActiveId(id);
    setMobileMenuOpen(false);
    if (workspaceRef.current) {
      const rect = workspaceRef.current.getBoundingClientRect();
      if (rect.top < 0) workspaceRef.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  };

  return (
    <SectionWorkspaceContext.Provider
      value={useMemo(
        () => ({ activeId, setActiveId, showAll, setShowAll }),
        [activeId, setActiveId, showAll]
      )}
    >
      <Suspense fallback={null}>
        <SectionQuerySync resolveId={resolveId} onSectionQuery={applySectionFromUrl} />
      </Suspense>
      <div ref={workspaceRef} className="scroll-mt-6 grid gap-5 lg:grid-cols-[228px_minmax(0,1fr)]">
        <div className="min-w-0">
          {/* Mobile / Tablet (<lg): shared GroupedMobilePicker; backHref stays inside menu + breadcrumbs */}
          <div className="lg:hidden">
            <GroupedMobilePicker
              open={mobileMenuOpen}
              onOpenChange={setMobileMenuOpen}
              ariaLabel={`Settings section: ${current?.label ?? 'Overview'}`}
              eyebrow={showAll ? 'Viewing all sections' : currentGroup?.label}
              label={showAll ? 'All sections on one page' : (current?.label ?? 'Overview')}
              icon={
                <WorkspaceSectionIcon
                  name={current?.icon}
                  className="h-4 w-4 shrink-0 text-foreground"
                />
              }
              badge={
                attentionCount > 0 ? (
                  <SectionBadge label={`${attentionCount} to set up`} tone="attention" />
                ) : undefined
              }
            >
              {groups.map((group, groupIndex) => (
                <DropdownMenuGroup key={group.label}>
                  {groupIndex > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                    {group.label}
                  </DropdownMenuLabel>
                  {group.sections.map(section => {
                    const isActive = !showAll && section.id === activeId;
                    return (
                      <DropdownMenuItem
                        key={section.id}
                        asChild
                        className="min-h-11 gap-2.5"
                        onSelect={() => handleSelectSection(section.id)}
                      >
                        <a
                          href={`#${section.id}`}
                          onClick={event => event.preventDefault()}
                          aria-current={isActive ? 'location' : undefined}
                          className={cn(isActive && 'bg-muted font-medium')}
                        >
                          <WorkspaceSectionIcon
                            name={section.icon}
                            className="h-4 w-4 shrink-0 text-muted-foreground"
                          />
                          <span className="min-w-0 flex-1 truncate">{section.label}</span>
                          {section.badge && (
                            <SectionBadge
                              label={section.badge}
                              tone={section.badgeTone ?? 'neutral'}
                            />
                          )}
                        </a>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="min-h-11 gap-2.5 text-xs font-medium text-muted-foreground"
                onSelect={() => {
                  setShowAll(currentVal => !currentVal);
                  setMobileMenuOpen(false);
                }}
              >
                <LayoutList className="h-4 w-4 shrink-0" aria-hidden="true" />
                {showAll ? 'Focus on one section' : 'Show all sections on one page'}
              </DropdownMenuItem>
              {backHref && (
                <DropdownMenuItem asChild className="min-h-11 gap-2.5 text-xs font-medium">
                  <Link href={backHref} onClick={() => setMobileMenuOpen(false)}>
                    <ArrowLeft
                      className="h-4 w-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>{backLabel}</span>
                  </Link>
                </DropdownMenuItem>
              )}
            </GroupedMobilePicker>
          </div>

          {/* Desktop (lg+): shared framed sticky left rail */}
          <GroupedRailContainer
            ariaLabel={navLabel}
            header={
              backHref ? (
                <div className="border-b border-border/80 pb-2.5">
                  <Link
                    href={backHref}
                    className="inline-flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {backLabel}
                  </Link>
                </div>
              ) : undefined
            }
            footer={
              <div className="border-t border-border/80 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAll(currentVal => !currentVal)}
                  className="inline-flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <LayoutList className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{showAll ? 'Focused view' : 'Show all sections'}</span>
                </button>
              </div>
            }
          >
            {groups.map(group => (
              <GroupedRailGroup
                key={group.label}
                label={group.label}
                divided={group.label === 'Advanced'}
              >
                {group.sections.map(section => {
                  const isActive = !showAll && section.id === activeId;
                  return (
                    <GroupedRailAnchorLink
                      key={section.id}
                      href={`#${section.id}`}
                      label={section.label}
                      active={isActive}
                      onSelect={event => {
                        event.preventDefault();
                        handleSelectSection(section.id);
                      }}
                      icon={
                        <WorkspaceSectionIcon
                          name={section.icon}
                          className={cn(
                            'h-4 w-4 shrink-0 transition-colors',
                            isActive
                              ? 'text-foreground'
                              : 'text-muted-foreground group-hover:text-foreground'
                          )}
                        />
                      }
                      badge={
                        section.badge ? (
                          <SectionBadge
                            label={section.badge}
                            tone={section.badgeTone ?? 'neutral'}
                          />
                        ) : undefined
                      }
                    />
                  );
                })}
              </GroupedRailGroup>
            ))}
          </GroupedRailContainer>
        </div>

        <div className="min-w-0 space-y-6" data-active-section={showAll ? 'all' : activeId}>
          {children}

          {!showAll && (prevSection || nextSection) && (
            <nav
              aria-label="Section pager"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4"
            >
              {prevSection ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-10 gap-2 px-2.5 text-xs sm:h-9"
                  onClick={() => handleSelectSection(prevSection.id)}
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{prevSection.label}</span>
                </Button>
              ) : (
                <span />
              )}
              {nextSection && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="ml-auto h-10 gap-2 px-3 text-xs sm:h-9"
                  onClick={() => handleSelectSection(nextSection.id)}
                >
                  <span>Next: {nextSection.label}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}
            </nav>
          )}
        </div>
      </div>
    </SectionWorkspaceContext.Provider>
  );
}

/** Wraps one section (or group of related panels) controlled by `SectionTabWorkspace`. */
export function SectionPane({
  ids,
  children,
  className,
}: {
  ids: readonly string[];
  children: ReactNode;
  className?: string;
}) {
  const ctx = useSectionWorkspaceOptional();
  const isVisible = !ctx || ctx.showAll || ids.includes(ctx.activeId);
  return (
    <div hidden={!isVisible} className={cn(isVisible ? 'space-y-6' : undefined, className)}>
      {children}
    </div>
  );
}

export type InlineSectionTabItem = {
  id: string;
  label: string;
  aliases?: readonly string[];
  count?: number;
  alert?: boolean;
};

/**
 * Horizontal inline tab bar + single active panel mode using the same hash-synced workspace
 * context, ideal for multi-section pages that already sit inside `WorkspaceSettingsNav`.
 */
export function InlineSectionWorkspace({
  label,
  items,
  defaultSectionId,
  children,
}: {
  label: string;
  items: readonly InlineSectionTabItem[];
  defaultSectionId?: string;
  children: ReactNode;
}) {
  const resolveId = useCallback(
    (candidate: string | null | undefined): string | null => {
      if (!candidate) return null;
      const clean = candidate.replace(/^#/, '');
      const exact = items.find(item => item.id === clean || item.aliases?.includes(clean));
      return exact?.id ?? null;
    },
    [items]
  );

  const fallbackId =
    defaultSectionId && resolveId(defaultSectionId)
      ? resolveId(defaultSectionId)!
      : (items[0]?.id ?? '');

  const [activeId, setActiveIdState] = useState<string>(fallbackId);
  const [showAll, setShowAll] = useState(false);
  const [inlineMenuOpen, setInlineMenuOpen] = useState(false);

  const applyInlineSection = useCallback((resolved: string) => {
    setActiveIdState(resolved);
    setShowAll(false);
    setInlineMenuOpen(false);
  }, []);

  useEffect(() => {
    const pickFromLocation = () => {
      const fromHash = resolveId(window.location.hash);
      if (fromHash) {
        applyInlineSection(fromHash);
        return;
      }
      const fromQuery = resolveId(new URLSearchParams(window.location.search).get('section'));
      if (fromQuery) {
        applyInlineSection(fromQuery);
        return;
      }
      applyInlineSection(fallbackId);
    };
    pickFromLocation();
    window.addEventListener('hashchange', pickFromLocation);
    window.addEventListener('popstate', pickFromLocation);
    return () => {
      window.removeEventListener('hashchange', pickFromLocation);
      window.removeEventListener('popstate', pickFromLocation);
    };
  }, [resolveId, fallbackId, applyInlineSection]);

  const setActiveId = useCallback(
    (nextId: string) => {
      const resolved = resolveId(nextId) ?? nextId;
      applyInlineSection(resolved);
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        if (params.has('section')) params.set('section', resolved);
        const query = params.toString();
        const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}#${resolved}`;
        pushSectionHistoryUrl(nextUrl);
      }
    },
    [resolveId, applyInlineSection]
  );

  const activeItem = items.find(item => item.id === activeId) ?? items[0];

  return (
    <SectionWorkspaceContext.Provider
      value={useMemo(
        () => ({ activeId, setActiveId, showAll, setShowAll }),
        [activeId, setActiveId, showAll]
      )}
    >
      <Suspense fallback={null}>
        <SectionQuerySync resolveId={resolveId} onSectionQuery={applyInlineSection} />
      </Suspense>
      <div className="space-y-5">
        {/* Compact mobile picker on <sm using shared GroupedMobilePicker */}
        <div className="flex items-center gap-2 sm:hidden">
          <div className="min-w-0 flex-1">
            <GroupedMobilePicker
              open={inlineMenuOpen}
              onOpenChange={setInlineMenuOpen}
              compact
              ariaLabel={`${label}: ${showAll ? 'All sections' : (activeItem?.label ?? '')}`}
              label={showAll ? 'All sections' : (activeItem?.label ?? '')}
              badge={
                !showAll && activeItem?.count !== undefined && activeItem.count > 0 ? (
                  <SectionBadge
                    label={String(activeItem.count)}
                    tone={activeItem.alert ? 'attention' : 'neutral'}
                  />
                ) : undefined
              }
            >
              {items.map(item => {
                const isActive = !showAll && item.id === activeId;
                return (
                  <DropdownMenuItem
                    key={item.id}
                    asChild
                    className="min-h-11 gap-2"
                    onSelect={() => setActiveId(item.id)}
                  >
                    <a
                      href={`#${item.id}`}
                      onClick={event => event.preventDefault()}
                      aria-current={isActive ? 'location' : undefined}
                      className={cn(isActive && 'bg-muted font-medium')}
                    >
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.count !== undefined && item.count > 0 && (
                        <SectionBadge
                          label={String(item.count)}
                          tone={item.alert ? 'attention' : 'neutral'}
                        />
                      )}
                    </a>
                  </DropdownMenuItem>
                );
              })}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="min-h-11 gap-2 text-xs font-medium text-muted-foreground"
                onSelect={() => {
                  setShowAll(prev => !prev);
                  setInlineMenuOpen(false);
                }}
              >
                <LayoutList className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{showAll ? 'Focused view' : 'Show all sections'}</span>
              </DropdownMenuItem>
            </GroupedMobilePicker>
          </div>
          <button
            type="button"
            onClick={() => setShowAll(prev => !prev)}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <LayoutList className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{showAll ? 'Focus' : 'All'}</span>
          </button>
        </div>

        <div className="hidden sm:block">
          <nav aria-label={label} className={underlineTabNavClass}>
            <ul className={underlineTabListClass}>
              {items.map(item => {
                const isActive = !showAll && item.id === activeId;
                return (
                  <li key={item.id} className="flex flex-1 shrink-0 p-0">
                    <a
                      href={`#${item.id}`}
                      onClick={event => {
                        event.preventDefault();
                        setActiveId(item.id);
                      }}
                      aria-current={isActive ? 'location' : undefined}
                      className={cn(underlineTabItemClass(isActive), 'gap-1.5 rounded-none')}
                    >
                      <span>{item.label}</span>
                      {item.count !== undefined && item.count > 0 && (
                        <GroupedNavBadge
                          label={String(item.count)}
                          tone={item.alert ? 'attention' : 'neutral'}
                        />
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>

        <div className="space-y-6" data-active-section={showAll ? 'all' : activeId}>
          {children}
        </div>
      </div>
    </SectionWorkspaceContext.Provider>
  );
}
