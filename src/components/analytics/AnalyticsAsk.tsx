'use client';

import { useId, useRef, useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, Settings2, X } from 'lucide-react';
import {
  filterAnalyticsKeywordsAction,
  interpretAnalyticsQueryAction,
} from '@/app/(app)/insights/helper-actions';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { ANALYTICS_QUERY_MAX_CHARS } from '@/lib/intelligence/helpers/analytics-query';
import { openSquire, squireAvailable } from '@/components/squire/squire-bus';

type AnalyticsAskProps = {
  /** When false, runs deterministic 0-token keyword matching rather than LLM query parsing. */
  helpersOn?: boolean;
  squireEnabled?: boolean;
  assistantName?: string;
  canManageAi?: boolean;
  contextPrompt?: string;
  /** Compact inline actions placed on the same single-line bar (e.g. OnDemandExplain with fullWidthExpand). */
  rightActions?: ReactNode;
};

/**
 * Single-row compact analytics utility bar: turns plain-language filter prompts into URL filter state
 * (zero tokens when helpers are off, AI-assisted when enabled) alongside inline brief & Squire actions.
 */
export default function AnalyticsAsk({
  helpersOn = true,
  squireEnabled = false,
  assistantName = 'Squire',
  canManageAi = false,
  contextPrompt = 'Analyze reliability trends, response times, and top incident drivers in this analytics view.',
  rightActions,
}: AnalyticsAskProps) {
  const inputId = useId();
  const router = useRouter();
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  // A question that is not a filter ("what was the last incident?") goes to Squire instead of a dead end.
  const [unfiltered, setUnfiltered] = useState('');
  const [pending, startTransition] = useTransition();
  const seqRef = useRef(0);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const submittedText = text.trim();
    if (submittedText.length < 3 || pending) return;
    const seq = ++seqRef.current;
    setMessage('');
    setUnfiltered('');
    startTransition(async () => {
      const action = helpersOn ? interpretAnalyticsQueryAction : filterAnalyticsKeywordsAction;
      const result = await action(text).catch(() => null);
      if (seq !== seqRef.current) return;
      if (!result || Object.keys(result.filters).length === 0) {
        // Squire may be switched off; then there is nothing to hand the question to.
        const squire = squireEnabled || squireAvailable();
        setMessage(
          `No matching filter found. Name a service, team, urgency, status, or time range${squire ? `, or ask ${assistantName}` : ''}.`
        );
        if (squire) setUnfiltered(submittedText);
        return;
      }
      router.push(result.href);
    });
  };

  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 shadow-2xs"
      data-testid="analytics-ai-bar"
    >
      <form
        onSubmit={submit}
        className="flex min-w-[240px] flex-1 items-center gap-1.5"
        role="search"
        aria-label="Filter analytics by plain words"
      >
        <label htmlFor={inputId} className="sr-only">
          Filter analytics in plain words
        </label>
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id={inputId}
            value={text}
            maxLength={ANALYTICS_QUERY_MAX_CHARS}
            onChange={event => setText(event.target.value)}
            placeholder="Filter in plain words (e.g. high urgency checkout last 30 days)"
            className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 border-border/80 bg-background pl-8 pr-11 sm:pr-7 [@media(hover:none)_and_(pointer:coarse)]:pr-11 text-xs"
          />
          {text && (
            <button
              type="button"
              onClick={() => {
                seqRef.current += 1;
                setText('');
                setMessage('');
                setUnfiltered('');
              }}
              aria-label="Clear query"
              className="absolute right-2 [@media(hover:none)_and_(pointer:coarse)]:right-0 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 [@media(hover:none)_and_(pointer:coarse)]:min-w-11 top-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 shrink-0 px-2.5 text-xs"
          disabled={pending || text.trim().length < 3}
        >
          {pending ? 'Applying…' : 'Apply'}
        </Button>
      </form>

      {!helpersOn && (
        <span className="inline-flex h-7 items-center rounded border border-border bg-muted/40 px-2 text-2xs font-medium text-muted-foreground tabular-nums">
          0-token filter
        </span>
      )}

      {rightActions}

      {!helpersOn && canManageAi && (
        <Link
          href="/settings/intelligence"
          className="inline-flex h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 shrink-0 items-center gap-1 text-2xs font-medium text-muted-foreground hover:text-foreground"
        >
          <Settings2 className="h-3 w-3" aria-hidden="true" />
          <span>Enable AI</span>
        </Link>
      )}

      {squireEnabled && (
        <AskSquireQuestion
          assistantName={assistantName}
          label={`Ask ${assistantName}`}
          question={contextPrompt}
          subject="analytics"
          className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 shrink-0 px-2.5 text-xs"
        />
      )}

      {message && (
        <div
          aria-live="polite"
          className="flex basis-full flex-wrap items-center gap-2 border-t border-border/70 pt-1.5 text-xs text-muted-foreground"
        >
          <p>{message}</p>
          {unfiltered && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 px-2 text-xs"
              onClick={() => openSquire(unfiltered)}
            >
              Ask {assistantName}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
