'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useRouter } from 'next/navigation';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  BarChart,
  BookOpen,
  Boxes,
  Calendar,
  CalendarClock,
  FilePlus,
  FileText,
  Keyboard,
  LayoutDashboard,
  ListTodo,
  Loader2,
  Monitor,
  MonitorCheck,
  Moon,
  PieChart,
  Plus,
  Search as SearchIcon,
  Server,
  Shield,
  Sparkles,
  Sun,
  User,
  Users,
  Wrench,
  Zap,
  Check,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/shadcn/command';
import { DialogOverlay, DialogPortal } from '@/components/ui/shadcn/dialog';
import UserAvatar from '@/components/UserAvatar';
import { BS_STATUS_META } from '@/components/business-service/HealthBadge';
import { toneClasses } from '@/components/patterns/status-tone';
import type { BsStatus } from '@/lib/business-services/contract';
import { cn } from '@/lib/utils';
import PaletteKnowledgeResults, {
  type PaletteKnowledgeState,
} from '@/components/search/PaletteKnowledgeResults';
import { openSquire } from '@/components/squire/squire-bus';
import {
  queryAddressesAssistant,
  questionFromPaletteQuery,
} from '@/components/squire/palette-question';
import { useCreateIncidentModal } from '@/contexts/IncidentCreationModalContext';
import { useAccess } from '@/components/access/AccessProvider';
import { CAPABILITIES } from '@/lib/authorization';
import { useThemePreference } from '@/hooks/use-theme-preference';
import { GLOBAL_NAVIGATION_SHORTCUTS } from '@/lib/keyboard-shortcuts';
import type { ThemeChoice } from '@/lib/theme-preference';
import {
  groupResults,
  pushRecent,
  rankCommands,
  readRecents,
  type EntityType,
  type PaletteCommand,
  type SearchResult,
} from './palette-model';
import { MIN_SEARCH_LENGTH, useEntitySearch } from './use-entity-search';

type Entry = PaletteCommand & { icon: LucideIcon };

const goShortcut = (href: string) => {
  const key = GLOBAL_NAVIGATION_SHORTCUTS.find(item => item.href === href)?.key;
  return key ? ['G', key.toUpperCase()] : undefined;
};

const nav = (
  id: string,
  title: string,
  subtitle: string,
  href: string,
  icon: LucideIcon,
  keywords: string[]
): Entry => ({
  id,
  group: 'navigate',
  title,
  subtitle,
  href,
  icon,
  keywords,
  shortcut: goShortcut(href),
});

const NAVIGATE: Entry[] = [
  nav('nav-dashboard', 'Dashboard', 'System overview & metrics', '/', LayoutDashboard, [
    'overview',
    'home',
    'main',
    'summary',
  ]),
  nav('nav-incidents', 'Incidents', 'Active & resolved incidents', '/incidents', Zap, [
    'incident',
    'alerts',
    'outages',
    'issues',
    'tickets',
  ]),
  nav('nav-services', 'Services', 'Service registry & status', '/services', Server, [
    'service',
    'components',
    'microservices',
    'infrastructure',
    'endpoints',
  ]),
  nav(
    'nav-business-services',
    'Business services',
    'What customers rely on, and its health',
    '/services/business',
    Boxes,
    ['business', 'capability', 'customer', 'impact', 'catalog', 'tier']
  ),
  nav(
    'nav-status-dashboard',
    'Status dashboard',
    'Internal status of every business service',
    '/status-dashboard',
    MonitorCheck,
    ['status', 'dashboard', 'stakeholder', 'health', 'wallboard', 'outage']
  ),
  nav('nav-schedules', 'Schedules', 'On-call shifts & rotations', '/schedules', Calendar, [
    'schedule',
    'oncall',
    'on-call',
    'shifts',
    'rotations',
    'calendar',
    'handoff',
  ]),
  nav(
    'nav-policies',
    'Escalation Policies',
    'Alert routing & escalation tiers',
    '/policies',
    Shield,
    ['policy', 'escalation', 'routing', 'rules', 'tiers']
  ),
  nav('nav-teams', 'Teams', 'Team directory & rosters', '/teams', Users, [
    'team',
    'groups',
    'squads',
    'members',
  ]),
  nav('nav-users', 'Users', 'User directory & access roles', '/users', User, [
    'user',
    'people',
    'responders',
    'accounts',
    'members',
    'directory',
  ]),
  nav(
    'nav-runbooks',
    'Runbooks',
    'Automated and manual response procedures',
    '/runbooks',
    BookOpen,
    ['runbook', 'automation', 'playbooks', 'procedures']
  ),
  nav('nav-analytics', 'Analytics', 'MTTA, MTTR & SLA compliance trends', '/reports', PieChart, [
    'metrics',
    'mtta',
    'mttr',
    'sla',
    'trends',
    'insights',
    'uptime',
  ]),
  nav(
    'nav-reports',
    'Dashboards',
    'Ready-made and custom dashboards, schedules and TV links',
    '/reports/dashboards',
    BarChart,
    ['report', 'dashboards', 'executive', 'reliability']
  ),
  nav(
    'nav-postmortems',
    'Postmortems',
    'Root cause analysis & lessons learned',
    '/postmortems',
    FileText,
    ['postmortem', 'rca', 'retrospectives', 'lessons', 'incident reports']
  ),
  nav(
    'nav-action-items',
    'Action Items',
    'Post-incident corrective actions',
    '/action-items',
    ListTodo,
    ['action item', 'tasks', 'remediation', 'todos', 'followups']
  ),
  nav('nav-settings', 'Settings', 'Integrations, API keys & preferences', '/settings', Wrench, [
    'setting',
    'configuration',
    'integrations',
    'api keys',
    'slack',
    'profile',
  ]),
];

const action = (
  id: string,
  title: string,
  subtitle: string,
  icon: LucideIcon,
  keywords: string[],
  extra: Partial<Entry> = {}
): Entry => ({ id, group: 'actions', title, subtitle, icon, keywords, ...extra });

const ACTIONS: Entry[] = [
  action('create-incident', 'Create incident', 'Declare a new incident', Zap, [
    'new incident',
    'declare',
    'trigger',
    'page',
    'create',
  ]),
  action(
    'create-service',
    'Create service',
    'Open the Create Service drawer',
    Plus,
    ['new service', 'add', 'create'],
    {
      href: '/services?create=1',
    }
  ),
  action(
    'create-business-service',
    'Create business service',
    'Name something customers rely on',
    Plus,
    ['new business service', 'capability', 'add', 'create'],
    {
      href: '/services/business/new',
    }
  ),
  action(
    'business-service-setup',
    'Guided business service setup',
    'Build the catalog step by step',
    Boxes,
    ['setup', 'wizard', 'onboarding', 'business', 'catalog'],
    {
      href: '/services/business/setup',
    }
  ),
  action(
    'create-team',
    'Create team',
    'Open the Create Team drawer',
    Plus,
    ['new team', 'add', 'create'],
    {
      href: '/teams?create=1',
    }
  ),
  action(
    'create-schedule',
    'Create schedule',
    'Open the Create Schedule drawer',
    Plus,
    ['new schedule', 'rotation', 'add', 'create'],
    {
      href: '/schedules?create=1',
    }
  ),
  action(
    'create-policy',
    'Create escalation policy',
    'Open the Create Policy drawer',
    Plus,
    ['new policy', 'escalation', 'add', 'create'],
    {
      href: '/policies?create=1',
    }
  ),
  action(
    'create-postmortem',
    'Create postmortem',
    'Write up an incident',
    FilePlus,
    ['new postmortem', 'rca', 'create'],
    {
      href: '/postmortems/create',
    }
  ),
  action(
    'my-on-call',
    'Go to my on-call',
    'Schedules and current shifts',
    CalendarClock,
    ['oncall', 'on-call', 'shift', 'who is on call', 'rotation'],
    {
      href: '/schedules',
    }
  ),
  action(
    'keyboard-shortcuts',
    'Open keyboard shortcuts',
    'Every shortcut in one list',
    Keyboard,
    ['help', 'hotkeys', 'keys', 'keyboard'],
    {
      shortcut: ['?'],
    }
  ),
];

const THEME_SOURCES: ReadonlyArray<{ choice: ThemeChoice; title: string; icon: LucideIcon }> = [
  { choice: 'dark', title: 'Switch to dark theme', icon: Moon },
  { choice: 'light', title: 'Switch to light theme', icon: Sun },
  { choice: 'system', title: 'Match system theme', icon: Monitor },
];

const THEME_ACTIONS: Array<Entry & { choice: ThemeChoice }> = THEME_SOURCES.map(
  ({ choice, title, icon }) =>
    Object.assign(
      action(`theme-${choice}`, title, 'Appearance', icon, [
        'theme',
        'appearance',
        'mode',
        'color',
        choice,
      ]),
      { choice }
    )
);

/** Shown under the "no results" message so the next step is one keystroke away. */
const SUGGESTION_IDS = ['create-incident', 'nav-incidents', 'nav-services', 'keyboard-shortcuts'];

const ENTITY_ICONS: Record<EntityType, LucideIcon> = {
  incident: Zap,
  service: Server,
  businessService: Boxes,
  team: Users,
  user: User,
  schedule: Calendar,
  runbook: BookOpen,
  policy: Shield,
  postmortem: FileText,
};

const ITEM_CLASS = 'min-h-10 gap-3 cursor-pointer';

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1 font-mono text-2xs font-medium text-muted-foreground">
      {children}
    </kbd>
  );
}

function ItemText({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate font-medium text-foreground">{title}</span>
      {subtitle && <span className="truncate text-xs text-muted-foreground">{subtitle}</span>}
    </span>
  );
}

/** Health dot for a business-service result; the subtitle carries the same status in words. */
function StatusDot({ status }: { status: string }) {
  const meta = Object.prototype.hasOwnProperty.call(BS_STATUS_META, status)
    ? BS_STATUS_META[status as BsStatus]
    : null;
  if (!meta) return null;
  return (
    <span
      aria-hidden="true"
      className={cn('h-2 w-2 shrink-0 rounded-full', toneClasses(meta.tone).solid)}
    />
  );
}

function EntityItem({ result, onSelect }: { result: SearchResult; onSelect: () => void }) {
  const Icon = ENTITY_ICONS[result.type];
  return (
    <CommandItem
      value={`${result.type}:${result.id}`}
      data-href={result.href}
      onSelect={onSelect}
      className={ITEM_CLASS}
    >
      {result.type === 'user' ? (
        <UserAvatar
          userId={result.id}
          avatarUrl={result.avatarUrl}
          name={result.title}
          size="sm"
          aria-hidden
        />
      ) : (
        <Icon aria-hidden="true" />
      )}
      <ItemText title={result.title} subtitle={result.subtitle} />
      {result.type === 'businessService' && result.status && <StatusDot status={result.status} />}
    </CommandItem>
  );
}

export type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Element that gets focus back on close (the topbar trigger). */
  returnFocusTo: RefObject<HTMLElement | null>;
  modKey: string;
};

export default function CommandPalette({
  open,
  onOpenChange,
  returnFocusTo,
  modKey,
}: CommandPaletteProps) {
  const router = useRouter();
  const { openCreateIncident } = useCreateIncidentModal();
  const theme = useThemePreference();
  const [query, setQuery] = useState('');
  const [recents, setRecents] = useState<SearchResult[]>(() => readRecents());
  const [knowledgeState, setKnowledgeState] = useState<PaletteKnowledgeState>({
    query: '',
    count: 0,
    loading: false,
    failed: false,
  });
  const restoreFocus = useRef(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const { results, loading, failed, limited, retry } = useEntitySearch(open ? query : '');

  // Same rule as Quick Create: only people who can open/manage operations or admin resources are offered create commands.
  // Without an access snapshot the server still refuses, so the action stays listed.
  const { snapshot: access, capabilities } = useAccess();
  const canCreateOperational = !access || capabilities.has(CAPABILITIES.OPERATIONS_MANAGE);
  const isAdmin = !access || capabilities.has(CAPABILITIES.ADMIN_MANAGE);
  const MUTATION_IDS = useMemo(
    () =>
      new Set([
        'create-incident',
        'create-service',
        'create-business-service',
        'business-service-setup',
        'create-team',
        'create-schedule',
        'create-postmortem',
      ]),
    []
  );
  const commands = useMemo<Entry[]>(
    () => [
      ...ACTIONS.filter(entry => {
        if (entry.id === 'create-policy') return isAdmin;
        if (MUTATION_IDS.has(entry.id)) return canCreateOperational;
        return true;
      }),
      ...(theme.locked ? [] : THEME_ACTIONS),
      ...NAVIGATE,
    ],
    [theme.locked, canCreateOperational, isAdmin, MUTATION_IDS]
  );
  const hasQuery = query.trim().length > 0;
  const ranked = useMemo(() => rankCommands(commands, query), [commands, query]);
  const actions = ranked.filter(command => command.group === 'actions');
  const navigate = ranked.filter(command => command.group === 'navigate');
  const groups = groupResults(results);
  const waitingForEntities = loading && query.trim().length >= MIN_SEARCH_LENGTH;
  const waitingForKnowledge = hasQuery && knowledgeState.loading;
  const knowledgeCount = hasQuery && !knowledgeState.loading ? knowledgeState.count : 0;
  const noResults =
    hasQuery &&
    !waitingForEntities &&
    !waitingForKnowledge &&
    !failed &&
    ranked.length === 0 &&
    results.length === 0 &&
    knowledgeCount === 0;

  const close = useCallback(() => {
    onOpenChange(false);
    setQuery('');
  }, [onOpenChange]);

  // The assistant announces itself when mounted, so the entry only exists while it is switched on.
  const [assistantName, setAssistantName] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setAssistantName(document.documentElement.dataset.squireName ?? null);
    read();
    window.addEventListener('squire:ready', read);
    return () => window.removeEventListener('squire:ready', read);
  }, []);
  const assistantMatches =
    hasQuery && Boolean(assistantName) && queryAddressesAssistant(query, assistantName ?? '');
  const assistantQuestion = assistantName
    ? questionFromPaletteQuery(query, assistantName)
    : undefined;

  const askAssistant = () => {
    // The assistant panel takes focus itself; the typed question goes with it so it is not typed twice.
    restoreFocus.current = false;
    close();
    openSquire(assistantQuestion);
  };

  const openHref = (href: string) => {
    restoreFocus.current = false;
    close();
    router.push(href);
  };

  const openEntity = (result: SearchResult) => {
    restoreFocus.current = false;
    setRecents(pushRecent(result));
    close();
    router.push(result.href);
  };

  const runCommand = (command: Entry) => {
    if (command.href) {
      restoreFocus.current = false;
      close();
      router.push(command.href);
      return;
    }
    if (command.id.startsWith('theme-')) {
      close();
      theme.setChoice(command.id.slice('theme-'.length) as ThemeChoice);
      return;
    }
    // These open another dialog that takes focus itself; don't pull it back to the trigger.
    restoreFocus.current = false;
    close();
    if (command.id === 'create-incident') openCreateIncident();
    else if (command.id === 'keyboard-shortcuts')
      window.dispatchEvent(new CustomEvent('toggleKeyboardShortcuts'));
  };

  // ⌘/Ctrl+Enter opens the highlighted link in a new tab instead of navigating.
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
    const selected = rootRef.current?.querySelector<HTMLElement>(
      '[cmdk-item][data-selected="true"]'
    );
    const href = selected?.dataset.href;
    if (!href) return;
    event.preventDefault();
    const entity = [...results, ...recents].find(item => item.href === href);
    if (entity) setRecents(pushRecent(entity));
    window.open(href, '_blank', 'noopener');
  };

  const renderCommand = (command: Entry) => {
    const Icon = command.icon;
    const themeActive = 'choice' in command && theme.choice === command.choice;
    return (
      <CommandItem
        key={command.id}
        value={command.id}
        data-href={command.href}
        onSelect={() => runCommand(command)}
        className={ITEM_CLASS}
      >
        <Icon aria-hidden="true" />
        <ItemText title={command.title} subtitle={command.subtitle} />
        {themeActive && <Check aria-label="Current theme" />}
        {command.shortcut && (
          <CommandShortcut className="flex gap-1" aria-hidden="true">
            {command.shortcut.map(key => (
              <Kbd key={key}>{key}</Kbd>
            ))}
          </CommandShortcut>
        )}
      </CommandItem>
    );
  };

  const statusMessage =
    waitingForEntities || waitingForKnowledge
      ? 'Searching'
      : failed
        ? limited
          ? 'Search is rate limited'
          : 'Search is unavailable'
        : noResults
          ? 'No results'
          : hasQuery
            ? `${ranked.length + results.length + knowledgeCount} results`
            : '';

  return (
    <DialogPrimitive.Root open={open} onOpenChange={next => (next ? onOpenChange(true) : close())}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          data-command-palette=""
          className="fixed left-1/2 top-[12vh] z-1050 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl outline-hidden data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (restoreFocus.current) returnFocusTo.current?.focus();
            restoreFocus.current = true;
          }}
        >
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            Search incidents, services, people and more, or run an action. Use the arrow keys to
            move and Enter to open.
          </DialogPrimitive.Description>
          <Command
            ref={rootRef}
            label="Command palette"
            shouldFilter={false}
            loop
            onKeyDown={handleKeyDown}
            className="rounded-none bg-transparent"
          >
            <div className="relative">
              <CommandInput
                value={query}
                onValueChange={setQuery}
                placeholder="Search or type a command…"
                wrapperClassName="h-12"
                className="pr-24 text-base sm:text-sm"
              />
              <span className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-2">
                {waitingForEntities && (
                  <Loader2
                    className="h-4 w-4 animate-spin text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
                {hasQuery && (
                  <button
                    type="button"
                    aria-label="Clear search query"
                    onClick={() => setQuery('')}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
                <span className="pointer-events-none">
                  <Kbd>esc</Kbd>
                </span>
              </span>
            </div>
            <div className="sr-only" aria-live="polite" role="status">
              {statusMessage}
            </div>

            <CommandList className="max-h-[min(60vh,28rem)] py-1">
              {!hasQuery && recents.length > 0 && (
                <CommandGroup heading="Recent">
                  {recents.map(recent => (
                    <EntityItem
                      key={`${recent.type}:${recent.id}`}
                      result={recent}
                      onSelect={() => openEntity(recent)}
                    />
                  ))}
                </CommandGroup>
              )}

              {assistantMatches && assistantName && (
                <CommandGroup heading="Assistant">
                  <CommandItem
                    value={`ask-${assistantName}`}
                    onSelect={askAssistant}
                    className={ITEM_CLASS}
                  >
                    <Sparkles
                      className="h-4 w-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <ItemText
                      title={`Ask ${assistantName}`}
                      subtitle={assistantQuestion ?? 'Questions about incidents you can access'}
                    />
                  </CommandItem>
                </CommandGroup>
              )}

              {actions.length > 0 && (
                <CommandGroup heading="Actions">{actions.map(renderCommand)}</CommandGroup>
              )}
              {navigate.length > 0 && (
                <CommandGroup heading="Navigate">{navigate.map(renderCommand)}</CommandGroup>
              )}

              {groups.map(group => (
                <CommandGroup key={group.type} heading={group.label}>
                  {group.items.map(result => (
                    <EntityItem
                      key={`${result.type}:${result.id}`}
                      result={result}
                      onSelect={() => openEntity(result)}
                    />
                  ))}
                </CommandGroup>
              ))}

              {hasQuery && (
                <PaletteKnowledgeResults
                  query={query}
                  onOpen={openHref}
                  onStateChange={setKnowledgeState}
                />
              )}

              {waitingForEntities && ranked.length === 0 && (
                <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Searching…
                </div>
              )}

              {failed && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-muted-foreground"
                >
                  <span>
                    {limited
                      ? 'Too many searches. Wait a few seconds, then retry.'
                      : 'Search is unavailable right now. Pages and actions still work.'}
                  </span>
                  <button
                    type="button"
                    onClick={retry}
                    className="shrink-0 rounded-md border border-border bg-card px-2 py-1 font-medium text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Retry
                  </button>
                </div>
              )}

              {noResults && (
                <>
                  <div className="flex flex-col items-center gap-1 px-4 py-6 text-center">
                    <SearchIcon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                    <p className="text-sm font-medium text-foreground">
                      No results for &ldquo;{query.trim()}&rdquo;
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Try an incident title or ID, a service, a person&rsquo;s name or email.
                    </p>
                  </div>
                  <CommandGroup heading="Suggestions">
                    {commands
                      .filter(command => SUGGESTION_IDS.includes(command.id))
                      .map(renderCommand)}
                  </CommandGroup>
                </>
              )}
            </CommandList>

            <div className="hidden items-center gap-4 border-t border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground sm:flex">
              <span className="flex items-center gap-1">
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd> navigate
              </span>
              <span className="flex items-center gap-1">
                <Kbd>↵</Kbd> open
              </span>
              <span className="flex items-center gap-1">
                <Kbd>{modKey}</Kbd>
                <Kbd>↵</Kbd> new tab
              </span>
              <span className="ml-auto flex items-center gap-1">
                <Kbd>{modKey}</Kbd>
                <Kbd>K</Kbd> toggle
              </span>
            </div>
          </Command>
        </DialogPrimitive.Content>
      </DialogPortal>
    </DialogPrimitive.Root>
  );
}
