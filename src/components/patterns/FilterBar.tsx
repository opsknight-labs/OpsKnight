'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react';
import { ChevronDown, Filter, Search, SlidersHorizontal, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/shadcn/input';
import { Button } from '@/components/ui/shadcn/button';
import { Label } from '@/components/ui/shadcn/label';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/shadcn/collapsible';

export type FilterBarSearch = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Accessible name; defaults to the placeholder. */
  label?: string;
  /** DOM id, for keyboard shortcuts that focus the search box. */
  id?: string;
  /** Debounce server-backed searches so each keystroke does not hit the database. */
  debounceMs?: number;
};

export type FilterBarProps = {
  /** Title row; omit for a single compact row. */
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  search?: FilterBarSearch;
  /** Select/segment slots, usually `<FilterField>`s. */
  filters?: ReactNode;
  /** Quick-filter or active-filter chips (`<FilterChip>`). */
  chips?: ReactNode;
  /** Collapsible "Advanced filters" content. */
  advanced?: ReactNode;
  advancedLabel?: string;
  defaultAdvancedOpen?: boolean;
  /** Count of active advanced filters, shown on the toggle. */
  advancedActiveCount?: number;
  /** Shows "Clear all" when true and `onClearAll` is set. */
  hasActiveFilters?: boolean;
  onClearAll?: () => void;
  clearLabel?: string;
  /** Right-aligned slot (export, live indicator, create button). */
  actions?: ReactNode;
  className?: string;
};

function FilterSearchInput({
  search,
  clearSignal = 0,
}: {
  search: FilterBarSearch;
  clearSignal?: number;
}) {
  const { value, onChange, placeholder = 'Search…', label, id, debounceMs = 0 } = search;
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  const [syncedClearSignal, setSyncedClearSignal] = useState(clearSignal);
  const timerRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const cancelTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  if (synced !== value) {
    setSynced(value);
    setDraft(value);
  }

  if (syncedClearSignal !== clearSignal) {
    setSyncedClearSignal(clearSignal);
    setDraft('');
  }

  useEffect(() => {
    cancelTimer();
    return cancelTimer;
  }, [value, clearSignal]);

  const update = (next: string) => {
    setDraft(next);
    cancelTimer();
    if (debounceMs <= 0) {
      onChangeRef.current(next);
      return;
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      onChangeRef.current(next);
    }, debounceMs);
  };

  const clear = () => {
    cancelTimer();
    setDraft('');
    onChangeRef.current('');
  };

  return (
    <div className="relative w-full min-w-48 md:max-w-md md:flex-1">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        id={id}
        type="search"
        aria-label={label ?? placeholder}
        placeholder={placeholder}
        value={draft}
        onChange={e => update(e.target.value)}
        className="h-9 bg-background pl-9 pr-10 text-sm shadow-2xs transition-colors duration-150 hover:border-foreground/25 [&::-webkit-search-cancel-button]:hidden"
      />
      {draft && (
        <button
          type="button"
          onClick={clear}
          aria-label="Clear search"
          className="absolute right-0 top-1/2 inline-flex h-9 w-9 [@media(hover:none)_and_(pointer:coarse)]:h-11 [@media(hover:none)_and_(pointer:coarse)]:w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * The list-page filter card: optional title row, quick-filter chips shelf,
 * search + filter controls, "Clear all", and collapsible advanced filters.
 */
export default function FilterBar({
  title,
  description,
  icon,
  search,
  filters,
  chips,
  advanced,
  advancedLabel = 'Advanced filters',
  defaultAdvancedOpen = false,
  advancedActiveCount = 0,
  hasActiveFilters = false,
  onClearAll,
  clearLabel = 'Clear all',
  actions,
  className,
}: FilterBarProps) {
  const [advancedOpen, setAdvancedOpen] = useState(defaultAdvancedOpen);
  const [clearSignal, setClearSignal] = useState(0);
  const showClear = hasActiveFilters && Boolean(onClearAll);
  const hasHeader = Boolean(title || description);
  const hasControlsRow = Boolean(search || filters || (!hasHeader && (showClear || actions)));

  const handleClearAll = () => {
    setClearSignal(prev => prev + 1);
    onClearAll?.();
  };

  const clearButton = showClear ? (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={handleClearAll}
      className="h-9 shrink-0 cursor-pointer gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted/70 hover:text-foreground"
    >
      <X className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{clearLabel}</span>
    </Button>
  ) : null;

  return (
    <section
      aria-label={typeof title === 'string' ? title : 'Filters'}
      className={cn(
        'overflow-hidden rounded-lg border border-border bg-card shadow-2xs',
        className
      )}
    >
      {hasHeader && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-3.5 py-3">
          <div className="min-w-0">
            {title && (
              <h2 className="flex items-center gap-2 font-display text-sm font-semibold tracking-tight text-foreground sm:text-base">
                <span
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted text-foreground ring-1 ring-inset ring-border [&_svg]:h-3.5 [&_svg]:w-3.5"
                  aria-hidden
                >
                  {icon ?? <Filter />}
                </span>
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-0.5 pl-8 text-xs text-muted-foreground">{description}</p>
            )}
          </div>
          {(clearButton || actions) && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {clearButton}
              {actions}
            </div>
          )}
        </div>
      )}

      {chips && (
        <div
          role="group"
          aria-label="Quick filters"
          className={cn(
            'flex flex-wrap items-center gap-1.5 px-3 py-2.5',
            hasControlsRow && 'border-b border-border/60 bg-muted/20'
          )}
        >
          {chips}
        </div>
      )}

      {hasControlsRow && (
        <div className="flex flex-col gap-2 p-2.5 sm:px-3 sm:py-2.5 md:flex-row md:flex-wrap md:items-center md:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {search && <FilterSearchInput search={search} clearSignal={clearSignal} />}
            {filters && (
              // Phones: crisp 2-column grid where an odd trailing filter spans full width.
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center [&>*:last-child:nth-child(odd)]:col-span-2 max-sm:[&_[role=combobox]]:w-full max-sm:[&_select]:w-full max-sm:[&_input]:w-full">
                {filters}
              </div>
            )}
            {!hasHeader && !actions && clearButton}
          </div>
          {!hasHeader && actions && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-2 md:border-t-0 md:pt-0">
              {clearButton}
              {actions}
            </div>
          )}
        </div>
      )}

      {advanced && (
        <Collapsible
          open={advancedOpen}
          onOpenChange={setAdvancedOpen}
          className="border-t border-border/60 bg-muted/20"
        >
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="font-medium text-foreground/90">{advancedLabel}</span>
                {advancedActiveCount > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1.5 text-2xs font-semibold tabular-nums text-background">
                    {advancedActiveCount}
                  </span>
                )}
              </span>
              <ChevronDown
                className={cn(
                  'h-3.5 w-3.5 shrink-0 transition-transform duration-200',
                  advancedOpen && 'rotate-180'
                )}
                aria-hidden="true"
              />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="grid grid-cols-1 gap-3 border-t border-border/60 bg-card/70 px-3 py-3 data-[state=closed]:hidden sm:grid-cols-2 lg:grid-cols-4">
            {advanced}
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}

/** Labelled control slot for FilterBar (label above the select). */
export function FilterField({
  label,
  htmlFor,
  icon: _icon,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  /** Accepted for compatibility; the compact bar does not render it. */
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const fallbackId = useId();
  return (
    <div className={cn('flex min-w-0 flex-col sm:min-w-36', className)}>
      {/* Compact bar: the label names the control for assistive tech; the
          selected value ("All statuses") already says what it filters. */}
      <Label htmlFor={htmlFor} id={htmlFor ? undefined : fallbackId} className="sr-only">
        {label}
      </Label>
      <div role={htmlFor ? undefined : 'group'} aria-labelledby={htmlFor ? undefined : fallbackId}>
        {children}
      </div>
    </div>
  );
}

export type FilterChipTone = 'critical' | 'elevated' | 'ok' | 'info' | 'shift';

const CHIP_TONES: Readonly<Record<FilterChipTone, { idle: string; active: string }>> = {
  critical: {
    idle: '**:data-chip-icon:text-rose-600 hover:border-rose-300/80 hover:bg-rose-50/70 hover:text-rose-900 dark:**:data-chip-icon:text-rose-400 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/10 dark:hover:text-rose-200',
    active:
      'border-rose-600 bg-rose-600 text-white shadow-2xs hover:bg-rose-700 dark:border-rose-400/40 dark:bg-rose-900/75 dark:text-rose-100 dark:hover:bg-rose-800/80',
  },
  elevated: {
    idle: '**:data-chip-icon:text-amber-600 hover:border-amber-300/80 hover:bg-amber-50/70 hover:text-amber-900 dark:**:data-chip-icon:text-amber-400 dark:hover:border-amber-500/30 dark:hover:bg-amber-500/10 dark:hover:text-amber-200',
    active:
      'border-amber-500 bg-amber-500 text-zinc-950 shadow-2xs hover:bg-amber-400 dark:border-amber-400/40 dark:bg-amber-900/75 dark:text-amber-100 dark:hover:bg-amber-800/80',
  },
  ok: {
    idle: '**:data-chip-icon:text-emerald-600 hover:border-emerald-300/80 hover:bg-emerald-50/70 hover:text-emerald-900 dark:**:data-chip-icon:text-emerald-400 dark:hover:border-emerald-500/30 dark:hover:bg-emerald-500/10 dark:hover:text-emerald-200',
    active:
      'border-emerald-600 bg-emerald-600 text-white shadow-2xs hover:bg-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-900/75 dark:text-emerald-100 dark:hover:bg-emerald-800/80',
  },
  info: {
    idle: '**:data-chip-icon:text-blue-600 hover:border-blue-300/80 hover:bg-blue-50/70 hover:text-blue-900 dark:**:data-chip-icon:text-blue-400 dark:hover:border-blue-500/30 dark:hover:bg-blue-500/10 dark:hover:text-blue-200',
    active:
      'border-blue-600 bg-blue-600 text-white shadow-2xs hover:bg-blue-700 dark:border-blue-400/40 dark:bg-blue-900/75 dark:text-blue-100 dark:hover:bg-blue-800/80',
  },
  shift: {
    idle: '**:data-chip-icon:text-violet-600 hover:border-violet-300/80 hover:bg-violet-50/70 hover:text-violet-900 dark:**:data-chip-icon:text-violet-400 dark:hover:border-violet-500/30 dark:hover:bg-violet-500/10 dark:hover:text-violet-200',
    active:
      'border-violet-600 bg-violet-600 text-white shadow-2xs hover:bg-violet-700 dark:border-violet-400/40 dark:bg-violet-900/75 dark:text-violet-100 dark:hover:bg-violet-800/80',
  },
};

function chipToneClasses(tone: FilterChipTone) {
  switch (tone) {
    case 'critical':
      return CHIP_TONES.critical;
    case 'elevated':
      return CHIP_TONES.elevated;
    case 'ok':
      return CHIP_TONES.ok;
    case 'info':
      return CHIP_TONES.info;
    case 'shift':
      return CHIP_TONES.shift;
  }
}

/**
 * Filter chip. With `onClick` it is a toggle (`aria-pressed`); with `onRemove` it is an
 * active-filter token that removes itself.
 */
export function FilterChip({
  children,
  active = false,
  onClick,
  onRemove,
  count,
  icon,
  tone,
  className,
  ref,
  type = 'button',
  ...rest
}: {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  count?: number;
  icon?: ReactNode;
  /** Status tone: tints the icon and hover state, and fills the chip when active. */
  tone?: FilterChipTone;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'onClick'>) {
  const removable = Boolean(onRemove);
  const toneClasses = tone ? chipToneClasses(tone) : null;
  const isSelected = active || removable;
  const clickHandler = removable ? onRemove : onClick;
  return (
    <button
      ref={ref}
      type={type}
      aria-pressed={removable ? undefined : active}
      aria-label={
        removable && typeof children === 'string' ? `Remove filter: ${children}` : undefined
      }
      {...rest}
      onClick={event => {
        clickHandler?.();
        (
          rest as ButtonHTMLAttributes<HTMLButtonElement> & { onClick?: (e: typeof event) => void }
        ).onClick?.(event);
      }}
      className={cn(
        'inline-flex h-7.5 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium transition-colors duration-150',
        'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        'disabled:pointer-events-none disabled:opacity-50 [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0',
        isSelected
          ? toneClasses && active
            ? toneClasses.active
            : 'border-foreground bg-foreground text-background shadow-2xs hover:bg-foreground/90 dark:border-zinc-500/80 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-1 dark:ring-inset dark:ring-white/10 dark:hover:bg-zinc-700/85'
          : toneClasses
            ? cn('border-border bg-background text-muted-foreground', toneClasses.idle)
            : 'border-border bg-background text-muted-foreground hover:border-foreground/25 hover:bg-muted/60 hover:text-foreground',
        className
      )}
    >
      {icon && (
        <span data-chip-icon="" aria-hidden="true" className="inline-flex">
          {icon}
        </span>
      )}
      <span>{children}</span>
      {typeof count === 'number' && (
        <span
          className={cn(
            'rounded-full px-1.5 py-px text-2xs font-semibold tabular-nums',
            isSelected
              ? 'bg-background/20 text-current dark:bg-white/12'
              : 'bg-muted text-muted-foreground'
          )}
        >
          {count}
        </span>
      )}
      {removable && <X aria-hidden="true" />}
    </button>
  );
}
