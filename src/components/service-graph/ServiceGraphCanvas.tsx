'use client';

/**
 * React Flow canvas for the service graph. This module (and @xyflow/react with it) is only ever
 * loaded through next/dynamic from the graph page, and ELK runs in layout.worker.ts, so neither
 * library reaches the shared bundles (scripts/perf/check-performance-budgets.cjs checks this).
 */
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  getSmoothStepPath,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  useReactFlow,
  useOnViewportChange,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type OnNodesChange,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Boxes, Pin, RotateCcw, Server } from 'lucide-react';
import TierBadge from '@/components/business-service/TierBadge';
import { useEffectiveTheme } from '@/hooks/use-effective-theme';
import { cn } from '@/lib/utils';
import GraphSkeleton from './GraphSkeleton';
import GraphHealthBadge, { GRAPH_STATUS_META } from './GraphHealthBadge';
import { toneClasses } from '@/components/patterns/status-tone';
import {
  GROUP_PREFIX,
  UNGROUPED,
  gridLayout,
  routePath,
  type LayoutDirection,
  type LayoutRequest,
  type LayoutResult,
  type Point,
} from './layout';
import {
  STATUS_HEX,
  createReuseCache,
  detailLevel,
  type DetailLevel,
  edgeAppearance,
  edgeImpactStatus,
  edgeSummary,
  exportGraphSvg,
  oneHop,
  traverse,
  type GraphItem,
  type GraphLink,
} from './model';
import { Button } from '@/components/ui/shadcn/button';

const SIZE = { bs: { width: 256, height: 84 }, svc: { width: 236, height: 78 } } as const;
const ORIGIN = { x: 0, y: 0 };

type ItemData = {
  item: GraphItem;
  connectable: boolean;
  match: boolean;
  pinned: boolean;
  level: DetailLevel;
  /** Hops from the start of the highlighted impact; null outside it. */
  depth: number | null;
  /** Handles sit on the top and bottom edges when layers run downwards. */
  vertical: boolean;
};
type TeamData = { label: string };
type ItemNode = Node<ItemData, 'bs' | 'svc'>;
type TeamNode = Node<TeamData, 'team'>;
type EdgeData = {
  /** ELK's route; null draws an orthogonal step between the handles (cross-team or dragged). */
  points: Point[] | null;
  label: { text: string; className: string } | null;
  dim: boolean;
};
type RoutedEdge = Edge<EdgeData, 'routed'>;

const NEUTRAL_LABEL = 'border-border bg-card text-foreground';
const LABEL_CLASS = {
  neutral: NEUTRAL_LABEL,
  elevated: toneClasses('elevated').soft,
  critical: toneClasses('critical').soft,
} as const;

const TIER_LABEL = {
  TIER_0: 'Tier 0',
  TIER_1: 'Tier 1',
  TIER_2: 'Tier 2',
  TIER_3: 'Tier 3',
} as const;

function useLayout(request: LayoutRequest): LayoutResult | null {
  const [state, setState] = useState<{ request: LayoutRequest; result: LayoutResult } | null>(null);
  const immediateLayout = useMemo(
    () => (request.edges.length === 0 ? gridLayout(request) : null),
    [request]
  );

  useEffect(() => {
    if (immediateLayout) {
      return;
    }

    let worker: Worker | null = null;
    let done = false;
    const finish = (result: LayoutResult) => {
      if (done) return;
      done = true;
      window.clearTimeout(fallbackTimer);
      setState({ request, result });
      worker?.terminate();
    };
    const fallbackTimer = window.setTimeout(() => {
      finish(gridLayout(request));
    }, 1500);

    try {
      worker = new Worker(new URL('./layout.worker.ts', import.meta.url));
    } catch {
      finish(gridLayout(request));
      return () => {
        done = true;
        window.clearTimeout(fallbackTimer);
      };
    }
    worker.onmessage = (event: MessageEvent<{ result?: LayoutResult; error?: string }>) =>
      finish(event.data.result ?? gridLayout(request));
    worker.onerror = () => finish(gridLayout(request));
    worker.postMessage({ id: 1, request });
    return () => {
      done = true;
      window.clearTimeout(fallbackTimer);
      worker?.terminate();
    };
  }, [immediateLayout, request]);

  if (immediateLayout) {
    return immediateLayout;
  }
  return state?.request === request ? state.result : null;
}

function useMedia(media: string) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const query = window.matchMedia?.(media);
      query?.addEventListener('change', onChange);
      return () => query?.removeEventListener('change', onChange);
    },
    [media]
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(media).matches ?? false,
    () => false
  );
}

// Handles stay mounted (edges attach to them) but are only visible and grabbable for editors.
const handleClass = (connectable: boolean) =>
  cn(
    '!h-2.5 !w-2.5 !rounded-full !border-2 !border-card !bg-muted-foreground/75 transition-[transform,background-color] duration-150 hover:!scale-125 hover:!bg-primary',
    !connectable && '!pointer-events-none !opacity-0'
  );

const ItemCard = memo(function ItemCard({ data, selected }: NodeProps<ItemNode>) {
  const { item, connectable, match, pinned, level, depth, vertical } = data;
  // Semantic zoom: colour tiles far out, compact cards in the middle, rich cards up close.
  const statusMeta = GRAPH_STATUS_META[item.status] ?? GRAPH_STATUS_META.UNKNOWN;
  const tone = toneClasses(statusMeta.tone);
  const Icon = item.kind === 'bs' ? Boxes : Server;
  const ring = (selected || match) && 'ring-2 ring-ring ring-offset-2 ring-offset-background';
  const tierZero = item.criticality === 'TIER_0';
  const chip =
    'shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums';

  const statusChips = (
    <>
      {item.criticality && <TierBadge tier={item.criticality} size="xs" />}
      {depth !== null && (
        <span className={cn(chip, NEUTRAL_LABEL)} title="Hops from the selected service">
          {depth === 0 ? 'start' : `${depth} hop${depth === 1 ? '' : 's'}`}
        </span>
      )}
      {item.filteredOut && (
        <span
          className={cn(chip, 'border-border/80 bg-muted text-muted-foreground')}
          title="Hidden by the filters; shown because the highlight runs through it"
        >
          filtered
        </span>
      )}
      {item.spof && (
        <span className={cn(chip, toneClasses('critical').soft)} title="Single point of failure">
          SPOF
        </span>
      )}
      {pinned && (
        <Pin className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Pinned position" />
      )}
    </>
  );

  return (
    <div
      className={cn(
        'h-full w-full text-left',
        level === 'dot'
          ? cn(
              'sg-tile rounded-lg shadow-2xs',
              tone.solid,
              ring,
              tierZero && 'outline outline-2 outline-offset-2 outline-foreground'
            )
          : cn(
              'sg-card flex flex-col justify-between border border-l-[3.5px] bg-card px-3 py-2 text-card-foreground shadow-xs transition-[box-shadow,border-color] duration-150 hover:border-foreground/30 hover:shadow-md group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2',
              item.kind === 'bs' ? 'rounded-lg' : 'rounded-xl',
              // Tier 0 business services carry a crisp outer border accent so they read first.
              tierZero && 'border-y border-r border-foreground/35 shadow-sm',
              item.filteredOut && 'border-dashed',
              tone.borderLeft,
              ring
            )
      )}
      title={`${item.name}${item.teamName ? ` · ${item.teamName}` : ''}`}
    >
      <Handle
        type="target"
        position={vertical ? Position.Top : Position.Left}
        isConnectable={connectable}
        className={handleClass(connectable)}
      />
      {level === 'name' && (
        <div className="flex h-full min-w-0 flex-col justify-center gap-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight text-foreground">
              {item.name}
            </span>
            {statusChips}
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] leading-tight text-muted-foreground">
            <span className={cn('h-2 w-2 shrink-0 rounded-full', tone.solid)} aria-hidden="true" />
            <span className="shrink-0 font-medium text-foreground/85">{statusMeta.label}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{item.teamName ?? 'No team'}</span>
          </div>
        </div>
      )}
      {level === 'full' && (
        <>
          <div className="flex min-w-0 items-start gap-2">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border/75 bg-muted/70 text-muted-foreground">
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1">
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight text-foreground">
                  {item.name}
                </span>
                {statusChips}
              </div>
              <p className="mt-0.5 truncate text-[11px] leading-tight text-muted-foreground">
                {item.memberCount !== null &&
                  `${item.memberCount} svc${item.memberCount === 1 ? '' : 's'} · `}
                {item.teamName ?? 'No team'}
              </p>
            </div>
          </div>
          <div className="flex min-w-0 items-center justify-between gap-2 border-t border-border/60 pt-1.5">
            <GraphHealthBadge status={item.status} />
            {item.openIncidents > 0 ? (
              <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-border/80 bg-muted/75 px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums text-foreground">
                {item.openIncidents} open
              </span>
            ) : (
              <span className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground/80">
                {item.kind === 'bs' ? 'Business' : 'Service'}
              </span>
            )}
          </div>
        </>
      )}
      <Handle
        type="source"
        position={vertical ? Position.Bottom : Position.Right}
        isConnectable={connectable}
        className={handleClass(connectable)}
      />
    </div>
  );
});

function TeamBox({ data }: NodeProps<TeamNode>) {
  return (
    <div className="h-full w-full rounded-2xl border border-dashed border-border/85 bg-muted/20 dark:bg-muted/15">
      <span className="absolute left-3 top-2 inline-flex max-w-[calc(100%-1.5rem)] items-center truncate rounded-full border border-border/80 bg-card/95 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-foreground shadow-2xs backdrop-blur-sm">
        {data.label}
      </span>
    </div>
  );
}

/** Draws ELK's orthogonal route when it has one, else a step path between the two handles. */
const RoutedEdgeView = memo(function RoutedEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  markerEnd,
  style,
  interactionWidth,
}: EdgeProps<RoutedEdge>) {
  const points = data?.points;
  const { path, x, y } = useMemo(() => {
    if (points?.length) return routePath(points);
    const [step, labelX, labelY] = getSmoothStepPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
      borderRadius: 6,
    });
    return { path: step, x: labelX, y: labelY };
  }, [points, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition]);
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={style}
        interactionWidth={interactionWidth}
      />
      {data?.label && (
        <EdgeLabelRenderer>
          <span
            aria-hidden="true"
            className={cn(
              'nodrag nopan pointer-events-none absolute rounded-full border px-1.5 py-0.5 text-2xs font-semibold tabular-nums shadow-2xs',
              data.label.className,
              data.dim && 'opacity-20'
            )}
            style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          >
            {data.label.text}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

const nodeTypes = { bs: ItemCard, svc: ItemCard, team: TeamBox };
const edgeTypes = { routed: RoutedEdgeView };

/**
 * Muted, not faded: the status accent and colour go grey but text keeps a readable contrast
 * (muted-foreground on card), so a de-emphasised node can still be read.
 */
const dimRules = (scope: string) =>
  `${scope} .sg-card{border-color:hsl(var(--ui-border));box-shadow:none;background:hsl(var(--ui-card))}` +
  `${scope} .sg-card>*{filter:grayscale(1);opacity:.65}` +
  `${scope} .sg-card,${scope} .sg-card *{color:hsl(var(--ui-muted-foreground))!important}` +
  `${scope} .sg-card .sg-tier-badge{background:transparent;border-color:hsl(var(--ui-muted-foreground)/.28);box-shadow:none}` +
  `${scope} .sg-tile{opacity:.25}`;

/** What to emphasise: an impact subgraph or a path. Everything else dims. */
export type Emphasis = {
  keys: ReadonlySet<string>;
  linkKeys: ReadonlySet<string>;
  /** Hops from the start, drawn as labels on the cards. */
  depth?: ReadonlyMap<string, number>;
};

export type ServiceGraphCanvasProps = {
  items: readonly GraphItem[];
  links: readonly GraphLink[];
  grouped: boolean;
  selectedKey: string | null;
  canEdit: boolean;
  /** A connection starts from the dependent service, which must belong to one of these teams; null = any. */
  editableTeamIds?: readonly string[] | null;
  onSelect: (key: string | null) => void;
  /** Dragged from `dependentId` to `dependencyId` (both technical services). */
  onConnect: (dependentId: string, dependencyId: string) => void;
  onLinkClick: (link: GraphLink) => void;
  emphasis?: Emphasis | null;
  /** Search matches, ringed on the canvas. */
  matches?: ReadonlySet<string>;
  /** Pan and zoom to these nodes whenever `token` changes; no keys fits everything. */
  fit?: { keys: readonly string[]; token: number; padding?: `${number}%` } | null;
  /** Identifies this graph for remembering dragged positions for the session. */
  layoutId: string;
  /** Hands the parent a function that renders the current layout as SVG (null on unmount). */
  onExportReady?: (exportSvg: (() => string) | null) => void;
  /** ELK layer direction; left to right by default. */
  direction?: LayoutDirection;
  /** Pack nodes into boxes by team or tier; `grouped` alone means by team. */
  groupBy?: 'team' | 'tier' | null;
  /** Nodes whose status just changed; their card pulses once. */
  pulse?: ReadonlySet<string>;
  /** Right-click on a node, with the position inside the canvas. */
  onNodeContextMenu?: (key: string, x: number, y: number) => void;
};

type Positions = Record<string, { x: number; y: number }>;

function loadPositions(storageKey: string): Positions {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(storageKey) ?? '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, { x: number; y: number }] =>
          typeof (entry[1] as { x?: unknown })?.x === 'number' &&
          typeof (entry[1] as { y?: unknown })?.y === 'number'
      )
    );
  } catch {
    return {};
  }
}

function savePositions(storageKey: string, positions: Positions) {
  try {
    if (Object.keys(positions).length === 0) window.sessionStorage.removeItem(storageKey);
    else window.sessionStorage.setItem(storageKey, JSON.stringify(positions));
  } catch {
    // Storage can be blocked; dragged positions then last until the page is left.
  }
}

/** Clears the floating top toolbar cleanly when fitting the whole graph on desktop viewports. */
const DESKTOP_FIT_PADDING = { top: '124px', right: '44px', bottom: '60px', left: '44px' } as const;

/** Pans and zooms to the requested nodes; lives inside <ReactFlow> to reach its viewport. */
function FitController({
  fit,
  duration,
  compact,
}: {
  fit: ServiceGraphCanvasProps['fit'];
  duration: number;
  compact: boolean;
}) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    if (!fit) return;
    // No keys: fit the whole graph again ("Show everything").
    if (fit.keys.length === 0)
      void fitView({ padding: compact ? '12%' : DESKTOP_FIT_PADDING, duration });
    else
      void fitView({
        nodes: fit.keys.map(id => ({ id })),
        padding: fit.padding ?? 0.4,
        maxZoom: 1.2,
        duration,
      });
  }, [fit, fitView, duration, compact]);
  return null;
}

/** Reports the detail level when the zoom crosses a threshold (not on every pan or zoom frame). */
function ZoomWatcher({ onLevel }: { onLevel: (level: DetailLevel) => void }) {
  useOnViewportChange({ onChange: viewport => onLevel(detailLevel(viewport.zoom)) });
  return null;
}

const KEY_DIRECTION = {
  ArrowRight: 'dependency',
  ArrowLeft: 'dependent',
  ArrowDown: 'next',
  ArrowUp: 'previous',
} as const;

export default function ServiceGraphCanvas({
  items,
  links,
  grouped,
  selectedKey,
  canEdit,
  editableTeamIds = null,
  onSelect,
  onConnect,
  onLinkClick,
  emphasis = null,
  matches,
  fit = null,
  layoutId,
  onExportReady,
  direction = 'RIGHT',
  groupBy = null,
  pulse,
  onNodeContextMenu,
}: ServiceGraphCanvasProps) {
  const theme = useEffectiveTheme();
  const reducedMotion = useMedia('(prefers-reduced-motion: reduce)');
  const compact = useMedia('(max-width: 639px)');
  const [hovered, setHovered] = useState<string | null>(null);
  const [tip, setTip] = useState<{ key: string; x: number; y: number } | null>(null);
  const storageKey = `sg-pos:${layoutId}`;
  const [pinned, setPinned] = useState<Positions>(() => loadPositions(storageKey));
  const root = useRef<HTMLDivElement>(null);
  const [level, setLevel] = useState<DetailLevel>('full');

  // The layout depends on the structure only. A live status update hands in new item objects but the
  // same ids and links, and must not re-run ELK or move anything.
  const byTier = grouped && groupBy === 'tier';
  const groupOf = useCallback(
    (item: GraphItem) => (byTier ? item.criticality : item.teamId),
    [byTier]
  );
  const signature = useMemo(
    () =>
      `${grouped}|${direction}|${byTier}|${items.map(item => `${item.key}:${groupOf(item) ?? ''}`).join(',')}|${links
        .map(link => link.key)
        .join(',')}`,
    [items, links, grouped, direction, byTier, groupOf]
  );
  const request = useMemo<LayoutRequest>(
    () => ({
      nodes: items.map(item => ({
        id: item.key,
        ...SIZE[item.kind],
        group: groupOf(item),
      })),
      edges: links.map(link => ({ id: link.key, source: link.source, target: link.target })),
      grouped,
      ...(direction === 'DOWN' && { direction }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by `signature` on purpose
    [signature]
  );
  const layout = useLayout(request);
  const near = useMemo(() => {
    if (emphasis) return null;
    const key = hovered ?? selectedKey;
    return key ? oneHop(links, key) : null;
  }, [hovered, selectedKey, links, emphasis]);

  const vertical = direction === 'DOWN';
  const teamNames = useMemo(
    () =>
      new Map(
        items.map(item =>
          byTier
            ? [
                item.criticality ?? UNGROUPED,
                item.criticality ? TIER_LABEL[item.criticality] : 'No tier',
              ]
            : [item.teamId ?? UNGROUPED, item.teamName ?? 'No team']
        )
      ),
    [items, byTier]
  );
  const itemByKey = useMemo(() => new Map(items.map(item => [item.key, item])), [items]);
  // Node and edge objects are reused while their inputs are the same, so a selection, search,
  // highlight or status poll re-renders only the cards that changed, not all 2,000.
  const [nodeCache] = useState(() => createReuseCache<ItemNode>());
  const [edgeCache] = useState(() => createReuseCache<RoutedEdge>());
  const nodes = useMemo<Array<ItemNode | TeamNode>>(() => {
    if (!layout) return [];
    const teams: TeamNode[] = layout.groups.map(group => ({
      id: group.id,
      type: 'team',
      position: { x: group.x, y: group.y },
      data: { label: teamNames.get(group.id.slice(GROUP_PREFIX.length)) ?? 'No team' },
      style: { width: group.width, height: group.height },
      selectable: false,
      draggable: false,
      focusable: false,
      zIndex: -1,
    }));
    const built = items.map(item => {
      const position = pinned[item.key] ?? layout.positions[item.key] ?? ORIGIN;
      const connectable = canEdit && item.kind === 'svc';
      const match = !!matches?.has(item.key);
      const isPinned = item.key in pinned;
      const dim = !!emphasis && !emphasis.keys.has(item.key);
      const depth = emphasis?.depth?.get(item.key) ?? null;
      const selected = item.key === selectedKey;
      const pulsing = !!pulse?.has(item.key);
      return nodeCache.get(
        item.key,
        [
          item,
          position,
          connectable,
          match,
          isPinned,
          level,
          dim,
          depth,
          selected,
          pulsing,
          vertical,
        ],
        (): ItemNode => ({
          id: item.key,
          type: item.kind,
          position,
          // `group` lets the card show a focus ring when the node wrapper has keyboard focus.
          className: cn('group', dim && 'sg-dim', pulsing && 'sg-pulse'),
          data: { item, connectable, match, pinned: isPinned, level, depth, vertical },
          selected,
          ariaLabel: `${item.kind === 'bs' ? 'Business service' : 'Service'} ${item.name}${item.criticality ? `, ${TIER_LABEL[item.criticality]}` : ''}, ${GRAPH_STATUS_META[item.status]?.label ?? item.status}, ${item.openIncidents} open incidents${depth ? `, ${depth} hop${depth === 1 ? '' : 's'} away` : ''}${item.filteredOut ? ', hidden by filters' : ''}. Arrow keys move along dependencies.`,
          ...SIZE[item.kind],
          connectable,
        })
      );
    });
    nodeCache.sweep();
    return [...teams, ...built];
  }, [
    layout,
    items,
    selectedKey,
    canEdit,
    teamNames,
    pinned,
    emphasis,
    matches,
    level,
    nodeCache,
    pulse,
    vertical,
  ]);

  const edges = useMemo<RoutedEdge[]>(() => {
    const built = links.map(link => {
      const lit = emphasis?.linkKeys.has(link.key) ?? false;
      const dim = !!emphasis && !lit;
      const impacted = lit ? edgeImpactStatus(link, itemByKey) : null;
      // A dragged end leaves ELK's route behind; draw a step to where the card is now.
      const points =
        link.source in pinned || link.target in pinned ? null : (layout?.routes[link.key] ?? null);
      return edgeCache.get(link.key, [link, lit, dim, impacted, points], (): RoutedEdge => {
        const look = edgeAppearance(link, lit, impacted);
        const label = look.label && {
          text: look.label.text,
          className: LABEL_CLASS[look.label.tone],
        };
        return {
          id: link.key,
          type: 'routed',
          source: link.source,
          target: link.target,
          data: { points, label, dim },
          focusable: link.kind === 'dependency',
          // A wide invisible hit area, so a 1.5px line is not a precision task.
          interactionWidth: 24,
          ariaLabel:
            link.kind === 'dependency'
              ? `${edgeSummary(link).join(', ')}; activate to ${link.suggested ? 'review' : 'see details'}`
              : undefined,
          markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: look.stroke },
          style: { strokeWidth: look.width, stroke: look.stroke, strokeDasharray: look.dash },
          className: cn(link.suggested && 'graph-edge-suggested', dim && 'sg-dim-edge'),
        };
      });
    });
    edgeCache.sweep();
    return built;
  }, [links, emphasis, itemByKey, layout, pinned, edgeCache]);

  const byKey = useMemo(() => new Map(links.map(link => [link.key, link])), [links]);
  // Hover/selection highlight is a style rule, so nodes and edges keep their identity while the
  // pointer moves (re-creating 2000 nodes per hover is slow and interrupts drag-to-connect).
  const highlight = useMemo(() => {
    if (!near) return '';
    const notNear = [...near].map(key => `:not([data-id="${key}"])`).join('');
    const notLit = links
      .filter(link => near.has(link.source) && near.has(link.target))
      .map(link => `:not([data-id="${link.key}"])`)
      .join('');
    return `${dimRules(`.sg-canvas .react-flow__node:not(.react-flow__node-team)${notNear}`)}.sg-canvas .react-flow__edge${notLit}{opacity:.15}`;
  }, [near, links]);

  const onNodesChange = useCallback<OnNodesChange<ItemNode | TeamNode>>(changes => {
    for (const change of changes)
      if (change.type === 'position' && change.position) {
        const { id, position } = change;
        setPinned(current => ({ ...current, [id]: position }));
      }
  }, []);
  useEffect(() => savePositions(storageKey, pinned), [storageKey, pinned]);
  const resetLayout = () => setPinned({});

  const exportSvg = useCallback(() => {
    const routes = Object.fromEntries(
      links.flatMap(link => {
        const route = layout?.routes[link.key];
        return route && !(link.source in pinned) && !(link.target in pinned)
          ? [[link.key, route] as const]
          : [];
      })
    );
    return exportGraphSvg(
      items,
      links,
      { ...(layout?.positions ?? {}), ...pinned },
      item => SIZE[item.kind],
      { theme, routes, vertical: direction === 'DOWN' }
    );
  }, [items, links, layout, pinned, theme, direction]);
  useEffect(() => {
    onExportReady?.(layout ? exportSvg : null);
    return () => onExportReady?.(null);
  }, [layout, exportSvg, onExportReady]);

  if (!layout) return <GraphSkeleton label={`Laying out ${items.length} services`} />;

  return (
    <div
      ref={root}
      className="sg-canvas relative h-full w-full"
      onKeyDown={event => {
        const direction = KEY_DIRECTION[event.key as keyof typeof KEY_DIRECTION] ?? null;
        const element = (event.target as HTMLElement).closest<HTMLElement>(
          '.react-flow__node:not(.react-flow__node-team)'
        );
        const from = element?.getAttribute('data-id');
        if (!direction || !from) return;
        event.preventDefault();
        const to = traverse(links, items, from, direction);
        if (!to) return;
        onSelect(to);
        requestAnimationFrame(() =>
          root.current
            ?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(to)}"]`)
            ?.focus()
        );
      }}
    >
      <style>{`.sg-canvas{--xy-controls-button-background-color:hsl(var(--ui-card));--xy-controls-button-background-color-hover:hsl(var(--ui-muted));--xy-controls-button-color:hsl(var(--ui-foreground));--xy-controls-button-border-color:hsl(var(--ui-border))}.sg-canvas .react-flow__controls{border:1px solid hsl(var(--ui-border));background:hsl(var(--ui-card));box-shadow:var(--shadow-sm);border-radius:0.75rem;overflow:hidden}.sg-canvas .react-flow__controls-button{background:hsl(var(--ui-card));color:hsl(var(--ui-foreground));border-bottom:1px solid hsl(var(--ui-border))}.sg-canvas .react-flow__controls-button:hover{background:hsl(var(--ui-muted))}.sg-canvas .react-flow__controls-button svg{fill:currentColor}.sg-canvas .react-flow__minimap{border:1px solid hsl(var(--ui-border));border-radius:0.75rem;overflow:hidden;box-shadow:var(--shadow-sm)}.sg-canvas .react-flow__node,.sg-canvas .react-flow__edge{transition:opacity 150ms}@media (prefers-reduced-motion:reduce){.sg-canvas .react-flow__node,.sg-canvas .react-flow__edge{transition:none}}@keyframes sg-pulse{0%{box-shadow:0 0 0 0 hsl(var(--ui-ring)/.7)}100%{box-shadow:0 0 0 14px hsl(var(--ui-ring)/0)}}.sg-canvas .sg-pulse .sg-card,.sg-canvas .sg-pulse .sg-tile{animation:sg-pulse 1.2s ease-out 1}@media (prefers-reduced-motion:reduce){.sg-canvas .sg-pulse .sg-card,.sg-canvas .sg-pulse .sg-tile{animation:none}}${dimRules('.sg-canvas .sg-dim')}.sg-canvas .sg-dim-edge{opacity:.15}.sg-canvas .react-flow__node:focus-visible{outline:none}${highlight}`}</style>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        forceColorMode={theme}
        fitView
        fitViewOptions={{
          padding: compact ? '12%' : DESKTOP_FIT_PADDING,
          duration: reducedMotion ? 0 : 200,
          // The first fit already frames the requested nodes (e.g. what is impacted).
          ...(fit && fit.keys.length > 0
            ? { nodes: fit.keys.map(id => ({ id })), maxZoom: 1.2 }
            : {}),
        }}
        minZoom={0.05}
        onlyRenderVisibleElements={items.length > 300}
        nodesDraggable
        nodesConnectable={canEdit}
        elementsSelectable
        proOptions={{ hideAttribution: true }}
        onNodesChange={onNodesChange}
        onNodeDoubleClick={(_event, node) => {
          if (node.type === 'team' || !(node.id in pinned)) return;
          const rest = Object.fromEntries(
            Object.entries(pinned).filter(([key]) => key !== node.id)
          );
          setPinned(rest);
        }}
        isValidConnection={(connection: Connection | Edge) =>
          connection.source !== connection.target &&
          connection.source.startsWith('svc:') &&
          connection.target.startsWith('svc:') &&
          (!editableTeamIds ||
            editableTeamIds.includes(itemByKey.get(connection.source)?.teamId ?? ''))
        }
        onConnect={connection => {
          if (connection.source && connection.target)
            onConnect(connection.source.slice(4), connection.target.slice(4));
        }}
        onNodeClick={(_event, node) => node.type !== 'team' && onSelect(node.id)}
        onNodeMouseEnter={(_event, node) => node.type !== 'team' && setHovered(node.id)}
        onNodeMouseLeave={() => setHovered(null)}
        onNodeContextMenu={(event, node) => {
          if (node.type === 'team' || !onNodeContextMenu) return;
          event.preventDefault();
          const box = root.current?.getBoundingClientRect();
          onNodeContextMenu(
            node.id,
            event.clientX - (box?.left ?? 0),
            event.clientY - (box?.top ?? 0)
          );
        }}
        onPaneClick={() => onSelect(null)}
        onEdgeClick={(_event, edge) => {
          const link = byKey.get(edge.id);
          if (link?.kind === 'dependency') onLinkClick(link);
        }}
        onEdgeMouseEnter={(event, edge) => {
          const box = root.current?.getBoundingClientRect();
          if (box)
            setTip({ key: edge.id, x: event.clientX - box.left, y: event.clientY - box.top });
        }}
        onEdgeMouseLeave={() => setTip(null)}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} />
        <Controls
          showInteractive={false}
          fitViewOptions={{ padding: compact ? '12%' : DESKTOP_FIT_PADDING }}
        />
        <ZoomWatcher onLevel={setLevel} />
        <FitController fit={fit} duration={reducedMotion ? 0 : 300} compact={compact} />
        {Object.keys(pinned).length > 0 && (
          <Panel position="top-right">
            <Button size="sm" variant="outline" onClick={resetLayout}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset layout
            </Button>
          </Panel>
        )}
        {items.length > 40 && (
          <MiniMap
            pannable
            zoomable
            ariaLabel="Graph overview"
            // Offset away from the desktop side inspector; keep compact on phones.
            style={
              compact
                ? { width: 112, height: 72, margin: 8 }
                : selectedKey
                  ? { marginRight: 376 }
                  : undefined
            }
            nodeColor={node =>
              node.type === 'team'
                ? 'transparent'
                : (STATUS_HEX[(node.data as ItemData).item.status] ?? STATUS_HEX.UNKNOWN)
            }
          />
        )}
      </ReactFlow>
      {tip && byKey.get(tip.key) && (
        <EdgeTip
          link={byKey.get(tip.key)!}
          x={tip.x}
          y={tip.y}
          nameOf={key => itemByKey.get(key)?.name ?? 'a service you cannot see'}
        />
      )}
    </div>
  );
}

/** Hover card for an edge: its ends, type, criticality and measured traffic. */
function EdgeTip({
  link,
  x,
  y,
  nameOf,
}: {
  link: GraphLink;
  x: number;
  y: number;
  nameOf: (key: string) => string;
}) {
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-10 max-w-64 rounded-lg border border-border/90 bg-popover/95 px-3 py-2 text-xs text-popover-foreground shadow-lg backdrop-blur-md"
      style={{ left: x + 12, top: y + 12 }}
    >
      <p className="truncate font-medium">
        {nameOf(link.source)} → {nameOf(link.target)}
      </p>
      {edgeSummary(link).map(line => (
        <p key={line} className="text-muted-foreground first-letter:uppercase">
          {line}
        </p>
      ))}
    </div>
  );
}
