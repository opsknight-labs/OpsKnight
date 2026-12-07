'use client';

import { useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Settings2,
} from 'lucide-react';
import OnDemandExplain from '@/components/intelligence/OnDemandExplain';
import { toneClasses, type ToneKey } from '@/components/patterns/status-tone';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';
import { cn } from '@/lib/utils';

export type CompactFinding = {
  id: string;
  tone: ToneKey;
  title: string;
  description: string;
  href?: string;
  actionLabel?: string;
  icon: typeof AlertTriangle;
};

type CompactHealthStripProps = {
  headingId: string;
  title: string;
  statusLabel: string;
  overallTone: ToneKey;
  healthySummary: ReactNode;
  findings: CompactFinding[];
  factsSummaryLabel: string;
  facts: ReactNode[];
  helpersOn: boolean;
  explainLabel: string;
  explainAction: () => Promise<OnDemandDetail | null>;
  squireEnabled: boolean;
  assistantName: string;
  squireLabel?: string;
  squireQuestion: string;
  squireSubject: string;
  canManageAi: boolean;
  extraActions?: ReactNode;
  maxInlineChips?: number;
};

/**
 * Quiet Control Room single-row operational readiness strip (~42px collapsed).
 * Keeps primary tables, calendars, and steps above the fold while offering inline
 * zero-token status checks, expandable facts, on-demand AI explain, and Squire launch.
 */
export default function CompactHealthStrip({
  headingId,
  title,
  statusLabel,
  overallTone,
  healthySummary,
  findings,
  factsSummaryLabel,
  facts,
  helpersOn,
  explainLabel,
  explainAction,
  squireEnabled,
  assistantName,
  squireLabel,
  squireQuestion,
  squireSubject,
  canManageAi,
  extraActions,
  maxInlineChips = 2,
}: CompactHealthStripProps) {
  const detailsId = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const badgeTone = toneClasses(overallTone);
  const visibleFindings = findings.slice(0, maxInlineChips);
  const hiddenCount = Math.max(0, findings.length - visibleFindings.length);
  const disclosureLabel = helpersOn
    ? findings.length > 0
      ? `Details (${findings.length})`
      : 'Facts'
    : factsSummaryLabel;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 shadow-2xs"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <div className="flex shrink-0 items-center gap-1.5">
          <h3 id={headingId} className="text-xs font-semibold text-foreground">
            {title}
          </h3>
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-2xs font-medium tabular-nums',
              badgeTone.soft
            )}
          >
            {overallTone === 'ok' ? (
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{statusLabel}</span>
          </span>
        </div>

        {findings.length === 0 ? (
          <div className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
            {healthySummary}
          </div>
        ) : (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {visibleFindings.map(finding => {
              const dotTone = toneClasses(finding.tone);
              const chipBody = (
                <>
                  <span
                    aria-hidden="true"
                    className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dotTone.solid)}
                  />
                  <span className="truncate font-medium text-foreground">{finding.title}</span>
                  {finding.actionLabel && (
                    <span className="shrink-0 text-muted-foreground">· {finding.actionLabel}</span>
                  )}
                </>
              );
              const chipClass =
                'inline-flex max-w-full items-center gap-1.5 rounded border border-border/80 bg-muted/30 px-2 py-0.5 text-xs transition-colors';
              return finding.href ? (
                <Link
                  key={finding.id}
                  href={finding.href}
                  title={finding.description}
                  className={cn(chipClass, 'hover:border-foreground/25 hover:bg-muted/60')}
                >
                  {chipBody}
                </Link>
              ) : (
                <span key={finding.id} title={finding.description} className={chipClass}>
                  {chipBody}
                </span>
              );
            })}
            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setDetailsOpen(true)}
                className="inline-flex items-center rounded border border-border/80 bg-background px-1.5 py-0.5 text-2xs font-medium text-muted-foreground hover:text-foreground tabular-nums"
              >
                +{hiddenCount} more
              </button>
            )}
          </div>
        )}
      </div>

      <button
        type="button"
        aria-expanded={detailsOpen}
        aria-controls={detailsId}
        onClick={() => setDetailsOpen(prev => !prev)}
        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span>{disclosureLabel}</span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 transition-transform motion-reduce:transition-none',
            detailsOpen && 'rotate-180'
          )}
          aria-hidden="true"
        />
      </button>

      {extraActions}

      {helpersOn && (
        <OnDemandExplain
          variant="inline"
          fullWidthExpand
          label={explainLabel}
          load={explainAction}
        />
      )}

      {!helpersOn && canManageAi && (
        <Link
          href="/settings/intelligence"
          className="inline-flex h-8 shrink-0 items-center gap-1 px-1.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
        >
          <Settings2 className="h-3 w-3" aria-hidden="true" />
          <span>Enable AI helpers</span>
        </Link>
      )}

      {squireEnabled && (
        <AskSquireQuestion
          assistantName={assistantName}
          label={squireLabel}
          question={squireQuestion}
          subject={squireSubject}
          className="h-8 shrink-0 px-2.5 text-xs"
        />
      )}

      {detailsOpen && (
        <div
          id={detailsId}
          className="order-last basis-full space-y-2.5 border-t border-border pt-2.5 text-xs"
        >
          {findings.length > 0 && (
            <ul className="divide-y divide-border/70 rounded-md border border-border/80 bg-muted/15">
              {findings.map(finding => {
                const Icon = finding.icon;
                const itemTone = toneClasses(finding.tone);
                return (
                  <li
                    key={finding.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <Icon
                        className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', itemTone.text)}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{finding.title}</p>
                        <p className="text-muted-foreground">{finding.description}</p>
                      </div>
                    </div>
                    {finding.href && finding.actionLabel && (
                      <Link
                        href={finding.href}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted/60"
                      >
                        <span>{finding.actionLabel}</span>
                        <ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {facts.length > 0 && (
            <ul className="space-y-1 text-muted-foreground tabular-nums">
              {facts.map((fact, idx) => (
                <li key={idx}>• {fact}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
