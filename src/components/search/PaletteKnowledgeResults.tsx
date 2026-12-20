'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, FileText, Zap } from 'lucide-react';
import { searchPaletteKnowledgeAction } from '@/app/(app)/palette-actions';
import { CommandGroup, CommandItem } from '@/components/ui/shadcn/command';
import {
  paletteKnowledgeQuery,
  type PaletteKnowledgeHit,
} from '@/lib/intelligence/helpers/palette-search';

const DEBOUNCE_MS = 400;
const ICONS = { incident: Zap, postmortem: FileText, runbook: BookOpen } as const;
const LABELS = { incident: 'Incident', postmortem: 'Postmortem', runbook: 'Runbook' } as const;

export type PaletteKnowledgeState = {
  query: string;
  count: number;
  loading: boolean;
  failed: boolean;
};

/**
 * A palette group for questions ("why did checkout fail last week"): passages from past incidents,
 * postmortems and runbooks the person can open. Renders nothing for short name lookups, while the helpers
 * or the knowledge index are off, and when nothing matches.
 */
export default function PaletteKnowledgeResults({
  query,
  onOpen,
  onStateChange,
}: {
  query: string;
  onOpen: (href: string) => void;
  onStateChange?: (state: PaletteKnowledgeState) => void;
}) {
  const [found, setFound] = useState<{
    query: string;
    hits: PaletteKnowledgeHit[];
    failed?: boolean;
  } | null>(null);
  const [loadingQuery, setLoadingQuery] = useState<string | null>(null);
  const request = useRef(0);
  const question = paletteKnowledgeQuery(query);
  const activeQuery = question ?? '';
  const hasCurrentResult = Boolean(question && found?.query === question);
  const loading = Boolean(question && loadingQuery === question);
  const failed = Boolean(hasCurrentResult && found?.failed);
  const hits = hasCurrentResult ? (found?.hits ?? []) : [];

  const notifyState = useCallback(
    (state: PaletteKnowledgeState) => {
      onStateChange?.(state);
    },
    [onStateChange]
  );

  useEffect(() => {
    // Every keystroke supersedes the request in flight.
    const current = ++request.current;
    if (!question) {
      notifyState({ query: '', count: 0, loading: false, failed: false });
      return;
    }
    notifyState({ query: question, count: 0, loading: true, failed: false });
    const timer = setTimeout(() => {
      setLoadingQuery(question);
      searchPaletteKnowledgeAction(question)
        .then(results => {
          if (request.current !== current) return;
          setFound({ query: question, hits: results, failed: false });
          setLoadingQuery(null);
          notifyState({ query: question, count: results.length, loading: false, failed: false });
        })
        .catch(() => {
          if (request.current !== current) return;
          setFound({ query: question, hits: [], failed: true });
          setLoadingQuery(null);
          notifyState({ query: question, count: 0, loading: false, failed: true });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [question, notifyState]);

  if (!activeQuery) return null;
  if (failed) {
    return (
      <div
        role="alert"
        className="px-4 py-2 text-xs text-muted-foreground"
        data-testid="palette-knowledge-error"
      >
        Past incidents &amp; runbook search is unavailable right now.
      </div>
    );
  }
  if (loading || hits.length === 0) return null;
  return (
    <CommandGroup heading="From past incidents and runbooks" data-testid="palette-knowledge">
      {hits.map(hit => {
        const Icon = ICONS[hit.kind];
        return (
          <CommandItem
            key={hit.href}
            value={`knowledge-${hit.href}`}
            onSelect={() => onOpen(hit.href)}
            className="min-h-11 aria-selected:bg-accent aria-selected:text-accent-foreground cursor-pointer"
          >
            <div className="mr-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-muted/50">
              <Icon className="h-3.5 w-3.5 opacity-70" aria-hidden />
            </div>
            <div className="flex flex-1 flex-col gap-0.5 overflow-hidden">
              <span className="truncate text-sm font-medium">{hit.title}</span>
              <span className="truncate text-2xs text-muted-foreground">
                {LABELS[hit.kind]} · {hit.snippet}
              </span>
            </div>
          </CommandItem>
        );
      })}
    </CommandGroup>
  );
}
