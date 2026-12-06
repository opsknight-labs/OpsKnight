'use client';

import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/shadcn/skeleton';

type PageLoadingSkeletonProps = {
  type?: 'list' | 'detail' | 'dashboard' | 'form';
  itemCount?: number;
  className?: string;
};

/**
 * Beautiful, animated page loading skeleton with multiple variants
 * for different page types. Designed for a premium feel.
 */
export default function PageLoadingSkeleton({
  type = 'list',
  itemCount = 5,
  className,
}: PageLoadingSkeletonProps) {
  if (type === 'dashboard') {
    return (
      <div className={cn('w-full px-4 md:px-6 lg:px-8 py-6 space-y-6', className)}>
        {/* Stats row */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="rounded-lg border border-border bg-card p-4 shadow-xs">
              <Skeleton className="h-4 w-16 mb-2" />
              <Skeleton className="h-8 w-20" />
            </div>
          ))}
        </div>

        {/* Chart placeholder */}
        <div className="rounded-lg border border-border bg-card p-6 shadow-xs">
          <Skeleton className="h-6 w-40 mb-4" />
          <Skeleton className="h-64 w-full rounded-lg" />
        </div>

        {/* Quick actions */}
        <div className="flex gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-32 rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  if (type === 'detail') {
    return (
      <div className={cn('w-full px-4 md:px-6 lg:px-8 py-6 space-y-6', className)}>
        {/* Header */}
        <div className="rounded-lg border border-border bg-card p-6 shadow-xs">
          <div className="flex items-start justify-between">
            <div className="space-y-3">
              <Skeleton className="h-8 w-64" />
              <div className="flex gap-2">
                <Skeleton className="h-6 w-20 rounded-full" />
                <Skeleton className="h-6 w-16 rounded-full" />
                <Skeleton className="h-6 w-24 rounded-full" />
              </div>
            </div>
            <div className="flex gap-2">
              <Skeleton className="h-10 w-24 rounded-lg" />
              <Skeleton className="h-10 w-10 rounded-lg" />
            </div>
          </div>
        </div>

        {/* Content sections */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="rounded-lg border border-border bg-card p-5 shadow-xs">
                <Skeleton className="h-5 w-32 mb-3" />
                <div className="space-y-2">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              </div>
            ))}
          </div>
          <div className="space-y-4">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="rounded-lg border border-border bg-card p-5 shadow-xs">
                <Skeleton className="h-5 w-24 mb-3" />
                <Skeleton className="h-16 w-full rounded-lg" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (type === 'form') {
    return (
      <div className={cn('w-full max-w-2xl mx-auto px-4 py-6 space-y-6', className)}>
        {/* Form header */}
        <div className="space-y-2">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-72" />
        </div>

        {/* Form fields */}
        <div className="rounded-lg border border-border bg-card p-6 space-y-6 shadow-xs">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-10 w-full rounded-lg" />
            </div>
          ))}
          <div className="flex justify-end gap-3 pt-4">
            <Skeleton className="h-10 w-20 rounded-lg" />
            <Skeleton className="h-10 w-24 rounded-lg" />
          </div>
        </div>
      </div>
    );
  }

  // Default: list type
  return (
    <div className={cn('w-full px-4 md:px-6 lg:px-8 py-6 space-y-6', className)}>
      {/* Header section */}
      <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-6 shadow-xs">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-8 w-48 bg-zinc-800/80" />
            <Skeleton className="h-4 w-64 bg-zinc-800/60" />
          </div>
          <div className="flex flex-wrap gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="bg-zinc-900 border border-zinc-800 rounded-lg p-3">
                <Skeleton className="h-6 w-12 bg-zinc-800/90 mb-1" />
                <Skeleton className="h-3 w-10 bg-zinc-800/70" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Filters bar */}
      <div className="flex flex-wrap items-center gap-3">
        <Skeleton className="h-10 w-32 rounded-lg" />
        <Skeleton className="h-10 w-28 rounded-lg" />
        <Skeleton className="h-10 w-36 rounded-lg" />
        <div className="ml-auto">
          <Skeleton className="h-10 w-28 rounded-lg" />
        </div>
      </div>

      {/* List items */}
      <div className="rounded-lg border border-border bg-card shadow-xs">
        {/* List header */}
        <div className="px-5 py-4 border-b border-border">
          <div className="flex justify-between items-center">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-8 w-24 rounded-lg" />
          </div>
        </div>

        {/* List items */}
        <div className="p-4 space-y-3">
          {Array.from({ length: itemCount }).map((_, i) => (
            <div key={i} className="rounded-lg border border-border bg-card p-4">
              <div className="flex gap-3 items-start">
                <Skeleton className="h-4 w-4 rounded mt-1" />
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-5 w-3/4 max-w-md" />
                    <div className="flex gap-2">
                      <Skeleton className="h-5 w-16 rounded-full" />
                      <Skeleton className="h-5 w-12 rounded-full" />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-3 w-24" />
                    <Skeleton className="h-3 w-16" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                </div>
                <Skeleton className="h-8 w-8 rounded-full" />
                <Skeleton className="h-8 w-8 rounded-full" />
              </div>
            </div>
          ))}
        </div>

        {/* Pagination */}
        <div className="px-5 py-4 border-t border-border flex justify-between items-center">
          <Skeleton className="h-4 w-32" />
          <div className="flex gap-2">
            <Skeleton className="h-9 w-9 rounded-lg" />
            <Skeleton className="h-9 w-9 rounded-lg" />
            <Skeleton className="h-9 w-9 rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  );
}
