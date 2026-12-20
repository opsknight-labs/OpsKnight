'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/shadcn/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/shadcn/sheet';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { heroPrimaryActionClass } from '@/components/patterns/PageHeader';

export { heroPrimaryActionClass };

/** Sync creation drawer visibility with both SSR `defaultOpen` and reactive `?create=1` URL state. */
export function useCreateParamState(defaultOpen = false): [boolean, (open: boolean) => void] {
  const searchParams = useSearchParams();
  // Outside App Router context (e.g. unit tests without a router provider), fall back to `defaultOpen`.
  const createSignal = searchParams !== null ? searchParams.get('create') === '1' : defaultOpen;
  const [open, setOpen] = useState(defaultOpen || createSignal);
  const [syncedCreateSignal, setSyncedCreateSignal] = useState(createSignal);

  if (syncedCreateSignal !== createSignal) {
    setSyncedCreateSignal(createSignal);
    setOpen(createSignal);
  }

  const onOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('create')) {
        url.searchParams.delete('create');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    }
  }, []);

  return [open, onOpenChange];
}

export type HeroCreateSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerLabel: string;
  triggerIcon?: ReactNode;
  triggerClassName?: string;
  trigger?: ReactNode;
  title: string;
  description: string;
  icon?: ReactNode;
  dismissDisabled?: boolean;
  sheetClassName?: string;
  children: ReactNode;
};

export function HeroCreateSheet({
  open,
  onOpenChange,
  triggerLabel,
  triggerIcon,
  triggerClassName,
  trigger,
  title,
  description,
  dismissDisabled = false,
  sheetClassName,
  children,
}: HeroCreateSheetProps) {
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next && dismissDisabled) return;
      onOpenChange(next);
    },
    [dismissDisabled, onOpenChange]
  );

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        {trigger ?? (
          <Button type="button" size="sm" className={cn(heroPrimaryActionClass, triggerClassName)}>
            {triggerIcon ?? <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
            <span>{triggerLabel}</span>
          </Button>
        )}
      </SheetTrigger>
      <SheetContent
        side="right"
        className={cn(
          'flex w-full flex-col gap-0 overflow-hidden border-0 bg-card p-0 text-card-foreground sm:inset-y-3 sm:right-3 sm:h-[calc(100dvh-1.5rem)] sm:max-w-[480px] sm:rounded-lg sm:border sm:border-border sm:shadow-2xl',
          sheetClassName
        )}
      >
        <SheetHeader className="shrink-0 space-y-1 border-b border-border bg-card px-5 py-4 pr-12 text-left sm:px-6">
          <SheetTitle className="text-[15px] font-semibold tracking-tight text-foreground">
            {title}
          </SheetTitle>
          <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </SheetDescription>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}
