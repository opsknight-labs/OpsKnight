'use client';

import { useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, ChevronLeft, ChevronRight, X, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useIncidentAlert, AUTO_DISMISS_TIMEOUT_MS } from '@/contexts/IncidentAlertContext';
import TruncatedText from '@/components/patterns/TruncatedText';

export function formatElapsed(dateInput: string | Date): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const now = Date.now();
  const diffMs = Math.max(0, now - date.getTime());
  const diffMins = Math.floor(diffMs / 60000);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m`;
  const diffHours = Math.floor(diffMins / 60);
  const remMins = diffMins % 60;
  if (diffHours < 24) return `${diffHours}h ${remMins}m`;
  return `${Math.floor(diffHours / 24)}d ${diffHours % 24}h`;
}

export default function GlobalIncidentBanner() {
  const {
    currentIncident,
    currentIndex,
    totalCount,
    isBannerVisible,
    nextIncident,
    prevIncident,
    dismissBanner,
    pauseAutoDismiss,
    resumeAutoDismiss,
  } = useIncidentAlert();

  const pathname = usePathname();
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const isPaused = isHovered || isFocused;

  // Tick for elapsed duration every 30 seconds while visible and active
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!isBannerVisible || !currentIncident || pathname === '/') return;
    const timer = setInterval(() => {
      if (!document.hidden) setTick(t => t + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, [isBannerVisible, currentIncident, pathname]);

  // The dashboard's Command Center and live feed already carry this signal (and need the space).
  if (!isBannerVisible || !currentIncident || pathname === '/') {
    return null;
  }

  const isCritical =
    currentIncident.priority === 'P1' || currentIncident.urgency?.toUpperCase() === 'HIGH';
  const isAcked = currentIncident.status === 'ACKNOWLEDGED';
  const elapsed = formatElapsed(currentIncident.createdAt);

  const badgeLabel =
    currentIncident.priority ||
    (currentIncident.urgency?.toUpperCase() === 'HIGH'
      ? 'HIGH'
      : currentIncident.urgency?.toUpperCase() === 'MEDIUM'
        ? 'MEDIUM'
        : isCritical
          ? 'P1'
          : 'ALERT');

  return (
    <aside
      aria-label="Active critical incident notification"
      onMouseEnter={() => {
        setIsHovered(true);
        pauseAutoDismiss?.();
      }}
      onMouseLeave={() => {
        setIsHovered(false);
        resumeAutoDismiss?.();
      }}
      // Keyboard users pause the auto-dismiss the same way hover does (WCAG 2.2.1).
      onFocus={() => {
        setIsFocused(true);
        pauseAutoDismiss?.();
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsFocused(false);
          resumeAutoDismiss?.();
        }
      }}
      className={cn(
        'relative z-30 w-full transition-all duration-200 border-b shadow-md text-xs sm:text-sm',
        isCritical
          ? 'bg-rose-700 dark:bg-rose-950/85 text-white dark:text-rose-100 border-rose-800 dark:border-rose-800/60 shadow-rose-900/20 dark:shadow-black/30'
          : 'bg-amber-600 dark:bg-amber-950/85 text-white dark:text-amber-100 border-amber-700 dark:border-amber-800/60 shadow-amber-900/20 dark:shadow-black/30'
      )}
    >
      {/* Announced once on appearance; the visible banner stays a labelled landmark. */}
      <span role="alert" className="sr-only">
        {`${isCritical ? 'Critical' : 'Active'} incident: ${currentIncident.title}`}
      </span>
      {/* Subtle top accent highlight stripe */}
      <div
        className={cn(
          'h-0.5 w-full',
          isCritical
            ? 'bg-linear-to-r from-rose-300 via-rose-100 to-rose-300 dark:from-rose-800/60 dark:via-rose-500/60 dark:to-rose-800/60'
            : 'bg-linear-to-r from-amber-300 via-amber-100 to-amber-300 dark:from-amber-800/60 dark:via-amber-500/60 dark:to-amber-800/60'
        )}
      />

      <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2 sm:py-2.5 flex items-center justify-between gap-x-4 gap-y-2">
        {/* Left: Indicator & Title Telemetry */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          {/* Animated beacon badge */}
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="relative flex h-2.5 w-2.5">
              {!isAcked && (
                <span
                  className={cn(
                    'motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full opacity-75',
                    isCritical ? 'bg-rose-200 dark:bg-rose-400' : 'bg-amber-200 dark:bg-amber-400'
                  )}
                />
              )}
              <span
                className={cn(
                  'relative inline-flex rounded-full h-2.5 w-2.5',
                  isCritical ? 'bg-white dark:bg-rose-500' : 'bg-white dark:bg-amber-500'
                )}
              />
            </span>

            <span
              className={cn(
                'px-1.5 py-0.5 rounded text-2xs font-black uppercase tracking-wider leading-none shadow-2xs border',
                isCritical
                  ? 'bg-black/20 dark:bg-rose-500/20 text-white dark:text-rose-200 border-white/25 dark:border-rose-400/30'
                  : 'bg-black/20 dark:bg-amber-500/20 text-white dark:text-amber-200 border-white/25 dark:border-amber-400/30'
              )}
            >
              {badgeLabel}
            </span>
          </div>

          {/* Service tag & Incident Title */}
          <div className="min-w-0 flex items-center gap-1.5 sm:gap-2 flex-wrap sm:flex-nowrap">
            {currentIncident.service?.name && (
              <>
                <TruncatedText
                  text={currentIncident.service.name}
                  side="bottom"
                  className="font-bold text-white/95 max-w-[140px] sm:max-w-[200px] text-xs"
                />
                <span className="text-white/40 hidden sm:inline">&middot;</span>
              </>
            )}

            <Link
              href={`/incidents/${currentIncident.id}`}
              className="min-w-0 flex-1 font-medium text-white hover:underline transition-colors"
            >
              <TruncatedText text={currentIncident.title} side="bottom" />
            </Link>
          </div>

          {/* Elapsed Time & Status Badge */}
          <div className="hidden lg:flex items-center gap-2 shrink-0 text-xs text-white/80">
            <span className="text-white/40">&bull;</span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-white/90">
              <Clock size={12} className="opacity-80" />
              <span>Active for {elapsed}</span>
            </span>

            {isAcked ? (
              <span className="px-1.5 py-0.5 rounded text-2xs font-bold uppercase tracking-wider bg-amber-950/90 text-amber-200 border border-amber-500/45">
                Acknowledged
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded text-2xs font-bold uppercase tracking-wider bg-black/25 dark:bg-rose-900/60 text-white dark:text-rose-200 border border-white/20 dark:border-rose-700/60">
                Triggered
              </span>
            )}
          </div>
        </div>

        {/* Right: Actions, Multi-incident carousel, and Dismiss */}
        <div className="flex items-center gap-2 shrink-0 ml-auto">
          {/* Multi-incident navigation if > 1 */}
          {totalCount > 1 && (
            <div className="flex items-center gap-1 bg-black/25 dark:bg-black/40 rounded-md px-1.5 py-0.5 border border-white/20 shrink-0 mr-1">
              <button
                type="button"
                onClick={prevIncident}
                className="h-11 w-11 sm:h-6 sm:w-6 rounded bg-white/10 hover:bg-white/25 flex items-center justify-center text-white shrink-0 border border-white/15 transition-colors cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/60"
                aria-label="Previous critical incident"
              >
                <ChevronLeft size={13} className="shrink-0 stroke-[2.5]" aria-hidden="true" />
              </button>
              <span className="text-xs font-bold text-white px-1 select-none shrink-0 tabular-nums">
                {currentIndex + 1} of {totalCount}
              </span>
              <button
                type="button"
                onClick={nextIncident}
                className="h-11 w-11 sm:h-6 sm:w-6 rounded bg-white/10 hover:bg-white/25 flex items-center justify-center text-white shrink-0 border border-white/15 transition-colors cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/60"
                aria-label="Next critical incident"
              >
                <ChevronRight size={13} className="shrink-0 stroke-[2.5]" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* View Details Link */}
          <Link
            href={`/incidents/${currentIncident.id}`}
            className={cn(
              'inline-flex min-h-11 sm:min-h-0 items-center gap-1.5 px-3 py-1 rounded-md font-semibold text-xs transition-all border shadow-2xs shrink-0',
              'bg-white/15 hover:bg-white/25 active:bg-white/30 text-white border-white/30 hover:border-white/50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-white/60'
            )}
          >
            <span>View</span>
            <ArrowRight size={12} className="shrink-0 stroke-[2.5]" aria-hidden="true" />
          </Link>

          {/* Dismiss Button - High contrast, explicit solid/elevated container visible in both dark & light browser configs */}
          <button
            type="button"
            onClick={dismissBanner}
            className={cn(
              'inline-flex items-center justify-center h-11 w-11 sm:h-7 sm:w-7 rounded-md shrink-0 transition-all cursor-pointer shadow-2xs border',
              'bg-white/15 hover:bg-white/25 active:bg-white/30 text-white border-white/30 hover:border-white/50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-white/60'
            )}
            title={`Dismiss banner (auto-dismisses in ${Math.round(AUTO_DISMISS_TIMEOUT_MS / 1000)}s, reopens if a new P1 or high-urgency incident occurs)`}
            aria-label="Dismiss banner"
          >
            <X size={15} className="shrink-0 stroke-[2.5] text-white" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Bottom auto-dismiss countdown progress bar */}
      <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-black/20 overflow-hidden pointer-events-none">
        <div
          key={currentIncident.id}
          className={cn(
            'h-full w-full origin-left motion-reduce:hidden',
            isCritical ? 'bg-rose-300 dark:bg-rose-400' : 'bg-amber-300 dark:bg-amber-400'
          )}
          style={{
            animation: `bannerProgress ${AUTO_DISMISS_TIMEOUT_MS}ms linear forwards`,
            animationPlayState: isPaused ? 'paused' : 'running',
          }}
        />
      </div>
      <style>{`
        @keyframes bannerProgress {
          0% { transform: scaleX(1); }
          100% { transform: scaleX(0); }
        }
      `}</style>
    </aside>
  );
}
