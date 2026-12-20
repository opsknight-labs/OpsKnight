'use client';

import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/shadcn/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type TablePaginationFooterProps = {
  page: number;
  pageSize: number;
  totalCount: number;
  /** Singular noun (e.g. "service", "incident"). Defaults to "entries". */
  itemLabel?: string;
  /** More rows exist beyond `totalCount` (only part of the result is loaded): shows "N+". */
  totalIsLowerBound?: boolean;
  prevHref?: string;
  nextHref?: string;
  pageHref?: (page: number) => string;
  onPageChange?: (page: number) => void;
  keyboardHint?: string;
  className?: string;
};

function pluralizeLabel(count: number, itemLabel?: string): string {
  if (!itemLabel) return 'entries';
  if (count === 1) return itemLabel;
  if (itemLabel.endsWith('y') && !/[aeiou]y$/i.test(itemLabel)) {
    return `${itemLabel.slice(0, -1)}ies`;
  }
  return itemLabel.endsWith('s') ? itemLabel : `${itemLabel}s`;
}

export default function TablePaginationFooter({
  page,
  pageSize,
  totalCount,
  itemLabel,
  totalIsLowerBound = false,
  prevHref,
  nextHref,
  pageHref,
  onPageChange,
  keyboardHint,
  className,
}: TablePaginationFooterProps) {
  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));
  const safePage = totalCount === 0 ? 1 : Math.min(Math.max(1, page), totalPages);
  const startItem = totalCount === 0 ? 0 : (safePage - 1) * safePageSize + 1;
  const endItem = Math.min(safePage * safePageSize, totalCount);

  const hasPrev = safePage > 1;
  const hasNext = safePage < totalPages;

  const resolvedPrevHref = prevHref ?? (pageHref && hasPrev ? pageHref(safePage - 1) : undefined);
  const resolvedNextHref = nextHref ?? (pageHref && hasNext ? pageHref(safePage + 1) : undefined);
  const isLinkMode = Boolean(prevHref || nextHref || pageHref);
  const unitLabel = pluralizeLabel(totalCount, itemLabel);

  return (
    <div
      className={cn(
        'flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground',
        className
      )}
    >
      <div className="tabular-nums">
        Showing <span className="font-semibold text-foreground">{startItem}</span> to{' '}
        <span className="font-semibold text-foreground">{endItem}</span> of{' '}
        <span className="font-semibold text-foreground">
          {totalCount}
          {totalIsLowerBound ? '+' : ''}
        </span>{' '}
        {unitLabel}
      </div>

      {keyboardHint && (
        <span className="hidden lg:inline-flex items-center rounded border border-border bg-card px-2 py-0.5 font-mono text-2xs text-muted-foreground">
          {keyboardHint}
        </span>
      )}

      <div className="flex items-center gap-1.5">
        {isLinkMode ? (
          <>
            <Button
              asChild={hasPrev && Boolean(resolvedPrevHref)}
              variant="outline"
              size="sm"
              disabled={!hasPrev || !resolvedPrevHref}
              className="h-11 sm:h-8 gap-1 px-2.5"
            >
              {hasPrev && resolvedPrevHref ? (
                <Link href={resolvedPrevHref} aria-label="Previous page">
                  <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
                  <span>Previous</span>
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
                  <span>Previous</span>
                </span>
              )}
            </Button>

            <span className="px-2 font-medium text-foreground tabular-nums whitespace-nowrap">
              Page {safePage} of {totalPages}
            </span>

            <Button
              asChild={hasNext && Boolean(resolvedNextHref)}
              variant="outline"
              size="sm"
              disabled={!hasNext || !resolvedNextHref}
              className="h-11 sm:h-8 gap-1 px-2.5"
            >
              {hasNext && resolvedNextHref ? (
                <Link href={resolvedNextHref} aria-label="Next page">
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                </span>
              )}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={!hasPrev}
              onClick={() => onPageChange && onPageChange(safePage - 1)}
              className="h-11 sm:h-8 gap-1 px-2.5"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Previous</span>
            </Button>

            <span className="px-2 font-medium text-foreground tabular-nums whitespace-nowrap">
              Page {safePage} of {totalPages}
            </span>

            <Button
              variant="outline"
              size="sm"
              disabled={!hasNext}
              onClick={() => onPageChange && onPageChange(safePage + 1)}
              className="h-11 sm:h-8 gap-1 px-2.5"
              aria-label="Next page"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
