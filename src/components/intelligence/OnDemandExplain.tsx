'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronDown, FileText, ListChecks, RotateCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';
import { cn } from '@/lib/utils';

type State = 'idle' | 'loading' | 'done' | 'error';

/** The deterministic text as separate facts; a full stop inside a number ("1.6h") is never a break. */
export function splitFacts(detail: string): string[] {
  return detail
    .split(/(?<=[.!?])\s+(?=[A-Z0-9“"(])/)
    .map(part => part.trim())
    .filter(Boolean);
}

/**
 * A button that asks one on-demand helper and shows its answer below: the plain-language phrasing when an AI
 * provider wrote one, the facts it came from, and linked next steps. Nothing is requested until a person
 * clicks; the answer is kept while the panel is closed and only fetched again on "Refresh".
 */
export default function OnDemandExplain({
  label,
  load,
  variant = 'standalone',
  footerAction,
  fullWidthExpand = false,
  triggerClassName,
}: {
  label: string;
  /** A server action, already bound to its subject. */
  load: () => Promise<OnDemandDetail | null>;
  /**
   * 'standalone' renders the standard outline disclosure button; 'inline' uses a calm, Sparkles-free
   * trigger suited for embedding inside an existing SaaS review card.
   */
  variant?: 'standalone' | 'inline';
  /** Optional footer slot shown beneath the expanded panel (e.g. contextual Squire link). */
  footerAction?: ReactNode;
  /** When true, the trigger sits directly inside a flex-wrap toolbar and its panel expands full-width below. */
  fullWidthExpand?: boolean;
  /** Optional class override on the disclosure button for compact strips. */
  triggerClassName?: string;
}) {
  const panelId = useId();
  const [state, setState] = useState<State>('idle');
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<OnDemandDetail | null>(null);
  const seqRef = useRef(0);
  const inFlightRef = useRef(false);

  const fetchAnswer = () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const seq = ++seqRef.current;
    setState('loading');
    load()
      .then(result => {
        if (seq !== seqRef.current) return;
        inFlightRef.current = false;
        setAnswer(result);
        setState('done');
      })
      .catch(() => {
        if (seq !== seqRef.current) return;
        inFlightRef.current = false;
        setState('error');
      });
  };

  const toggle = () => {
    if (state === 'loading') return;
    if (open) return setOpen(false);
    setOpen(true);
    // An answer already read stays; a failed or never-run request is tried again.
    if (state === 'idle' || state === 'error') fetchAnswer();
  };

  const facts = answer ? splitFacts(answer.detail) : [];
  const factList = (
    <ul className="space-y-1">
      {facts.map((fact, index) => (
        <li key={index} className="flex gap-2">
          <span
            aria-hidden="true"
            className="mt-[0.45em] h-1 w-1 shrink-0 rounded-full bg-muted-foreground/50"
          />
          <span>{fact}</span>
        </li>
      ))}
    </ul>
  );

  const inline = variant === 'inline';

  return (
    <div
      className={fullWidthExpand ? 'contents' : 'space-y-2 text-xs'}
      data-testid="on-demand-explain"
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn(
          'gap-1.5',
          inline
            ? 'h-8 border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted/60'
            : 'min-h-11 sm:min-h-9',
          triggerClassName
        )}
        aria-controls={panelId}
        aria-expanded={open}
        disabled={state === 'loading'}
        onClick={toggle}
      >
        {inline ? (
          <FileText className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        ) : (
          <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
        )}
        {label}
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 transition-transform motion-reduce:transition-none',
            open && 'rotate-180'
          )}
          aria-hidden="true"
        />
      </Button>
      {open && (
        <section
          id={panelId}
          aria-live="polite"
          aria-busy={state === 'loading'}
          aria-label={label}
          className={cn(
            'overflow-hidden rounded-lg border border-border bg-card text-xs text-muted-foreground',
            fullWidthExpand && 'order-last w-full basis-full',
            !inline && 'shadow-sm'
          )}
        >
          {state === 'loading' && (
            <div className="space-y-2 p-3" role="status">
              <span className="sr-only">Working it out…</span>
              {['w-11/12', 'w-4/5', 'w-2/3'].map(width => (
                <div
                  key={width}
                  aria-hidden="true"
                  className={cn('h-3 rounded bg-muted motion-safe:animate-pulse', width)}
                />
              ))}
            </div>
          )}

          {state === 'error' && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3" role="alert">
              <p>This could not be loaded right now. Nothing was changed.</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5"
                onClick={fetchAnswer}
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                Try again
              </Button>
            </div>
          )}

          {state === 'done' && !answer && <p className="p-3">Nothing more to add right now.</p>}

          {state === 'done' && answer && (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-1.5">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  {answer.phrasing ? (
                    <>
                      {inline ? (
                        <FileText
                          className="h-3.5 w-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      )}
                      AI summary
                    </>
                  ) : (
                    <>
                      <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                      From your data
                    </>
                  )}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-2xs"
                  onClick={fetchAnswer}
                >
                  <RotateCw className="h-3 w-3" aria-hidden="true" />
                  Refresh
                </Button>
              </div>
              <div className="space-y-3 p-3">
                {answer.phrasing ? (
                  <>
                    <p className="text-sm leading-relaxed text-foreground">{answer.phrasing}</p>
                    {/* The facts behind the phrasing, folded so the same numbers are not read twice. */}
                    <details className="group">
                      <summary className="cursor-pointer select-none font-medium text-foreground/80 hover:text-foreground">
                        Show the facts ({facts.length})
                      </summary>
                      <div className="mt-2">{factList}</div>
                    </details>
                    <p className="text-2xs">
                      Written by AI from these facts. Check them before acting.
                    </p>
                  </>
                ) : (
                  factList
                )}
                {answer.links?.length ? (
                  <div className="space-y-1 border-t border-border pt-2">
                    <p className="font-medium text-foreground">Next steps</p>
                    <ul className="-mx-1">
                      {answer.links.map(link => (
                        <li key={link.href + link.label}>
                          <Link
                            href={link.href}
                            className="group flex min-h-11 items-center justify-between gap-2 rounded-md px-1 py-1 font-medium text-foreground hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
                          >
                            <span>{link.label}</span>
                            <ArrowRight
                              className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none"
                              aria-hidden="true"
                            />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {footerAction ? (
                  <div className="border-t border-border pt-2">{footerAction}</div>
                ) : null}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
