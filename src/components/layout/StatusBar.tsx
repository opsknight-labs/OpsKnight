'use client';

import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  CalendarX,
  DatabaseZap,
  Inbox,
  PlayCircle,
  Radio,
  Siren,
  TimerOff,
  TriangleAlert,
  UserX,
  Wrench,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import { useOptionalRealtime } from '@/hooks/useRealtime';
import { useTimezone } from '@/contexts/TimezoneContext';
import { cn } from '@/lib/utils';
import TruncatedText from '@/components/patterns/TruncatedText';
import {
  EMPTY_HEALTH,
  MY_INCIDENTS_HREF,
  STATUS_BAR_EVENT,
  buildSignals,
  connectionLabel,
  connectionState,
  deriveOnCall,
  myWorkLabel,
  nextOnCallChange,
  onCallLabel,
  onCallTitle,
  splitSignals,
  type ConnectionState,
  type MyIncidentCounts,
  type Signal,
  type SignalIcon,
  type SignalTone,
  type StatusBarShift,
  type StatusBarSnapshot,
  type WorkspaceHealth,
} from '@/lib/status-bar';

export type StatusBarProps = {
  shifts: StatusBarShift[];
  counts: MyIncidentCounts;
  health: WorkspaceHealth;
  /** Server render time, so the first client render matches the server HTML. */
  renderedAt: number;
};

const COUNTS_DEBOUNCE_MS = 2_500;
const FALLBACK_POLL_MS = 60_000;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

const item =
  'inline-flex h-5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm px-1.5 transition-colors';
const interactive =
  'hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';
const icon = 'size-3.5 shrink-0';

const subscribeOnline = (notify: () => void) => {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
};

/** The single realtime stream's state; never opens a connection of its own. */
function useConnectionState(): ConnectionState {
  const realtime = useOptionalRealtime();
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true
  );
  return connectionState({
    available: realtime !== null,
    isConnected: realtime?.isConnected ?? false,
    isRevoked: realtime?.isRevoked ?? false,
    online,
    everConnected: (realtime?.connectionEpoch ?? 0) > 0,
  });
}

const OnCallItem = memo(function OnCallItem({
  shifts,
  renderedAt,
}: {
  shifts: StatusBarShift[];
  renderedAt: number;
}) {
  const { userTimeZone } = useTimezone();
  const [now, setNow] = useState(renderedAt);
  const changeAt = nextOnCallChange(shifts, now);

  // Re-derive exactly when a shift starts or ends, never by polling.
  useEffect(() => {
    if (changeAt === null) return;
    const delay = Math.min(Math.max(changeAt - Date.now(), 0) + 250, MAX_TIMEOUT_MS);
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [changeAt]);

  const state = deriveOnCall(shifts, now);
  if (!state) return null;
  const label = onCallLabel(state, now, userTimeZone);
  return (
    <Link
      href={`/schedules/${state.scheduleId}`}
      prefetch={false}
      className={cn(item, interactive, 'min-w-0')}
    >
      <CalendarClock className={icon} aria-hidden="true" />
      {state.kind === 'on' && (
        <span className="size-1.5 shrink-0 rounded-full bg-status-shift" aria-hidden="true" />
      )}
      <TruncatedText text={onCallTitle(state, label)} side="top" className="max-w-64 tabular-nums">
        {label}
      </TruncatedText>
    </Link>
  );
});

/** Counts for the bar; refreshed on realtime change signals (debounced) and polled only while the stream is down. */
function useStatusBarStats(initialCounts: MyIncidentCounts, initialHealth: WorkspaceHealth) {
  const [counts, setCounts] = useState(initialCounts);
  const [health, setHealth] = useState(initialHealth);
  // Set when the last refresh failed, so old numbers never pass for current ones.
  const [stale, setStale] = useState(false);
  const latestCounts = useRef(initialCounts);
  const latestHealth = useRef(initialHealth);
  const fetchSeqRef = useRef(0);
  const realtime = useOptionalRealtime();
  const live = useConnectionState() === 'live';
  const generation = realtime?.changeGeneration ?? null;
  const seenGeneration = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      // Small cached endpoint (private, max-age=10, swr=30); the shell never calls sidebar-stats.
      const res = await fetch('/api/status-bar');
      if (seq !== fetchSeqRef.current) return;
      if (!res.ok) {
        setStale(true);
        return;
      }
      const body = await res.json();
      if (seq !== fetchSeqRef.current) return;
      const data = body?.data ?? body;
      const my = data?.my;
      const nextCounts =
        typeof my?.assigned === 'number' && typeof my?.unacked === 'number'
          ? { assigned: my.assigned, unacked: my.unacked }
          : null;
      const h = data?.health;
      const nextHealth = typeof h?.awaitingAck === 'number' ? { ...EMPTY_HEALTH, ...h } : null;
      if (nextCounts) {
        latestCounts.current = nextCounts;
        setCounts(nextCounts);
      }
      if (nextHealth) {
        latestHealth.current = nextHealth;
        setHealth(nextHealth);
      }
      setStale(!nextCounts && !nextHealth);
      if (nextCounts || nextHealth) {
        window.dispatchEvent(
          new CustomEvent<StatusBarSnapshot>(STATUS_BAR_EVENT, {
            detail: { counts: latestCounts.current, health: latestHealth.current },
          })
        );
      }
    } catch {
      if (seq === fetchSeqRef.current) {
        // Keep the last known values, marked stale; the fallback poll retries.
        setStale(true);
      }
    }
  }, []);

  // Each (re)connect replays the current generation; only a new one means incidents changed.
  useEffect(() => {
    if (generation === null) return;
    const previous = seenGeneration.current;
    seenGeneration.current = generation;
    if (previous === null || previous === generation) return;
    const timer = setTimeout(() => void refresh(), COUNTS_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [generation, refresh]);

  // Fallback only while the stream is down or the last refresh failed; skipped while hidden.
  useEffect(() => {
    if (live && !stale) return;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, FALLBACK_POLL_MS);
    return () => clearInterval(timer);
  }, [live, stale, refresh]);

  return { counts, health, stale };
}

function MyWorkItem({ counts }: { counts: MyIncidentCounts }) {
  const label = myWorkLabel(counts);
  if (!label) return null;
  return (
    <Link
      href={MY_INCIDENTS_HREF}
      prefetch={false}
      className={cn(item, interactive)}
      title="Open incidents assigned to me"
      aria-label={`My incidents: ${label}`}
    >
      <Inbox className={icon} aria-hidden="true" />
      <span className="tabular-nums">
        {counts.assigned} mine ·{' '}
        <span className={cn(counts.unacked > 0 && 'font-medium text-status-elevated')}>
          {counts.unacked} unacked
        </span>
      </span>
    </Link>
  );
}

function dotClass(state: ConnectionState) {
  if (state === 'live') return 'bg-status-ok';
  if (state === 'offline') return 'bg-status-critical';
  // Only a dropped connection pulses, and only when motion is welcome.
  return state === 'reconnecting'
    ? 'bg-status-elevated motion-safe:animate-pulse'
    : 'bg-status-elevated';
}

function ConnectionItem({ stale }: { stale: boolean }) {
  const state = useConnectionState();
  const reconnect = useOptionalRealtime()?.reconnect;
  const [previous, setPrevious] = useState(state);
  const [previousStale, setPreviousStale] = useState(stale);
  const [announcement, setAnnouncement] = useState('');
  // Announce changes, but not the routine first connect on page load.
  if (state !== previous) {
    setPrevious(state);
    if (!(previous === 'connecting' && state === 'live'))
      setAnnouncement(`Realtime updates: ${connectionLabel(state)}`);
  }
  if (stale !== previousStale) {
    setPreviousStale(stale);
    if (stale) {
      setAnnouncement('Status bar counts may be stale. Retrying every minute.');
    }
  }
  const label = connectionLabel(state);
  const dot = (
    <span className={cn('size-1.5 shrink-0 rounded-full', dotClass(state))} aria-hidden="true" />
  );
  return (
    <>
      {stale && (
        <span
          className={cn(item, 'text-status-elevated')}
          title="The last refresh failed, so these counts may be out of date. Retrying every minute."
        >
          Stale counts
        </span>
      )}
      {/* While backing off, let the user skip the wait instead of watching it pulse. */}
      {state === 'reconnecting' && reconnect ? (
        <button
          type="button"
          onClick={reconnect}
          className={cn(item, interactive)}
          aria-label={`${label} Retry now`}
          title="Realtime updates dropped. Reconnect now"
        >
          {dot}
          <span>{label}</span>
          <span className="text-foreground underline-offset-2 hover:underline">Retry</span>
        </button>
      ) : (
        <span className={item} title={`Realtime updates: ${label}`}>
          {dot}
          <span>{label}</span>
        </span>
      )}
      <span className="sr-only" aria-live="polite" role="status">
        {announcement}
      </span>
    </>
  );
}

const SIGNAL_ICONS: Record<SignalIcon, typeof Wrench> = {
  ack: TriangleAlert,
  unassigned: UserX,
  sla: TimerOff,
  coverage: CalendarX,
  maintenance: Wrench,
  warRoom: Siren,
  statusPage: Radio,
  runbook: PlayCircle,
  ingestion: DatabaseZap,
};

const TONE_CLASS: Record<SignalTone, string> = {
  critical: 'font-medium text-status-critical',
  elevated: 'font-medium text-status-elevated',
  neutral: '',
  info: 'text-status-info',
};

/** At most this many signals stay inline; the rest collapse into a "+N" popover so none is cut off. */
const MAX_INLINE_SIGNALS = 3;

function SignalItem({
  signal,
  className,
  onNavigate,
}: {
  signal: Signal;
  className?: string;
  onNavigate?: () => void;
}) {
  const Icon = SIGNAL_ICONS[signal.icon];
  const body = (
    <>
      <Icon className={icon} aria-hidden="true" />
      <TruncatedText
        text={`${signal.label} — ${signal.detail}`}
        side="top"
        className="max-w-36 xl:max-w-56 tabular-nums"
      >
        {signal.label}
      </TruncatedText>
    </>
  );
  const common = cn(item, TONE_CLASS[signal.tone], className);
  const name = `${signal.label}: ${signal.detail}`;
  return signal.href ? (
    <Link
      href={signal.href}
      prefetch={false}
      onClick={onNavigate}
      className={cn(common, interactive)}
      aria-label={name}
    >
      {body}
    </Link>
  ) : (
    <span className={common}>
      {body}
      <span className="sr-only">: {signal.detail}</span>
    </span>
  );
}

function Signals({ health }: { health: WorkspaceHealth }) {
  const { userTimeZone } = useTimezone();
  const [overflowOpen, setOverflowOpen] = useState(false);
  const { inline, overflow } = splitSignals(buildSignals(health, userTimeZone), MAX_INLINE_SIGNALS);
  const thirdSignal = inline[2];
  const hasPopover = overflow.length > 0 || Boolean(thirdSignal);
  const titleSignals = thirdSignal ? [thirdSignal, ...overflow] : overflow;
  return (
    <>
      {inline.map((signal, index) => (
        <SignalItem
          key={signal.key}
          signal={signal}
          className={index === 2 ? 'hidden xl:inline-flex' : undefined}
        />
      ))}
      {hasPopover && (
        <Popover open={overflowOpen} onOpenChange={setOverflowOpen}>
          <PopoverTrigger
            className={cn(item, interactive, 'font-medium', overflow.length === 0 && 'xl:hidden')}
            aria-label={
              overflow.length > 0
                ? `${overflow.length} more active signals`
                : '1 more active signal'
            }
            title={titleSignals.map(signal => signal.label).join(' · ')}
          >
            {overflow.length > 0 ? (
              <>
                <span className="hidden tabular-nums xl:inline">+{overflow.length}</span>
                <span className="tabular-nums xl:hidden">
                  +{overflow.length + (thirdSignal ? 1 : 0)}
                </span>
              </>
            ) : (
              <span className="tabular-nums">+1</span>
            )}
          </PopoverTrigger>
          <PopoverContent side="top" align="end" className="w-auto min-w-56 p-1 text-xs">
            <ul className="flex flex-col">
              {thirdSignal && (
                <li key={thirdSignal.key} className="xl:hidden">
                  <SignalItem
                    signal={thirdSignal}
                    className="h-7 w-full"
                    onNavigate={() => setOverflowOpen(false)}
                  />
                </li>
              )}
              {overflow.map(signal => (
                <li key={signal.key}>
                  <SignalItem
                    signal={signal}
                    className="h-7 w-full"
                    onNavigate={() => setOverflowOpen(false)}
                  />
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}

/** Desktop console status bar (lg+), beside the sidebar: on-call, my work; live connection and active signals.
 *  The site link and app version live only in the sidebar footer. */
export default function StatusBar({ shifts, counts, health, renderedAt }: StatusBarProps) {
  const stats = useStatusBarStats(counts, health);
  return (
    <footer
      id="status-bar"
      aria-label="Status bar"
      className="status-bar ok-inverse-surface fixed bottom-0 right-0 z-40 hidden h-7 min-w-0 select-none items-center gap-1 overflow-hidden border-t border-border bg-background px-2 text-xs text-muted-foreground lg:flex lg:[html[data-squire-bar=on]_&]:pr-[5.25rem]"
    >
      <OnCallItem shifts={shifts} renderedAt={renderedAt} />
      <MyWorkItem counts={stats.counts} />
      <span className="flex-1" />
      <ConnectionItem stale={stats.stale} />
      <Signals health={stats.health} />
    </footer>
  );
}
