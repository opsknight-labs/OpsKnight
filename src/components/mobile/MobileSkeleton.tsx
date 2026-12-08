'use client';

import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { cn } from '@/lib/utils';

interface MobileSkeletonProps {
  className?: string;
}

/**
 * Base mobile skeleton wrapper for consistent padding/margins if needed
 */
export function MobileSkeleton({ className }: MobileSkeletonProps) {
  return <Skeleton className={cn('bg-slate-200 dark:bg-zinc-800', className)} />;
}

export function IncidentListSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-4">
      {/* Header imitation */}
      <div className="flex items-center justify-between mb-2">
        <MobileSkeleton className="h-6 w-32 rounded-md" />
        <MobileSkeleton className="h-4 w-20 rounded-md" />
      </div>

      {/* List items */}
      {[1, 2, 3, 4, 5].map(i => (
        <div
          key={i}
          className="relative flex flex-col gap-2 p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
        >
          <div className="flex items-center justify-between">
            <MobileSkeleton className="h-4 w-16 rounded-sm" />
            <MobileSkeleton className="h-4 w-12 rounded-full" />
          </div>
          <MobileSkeleton className="h-5 w-3/4 rounded-md my-1" />
          <div className="flex items-center gap-2 mt-1">
            <MobileSkeleton className="h-3 w-1/4 rounded-sm" />
            <MobileSkeleton className="h-3 w-3 rounded-full" />
            <MobileSkeleton className="h-3 w-16 rounded-sm" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-5 p-4 mt-safe-top">
      {/* Greeting */}
      <div className="space-y-2">
        <MobileSkeleton className="h-8 w-48 rounded-md" />
        <MobileSkeleton className="h-4 w-64 rounded-md" />
      </div>

      {/* On-Call Widget */}
      <div className="w-full h-20 rounded-xl bg-slate-100 dark:bg-zinc-800/50 border border-slate-200 dark:border-zinc-800 p-4 flex items-center gap-3">
        <MobileSkeleton className="h-10 w-10 rounded-lg" />
        <div className="flex-1 space-y-2">
          <MobileSkeleton className="h-4 w-32 rounded" />
          <MobileSkeleton className="h-3 w-24 rounded" />
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 gap-3">
        {[1, 2, 3, 4].map(i => (
          <div
            key={i}
            className="h-24 rounded-2xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 flex flex-col justify-between"
          >
            <MobileSkeleton className="h-8 w-12 rounded" />
            <MobileSkeleton className="h-4 w-16 rounded" />
          </div>
        ))}
      </div>

      {/* Recent Incidents Header */}
      <div className="flex items-center justify-between mt-2">
        <MobileSkeleton className="h-6 w-32 rounded" />
        <MobileSkeleton className="h-4 w-16 rounded" />
      </div>

      {/* Incident Card */}
      <div className="relative flex flex-col gap-2 p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
        <div className="flex items-center justify-between">
          <MobileSkeleton className="h-4 w-16 rounded-sm" />
          <MobileSkeleton className="h-4 w-12 rounded-full" />
        </div>
        <MobileSkeleton className="h-5 w-3/4 rounded-md my-1" />
        <div className="flex items-center gap-2 mt-1">
          <MobileSkeleton className="h-3 w-1/4 rounded-sm" />
          <MobileSkeleton className="h-3 w-16 rounded-sm" />
        </div>
      </div>
    </div>
  );
}

export function MobileListSkeleton({
  label = 'Loading items',
  rows = 5,
  withFilterBar = true,
}: {
  label?: string;
  rows?: number;
  withFilterBar?: boolean;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-3 p-4 pb-24"
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <MobileSkeleton className="h-6 w-36 rounded-md" />
          <MobileSkeleton className="h-9 w-24 rounded-lg" />
        </div>
        {withFilterBar && (
          <div className="flex gap-2 overflow-hidden">
            {[1, 2, 3].map(i => (
              <MobileSkeleton key={i} className="h-9 w-20 shrink-0 rounded-full" />
            ))}
          </div>
        )}
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <MobileSkeleton className="h-4 w-2/3 rounded-md" />
              <MobileSkeleton className="h-5 w-14 rounded-full" />
            </div>
            <MobileSkeleton className="h-3.5 w-1/2 rounded-sm" />
            <div className="flex items-center gap-2 pt-1">
              <MobileSkeleton className="h-3 w-16 rounded-sm" />
              <MobileSkeleton className="h-3 w-20 rounded-sm" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MobileDetailSkeleton({
  label = 'Loading details',
  sections = 3,
}: {
  label?: string;
  sections?: number;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-4 p-4 pb-24"
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <MobileSkeleton className="h-5 w-28 rounded-md" />
        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex items-center gap-2">
            <MobileSkeleton className="h-5 w-16 rounded-full" />
            <MobileSkeleton className="h-5 w-20 rounded-full" />
          </div>
          <MobileSkeleton className="h-6 w-4/5 rounded-md" />
          <MobileSkeleton className="h-4 w-1/2 rounded-sm" />
        </div>
        {Array.from({ length: sections }).map((_, i) => (
          <div key={i} className="space-y-2.5 rounded-xl border border-border bg-card p-4">
            <MobileSkeleton className="h-4 w-32 rounded-sm" />
            <MobileSkeleton className="h-3.5 w-full rounded-sm" />
            <MobileSkeleton className="h-3.5 w-3/4 rounded-sm" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function MobileFormSkeleton({
  label = 'Loading form',
  fields = 4,
}: {
  label?: string;
  fields?: number;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-4 p-4 pb-24"
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <MobileSkeleton className="h-5 w-24 rounded-md" />
        <div className="space-y-4 rounded-xl border border-border bg-card p-4">
          {Array.from({ length: fields }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <MobileSkeleton className="h-3.5 w-28 rounded-sm" />
              <MobileSkeleton className="h-11 w-full rounded-lg" />
            </div>
          ))}
          <MobileSkeleton className="h-11 w-full rounded-lg" />
        </div>
      </div>
    </div>
  );
}

export function MobileMoreSkeleton({ label = 'Loading account menu' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-4 p-4 pb-24"
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-4">
          <MobileSkeleton className="h-12 w-12 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <MobileSkeleton className="h-4 w-36 rounded-sm" />
            <MobileSkeleton className="h-3 w-48 rounded-sm" />
          </div>
        </div>
        <div className="space-y-2 rounded-xl border border-border bg-card p-3">
          {[1, 2, 3, 4].map(i => (
            <MobileSkeleton key={i} className="h-12 w-full rounded-lg" />
          ))}
        </div>
        <MobileSkeleton className="h-24 w-full rounded-xl" />
      </div>
    </div>
  );
}
