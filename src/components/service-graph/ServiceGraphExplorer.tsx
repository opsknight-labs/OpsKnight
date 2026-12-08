'use client';

import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type ReactNode,
} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Boxes,
  ChevronDown,
  Download,
  History,
  Keyboard,
  LayoutGrid,
  List,
  Network,
  Plus,
  RefreshCcw,
  Repeat,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { BusinessServiceTier } from '@prisma/client';
import { FilterChip, FilterField } from '@/components/patterns';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/shadcn/alert-dialog';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { InlineNotice } from '@/components/ui/InlineNotice';
import {
  connectServicesAction,
  disconnectDependencyAction,
  expandNeighboursAction,
  getGraphNodeDetailsAction,
  getGraphStatusesAction,
  reviewSuggestedDependencyAction,
  type GraphActionResult,
  type GraphNodeDetails,
} from '@/app/(app)/services/graph/actions';
import type { BsStatus } from '@/lib/business-services/contract';
import { findCycles } from '@/lib/intelligence/dependencies/graph';
import type { GraphStatuses, ServiceGraphView } from '@/lib/intelligence/dependencies/graph-view';
import { formatGraphFocus } from '@/lib/service-graph/focus';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';
import type { Emphasis } from './ServiceGraphCanvas';
import type { LayoutDirection } from './layout';
import { svgToPngBlob } from './png-export';
import GraphDependencyDialog, { EMPTY_DRAFT, type DependencyDraft } from './GraphDependencyDialog';
import { GRAPH_STATUS_META } from './GraphHealthBadge';
import GraphLegend from './GraphLegend';
import GraphListView from './GraphListView';
import GraphSidePanel, {
  type ImpactSummary,
  type PanelRelation,
  type SquireAsk,
} from './GraphSidePanel';
import GraphSkeleton from './GraphSkeleton';
import GraphInsightsPanel from './GraphInsightsPanel';
import GraphViewsMenu, { type AppliedView } from './GraphViewsMenu';
import GraphWhatIfDialog from './GraphWhatIfDialog';
import {
  markSpof,
  overlayDiff,
  snapshotView,
  type GraphDiff,
  type GraphSnapshot,
  type SpofReport,
} from './insights';
import {
  GROUP_THRESHOLD,
  applyStatuses,
  buildGraphModel,
  collapseBusinessServices,
  exportGraphJson,
  formatErrorRate,
  formatRate,
  filterGraph,
  findPath,
  impactedScope,
  impactSubgraph,
  matchItems,
  mergeViews,
  revealEmphasis,
  statusChanges,
  svcKey,
  type GraphLink,
  type StatusChange,
  type ImpactMode,
} from './model';

// React Flow and the ELK worker load only here, in the browser, after the page is interactive.
const ServiceGraphCanvas = dynamic(() => import('./ServiceGraphCanvas'), {
  ssr: false,
  loading: () => <GraphSkeleton label="Loading graph" />,
});

/** A render or chunk-load failure in the canvas leaves the page, filters and List view usable. */
class CanvasBoundary extends Component<
  { children: ReactNode; onRetry: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <p className="text-sm font-medium">The graph could not be drawn.</p>
        <p className="text-xs text-muted-foreground">The List view shows the same services.</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            this.setState({ failed: false });
            this.props.onRetry();
          }}
        >
          <RefreshCcw className="h-4 w-4" aria-hidden="true" /> Try again
        </Button>
      </div>
    );
  }
}

export type View = 'graph' | 'list';
type Pending = { link: GraphLink; mode: 'remove' | 'review' | 'details' } | null;

// The analytics segment control's muted label is 4.3:1 on bg-muted; ink-600 keeps AA.
const segmentClass = (active: boolean) =>
  cn(
    'inline-flex h-11 items-center gap-1 rounded-sm px-2 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:h-7',
    active ? 'bg-background text-foreground shadow-xs' : 'text-ink-600 hover:text-foreground'
  );

const TIERS: Array<{ value: BusinessServiceTier; label: string }> = [
  { value: 'TIER_0', label: 'Tier 0' },
  { value: 'TIER_1', label: 'Tier 1' },
  { value: 'TIER_2', label: 'Tier 2' },
  { value: 'TIER_3', label: 'Tier 3' },
];
const STATUS_OPTIONS = Object.keys(GRAPH_STATUS_META) as BsStatus[];
const POLL_MS = 30_000;
const NOTICE_MS = 10_000;
const PULSE_MS = 1_500;
const GROUP_OPTIONS = [
  { value: '', label: 'None' },
  { value: 'team', label: 'Team' },
  { value: 'tier', label: 'Tier' },
] as const;
const menuItemClass =
  'flex w-full items-center rounded-sm px-2 py-1.5 text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-hidden';
const SHORTCUTS = [
  ['/', 'Search'],
  ['f', 'Focus the selected service'],
  ['l', 'Show or hide the legend'],
  ['?', 'This list'],
] as const;

export type GraphExplorerParams = {
  q: string;
  team: string;
  impacted: boolean;
  view: View;
  tier?: '' | BusinessServiceTier;
  status?: '' | BsStatus;
  origin?: '' | 'DECLARED' | 'OBSERVED';
  /** Search hides non-matches instead of highlighting them. */
  filterMode?: boolean;
  impact?: ImpactMode | null;
  /** `top-to-bottom` layers; left to right when absent. */
  dir?: LayoutDirection;
  /** Pack nodes into boxes by team or tier; none packs only large graphs, by team. */
  group?: '' | 'team' | 'tier';
  /** `all` opens on the whole graph instead of what is impacted. */
  scope?: '' | 'all';
};

const CLIENT_KEYS = [
  'q',
  'team',
  'impacted',
  'view',
  'tier',
  'status',
  'origin',
  'filter',
  'impact',
  'dir',
  'group',
  'scope',
];

const changeSummary = (changes: readonly StatusChange[]) =>
  `${changes.length} ${changes.length === 1 ? 'service' : 'services'} changed status`;

function download(name: string, data: string | Blob, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function ServiceGraphExplorer({
  graph,
  teams,
  canEdit: canEditPermission,
  editableTeamIds = null,
  focusName,
  initial,
  hops = 2,
  incidentUnavailable = false,
  viewer,
}: {
  initial: GraphExplorerParams;
  graph: ServiceGraphView;
  teams: ReadonlyArray<{ id: string; name: string }>;
  canEdit: boolean;
  /** Teams whose services the viewer may change; null = all (admins). */
  editableTeamIds?: readonly string[] | null;
  focusName: string | null;
  /** Hops walked around the focus (1-3). */
  hops?: number;
  /** `?incident=` named an incident that is missing or that the viewer cannot read. */
  incidentUnavailable?: boolean;
  viewer: {
    id: string;
    isAdmin: boolean;
    canOrgViews: boolean;
    seesSuggestions: boolean;
    embedEnabled: boolean;
    teams: ReadonlyArray<{ id: string; name: string }>;
    /** The in-app assistant's name when it is enabled for this viewer; null hides "Ask". */
    squireName?: string | null;
  };
}) {
  const router = useRouter();
  // The loaded graph: the server's view, plus neighbours loaded on request and local edits. A new
  // server view (navigation) replaces it.
  const [data, setData] = useState(graph);
  const [live, setLive] = useState<GraphStatuses | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs local state with the prop/open transition; cannot be derived during render
    setData(graph);
    setLive(null);
  }, [graph]);

  const [query, setQuery] = useState(initial.q);
  // Typing updates a local draft; the committed query (which re-filters, rewrites the URL and can
  // re-fit the canvas) follows 200 ms after the last keystroke. A change that did not come from
  // typing (a saved view, Clear filters) replaces the draft.
  const [draft, setDraft] = useState(initial.q);
  const committed = useRef(initial.q);
  useEffect(() => {
    if (query === committed.current) return;
    committed.current = query;
    setDraft(query);
  }, [query]);
  useEffect(() => {
    if (draft === committed.current) return;
    const timer = setTimeout(() => {
      committed.current = draft;
      setQuery(draft);
    }, 200);
    return () => clearTimeout(timer);
  }, [draft]);
  // The detail panel starts below the controls even when they wrap onto a second row.
  const barRef = useRef<HTMLDivElement>(null);
  const [barBottom, setBarBottom] = useState(60);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const measure = () => setBarBottom(Math.ceil(bar.getBoundingClientRect().height) + 12);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  const [filterMode, setFilterMode] = useState(!!initial.filterMode);
  const [teamId, setTeamId] = useState(initial.team);
  const [tier, setTier] = useState(initial.tier ?? '');
  const [status, setStatus] = useState(initial.status ?? '');
  const [origin, setOrigin] = useState(initial.origin ?? '');
  const [impactedOnly, setImpactedOnly] = useState(initial.impacted);
  const [view, setView] = useState<View>(initial.view);
  const [direction, setDirection] = useState<LayoutDirection>(
    initial.dir === 'DOWN' ? 'DOWN' : 'RIGHT'
  );
  const [groupBy, setGroupBy] = useState<'' | 'team' | 'tier'>(initial.group ?? '');
  const [scopeAll, setScopeAll] = useState(initial.scope === 'all');
  // Opening on what is wrong: with no focus, filters or saved view, the impacted nodes and their
  // direct neighbours are framed and everything else dims, until "Show everything".
  const [scope] = useState(() =>
    initial.view === 'graph' &&
    !graph.focus &&
    !graph.incident &&
    !initial.q &&
    !initial.team &&
    !initial.impacted &&
    !initial.tier &&
    !initial.status &&
    !initial.origin &&
    !initial.filterMode &&
    !initial.impact
      ? impactedScope(buildGraphModel(graph))
      : null
  );
  const incidentKey = graph.incident ? svcKey(graph.incident.serviceId) : null;
  const [impactMode, setImpactMode] = useState<ImpactMode | null>(
    initial.impact ?? (incidentKey ? 'root' : null)
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(
    incidentKey ?? (graph.focus ? formatGraphFocus(graph.focus) : null)
  );
  const [keyboardSelect, setKeyboardSelect] = useState(false);
  const select = (key: string | null, fromKeyboard = false) => {
    setKeyboardSelect(fromKeyboard);
    setSelectedKey(key);
  };
  const [path, setPath] = useState<{ from: string | null; to: string | null }>({
    from: null,
    to: null,
  });
  const [showCycles, setShowCycles] = useState(false);
  // Business services folded into one node each (their members hidden, links moved onto them).
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [legendOpen, setLegendOpen] = useState(false);
  const [details, setDetails] = useState<Record<string, GraphNodeDetails | null>>({});
  const [pending, setPending] = useState<Pending>(null);
  const [dialog, setDialog] = useState<{ draft: DependencyDraft; fixedEnds: boolean } | null>(null);
  const [saving, startSaving] = useTransition();
  const [loadingNeighbours, setLoadingNeighbours] = useState(false);
  const [canvasAttempt, setCanvasAttempt] = useState(0);
  // Insights: a past moment (read-only), the changes overlay, single points of failure, what-if.
  const [travel, setTravel] = useState<{ snapshot: GraphSnapshot; at: Date } | null>(null);
  const [diff, setDiff] = useState<GraphDiff | null>(null);
  const [spof, setSpof] = useState<SpofReport | null>(null);
  const [whatIf, setWhatIf] = useState<{ id: string; name: string } | null>(null);
  // Looking at the past never edits: the edges there are a replay, not rows.
  const canEdit = canEditPermission && !travel;
  const onTravel = useCallback(
    (snapshot: GraphSnapshot | null, at: Date | null) =>
      setTravel(snapshot && at ? { snapshot, at } : null),
    []
  );
  const searchInput = useRef<HTMLInputElement>(null);
  const canvasWrap = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const exportSvg = useRef<(() => string) | null>(null);
  const onExportReady = useCallback((fn: (() => string) | null) => {
    exportSvg.current = fn;
  }, []);

  const filterSearch = useCallback(() => {
    const params = new URLSearchParams();
    const set = (key: string, value: string) => value && params.set(key, value);
    set('q', query.trim());
    set('team', teamId);
    set('impacted', impactedOnly ? '1' : '');
    set('view', view === 'list' ? 'list' : '');
    set('tier', tier);
    set('status', status);
    set('origin', origin);
    set('filter', filterMode ? '1' : '');
    set('impact', impactMode ?? '');
    set('dir', direction === 'DOWN' ? 'down' : '');
    set('group', groupBy);
    set('scope', scopeAll ? 'all' : '');
    return params;
  }, [
    query,
    teamId,
    impactedOnly,
    view,
    tier,
    status,
    origin,
    filterMode,
    impactMode,
    direction,
    groupBy,
    scopeAll,
  ]);

  // Filters live in the URL without a server round trip; focus, hops and incident changes are real navigations.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    for (const key of CLIENT_KEYS) params.delete(key);
    for (const [key, value] of filterSearch()) params.set(key, value);
    const next = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
  }, [filterSearch]);

  const applyView = (applied: AppliedView) => {
    const current = data.focus ? formatGraphFocus(data.focus) : null;
    if (applied.focus !== current || (applied.focus && applied.hops && applied.hops !== hops))
      navigate(params => {
        if (applied.focus) params.set('focus', applied.focus);
        else params.delete('focus');
        if (applied.hops) params.set('hops', String(applied.hops));
        params.delete('incident');
      });
    applySearch(applied.search);
  };

  const applySearch = (search: string) => {
    const params = new URLSearchParams(search);
    setQuery(params.get('q') ?? '');
    setTeamId(params.get('team') ?? '');
    setImpactedOnly(params.get('impacted') === '1');
    setView(params.get('view') === 'list' ? 'list' : 'graph');
    setTier((TIERS.find(t => t.value === params.get('tier'))?.value ?? '') as typeof tier);
    setStatus((STATUS_OPTIONS.find(s => s === params.get('status')) ?? '') as typeof status);
    const nextOrigin = params.get('origin');
    setOrigin(nextOrigin === 'DECLARED' || nextOrigin === 'OBSERVED' ? nextOrigin : '');
    setFilterMode(params.get('filter') === '1');
    const nextImpact = params.get('impact');
    setImpactMode(nextImpact === 'blast' || nextImpact === 'root' ? nextImpact : null);
    setDirection(params.get('dir') === 'down' ? 'DOWN' : 'RIGHT');
    const nextGroup = params.get('group');
    setGroupBy(nextGroup === 'team' || nextGroup === 'tier' ? nextGroup : '');
    setScopeAll(params.get('scope') === 'all');
  };

  const baseModel = useMemo(
    () => buildGraphModel(travel ? snapshotView(data, travel.snapshot) : data),
    [data, travel]
  );
  const model = useMemo(() => {
    const items = live && !travel ? applyStatuses(baseModel.items, live) : baseModel.items;
    return items === baseModel.items ? baseModel : { ...baseModel, items: [...items] };
  }, [baseModel, live, travel]);
  const shown = useMemo(() => collapseBusinessServices(model, collapsed), [model, collapsed]);
  const visible = useMemo(
    () =>
      filterGraph(shown, {
        query: filterMode ? query : '',
        teamId,
        impactedOnly,
        tiers: tier ? [tier] : [],
        statuses: status ? [status] : [],
        origin,
      }),
    [shown, query, filterMode, teamId, impactedOnly, tier, status, origin]
  );
  const byKey = useMemo(() => new Map(model.items.map(item => [item.key, item])), [model]);
  const nameOf = useCallback(
    (key: string) => byKey.get(key)?.name ?? 'a service you cannot see',
    [byKey]
  );
  const selected = selectedKey ? (byKey.get(selectedKey) ?? null) : null;

  // Live status without relayout: only statuses are fetched, for the nodes already loaded, and only
  // while the tab is visible. Layout inputs never change, so nothing moves.
  const serviceIds = useMemo(() => data.nodes.map(node => node.id), [data.nodes]);
  const businessIds = useMemo(
    () => data.businessServices.map(bs => bs.id),
    [data.businessServices]
  );
  useEffect(() => {
    let stopped = false;
    let inFlight = false; // a slow response must not stack requests behind the timer
    const poll = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        const next = await getGraphStatusesAction({
          services: serviceIds,
          businessServices: businessIds,
        }).catch(() => null);
        if (!stopped && next) setLive(next);
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(poll, POLL_MS);
    const onVisible = () => !document.hidden && void poll();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [serviceIds, businessIds]);

  useEffect(() => {
    if (!selected || selected.key in details) return;
    let alive = true;
    getGraphNodeDetailsAction({ kind: selected.kind, id: selected.id })
      .catch(() => null)
      .then(result => {
        if (alive) setDetails(current => ({ ...current, [selected.key]: result }));
      });
    return () => {
      alive = false;
    };
  }, [selected, details]);

  // A refresh that moves a node to another status pulses its card once and lists what changed.
  const knownStatuses = useRef<Map<string, BsStatus> | null>(null);
  const seenLive = useRef<GraphStatuses | null>(null);
  const [changed, setChanged] = useState<StatusChange[] | null>(null);
  const [pulse, setPulse] = useState<ReadonlySet<string>>(() => new Set<string>());
  useEffect(() => {
    const previous = knownStatuses.current;
    knownStatuses.current = new Map(model.items.map(entry => [entry.key, entry.status]));
    const fresh = live !== seenLive.current;
    seenLive.current = live;
    if (!live || !fresh || travel || !previous) return;
    const changes = statusChanges(previous, model.items);
    if (changes.length === 0) return;
    setChanged(changes);
    setPulse(new Set(changes.map(change => change.key)));
  }, [model.items, live, travel]);
  useEffect(() => {
    if (!changed) return;
    const timer = setTimeout(() => setChanged(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [changed]);
  useEffect(() => {
    if (pulse.size === 0) return;
    const timer = setTimeout(() => setPulse(new Set<string>()), PULSE_MS);
    return () => clearTimeout(timer);
  }, [pulse]);

  const relations = useMemo(() => {
    if (!selected) return { dependsOn: [], usedBy: [] };
    const dependsOn: PanelRelation[] = [];
    const usedBy: PanelRelation[] = [];
    for (const link of model.links) {
      if (link.source === selected.key)
        dependsOn.push({ link, other: byKey.get(link.target) ?? null });
      if (link.target === selected.key)
        usedBy.push({ link, other: byKey.get(link.source) ?? null });
    }
    return { dependsOn, usedBy };
  }, [selected, model, byKey]);

  // Member service -> the collapsed business services hiding it, to unfold when one is selected.
  const collapsedOwners = useMemo(() => {
    const owners = new Map<string, string[]>();
    for (const link of model.links)
      if (link.kind === 'member' && collapsed.has(link.source))
        owners.set(link.target, [...(owners.get(link.target) ?? []), link.source]);
    return owners;
  }, [model.links, collapsed]);

  // What the canvas lights up: a path between two picked nodes, else dependency cycles, else the
  // blast radius / root-cause path of the selected node. Impact and paths walk every loaded link,
  // not just the filtered ones, so a filter never silently cuts them short; what they reach through
  // hidden items is brought back muted (revealEmphasis).
  const cycles = useMemo(
    () =>
      findCycles(
        data.edges.filter(edge => edge.status === 'ACTIVE'),
        10
      ),
    [data.edges]
  );
  const pathResult = useMemo(
    () => (path.from && path.to ? findPath(shown.links, path.from, path.to) : null),
    [path, shown.links]
  );
  const impact = useMemo(
    () =>
      impactMode && selectedKey && byKey.has(selectedKey)
        ? impactSubgraph(shown.links, selectedKey, impactMode)
        : null,
    [impactMode, selectedKey, shown.links, byKey]
  );
  const filtersActive = !!query || !!teamId || impactedOnly || !!tier || !!status || !!origin;
  const userEmphasis = useMemo<Emphasis | null>(() => {
    if (pathResult)
      return { keys: new Set(pathResult.keys), linkKeys: new Set(pathResult.linkKeys) };
    if (showCycles && cycles.length) {
      const keys = new Set(cycles.flat().map(svcKey));
      return {
        keys,
        linkKeys: new Set(
          shown.links
            .filter(
              link => link.kind === 'dependency' && keys.has(link.source) && keys.has(link.target)
            )
            .map(link => link.key)
        ),
      };
    }
    return impact ? { keys: impact.keys, linkKeys: impact.linkKeys, depth: impact.depth } : null;
  }, [pathResult, showCycles, cycles, shown.links, impact]);
  // What is impacted, until the person asks for everything, filters, focuses or looks at the past.
  const scopeOn = !!scope && !scopeAll && !filtersActive && !data.focus && !travel;
  const emphasis = useMemo<Emphasis | null>(
    () => userEmphasis ?? (scopeOn && scope ? scope : null),
    [userEmphasis, scopeOn, scope]
  );
  const showEverything = () => {
    setScopeAll(true);
    setFitAllAt(fitToken + 1);
    setFitToken(fitToken + 1);
  };
  const onCanvas = useMemo(
    () => revealEmphasis(visible, shown, emphasis),
    [visible, shown, emphasis]
  );
  const impactSummary = useMemo<ImpactSummary | null>(() => {
    if (!impact) return null;
    const perHop: number[] = [];
    for (const hop of impact.depth.values())
      if (hop > 0) perHop[hop - 1] = (perHop[hop - 1] ?? 0) + 1;
    const filtered = new Set(visible.items.map(entry => entry.key));
    return {
      affected: impact.keys.size - 1,
      perHop: Array.from(perHop, count => count ?? 0),
      hidden: [...impact.keys].filter(key => !filtered.has(key)).length,
    };
  }, [impact, visible.items]);

  // Search highlights and jumps; it only hides non-matches when "Hide non-matches" is on.
  const matches = useMemo(
    () => (filterMode ? [] : matchItems(visible.items, query)),
    [filterMode, visible.items, query]
  );
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const matchSignature = matches.join('|');
  const [fitToken, setFitToken] = useState(0);
  const [fitAllAt, setFitAllAt] = useState<number | null>(null);
  // A node picked from the side panel's relations; the canvas pans to it until the next re-fit.
  const [fitTo, setFitTo] = useState<{ key: string; token: number } | null>(null);
  useEffect(() => {
    if (matchSignature) setFitToken(token => token + 1);
  }, [matchSignature]);
  useEffect(() => {
    if (pathResult) setFitToken(token => token + 1);
  }, [pathResult]);
  const fit = useMemo(
    () => {
      const keys = fitTo?.token === fitToken ? [fitTo.key] : (pathResult?.keys ?? matches);
      if (keys.length) return { keys, token: fitToken };
      if (fitAllAt === fitToken) return { keys: [], token: fitToken };
      // First paint: frame what is impacted and its neighbours.
      return fitToken === 0 && scopeOn && scope
        ? { keys: [...scope.keys], token: 0, padding: '15%' as const }
        : null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-fit only when the token changes
    [fitToken]
  );

  const selectRelation = (key: string) => {
    const owners = collapsedOwners.get(key);
    if (owners) setCollapsed(current => new Set([...current].filter(bs => !owners.includes(bs))));
    select(key);
    setFitTo({ key, token: fitToken + 1 });
    setFitToken(fitToken + 1);
  };
  const toggleCollapse = (key: string) =>
    setCollapsed(current => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const collapsible = useMemo(
    () => [...new Set(model.links.filter(link => link.kind === 'member').map(link => link.source))],
    [model.links]
  );

  const announcement = [
    selected
      ? `${selected.name}, ${GRAPH_STATUS_META[selected.status]?.label ?? selected.status}. Depends on ${relations.dependsOn.length}, used by ${relations.usedBy.length}.`
      : '',
    changed ? changeSummary(changed) : '',
  ]
    .filter(Boolean)
    .join(' ');

  const run = (
    action: () => Promise<GraphActionResult>,
    // Applies the change to the loaded graph; without it (or when it cannot) the page is refetched.
    patch?: () => Promise<ServiceGraphView | null> | ServiceGraphView | null
  ) =>
    startSaving(async () => {
      const result = await action().catch(() => ({
        ok: false,
        message: 'Unable to save. Refresh and try again.',
      }));
      if (!result.ok) {
        notify.error(result.message);
        return;
      }
      notify.success(result.message);
      setDetails({});
      const next = await Promise.resolve(patch?.()).catch(() => null);
      if (next) setData(next);
      else router.refresh();
    });

  const submitDependency = (draft: DependencyDraft) => {
    setDialog(null);
    run(
      () =>
        connectServicesAction({
          downstreamServiceId: draft.dependentId,
          upstreamServiceId: draft.dependencyId,
          dependencyType: draft.dependencyType,
          note: draft.note.trim() || null,
          criticality: draft.criticality || null,
        }),
      async () => {
        const fresh = await expandNeighboursAction({ serviceId: draft.dependentId });
        return fresh ? mergeViews(data, fresh, draft.dependentId) : null;
      }
    );
  };
  const removeEdge = (dependencyId: string | null) =>
    dependencyId ? { ...data, edges: data.edges.filter(edge => edge.id !== dependencyId) } : null;
  const reviewEdge = (link: GraphLink, decision: 'APPROVE' | 'REJECT') =>
    run(
      () => reviewSuggestedDependencyAction({ dependencyId: link.dependencyId, decision }),
      () =>
        decision === 'REJECT'
          ? removeEdge(link.dependencyId)
          : {
              ...data,
              edges: data.edges.map(edge =>
                edge.id === link.dependencyId ? { ...edge, status: 'ACTIVE' as const } : edge
              ),
            }
    );

  const loadNeighbours = async (serviceId: string) => {
    setLoadingNeighbours(true);
    const fresh = await expandNeighboursAction({ serviceId }).catch(() => null);
    setLoadingNeighbours(false);
    if (fresh) setData(current => mergeViews(current, fresh, serviceId));
    else notify.error('Unable to load neighbours. Try again.');
  };

  const navigate = (mutate: (params: URLSearchParams) => void) => {
    const params = new URLSearchParams(window.location.search);
    mutate(params);
    router.replace(`${window.location.pathname}?${params.toString()}`);
  };

  const linkLabel = (link: GraphLink) => `${nameOf(link.source)} → ${nameOf(link.target)}`;
  const grouped = !data.focus && visible.items.length > GROUP_THRESHOLD;
  const serviceOptions = useMemo(
    () =>
      model.items
        .filter(item => item.kind === 'svc')
        .map(item => ({ id: item.id, name: item.name, teamId: item.teamId })),
    [model.items]
  );
  const editableOptions = useMemo(
    () =>
      serviceOptions.filter(
        option => !editableTeamIds || editableTeamIds.includes(option.teamId ?? '')
      ),
    [serviceOptions, editableTeamIds]
  );
  const spofIds = useMemo(
    () => new Set(spof?.singlePointsOfFailure.map(row => row.serviceId)),
    [spof]
  );
  const canvasItems = useMemo(() => markSpof(onCanvas.items, spofIds), [onCanvas.items, spofIds]);
  const canvasLinks = useMemo(
    () => (diff ? overlayDiff(onCanvas.items, onCanvas.links, diff) : onCanvas.links),
    [onCanvas, diff]
  );
  const atBoundary =
    selected?.kind === 'svc' && (data.boundaryIds ?? []).includes(selected.id) ? selected : null;
  const candidateCauses =
    graph.incident && impact && impactMode === 'root'
      ? [...impact.keys]
          .map(key => byKey.get(key))
          .filter(item => item && item.key !== incidentKey && item.openIncidents > 0)
      : [];
  const pendingDetails = pending?.link;
  const squireAsks = useMemo<SquireAsk[]>(() => {
    if (!selected || !viewer.squireName) return [];
    const what = selected.kind === 'bs' ? 'business service' : 'service';
    const asks: SquireAsk[] = [
      {
        label: `about this ${what}`,
        question: `What depends on the ${what} ${selected.name}, what does it depend on, and what is its current health?`,
        evidence:
          selected.kind === 'svc'
            ? { kind: 'service', id: selected.id, label: selected.name }
            : undefined,
      },
    ];
    if (pathResult && pathResult.keys.length > 1)
      asks.push({
        label: 'about this path',
        question: `Explain the dependency path ${pathResult.keys.map(nameOf).join(' → ')} and where a failure along it would hurt most.`,
      });
    return asks;
  }, [selected, viewer.squireName, pathResult, nameOf]);
  const layoutId = `${data.focus ? formatGraphFocus(data.focus) : 'all'}:${hops}:${graph.incident?.id ?? ''}${direction === 'DOWN' ? ':down' : ''}${groupBy ? `:${groupBy}` : ''}`;
  const canvasGrouped = grouped || groupBy !== '';

  const canvasMode = view === 'graph' && visible.items.length > 0;
  const activeFilterCount =
    [teamId, tier, status, origin].filter(Boolean).length + (impactedOnly ? 1 : 0);
  const clearAllFilters = () => {
    setQuery('');
    setTeamId('');
    setTier('');
    setStatus('');
    setOrigin('');
    setImpactedOnly(false);
  };
  const filterFields = (
    <div className="grid grid-cols-2 gap-3 [&_button]:w-full">
      <FilterField label="Team" htmlFor="graph-filter-team">
        <Select
          value={teamId || 'all'}
          onValueChange={value => setTeamId(value === 'all' ? '' : value)}
        >
          <SelectTrigger id="graph-filter-team" className="h-9 w-[150px] text-sm">
            <SelectValue placeholder="All teams" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All teams</SelectItem>
            {teams.map(team => (
              <SelectItem key={team.id} value={team.id}>
                {team.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterField>
      <FilterField label="Tier" htmlFor="graph-filter-tier">
        <Select
          value={tier || 'all'}
          onValueChange={value => setTier(value === 'all' ? '' : (value as typeof tier))}
        >
          <SelectTrigger id="graph-filter-tier" className="h-9 w-[110px] text-sm">
            <SelectValue placeholder="Any tier" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any tier</SelectItem>
            {TIERS.map(option => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterField>
      <FilterField label="Status" htmlFor="graph-filter-status">
        <Select
          value={status || 'all'}
          onValueChange={value => setStatus(value === 'all' ? '' : (value as BsStatus))}
        >
          <SelectTrigger id="graph-filter-status" className="h-9 w-[150px] text-sm">
            <SelectValue placeholder="Any status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any status</SelectItem>
            {STATUS_OPTIONS.map(option => (
              <SelectItem key={option} value={option}>
                {/* eslint-disable-next-line security/detect-object-injection -- key is a closed typed union / internal name, never request input */}
                {GRAPH_STATUS_META[option].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterField>
      <FilterField label="Origin" htmlFor="graph-filter-origin">
        <Select
          value={origin || 'all'}
          onValueChange={value => setOrigin(value === 'all' ? '' : (value as typeof origin))}
        >
          <SelectTrigger id="graph-filter-origin" className="h-9 w-[130px] text-sm">
            <SelectValue placeholder="Any origin" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any origin</SelectItem>
            <SelectItem value="DECLARED">Declared</SelectItem>
            <SelectItem value="OBSERVED">Observed</SelectItem>
          </SelectContent>
        </Select>
      </FilterField>
    </div>
  );
  const popoverChips = (
    <>
      <FilterChip active={filterMode} onClick={() => setFilterMode(value => !value)}>
        Hide non-matches
      </FilterChip>
      {cycles.length > 0 && (
        <FilterChip
          tone="critical"
          icon={<Repeat className="h-3.5 w-3.5" aria-hidden="true" />}
          active={showCycles}
          onClick={() => setShowCycles(value => !value)}
        >
          {cycles.length === 1 ? '1 dependency cycle' : `${cycles.length} dependency cycles`}
        </FilterChip>
      )}
      {collapsible.length > 0 && (
        <FilterChip
          icon={<Boxes className="h-3.5 w-3.5" aria-hidden="true" />}
          active={collapsed.size > 0}
          onClick={() =>
            setCollapsed(current => (current.size ? new Set<string>() : new Set(collapsible)))
          }
        >
          {grouped && collapsed.size === 0
            ? 'Large graph: collapse business services'
            : 'Collapse business services'}
        </FilterChip>
      )}
    </>
  );
  const quickChips = (
    <>
      <FilterChip
        tone="critical"
        icon={<AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
        active={impactedOnly}
        onClick={() => setImpactedOnly(value => !value)}
      >
        Impacted only
      </FilterChip>
      {data.focus && (
        <FilterChip onRemove={() => router.push('/services/graph')}>
          Focus: {focusName ?? 'not found'}
        </FilterChip>
      )}
      {(path.from || path.to) && (
        <FilterChip onRemove={() => setPath({ from: null, to: null })}>
          Path: {path.from ? nameOf(path.from) : '…'} → {path.to ? nameOf(path.to) : '…'}
        </FilterChip>
      )}
    </>
  );
  const exportPng = async () => {
    const svg = exportSvg.current?.();
    if (!svg) return notify.error('The graph is still laying out.');
    try {
      download('service-graph.png', await svgToPngBlob(svg), 'image/png');
    } catch {
      notify.error('Unable to export the PNG. Try the SVG export.');
    }
  };
  const actionButtons = (
    <div className="flex flex-wrap items-center gap-1.5">
      {data.focus && (
        <div
          role="group"
          aria-label="Hops around the focus"
          className="inline-flex rounded-md bg-muted p-0.5"
        >
          {[1, 2, 3].map(count => (
            <button
              key={count}
              type="button"
              aria-pressed={hops === count}
              aria-label={`${count} hop${count === 1 ? '' : 's'}`}
              className={segmentClass(hops === count)}
              onClick={() => navigate(params => params.set('hops', String(count)))}
            >
              {count} hop{count === 1 ? '' : 's'}
            </button>
          ))}
        </div>
      )}
      <div role="group" aria-label="View" className="inline-flex rounded-md bg-muted p-0.5">
        <button
          type="button"
          aria-pressed={view === 'graph'}
          className={segmentClass(view === 'graph')}
          onClick={() => setView('graph')}
        >
          <Network className="h-3.5 w-3.5" aria-hidden="true" /> Graph
        </button>
        <button
          type="button"
          aria-pressed={view === 'list'}
          className={segmentClass(view === 'list')}
          onClick={() => setView('list')}
        >
          <List className="h-3.5 w-3.5" aria-hidden="true" /> List
        </button>
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            className="h-8 w-8 px-0"
            aria-label="Layout"
            title="Layout"
          >
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 space-y-3">
          <div className="space-y-1.5">
            <p className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
              Direction
            </p>
            <div
              role="group"
              aria-label="Direction"
              className="inline-flex rounded-md bg-muted p-0.5"
            >
              {(
                [
                  ['RIGHT', 'Left to right'],
                  ['DOWN', 'Top to bottom'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={direction === value}
                  className={segmentClass(direction === value)}
                  onClick={() => setDirection(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
              Group by
            </p>
            <div
              role="group"
              aria-label="Group by"
              className="inline-flex rounded-md bg-muted p-0.5"
            >
              {GROUP_OPTIONS.map(option => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={groupBy === option.value}
                  className={segmentClass(groupBy === option.value)}
                  onClick={() => setGroupBy(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </PopoverContent>
      </Popover>
      <GraphViewsMenu
        focus={data.focus ? formatGraphFocus(data.focus) : null}
        hops={hops}
        currentSearch={() => filterSearch().toString()}
        currentMode={view}
        onApply={applyView}
        userId={viewer.id}
        teams={viewer.teams}
        canOrg={viewer.canOrgViews}
        isAdmin={viewer.isAdmin}
        embedEnabled={viewer.embedEnabled}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            className="h-8 w-8 px-0"
            aria-label="Export"
            title="Export"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() =>
              download('service-graph.json', exportGraphJson(visible), 'application/json')
            }
          >
            JSON (loaded graph)
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={view !== 'graph'}
            onSelect={() => {
              const svg = exportSvg.current?.();
              if (svg) download('service-graph.svg', svg, 'image/svg+xml');
              else notify.error('The graph is still laying out.');
            }}
          >
            SVG (current layout)
          </DropdownMenuItem>
          <DropdownMenuItem disabled={view !== 'graph'} onSelect={() => void exportPng()}>
            PNG (current layout)
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {canEdit && (
        <Button
          size="sm"
          className="h-8"
          onClick={() =>
            setDialog({
              fixedEnds: false,
              draft: {
                ...EMPTY_DRAFT,
                dependentId:
                  selected?.kind === 'svc' && editableOptions.some(o => o.id === selected.id)
                    ? selected.id
                    : '',
              },
            })
          }
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span className="max-sm:sr-only">Add dependency</span>
        </Button>
      )}
    </div>
  );

  const menuItem = menu ? (byKey.get(menu.key) ?? null) : null;
  const menuEntries: Array<{ label: string; href: string } | { label: string; run: () => void }> =
    menuItem
      ? [
          {
            label: menuItem.kind === 'bs' ? 'Open business service' : 'Open service',
            href:
              menuItem.kind === 'bs'
                ? `/services/business/${menuItem.id}`
                : `/services/${menuItem.id}`,
          },
          // Incidents can only be filtered by technical service, so business services skip this.
          ...(menuItem.kind === 'svc'
            ? [
                {
                  label: 'Open incidents',
                  href: `/incidents?serviceId=${encodeURIComponent(menuItem.id)}`,
                },
              ]
            : []),
          { label: 'Focus here', href: `/services/graph?focus=${formatGraphFocus(menuItem)}` },
          {
            label: 'Show blast radius',
            run: () => {
              select(menuItem.key);
              setImpactMode('blast');
            },
          },
          ...(canEdit && menuItem.kind === 'svc' && editableOptions.some(o => o.id === menuItem.id)
            ? [
                {
                  label: 'Add dependency from here',
                  run: () =>
                    setDialog({
                      fixedEnds: false,
                      draft: { ...EMPTY_DRAFT, dependentId: menuItem.id },
                    }),
                },
              ]
            : []),
        ]
      : [];
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const close = (event: Event) => {
      if (event.type === 'keydown' && (event as KeyboardEvent).key !== 'Escape') return;
      if (event.type === 'pointerdown' && menuRef.current?.contains(event.target as Node)) return;
      setMenu(null);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [menu]);

  // Single-key shortcuts; never while typing, with a modifier, or over an open dialog or popover.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? ''))
        return;
      if (
        document.querySelector(
          '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]'
        )
      )
        return;
      if (event.key === 'Escape') {
        if (legendOpen) {
          event.preventDefault();
          setLegendOpen(false);
        } else if (selected && !menu) {
          event.preventDefault();
          select(null);
        }
        return;
      }
      if (event.key === '/') {
        event.preventDefault();
        searchInput.current?.focus();
      } else if (event.key === 'f' && selected) {
        router.push(`/services/graph?focus=${formatGraphFocus(selected)}`);
      } else if (event.key === 'l' && canvasMode) {
        setLegendOpen(open => !open);
      } else if (event.key === '?' && canvasMode) {
        setHelpOpen(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selected, canvasMode, legendOpen, menu, router]);

  return (
    <div className={cn('absolute inset-0', !canvasMode && 'flex flex-col')}>
      {/* Floating controls: the graph owns the page; nothing sits above it. */}
      <div
        className={cn(
          'z-20 flex flex-col gap-2',
          canvasMode
            ? 'pointer-events-none absolute inset-x-3 top-3 max-h-[calc(100%-1.5rem)]'
            : 'relative shrink-0 px-4 pt-3'
        )}
      >
        <div
          ref={barRef}
          className="pointer-events-none flex flex-wrap items-start justify-between gap-2"
        >
          <div className="pointer-events-auto flex min-w-0 flex-wrap items-center gap-1.5 rounded-xl border border-border/85 bg-card/95 p-1.5 shadow-md backdrop-blur-md">
            <h1
              className="flex items-center gap-1.5 pl-2 pr-1 text-sm font-semibold"
              title={`${data.businessServices.length} business · ${data.nodes.length} technical · ${data.edges.length} dependencies`}
            >
              <Network className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Service graph
            </h1>
            <div className="relative min-w-[8.5rem] flex-1 sm:w-48 sm:flex-none">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                ref={searchInput}
                value={draft}
                onChange={event => setDraft(event.target.value)}
                placeholder="Search services…"
                aria-label="Search services"
                className="h-8 w-full pl-8 pr-7 text-sm"
              />
              {draft && (
                <button
                  type="button"
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setDraft('');
                    setQuery('');
                  }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <Popover>
              <PopoverTrigger asChild>
                <Button size="sm" variant="outline" className="h-8">
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" /> Filters
                  {activeFilterCount > 0 && (
                    <span className="ml-1 rounded-full bg-primary px-1.5 text-2xs font-semibold text-primary-foreground">
                      {activeFilterCount}
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] space-y-3">
                {filterFields}
                <div className="flex flex-wrap gap-2">{popoverChips}</div>
                {filtersActive && (
                  <Button size="sm" variant="ghost" onClick={clearAllFilters}>
                    Clear filters
                  </Button>
                )}
              </PopoverContent>
            </Popover>
            {quickChips}
            <span className="mx-0.5 hidden h-5 w-px bg-border xl:inline-block" aria-hidden="true" />
            {actionButtons}
          </div>
        </div>

        <p aria-live="polite" className="sr-only">
          {query && !filterMode
            ? `${matches.length} ${matches.length === 1 ? 'match' : 'matches'} for ${query}`
            : ''}
        </p>
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
        <div
          className={cn(
            'min-h-0 space-y-2',
            canvasMode &&
              'pointer-events-none w-[min(28rem,100%)] overflow-y-auto [&>*]:pointer-events-auto'
          )}
        >
          {query.trim() && !filterMode && (
            <p className="text-xs text-muted-foreground">
              <span className="font-semibold tabular-nums text-foreground">{matches.length}</span>{' '}
              {matches.length === 1 ? 'match' : 'matches'} highlighted
              {matches.length === 0 && ' — try a different name or turn on "Hide non-matches"'}
            </p>
          )}

          {incidentUnavailable && (
            <InlineNotice tone="warning">
              That incident was not found, or you cannot view it. Showing the whole graph.
            </InlineNotice>
          )}
          {graph.incident && (
            <InlineNotice tone="info">
              <span>
                Scoped to incident{' '}
                <Link className="font-medium underline" href={`/incidents/${graph.incident.id}`}>
                  {graph.incident.title}
                </Link>
                . The root-cause path from {nameOf(incidentKey ?? '')} is highlighted
                {candidateCauses.length > 0
                  ? `; upstream services with open incidents: ${candidateCauses.map(item => item?.name).join(', ')}.`
                  : '; no upstream service has an open incident.'}{' '}
                <Link className="underline" href="/services/graph">
                  Show the whole graph
                </Link>
              </span>
            </InlineNotice>
          )}
          {cycles.length > 0 && showCycles && (
            <InlineNotice tone="warning">
              <span>
                Dependency cycles make impact analysis ambiguous:{' '}
                {cycles
                  .slice(0, 3)
                  .map(cycle => cycle.map(id => nameOf(svcKey(id))).join(' ↔ '))
                  .join('; ')}
                {cycles.length > 3 ? '…' : ''}
              </span>
            </InlineNotice>
          )}
          {pathResult === null && path.from && path.to && (
            <InlineNotice tone="warning">
              No dependency path connects {nameOf(path.from)} and {nameOf(path.to)} in the loaded
              graph.
            </InlineNotice>
          )}
          {data.truncated && (
            <InlineNotice tone="info">
              This graph is large, so only part of it is shown.{' '}
              {data.focus
                ? 'Narrow the focus, or select a service marked as having more neighbours and load them.'
                : 'Focus on a service, or select one at the edge of what is shown and load its neighbours.'}
            </InlineNotice>
          )}
          {atBoundary && (
            <InlineNotice tone="neutral">
              <span className="flex flex-wrap items-center gap-2">
                {atBoundary.name} may have dependencies that are not shown.
                <Button
                  size="sm"
                  variant="outline"
                  disabled={loadingNeighbours}
                  onClick={() => loadNeighbours(atBoundary.id)}
                >
                  Load neighbours
                </Button>
              </span>
            </InlineNotice>
          )}

          {travel && (
            <InlineNotice tone="info">
              <span className="flex flex-wrap items-center gap-2">
                <History className="h-4 w-4" aria-hidden="true" />
                Viewing the graph as of <strong>{travel.at.toLocaleString()}</strong>. This is
                read-only.
                <Button size="sm" variant="outline" onClick={() => setTravel(null)}>
                  Back to now
                </Button>
              </span>
            </InlineNotice>
          )}
          {/* One mount point in both views, so switching view keeps an open insight. */}
          <GraphInsightsPanel
            focus={data.focus ? formatGraphFocus(data.focus) : null}
            hops={hops}
            seesSuggestions={viewer.seesSuggestions}
            at={travel?.at ?? null}
            onTravel={onTravel}
            onDiff={setDiff}
            onSpof={setSpof}
            onShowSuggested={() => setOrigin('OBSERVED')}
            onSelectService={serviceId => selectRelation(svcKey(serviceId))}
          />
        </div>
      </div>

      {canvasMode ? (
        <div
          ref={canvasWrap}
          className="absolute inset-0 overflow-hidden bg-background"
          aria-label="Service dependency graph. Focus a service and use the arrow keys to move along dependencies, or use the List view for a table."
          role="region"
        >
          <CanvasBoundary key={canvasAttempt} onRetry={() => setCanvasAttempt(n => n + 1)}>
            <ServiceGraphCanvas
              key={layoutId}
              layoutId={layoutId}
              items={canvasItems}
              links={canvasLinks}
              grouped={canvasGrouped}
              groupBy={groupBy || null}
              direction={direction}
              pulse={pulse}
              onNodeContextMenu={(key, x, y) => {
                const box = canvasWrap.current;
                setMenu({
                  key,
                  x: Math.max(4, Math.min(x, (box?.clientWidth ?? 9999) - 208)),
                  y: Math.max(4, Math.min(y, (box?.clientHeight ?? 9999) - 200)),
                });
              }}
              selectedKey={selectedKey}
              canEdit={canEdit && !saving}
              editableTeamIds={editableTeamIds}
              emphasis={emphasis}
              matches={matchSet}
              fit={fit}
              onExportReady={onExportReady}
              onSelect={key => select(key, true)}
              onConnect={(dependentId, dependencyId) =>
                submitDependency({ ...EMPTY_DRAFT, dependentId, dependencyId })
              }
              onLinkClick={link =>
                link.diff !== 'removed' &&
                setPending({ link, mode: link.suggested && canEdit ? 'review' : 'details' })
              }
            />
          </CanvasBoundary>
          {menu && menuItem && (
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Actions for ${menuItem.name}`}
              className="absolute z-30 min-w-48 rounded-lg border border-border/85 bg-popover/95 p-1 text-sm text-popover-foreground shadow-lg backdrop-blur-md"
              style={{ left: menu.x, top: menu.y }}
            >
              {menuEntries.map(entry =>
                'href' in entry ? (
                  <Link
                    key={entry.label}
                    role="menuitem"
                    href={entry.href}
                    className={menuItemClass}
                    onClick={() => setMenu(null)}
                  >
                    {entry.label}
                  </Link>
                ) : (
                  <button
                    key={entry.label}
                    type="button"
                    role="menuitem"
                    className={cn(menuItemClass, 'text-left')}
                    onClick={() => {
                      setMenu(null);
                      entry.run();
                    }}
                  >
                    {entry.label}
                  </button>
                )
              )}
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-wrap items-end gap-2 pl-12">
            <div className="pointer-events-auto relative">
              {legendOpen && (
                <div
                  id="graph-legend"
                  className="mb-2 max-h-[45vh] w-[min(36rem,calc(100vw-5.5rem))] overflow-y-auto rounded-xl border border-border/85 bg-card/95 p-3 shadow-lg backdrop-blur-md"
                >
                  <GraphLegend
                    grouped={canvasGrouped}
                    by={groupBy === 'tier' ? 'tier' : 'team'}
                    canEdit={canEdit}
                    onClose={() => setLegendOpen(false)}
                  />
                </div>
              )}
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="bg-card/95 shadow-sm backdrop-blur-md"
                  aria-expanded={legendOpen}
                  aria-controls="graph-legend"
                  onClick={() => setLegendOpen(open => !open)}
                >
                  Legend
                  <ChevronDown
                    className={cn('h-3.5 w-3.5 transition-transform', legendOpen && 'rotate-180')}
                    aria-hidden="true"
                  />
                </Button>
                <Popover open={helpOpen} onOpenChange={setHelpOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      size="sm"
                      variant="outline"
                      className="bg-card/95 shadow-sm backdrop-blur-md"
                      aria-label="Keyboard shortcuts"
                    >
                      <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" side="top" className="w-64">
                    <p className="mb-2 text-xs font-semibold">Keyboard shortcuts</p>
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-xs">
                      {SHORTCUTS.map(([key, label]) => (
                        <div key={key} className="contents">
                          <dt>
                            <kbd className="rounded-sm border bg-muted px-1.5 py-0.5 font-mono text-2xs">
                              {key}
                            </kbd>
                          </dt>
                          <dd className="text-muted-foreground">{label}</dd>
                        </div>
                      ))}
                    </dl>
                  </PopoverContent>
                </Popover>
              </div>
            </div>
            {(emphasis && emphasis === scope) ||
            (canEdit && data.edges.length === 0 && model.items.length > 0) ? (
              <div className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-1.5 sm:justify-center">
                {emphasis && emphasis === scope && (
                  <p className="pointer-events-auto inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border/85 bg-card/95 px-3 py-1 text-xs shadow-sm backdrop-blur-md">
                    <span>Showing what is impacted</span>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      className="font-medium underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={showEverything}
                    >
                      Show everything
                    </button>
                  </p>
                )}
                {canEdit && data.edges.length === 0 && model.items.length > 0 && (
                  <p className="pointer-events-auto rounded-full border border-border/85 bg-card/95 px-3 py-1 text-center text-xs text-muted-foreground shadow-sm backdrop-blur-md">
                    No dependencies yet. Drag from one service to another, or use Add dependency.
                  </p>
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div
          className={cn('min-h-0 flex-1 overflow-y-auto px-4 pb-6', selected && 'lg:pr-[24rem]')}
        >
          <GraphListView
            items={visible.items}
            links={visible.links}
            selectedKey={selectedKey}
            onSelect={key => select(key)}
            matches={matchSet}
          />
          {view === 'list' && (
            <p className="mt-2 text-2xs text-muted-foreground">
              Statuses refresh every 30 seconds while this tab is open.
            </p>
          )}
        </div>
      )}
      {selected && (
        <div
          className="lg:absolute lg:bottom-3 lg:right-3 lg:top-(--graph-bar-bottom) lg:z-20 lg:flex lg:w-[22.5rem]"
          style={{ '--graph-bar-bottom': `${barBottom + 12}px` } as CSSProperties}
        >
          <GraphSidePanel
            item={selected}
            dependsOn={relations.dependsOn}
            usedBy={relations.usedBy}
            details={details[selected.key]}
            nameOf={nameOf}
            canEdit={canEdit}
            focusOnSelect={!keyboardSelect}
            impactMode={impactMode}
            onImpactMode={setImpactMode}
            onPathPoint={end => {
              setPath(current => ({ ...current, [end]: selected.key }));
            }}
            incidentsHref={
              selected.kind === 'svc'
                ? `/incidents?serviceId=${encodeURIComponent(selected.id)}`
                : `/services/business/${selected.id}`
            }
            onWhatIf={
              selected.kind === 'svc' && !travel
                ? () => setWhatIf({ id: selected.id, name: selected.name })
                : undefined
            }
            onClose={() => select(null)}
            onDisconnect={link => setPending({ link, mode: 'remove' })}
            onReview={reviewEdge}
            onSelectRelation={selectRelation}
            impactSummary={impactSummary}
            collapsed={collapsed.has(selected.key)}
            onToggleCollapse={
              selected.kind === 'bs' && collapsible.includes(selected.key)
                ? () => toggleCollapse(selected.key)
                : undefined
            }
            squire={viewer.squireName ? { name: viewer.squireName, asks: squireAsks } : null}
          />
        </div>
      )}
      {changed && (
        <div
          role="status"
          className="absolute bottom-14 left-1/2 z-20 max-sm:bottom-24 w-[min(24rem,calc(100%-2rem))] -translate-x-1/2 rounded-lg border bg-card p-2.5 pr-9 text-xs shadow-md"
        >
          <p className="font-semibold">{changeSummary(changed)}</p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {changed.slice(0, 5).map(change => (
              <li key={change.key} className="truncate">
                <span className="font-medium text-foreground">{change.name}</span>{' '}
                {GRAPH_STATUS_META[change.from]?.label ?? change.from} to{' '}
                {GRAPH_STATUS_META[change.to]?.label ?? change.to}
              </li>
            ))}
            {changed.length > 5 && <li>and {changed.length - 5} more</li>}
          </ul>
          <button
            type="button"
            aria-label="Dismiss"
            className="absolute right-1.5 top-1.5 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setChanged(null)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
      <GraphWhatIfDialog service={whatIf} onClose={() => setWhatIf(null)} />

      <GraphDependencyDialog
        open={!!dialog}
        onOpenChange={open => !open && setDialog(null)}
        dependents={editableOptions}
        dependencies={serviceOptions}
        initial={dialog?.draft ?? EMPTY_DRAFT}
        fixedEnds={dialog?.fixedEnds}
        saving={saving}
        onSubmit={submitDependency}
      />

      <AlertDialog open={!!pending} onOpenChange={open => !open && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pending?.mode === 'review'
                ? 'Review suggested dependency'
                : pending?.mode === 'details'
                  ? 'Dependency'
                  : 'Remove dependency?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pending &&
                (pending.mode === 'review'
                  ? `The observer suggests ${linkLabel(pending.link)} (confidence ${Math.round((pending.link.confidence ?? 0) * 100)}%). Accept it to make it part of the topology, or reject it so it is not suggested again.`
                  : pending.mode === 'details'
                    ? `${linkLabel(pending.link)}${pending.link.merged && pending.link.merged > 1 ? ` (${pending.link.merged} dependencies combined by a collapsed business service)` : ''}`
                    : `${linkLabel(pending.link)} will no longer be part of the topology. Incident correlation and business-service impact stop following it.`)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pendingDetails && (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Type</dt>
              <dd>
                {pendingDetails.dependencyType === 'SOFT'
                  ? 'Soft (degrades gracefully)'
                  : 'Hard (fails with it)'}
              </dd>
              <dt className="text-muted-foreground">Origin</dt>
              <dd>{pendingDetails.origin === 'OBSERVED' ? 'Observed' : 'Declared'}</dd>
              {pendingDetails.traffic && (
                <>
                  <dt className="text-muted-foreground">Traffic</dt>
                  <dd className="tabular-nums">
                    {formatRate(pendingDetails.traffic.requestRate)} requests,{' '}
                    {formatErrorRate(pendingDetails.traffic.errorRate)} errors
                    <span className="block text-xs text-muted-foreground">
                      Window starting{' '}
                      {new Date(pendingDetails.traffic.windowStart).toLocaleString()}
                    </span>
                  </dd>
                </>
              )}
              <dt className="text-muted-foreground">Confidence</dt>
              <dd className="tabular-nums">
                {Math.round((pendingDetails.confidence ?? 0) * 100)}%
              </dd>
              {pendingDetails.criticality && (
                <>
                  <dt className="text-muted-foreground">Criticality</dt>
                  <dd className="capitalize">{pendingDetails.criticality.toLowerCase()}</dd>
                </>
              )}
              {pendingDetails.evidence && (
                <>
                  <dt className="text-muted-foreground">Evidence</dt>
                  <dd>{pendingDetails.evidence}</dd>
                </>
              )}
              {pendingDetails.note && (
                <>
                  <dt className="text-muted-foreground">Note</dt>
                  <dd className="whitespace-pre-wrap break-words">{pendingDetails.note}</dd>
                </>
              )}
            </dl>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>
              <X className="h-4 w-4" aria-hidden="true" />{' '}
              {pending?.mode === 'details' ? 'Close' : 'Cancel'}
            </AlertDialogCancel>
            {pending?.mode === 'review' ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    const link = pending.link;
                    setPending(null);
                    reviewEdge(link, 'REJECT');
                  }}
                >
                  Reject
                </Button>
                <Button
                  onClick={() => {
                    const link = pending.link;
                    setPending(null);
                    reviewEdge(link, 'APPROVE');
                  }}
                >
                  Accept
                </Button>
              </>
            ) : pending?.mode === 'details' && canEdit && pending.link.dependencyId ? (
              <>
                {pending.link.origin === 'DECLARED' && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      const link = pending.link;
                      setPending(null);
                      setDialog({
                        fixedEnds: true,
                        draft: {
                          dependentId: link.source.slice(4),
                          dependencyId: link.target.slice(4),
                          dependencyType: link.dependencyType ?? 'HARD',
                          note: link.note ?? '',
                          criticality: link.criticality ?? '',
                        },
                      });
                    }}
                  >
                    Edit
                  </Button>
                )}
                {/* Removing is a second step: it opens the confirmation. */}
                <Button
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setPending({ link: pending.link, mode: 'remove' })}
                >
                  Remove…
                </Button>
              </>
            ) : pending?.mode === 'remove' ? (
              <>
                {pending.link.origin === 'DECLARED' && pending.link.kind === 'dependency' && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      const link = pending.link;
                      setPending(null);
                      setDialog({
                        fixedEnds: true,
                        draft: {
                          dependentId: link.source.slice(4),
                          dependencyId: link.target.slice(4),
                          dependencyType: link.dependencyType ?? 'HARD',
                          note: link.note ?? '',
                          criticality: link.criticality ?? '',
                        },
                      });
                    }}
                  >
                    Edit
                  </Button>
                )}
                <Button
                  variant="destructive"
                  onClick={() => {
                    const link = pending.link;
                    setPending(null);
                    run(
                      () => disconnectDependencyAction({ dependencyId: link.dependencyId }),
                      () => removeEdge(link.dependencyId)
                    );
                  }}
                >
                  Remove
                </Button>
              </>
            ) : null}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {data.focus && !focusName && (
        <p className="text-sm text-muted-foreground">
          The focused service was not found or is not visible to you.{' '}
          <Link className="underline" href="/services/graph">
            Show the whole graph
          </Link>
        </p>
      )}
    </div>
  );
}
