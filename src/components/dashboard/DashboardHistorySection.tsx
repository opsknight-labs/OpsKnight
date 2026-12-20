'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCheck,
  CheckCircle2,
  Clock3,
  MessageSquare,
  RotateCcw,
  Target,
  Timer,
  TrendingUp,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toneClasses } from '@/components/patterns/status-tone';
import ErrorState from '@/components/patterns/ErrorState';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { isComparablePriorPeriod } from '@/lib/dashboard/period-comparison';
import {
  DashboardAnalyticsProvider,
  useActivateDashboardAnalytics,
  useDashboardAnalytics,
} from '@/components/dashboard/DashboardAnalyticsProvider';
import { DashboardAnalyticsHeatmap } from '@/components/dashboard/DashboardAnalyticsWidgets';
import CompactTeamLoad from '@/components/dashboard/compact/CompactTeamLoad';
import {
  HISTORY_RANGES,
  formatIncidentAge,
  isLiveSectionUnavailable,
  type HistoryQuery,
  type LiveActivityItem,
} from '@/lib/dashboard/live-incidents-shared';
import { useLiveDashboard } from './live/LiveDashboardProvider';

type HistoryContextValue = {
  query: HistoryQuery;
  setQuery: (patch: Partial<HistoryQuery>) => void;
};
const HistoryContext = createContext<HistoryContextValue | null>(null);

export function useHistoryQuery(): HistoryContextValue {
  const value = useContext(HistoryContext);
  if (!value) throw new Error('useHistoryQuery must be used within DashboardHistoryProvider');
  return value;
}
/**
 * Owns the dashboard reporting period. It lives in client state and the URL (replaceState), so a
 * change refetches the single analytics projection without re-rendering the server page or
 * touching live data. Deep filtering lives on /analytics.
 */
export function DashboardHistoryProvider({
  initialQuery,
  children,
}: {
  initialQuery: HistoryQuery;
  children: ReactNode;
}) {
  const [query, setQueryState] = useState(initialQuery);
  const queryRef = useRef(initialQuery);
  const setQuery = useCallback((patch: Partial<HistoryQuery>) => {
    const next = { ...queryRef.current, ...patch };
    queryRef.current = next;
    setQueryState(next);
    const url = new URL(window.location.href);
    if (next.range === '30') url.searchParams.delete('range');
    else url.searchParams.set('range', next.range);
    window.history.replaceState(window.history.state, '', url.toString());
  }, []);
  const analyticsQuery = useMemo(() => ({ range: query.range }), [query.range]);
  const contextValue = useMemo(() => ({ query, setQuery }), [query, setQuery]);
  return (
    <HistoryContext.Provider value={contextValue}>
      <DashboardAnalyticsProvider query={analyticsQuery}>{children}</DashboardAnalyticsProvider>
    </HistoryContext.Provider>
  );
}

function useNearViewport<T extends Element>(rootMargin = '400px') {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || visible) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [rootMargin, visible]);
  return { ref, visible };
}

/** The one dashboard card chrome (same as the shadcn Card and FilterBar). */
const card = 'rounded-lg border border-border bg-card shadow-xs';
/** Card title row: the shared section-header style used across the dashboard. */
const cardHeader = 'mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2';

function formatMinutes(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (value <= 0) return '0m';
  if (value < 1) return '<1m';
  if (value < 60) return `${Math.round(value)}m`;
  if (value < 1440) return `${(value / 60).toFixed(1)}h`;
  return `${(value / 1440).toFixed(1)}d`;
}

/** Lower is better for MTTA/MTTR: a decrease is good news. */
function TimeDelta({
  current,
  previous,
  range,
}: {
  current: number | null;
  previous: number | null;
  range: string;
}) {
  if (
    current === null ||
    previous === null ||
    !Number.isFinite(current) ||
    !Number.isFinite(previous) ||
    previous <= 0
  ) {
    return <p className="text-xs text-muted-foreground">No prior baseline</p>;
  }
  const diff = current - previous;
  if (Math.abs(diff) < 1) {
    return <p className="text-xs text-muted-foreground">No change vs prior {range}d</p>;
  }
  const better = diff < 0;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-2xs font-semibold tabular-nums',
        toneClasses(better ? 'ok' : 'critical').soft
      )}
    >
      {better ? (
        <ArrowDownRight className="h-3 w-3 shrink-0" aria-hidden />
      ) : (
        <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden />
      )}
      <span>{formatMinutes(Math.abs(diff))}</span>
      <span className="font-normal opacity-75">vs prior {range}d</span>
    </span>
  );
}

function Kpi({
  label,
  value,
  footer,
  testId,
  icon,
}: {
  label: string;
  value: string;
  footer: ReactNode;
  testId: string;
  icon?: ReactNode;
}) {
  return (
    <div className={cn(card, 'flex flex-col justify-between p-4')} data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          {label}
        </p>
        {icon && (
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
            aria-hidden
          >
            {icon}
          </span>
        )}
      </div>
      <p className="my-1 text-2xl font-semibold tabular-nums tracking-tight text-foreground">
        {value}
      </p>
      <div>{footer}</div>
    </div>
  );
}

function ComplianceBar({ value }: { value: number | null }) {
  const pct = value === null || !Number.isFinite(value) ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="mt-1 space-y-1">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-200',
            toneClasses(pct >= 95 ? 'ok' : pct >= 80 ? 'elevated' : 'critical').solid
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/** Trend buckets are keyed `YYYY-MM-DD` (daily) or `YYYY-MM-DD-HH` (hourly) in the viewer's zone. */
export function formatTrendBucket(key: string | undefined, fallback = ''): string {
  const parts = key?.split('-') ?? [];
  if (parts.length < 3 || parts.length > 4 || parts.some(part => !/^\d+$/.test(part))) {
    return fallback;
  }
  if (parts.length === 4) return `${parts[3].padStart(2, '0')}:00`;
  const [year, month, day] = parts.map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

const CREATED_TEXT = 'text-status-critical';
const RESOLVED_TEXT = 'text-status-ok';

/** Format raw escalation scheduling markers (`[[scheduledAt=ISO]]`) into readable timestamps. */
export function formatActivityMessage(message: string): string {
  return message.replace(/\[\[scheduledAt=([^\]]+)\]\]/g, (_match, iso: string) => {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return iso;
    return at.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  });
}

/** Build a monotone cubic Bezier SVG path clamped so values never overshoot [0, scaleMax]. */
function buildMonotonePath(
  coords: Array<{ x: number; y: number }>,
  yMin: number,
  yMax: number
): string {
  const first = coords.at(0);
  if (!first) return '';
  if (coords.length === 1) return `M${first.x.toFixed(1)},${first.y.toFixed(1)}`;
  const n = coords.length;
  const slopes: number[] = [];
  const dxs: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const curr = coords.at(i)!;
    const next = coords.at(i + 1)!;
    const dx = next.x - curr.x || 1;
    dxs.push(dx);
    slopes.push((next.y - curr.y) / dx);
  }
  const tangents: number[] = [slopes.at(0) ?? 0];
  for (let i = 1; i < n - 1; i++) {
    const m0 = slopes.at(i - 1) ?? 0;
    const m1 = slopes.at(i) ?? 0;
    if (m0 * m1 <= 0) {
      tangents.push(0);
    } else {
      let tangent = (m0 + m1) / 2;
      // Fritsch-Carlson clamp prevents loop/overshoot past flat segments
      const maxSlope = 3 * Math.min(Math.abs(m0), Math.abs(m1));
      if (Math.abs(tangent) > maxSlope) {
        tangent = Math.sign(tangent) * maxSlope;
      }
      tangents.push(tangent);
    }
  }
  tangents.push(slopes.at(-1) ?? 0);
  const clampY = (val: number) => Math.min(yMax, Math.max(yMin, val));
  const cmds = [`M${first.x.toFixed(1)},${first.y.toFixed(1)}`];
  for (let i = 0; i < n - 1; i++) {
    const dx = dxs.at(i) ?? 1;
    const p0 = coords.at(i)!;
    const p1 = coords.at(i + 1)!;
    const t0 = tangents.at(i) ?? 0;
    const t1 = tangents.at(i + 1) ?? 0;
    const cx1 = p0.x + dx / 3;
    const cy1 = clampY(p0.y + (t0 * dx) / 3);
    const cx2 = p1.x - dx / 3;
    const cy2 = clampY(p1.y - (t1 * dx) / 3);
    cmds.push(
      `C${cx1.toFixed(1)},${cy1.toFixed(1)} ${cx2.toFixed(1)},${cy2.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`
    );
  }
  return cmds.join(' ');
}

/** Created vs resolved area chart with monotone curves, aligned axes, and pointer/keyboard scrubbing. */
function FlowChart({
  series,
}: {
  series: Array<{ key?: string; label: string; count: number; resolveCount: number }>;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  if (series.length < 2) {
    return (
      <div className="flex h-44 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border bg-muted/20 text-center">
        <p className="text-sm font-medium text-foreground">Not enough data in this period yet</p>
        <p className="text-xs text-muted-foreground">
          Pick a longer reporting period, or open full analytics.
        </p>
      </div>
    );
  }
  const width = 600;
  const height = 160;
  const topPad = 14;
  const bottomPad = 10;
  const plotHeight = height - topPad - bottomPad;
  const rawMax = Math.max(0, ...series.map(point => Math.max(point.count, point.resolveCount)));
  const scaleMax = rawMax <= 2 ? 2 : Math.ceil(rawMax / 2) * 2;
  const midTick = scaleMax / 2;

  const x = (index: number) => (index / (series.length - 1)) * width;
  const y = (value: number) => topPad + (1 - value / scaleMax) * plotHeight;
  const yZero = y(0);
  const yMid = y(midTick);
  const yTop = y(scaleMax);

  const createdCoords = series.map((point, index) => ({ x: x(index), y: y(point.count) }));
  const resolvedCoords = series.map((point, index) => ({ x: x(index), y: y(point.resolveCount) }));
  const createdLine = buildMonotonePath(createdCoords, yTop, yZero);
  const resolvedLine = buildMonotonePath(resolvedCoords, yTop, yZero);
  const createdArea = `${createdLine} L${width.toFixed(1)},${yZero.toFixed(1)} L0,${yZero.toFixed(1)} Z`;
  const resolvedArea = `${resolvedLine} L${width.toFixed(1)},${yZero.toFixed(1)} L0,${yZero.toFixed(1)} Z`;

  const hourly = (series[0]?.key?.split('-').length ?? 0) === 4;
  const totalCreated = series.reduce((sum, point) => sum + point.count, 0);
  const totalResolved = series.reduce((sum, point) => sum + point.resolveCount, 0);
  const displayIndex = hoveredIndex !== null ? hoveredIndex : series.length - 1;
  const activePoint = hoveredIndex !== null ? (series.at(hoveredIndex) ?? null) : null;
  const focusPoint = series.at(displayIndex) ?? series[series.length - 1];
  const focusXPct = (displayIndex / (series.length - 1)) * 100;
  const createdYPct = (y(focusPoint.count) / height) * 100;
  const resolvedYPct = (y(focusPoint.resolveCount) / height) * 100;
  const activeTooltipAnchor = focusXPct <= 22 ? 'start' : focusXPct >= 78 ? 'end' : 'center';
  const activeTooltipStyle =
    activeTooltipAnchor === 'start'
      ? { left: '0px' }
      : activeTooltipAnchor === 'end'
        ? { right: '0px' }
        : { left: `${focusXPct}%` };
  const midIndex = Math.floor((series.length - 1) / 2);

  const handlePointer = (clientX: number, rect: DOMRect) => {
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * (series.length - 1));
    setHoveredIndex(idx);
  };

  return (
    <figure className="relative">
      <div className="relative flex items-stretch gap-2">
        <div
          aria-hidden
          className="relative w-6 shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground/85 select-none"
        >
          <span
            className="absolute right-0 -translate-y-1/2 leading-none"
            style={{ top: `${(yTop / height) * 100}%` }}
          >
            {scaleMax}
          </span>
          <span
            className="absolute right-0 -translate-y-1/2 leading-none"
            style={{ top: `${(yMid / height) * 100}%` }}
          >
            {midTick}
          </span>
          <span
            className="absolute right-0 -translate-y-1/2 leading-none"
            style={{ top: `${(yZero / height) * 100}%` }}
          >
            0
          </span>
        </div>
        <div
          tabIndex={0}
          role="application"
          aria-roledescription="interactive chart"
          aria-label={`Incident flow chart: ${totalCreated} created, ${totalResolved} resolved. Use Left and Right arrow keys to inspect buckets.`}
          className="relative min-w-0 flex-1 rounded-md cursor-crosshair outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          onMouseMove={e => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
          onClick={e => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
          onMouseLeave={() => setHoveredIndex(null)}
          onBlur={() => setHoveredIndex(null)}
          onKeyDown={e => {
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              setHoveredIndex(prev => (prev === null ? 0 : Math.min(series.length - 1, prev + 1)));
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setHoveredIndex(prev => (prev === null ? series.length - 1 : Math.max(0, prev - 1)));
            } else if (e.key === 'Home') {
              e.preventDefault();
              setHoveredIndex(0);
            } else if (e.key === 'End') {
              e.preventDefault();
              setHoveredIndex(series.length - 1);
            } else if (e.key === 'Escape') {
              setHoveredIndex(null);
            }
          }}
        >
          {activePoint && hoveredIndex !== null && (
            <div
              role="status"
              data-testid="flow-chart-tooltip"
              style={activeTooltipStyle}
              className={cn(
                'pointer-events-none absolute top-1 z-20 max-w-full rounded-lg border border-border bg-popover/95 px-2.5 py-1.5 text-2xs shadow-lg backdrop-blur-xs',
                activeTooltipAnchor === 'center' && '-translate-x-1/2'
              )}
            >
              <div className="flex items-center justify-between gap-3 font-semibold text-foreground">
                <span>{formatTrendBucket(activePoint.key, activePoint.label)}</span>
                {activePoint.resolveCount !== activePoint.count && (
                  <span
                    className={cn(
                      'font-mono text-[10px]',
                      activePoint.resolveCount > activePoint.count ? RESOLVED_TEXT : CREATED_TEXT
                    )}
                  >
                    {activePoint.resolveCount > activePoint.count
                      ? `+${activePoint.resolveCount - activePoint.count} net cleared`
                      : `${activePoint.count - activePoint.resolveCount} net open`}
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-3 tabular-nums text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-status-critical" aria-hidden />
                  <span className="font-medium text-foreground">{activePoint.count}</span> created
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-status-ok" aria-hidden />
                  <span className="font-medium text-foreground">
                    {activePoint.resolveCount}
                  </span>{' '}
                  resolved
                </span>
              </div>
            </div>
          )}

          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="h-40 w-full block"
            role="img"
            aria-label={`${totalCreated} incidents created and ${totalResolved} resolved in this period`}
          >
            <defs>
              {/* Series colours are the status tokens, applied through currentColor. */}
              <linearGradient
                id="flow-created"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
                className={CREATED_TEXT}
              >
                <stop offset="0%" stopColor="currentColor" stopOpacity="0.2" />
                <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
              <linearGradient
                id="flow-resolved"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
                className={RESOLVED_TEXT}
              >
                <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
                <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Calibrated gridlines matching Y-axis labels */}
            <line
              x1="0"
              y1={yTop}
              x2={width}
              y2={yTop}
              stroke="currentColor"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
              className="text-border/80"
            />
            <line
              x1="0"
              y1={yMid}
              x2={width}
              y2={yMid}
              stroke="currentColor"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
              className="text-border/80"
            />
            <line
              x1="0"
              y1={yZero}
              x2={width}
              y2={yZero}
              stroke="currentColor"
              vectorEffect="non-scaling-stroke"
              className="text-border"
            />

            <path d={createdArea} fill="url(#flow-created)" />
            <path d={resolvedArea} fill="url(#flow-resolved)" />
            <path
              d={createdLine}
              fill="none"
              stroke="currentColor"
              className={CREATED_TEXT}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={resolvedLine}
              fill="none"
              stroke="currentColor"
              className={RESOLVED_TEXT}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />

            {hoveredIndex !== null && (
              <line
                x1={x(hoveredIndex)}
                y1={yTop}
                x2={x(hoveredIndex)}
                y2={yZero}
                stroke="currentColor"
                strokeWidth="1"
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
                className="text-foreground/45"
              />
            )}
          </svg>

          {/* True 1:1 circular indicator dots rendered outside non-uniform SVG scaling */}
          <span
            aria-hidden
            style={{ left: `${focusXPct}%`, top: `${createdYPct}%` }}
            className={cn(
              'pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-status-critical ring-2 ring-card transition-[left,top] duration-75',
              hoveredIndex !== null ? 'h-2.5 w-2.5 shadow-xs' : 'h-2 w-2'
            )}
          />
          <span
            aria-hidden
            style={{ left: `${focusXPct}%`, top: `${resolvedYPct}%` }}
            className={cn(
              'pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-status-ok ring-2 ring-card transition-[left,top] duration-75',
              hoveredIndex !== null ? 'h-2.5 w-2.5 shadow-xs' : 'h-2 w-2'
            )}
          />
        </div>
      </div>
      <figcaption className="mt-1.5 flex items-center justify-between gap-2 pl-8 text-2xs tabular-nums text-muted-foreground">
        <span>{formatTrendBucket(series[0]?.key, series[0]?.label)}</span>
        {series.length >= 6 && (
          <span className="hidden sm:inline text-muted-foreground/75">
            {formatTrendBucket(series.at(midIndex)?.key, series.at(midIndex)?.label)}
          </span>
        )}
        <span className="rounded-sm bg-muted/60 px-1.5 py-0.5 font-medium text-muted-foreground tabular-nums">
          Peak {rawMax} / {hourly ? 'hr' : 'day'}
        </span>
        <span>{formatTrendBucket(series.at(-1)?.key, series.at(-1)?.label)}</span>
      </figcaption>
    </figure>
  );
}

const ACTIVITY_FILTERS = [
  { key: 'all', label: 'All', types: null },
  { key: 'ack', label: 'Acks', types: ['ACKNOWLEDGED'] },
  { key: 'esc', label: 'Escalations', types: ['ESCALATED'] },
  { key: 'sla', label: 'SLA', types: ['SLA_WARNING', 'SLA_BREACHED'] },
  { key: 'resolved', label: 'Resolved', types: ['AUTO_RESOLVED', 'MANUAL_RESOLVED'] },
] as const;

/** Status-bearing events take their status tone; everything else stays neutral. */
function activityIcon(type: string | null): { icon: LucideIcon; tone: string } {
  switch (type) {
    case 'ACKNOWLEDGED':
      return { icon: CheckCheck, tone: toneClasses('elevated').soft };
    case 'ESCALATED':
      return { icon: ArrowUpRight, tone: toneClasses(null).soft };
    case 'SLA_WARNING':
    case 'SLA_BREACHED':
      return { icon: Clock3, tone: toneClasses('critical').soft };
    case 'AUTO_RESOLVED':
    case 'MANUAL_RESOLVED':
      return { icon: CheckCircle2, tone: toneClasses('ok').soft };
    case 'ASSIGNMENT':
      return { icon: UserPlus, tone: toneClasses(null).soft };
    case 'COMMENT':
      return { icon: MessageSquare, tone: toneClasses(null).soft };
    default:
      return { icon: AlertTriangle, tone: toneClasses(null).soft };
  }
}

function nextRadioIndex(index: number, key: string, length: number): number | null {
  if (length <= 0) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % length;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + length) % length;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  return null;
}

function ActivityTimeline() {
  const { snapshot, now } = useLiveDashboard();
  const [filter, setFilter] = useState<(typeof ACTIVITY_FILTERS)[number]['key']>('all');
  const radioRefs = useRef(new Map<(typeof ACTIVITY_FILTERS)[number]['key'], HTMLButtonElement>());
  const items: LiveActivityItem[] = snapshot?.rail.activity ?? [];
  const active = ACTIVITY_FILTERS.find(option => option.key === filter);
  const visible = items
    .filter(
      item =>
        !active?.types ||
        (item.type !== null && (active.types as readonly string[]).includes(item.type))
    )
    .slice(0, 10);
  const handleFilterKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const nextIndex = nextRadioIndex(index, event.key, ACTIVITY_FILTERS.length);
    if (nextIndex === null) return;
    event.preventDefault();
    const targetOption = ACTIVITY_FILTERS.at(nextIndex);
    if (!targetOption) return;
    setFilter(targetOption.key);
    radioRefs.current.get(targetOption.key)?.focus();
  };
  return (
    <div
      className={cn(card, 'flex min-h-[220px] flex-col p-4 lg:h-[395px]')}
      data-testid="rail-activity"
    >
      <div className={cardHeader}>
        <h3 className="dash-heading-sm">Recent activity</h3>
        <div role="radiogroup" aria-label="Activity type" className="flex flex-wrap gap-1">
          {ACTIVITY_FILTERS.map((option, index) => (
            <button
              key={option.key}
              ref={el => {
                if (el) radioRefs.current.set(option.key, el);
                else radioRefs.current.delete(option.key);
              }}
              type="button"
              role="radio"
              aria-checked={filter === option.key}
              tabIndex={filter === option.key ? 0 : -1}
              onClick={() => setFilter(option.key)}
              onKeyDown={event => handleFilterKeyDown(index, event)}
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-xs font-medium outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring',
                filter === option.key
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {isLiveSectionUnavailable(snapshot, 'activity') ? (
        <div
          className="flex h-full min-h-[140px] flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border bg-muted/30 p-4 text-center"
          role="status"
          aria-label="Activity unavailable"
        >
          <div className="text-sm font-medium text-foreground">Activity unavailable</div>
          <p className="text-xs text-muted-foreground">
            Recent activity could not be read. It will return on the next refresh.
          </p>
        </div>
      ) : visible.length === 0 ? (
        <div
          className="flex h-full min-h-[140px] flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border bg-muted/30 p-4 text-center"
          role="status"
          aria-label="No matching activity"
        >
          <div className="text-sm font-medium text-foreground">No matching activity</div>
          <p className="text-xs text-muted-foreground">
            {filter === 'all'
              ? 'Acks, escalations, SLA events and resolutions will show up here.'
              : 'Nothing of this type happened recently.'}
          </p>
          {filter === 'all' ? (
            <Link
              href="/incidents"
              className="mt-2 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground outline-hidden transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              View incidents
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="mt-2 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground outline-hidden transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              Show all activity
            </button>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto overscroll-contain pr-1">
          <ol className="flex flex-col gap-2" role="list" aria-label="Recent activity log">
            {visible.map(item => {
              const { icon: Icon, tone } = activityIcon(item.type);
              const formattedMessage = formatActivityMessage(item.message);
              return (
                <li key={item.id} role="listitem">
                  <Link
                    href={`/incidents/${item.incidentId}`}
                    className="group flex items-center gap-2.5 rounded-md border border-border bg-card px-2.5 py-1.5 outline-hidden transition-colors duration-150 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      className={cn(
                        'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border',
                        tone
                      )}
                      aria-hidden
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p
                          className="truncate text-xs font-medium text-foreground"
                          title={formattedMessage}
                        >
                          {formattedMessage}
                        </p>
                        <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                          {formatIncidentAge(item.createdAt, now)} ago
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {item.incidentTitle}
                      </p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}

/** Loading shape of the trends section: flow chart + four KPIs, then the two list cards. */
function InsightsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-live="polite" data-testid="insights-loading">
      <span className="sr-only">Loading trends…</span>
      <div aria-hidden="true" className="space-y-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className={cn(card, 'space-y-3 p-4 lg:col-span-2')}>
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-48" />
            <Skeleton className="h-36 w-full" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            {[0, 1, 2, 3].map(key => (
              <div key={key} className={cn(card, 'space-y-2 p-4')}>
                <Skeleton className="h-3 w-12" />
                <Skeleton className="h-7 w-16" />
                <Skeleton className="h-3 w-24" />
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[0, 1].map(key => (
            <div key={key} className={cn(card, 'space-y-2 p-4')}>
              <Skeleton className="mb-3 h-4 w-28" />
              {[0, 1, 2, 3, 4].map(row => (
                <Skeleton key={row} className="h-10 w-full" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function InsightsContent() {
  const { data, state } = useDashboardAnalytics();
  const { query } = useHistoryQuery();
  if (!data) {
    return state === 'loading' ? (
      <InsightsSkeleton />
    ) : (
      <ErrorState
        variant="inline"
        title="Trends are temporarily unavailable"
        message="They retry on their own. The live feed above is unaffected."
        backHref={`/reports?range=${query.range}d`}
        backLabel="Open full analytics"
        className={card}
      />
    );
  }
  const priorAvailable = data.previousPeriod?.available ? data.previousPeriod : null;
  const comparable =
    priorAvailable !== null &&
    isComparablePriorPeriod(data.totalIncidents, priorAvailable.totalIncidents);
  const previous = comparable ? priorAvailable : null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className={cn(card, 'p-4 lg:col-span-2')} data-testid="insight-flow">
          <div className={cardHeader}>
            <div>
              <h3 className="dash-heading-sm">Incident flow</h3>
              <p className="text-xs tabular-nums text-muted-foreground">
                {data.totalIncidents} created in the last {query.range} days
                {previous
                  ? ` · ${previous.totalIncidents} in the prior period`
                  : priorAvailable
                    ? ' · prior period has too little data to compare'
                    : ''}
              </p>
            </div>
            <span className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-status-critical" aria-hidden />
                Created
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-status-ok" aria-hidden />
                Resolved
              </span>
            </span>
          </div>
          <FlowChart series={data.trendSeries ?? []} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Kpi
            testId="insight-mtta"
            label="MTTA"
            value={formatMinutes(data.mtta)}
            icon={<Timer className="h-3.5 w-3.5" />}
            footer={
              <TimeDelta
                current={data.mtta}
                previous={previous?.mtta ?? null}
                range={query.range}
              />
            }
          />
          <Kpi
            testId="insight-mttr"
            label="MTTR"
            value={formatMinutes(data.mttr)}
            icon={<RotateCcw className="h-3.5 w-3.5" />}
            footer={
              <TimeDelta
                current={data.mttr}
                previous={previous?.mttr ?? null}
                range={query.range}
              />
            }
          />
          <Kpi
            testId="insight-ack-sla"
            label="Ack SLA"
            value={
              data.ackCompliance === null || !Number.isFinite(data.ackCompliance)
                ? '—'
                : `${Math.round(data.ackCompliance)}%`
            }
            icon={<CheckCheck className="h-3.5 w-3.5" />}
            footer={<ComplianceBar value={data.ackCompliance} />}
          />
          <Kpi
            testId="insight-resolve-sla"
            label="Resolve SLA"
            value={
              data.resolveCompliance === null || !Number.isFinite(data.resolveCompliance)
                ? '—'
                : `${Math.round(data.resolveCompliance)}%`
            }
            icon={<Target className="h-3.5 w-3.5" />}
            footer={<ComplianceBar value={data.resolveCompliance} />}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <ActivityTimeline />
        <div
          className={cn(card, 'flex min-h-[220px] flex-col p-4 lg:h-[395px]')}
          data-testid="insight-team-load"
        >
          <div className={cardHeader}>
            <h3 className="dash-heading-sm">Team load</h3>
            {data.assigneeLoad && data.assigneeLoad.length > 0 && (
              <span className="text-xs tabular-nums text-muted-foreground">
                {data.assigneeLoad.filter(a => a.count > 0).length} active responder
                {data.assigneeLoad.filter(a => a.count > 0).length === 1 ? '' : 's'}
              </span>
            )}
          </div>
          <div className="flex-1 overflow-y-auto overscroll-contain pr-1">
            <CompactTeamLoad assigneeLoad={data.assigneeLoad} />
          </div>
        </div>
      </div>
      <DashboardAnalyticsHeatmap />
    </div>
  );
}

export default function DashboardHistorySection() {
  const { query, setQuery } = useHistoryQuery();
  const { ref, visible } = useNearViewport<HTMLDivElement>();
  const periodRefs = useRef(new Map<(typeof HISTORY_RANGES)[number], HTMLButtonElement>());
  useActivateDashboardAnalytics(visible);

  const handlePeriodKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const nextIndex = nextRadioIndex(index, event.key, HISTORY_RANGES.length);
    if (nextIndex === null) return;
    event.preventDefault();
    const targetRange = HISTORY_RANGES.at(nextIndex);
    if (!targetRange) return;
    setQuery({ range: targetRange });
    periodRefs.current.get(targetRange)?.focus();
  };
  return (
    <section
      aria-labelledby="dashboard-history-heading"
      data-testid="dashboard-history"
      className="space-y-3 pt-2"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            id="dashboard-history-heading"
            className="dash-heading flex items-center gap-2 text-foreground"
          >
            <TrendingUp className="h-4 w-4 text-muted-foreground" aria-hidden />
            Trends &amp; insights
          </h2>
          <p className="text-xs text-muted-foreground">
            The reporting period applies to this section only; everything above is live.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div
            role="radiogroup"
            aria-label="Reporting period"
            data-testid="command-period"
            className="inline-flex items-center rounded-md border border-border bg-muted/60 p-0.5 text-xs font-medium sm:h-8"
          >
            {HISTORY_RANGES.map((range, index) => (
              <button
                key={range}
                ref={el => {
                  if (el) periodRefs.current.set(range, el);
                  else periodRefs.current.delete(range);
                }}
                type="button"
                role="radio"
                aria-checked={query.range === range}
                tabIndex={query.range === range ? 0 : -1}
                data-testid={`period-${range}`}
                onClick={() => setQuery({ range })}
                onKeyDown={event => handlePeriodKeyDown(index, event)}
                className={cn(
                  'min-h-11 sm:min-h-0 sm:h-full rounded-sm px-3 tabular-nums outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring',
                  query.range === range
                    ? 'bg-card text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {range}d
              </button>
            ))}
          </div>
          <Link
            href={`/reports?range=${query.range}d`}
            className="inline-flex min-h-11 sm:min-h-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground outline-hidden transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            Full analytics
            <ArrowRight className="h-3 w-3 shrink-0" aria-hidden />
          </Link>
        </div>
      </div>
      <div ref={ref} className="min-h-88">
        {visible ? <InsightsContent /> : <InsightsSkeleton />}
      </div>
    </section>
  );
}
