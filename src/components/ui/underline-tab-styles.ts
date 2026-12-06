import { cn } from '@/lib/utils';

/** Full-width bottom-underline tab strip matching DetailTabs and Escalation Policy navigation. */
export const underlineTabNavClass = 'overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden';

export const underlineTabListClass =
  'flex w-max min-w-full flex-nowrap items-stretch justify-start gap-1 border-b border-border p-0';

export function underlineTabItemClass(
  active: boolean,
  options?: { tone?: 'danger'; compact?: boolean }
) {
  return cn(
    'group relative -mb-px inline-flex flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap font-medium',
    options?.compact ? 'h-9 px-2.5 text-xs' : 'h-10 px-3 text-xs sm:text-sm',
    'transition-colors duration-150 motion-reduce:transition-none',
    'after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors',
    active
      ? 'text-foreground after:bg-primary'
      : 'text-ink-600 dark:text-muted-foreground after:bg-transparent hover:text-foreground hover:after:bg-border',
    options?.tone === 'danger' && !active && 'hover:text-destructive',
    'focus-visible:rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset'
  );
}
