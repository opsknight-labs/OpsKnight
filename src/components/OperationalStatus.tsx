'use client';

import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import {
  AlertTriangle,
  ShieldCheck,
  ArrowRight,
  AlertCircle,
  Info,
  MinusCircle,
  ChevronDown,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useOptionalRealtime } from '@/hooks/useRealtime';

type Props = {
  // Optional props for fallback or override
  tone?: 'neutral' | 'ok' | 'danger' | 'warning';
  label?: string;
  detail?: string;
  criticalCount?: number;
  mediumCount?: number;
  lowCount?: number;
  /** The server could not read incident counts (a transient fault), so `neutral` is not a verdict. */
  countsUnavailable?: boolean;
  /** The viewer sees only their own scope, so an all-clear speaks for that scope, not the system. */
  scoped?: boolean;
};

export default function OperationalStatus({
  tone: initialTone,
  label: initialLabel,
  detail: initialDetail,
  criticalCount: criticalCountOverride,
  mediumCount: mediumCountProp,
  lowCount: lowCountProp,
  countsUnavailable = false,
  scoped = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const clearLabel = scoped ? 'Your scope is clear' : 'Green Corridor';
  const clearDetail = scoped ? 'No active incidents in your operational scope' : 'Systems Normal';
  const pathname = usePathname();
  const calmHeader = pathname === '/settings' || pathname?.startsWith('/settings/') === true;
  const realtime = useOptionalRealtime();
  const realtimeMetrics = realtime?.metrics ?? null;

  // Neutral also means "no operational scope", which live counts must not paper over; a transient
  // read failure is different, so live metrics take over from it.
  const hasLiveStats = realtimeMetrics !== null && (initialTone !== 'neutral' || countsUnavailable);

  // Use live realtime metrics once available; otherwise use server-rendered initial props
  const critical = realtimeMetrics
    ? realtimeMetrics.highUrgency
    : typeof criticalCountOverride === 'number'
      ? criticalCountOverride
      : 0;
  const medium = realtimeMetrics ? (realtimeMetrics.mediumUrgency ?? 0) : (mediumCountProp ?? 0);
  const low = realtimeMetrics ? (realtimeMetrics.lowUrgency ?? 0) : (lowCountProp ?? 0);
  const active = realtimeMetrics
    ? (realtimeMetrics.active ?? critical + medium + low)
    : critical + medium + low;

  // Determine state from data
  const nonCriticalCount = Math.max(0, active - critical);

  // Logic:
  // - Danger: Critical count > 0
  // - Warning: Low urgency count > 0
  // - OK: Active count == 0

  const isDanger = critical > 0;
  // Warning if explicitly passed mediumCount > 0 OR if falling back to old logic
  const isWarning = !isDanger && (medium > 0 || nonCriticalCount > 0);
  const _isOk = !isDanger && !isWarning;

  const warningSignsCount = medium > 0 ? medium : Math.max(low, nonCriticalCount);
  const warningDetail =
    medium > 0
      ? `${warningSignsCount} warning signs detected`
      : `${warningSignsCount} low-urgency ${warningSignsCount === 1 ? 'incident' : 'incidents'} active`;

  // Derived Label/Detail: prioritize live stats if fetched, otherwise initial props
  const label = hasLiveStats
    ? isDanger
      ? 'Critical Alert'
      : isWarning
        ? 'Yellow Alert'
        : clearLabel
    : initialLabel || (isDanger ? 'Critical Alert' : isWarning ? 'Yellow Alert' : clearLabel);

  const detail = hasLiveStats
    ? isDanger
      ? `${critical} critical incidents active`
      : isWarning
        ? warningDetail
        : clearDetail
    : initialDetail ||
      (isDanger
        ? `${critical} critical incidents active`
        : isWarning
          ? warningDetail
          : clearDetail);

  interface ThemeConfig {
    bg: string;
    border: string;
    text: string;
    dot: string;
    dotBg: string;
    icon: React.ReactNode;
    title: string;
    desc: string;
  }

  // Dynamic Theme Configuration
  const theme: Record<'neutral' | 'danger' | 'warning' | 'ok', ThemeConfig> = {
    neutral: {
      bg: 'bg-slate-500/10 hover:bg-slate-500/15',
      border: 'border-slate-500/30',
      text: 'text-ink-600 dark:text-ink-400',
      dot: 'bg-slate-500',
      dotBg: 'bg-slate-500',
      icon: <MinusCircle className="h-4 w-4 text-ink-600 dark:text-ink-400" />,
      title: 'No operational scope',
      desc: 'Operational health is unavailable until resources are in your scope.',
    },
    danger: {
      bg: 'bg-rose-500/10 dark:bg-rose-950/40 hover:bg-rose-500/15 dark:hover:bg-rose-950/60',
      border: 'border-rose-500/30 dark:border-rose-500/40',
      text: 'text-rose-700 dark:text-rose-400',
      dot: 'bg-rose-500',
      dotBg: 'bg-rose-500',
      icon: <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />,
      title: 'Critical Alert',
      desc: 'Critical incidents detected. Immediate resolution required.',
    },
    warning: {
      bg: 'bg-amber-500/10 dark:bg-amber-950/40 hover:bg-amber-500/15 dark:hover:bg-amber-950/60',
      border: 'border-amber-500/30 dark:border-amber-500/40',
      text: 'text-amber-700 dark:text-amber-400',
      dot: 'bg-amber-500',
      dotBg: 'bg-amber-500',
      icon: <AlertCircle className="h-4 w-4 text-amber-700 dark:text-amber-400" />,
      title: 'Yellow Alert',
      desc: 'Non-critical issues reported. Monitoring medium and low urgency alerts.',
    },
    ok: {
      bg: 'bg-emerald-500/10 dark:bg-emerald-950/40 hover:bg-emerald-500/15 dark:hover:bg-emerald-950/60',
      border: 'border-emerald-500/30 dark:border-emerald-500/40',
      text: 'text-emerald-700 dark:text-emerald-400',
      dot: 'bg-emerald-500',
      dotBg: 'bg-emerald-500',
      icon: <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />,
      title: clearLabel,
      desc: scoped ? clearDetail : 'All systems fully operational. No active anomalies.',
    },
  };

  const currentTone = hasLiveStats
    ? isDanger
      ? 'danger'
      : isWarning
        ? 'warning'
        : 'ok'
    : initialTone || (isDanger ? 'danger' : isWarning ? 'warning' : 'ok');

  const currentTheme =
    currentTone === 'neutral'
      ? theme.neutral
      : currentTone === 'danger'
        ? theme.danger
        : currentTone === 'warning'
          ? theme.warning
          : theme.ok;

  const hasInitialProps =
    typeof criticalCountOverride === 'number' ||
    typeof mediumCountProp === 'number' ||
    typeof lowCountProp === 'number';

  if (!hasLiveStats && !initialTone && !hasInitialProps) {
    // Show loading only if no fallback
    return (
      <div className="flex h-8 items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 animate-pulse">
        <div className="h-2 w-2 rounded-full bg-zinc-500" />
        <span className="text-xs font-medium text-zinc-400">Checking</span>
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'group flex h-8 items-center gap-2 rounded-lg border px-2.5 select-none shrink-0 whitespace-nowrap transition-colors duration-150 shadow-2xs cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
            calmHeader && (currentTone === 'danger' || currentTone === 'warning')
              ? 'border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08] hover:border-white/[0.16]'
              : currentTone === 'danger'
                ? 'border-rose-500/25 bg-rose-500/[0.07] text-zinc-100 hover:bg-rose-500/[0.12] hover:border-rose-500/35'
                : currentTone === 'warning'
                  ? 'border-amber-500/25 bg-amber-500/[0.07] text-zinc-100 hover:bg-amber-500/[0.12] hover:border-amber-500/35'
                  : currentTone === 'ok'
                    ? 'border-white/[0.1] bg-white/[0.04] text-zinc-100 hover:bg-white/[0.08] hover:border-white/[0.16]'
                    : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
          )}
        >
          {/* Textless dot: the ping ring scales past its 8px box by design, so the pill's
              nowrap (meant for the label) must not treat that as clipped text. */}
          <span className="relative flex h-2 w-2 shrink-0 whitespace-normal">
            {!calmHeader && currentTone === 'danger' && (
              <span
                className={cn(
                  'animate-ping absolute inline-flex h-full w-full rounded-full opacity-55',
                  currentTheme.dot
                )}
              />
            )}
            <span
              className={cn(
                'relative inline-flex rounded-full h-2 w-2 shadow-2xs',
                calmHeader ? 'bg-zinc-400' : currentTheme.dotBg
              )}
            />
          </span>

          <span className="text-xs font-medium tracking-tight">{label}</span>
          <span className="sr-only">{`H ${critical} · M ${medium} · L ${low}`}</span>
          {currentTone !== 'neutral' && (
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex xl:hidden items-center border-l border-white/[0.1] pl-2 ml-0.5 text-[11px] font-mono font-semibold tabular-nums',
                calmHeader
                  ? 'text-zinc-300'
                  : currentTone === 'danger'
                    ? 'text-rose-300'
                    : currentTone === 'warning'
                      ? 'text-amber-300'
                      : 'text-emerald-300'
              )}
            >
              {critical > 0 ? critical : active}
            </span>
          )}
          <span
            aria-hidden="true"
            className="hidden xl:inline-flex items-center gap-1.5 border-l border-white/[0.1] pl-2 ml-0.5 text-[11px] font-mono tabular-nums text-zinc-400"
          >
            <span>
              H{' '}
              <span className={cn('font-semibold', calmHeader ? 'text-zinc-200' : 'text-rose-300')}>
                {critical}
              </span>
            </span>
            <span className="text-zinc-600">·</span>
            <span>
              M{' '}
              <span
                className={cn('font-semibold', calmHeader ? 'text-zinc-300' : 'text-amber-300')}
              >
                {medium}
              </span>
            </span>
            <span className="text-zinc-600">·</span>
            <span>
              L <span className="font-semibold text-zinc-300">{low}</span>
            </span>
          </span>
          <ChevronDown
            className="h-3 w-3 shrink-0 text-zinc-400 transition-transform duration-150 group-data-[state=open]:rotate-180"
            aria-hidden="true"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        sideOffset={8}
        align="start"
        className={cn(
          'w-80 max-w-[calc(100vw-2rem)] p-3.5 border border-border/90 shadow-xl bg-popover text-popover-foreground z-1050 rounded-xl'
        )}
      >
        <div className="flex items-start gap-2.5 mb-3">
          <div
            className={cn('p-1.5 rounded-lg shrink-0 border', currentTheme.bg, currentTheme.border)}
          >
            {currentTheme.icon}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-foreground">{currentTheme.title}</div>
            <div className="mt-0.5 text-[11px] text-muted-foreground leading-snug">
              {currentTheme.desc}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <Link
            href="/incidents?filter=all_open&urgency=HIGH"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-border/80 bg-muted/40 p-2 text-center transition-colors hover:border-border hover:bg-muted/70 no-underline"
          >
            <div className="text-2xs uppercase font-semibold text-muted-foreground">High</div>
            <div className="text-sm font-bold tabular-nums text-rose-700 dark:text-rose-400">
              {critical}
            </div>
          </Link>
          <Link
            href="/incidents?filter=all_open&urgency=MEDIUM"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-border/80 bg-muted/40 p-2 text-center transition-colors hover:border-border hover:bg-muted/70 no-underline"
          >
            <div className="text-2xs uppercase font-semibold text-muted-foreground">Medium</div>
            <div className="text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
              {medium}
            </div>
          </Link>
          <Link
            href="/incidents?filter=all_open&urgency=LOW"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-border/80 bg-muted/40 p-2 text-center transition-colors hover:border-border hover:bg-muted/70 no-underline"
          >
            <div className="text-2xs uppercase font-semibold text-muted-foreground">Low</div>
            <div className="text-sm font-bold tabular-nums text-foreground">{low}</div>
          </Link>
        </div>
        <div className="mt-2.5 text-2xs text-muted-foreground">
          Active counts exclude snoozed and suppressed incidents.
        </div>
        <Link
          href="/incidents?filter=all_open"
          onClick={() => setOpen(false)}
          className="mt-2.5 group/btn flex items-center justify-between w-full p-2 rounded-lg bg-muted/40 hover:bg-muted transition-colors border border-border/70 no-underline"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Info className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span className="text-xs font-medium text-foreground truncate">{detail}</span>
          </div>
          <div className="flex items-center justify-center h-5 w-5 rounded bg-background shadow-2xs border border-border/70 shrink-0">
            <ArrowRight className="h-3 w-3 text-muted-foreground group-hover/btn:text-foreground group-hover/btn:translate-x-0.5 transition-all" />
          </div>
        </Link>
      </PopoverContent>
    </Popover>
  );
}
