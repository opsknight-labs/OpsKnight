'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { explainMetricChangeAction } from '@/app/(app)/insights/helper-actions';
import type { ChangeMetric } from '@/lib/intelligence/helpers/metric-change';
import type { MetricChangeDetail } from '@/lib/intelligence/helpers/metric-change-loader';
import { openSquire, squireAvailable } from '@/components/squire/squire-bus';

function subscribeSquireReady(callback: () => void) {
  window.addEventListener('squire:ready', callback);
  return () => window.removeEventListener('squire:ready', callback);
}

const METRIC_WORDS = new Map<ChangeMetric, string>([
  ['incidents', 'the incident count'],
  ['mtta', 'time to acknowledge'],
  ['mttr', 'time to resolve'],
]);

/**
 * One quiet line under an analytics card saying which services moved the number. "Why?" expands it with
 * the numbers behind it and, when an AI provider is set up, a short plain-language phrasing; nothing is
 * requested until a person asks.
 */
export default function MetricChangeWhy({
  metric,
  line,
  windowDays,
  teamId,
}: {
  metric: ChangeMetric;
  line: string;
  windowDays: number;
  teamId?: string;
}) {
  const panelId = useId();
  const scopeKey = `${metric}|${windowDays}|${teamId ?? ''}`;
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [detail, setDetail] = useState<MetricChangeDetail | null>(null);
  const seqRef = useRef(0);
  const hasSquire = useSyncExternalStore(subscribeSquireReady, squireAvailable, () => false);

  useEffect(
    () => () => {
      seqRef.current += 1;
    },
    [scopeKey]
  );

  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey);
    setOpen(false);
    setState('idle');
    setDetail(null);
  }

  const fetchDetail = () => {
    const seq = ++seqRef.current;
    setState('loading');
    explainMetricChangeAction({ metric, windowDays, ...(teamId ? { teamId } : {}) })
      .then(result => {
        if (seq !== seqRef.current) return;
        setDetail(result);
        setState('done');
      })
      .catch(() => {
        if (seq !== seqRef.current) return;
        setDetail(null);
        setState('error');
      });
  };

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (!next || (state !== 'idle' && state !== 'error')) return;
    fetchDetail();
  };

  return (
    <div className="mt-1 text-xs text-muted-foreground" data-testid={`metric-change-${metric}`}>
      <div className="flex items-center gap-1">
        {/* Truncated while closed; opening shows the whole line, since touch screens have no tooltip. */}
        <p className={`min-w-0 flex-1 ${open ? '' : 'truncate'}`} title={line}>
          {line}
        </p>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={toggle}
          className="-my-3 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md px-2 font-medium text-foreground/80 underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          Why?
        </button>
      </div>
      {open && (
        <div
          id={panelId}
          aria-live="polite"
          className="mt-1.5 space-y-1.5 rounded-md border border-border/70 bg-muted/30 p-2 text-2xs"
        >
          {state === 'loading' && <p>Working it out…</p>}
          {state === 'error' && (
            <div className="flex flex-wrap items-center justify-between gap-2" role="alert">
              <p>Could not load details right now.</p>
              <button
                type="button"
                onClick={fetchDetail}
                className="font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring rounded"
              >
                Retry
              </button>
            </div>
          )}
          {state === 'done' && !detail && <p>No further detail is available right now.</p>}
          {detail?.phrasing && (
            <p className="text-xs leading-snug text-foreground">{detail.phrasing}</p>
          )}
          {detail && <p>{detail.detail} From daily rollups, so today is not included.</p>}
          {(state === 'done' || state === 'error') && hasSquire && (
            <button
              type="button"
              onClick={() =>
                openSquire(
                  `Dig into why ${METRIC_WORDS.get(metric)} changed over the last ${windowDays} days: which services and incidents drove it, and what to look at next.`
                )
              }
              className="inline-flex items-center rounded font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              Continue in Squire →
            </button>
          )}
        </div>
      )}
    </div>
  );
}
