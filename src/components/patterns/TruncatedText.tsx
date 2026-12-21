'use client';

import {
  type ElementType,
  type HTMLAttributes,
  type ReactNode,
  useCallback,
  useRef,
  useState,
} from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/shadcn/tooltip';
import { cn } from '@/lib/utils';

type TruncatedElement =
  'span' | 'div' | 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'strong' | 'code' | 'dt' | 'dd';

export type TruncatedTextProps = Omit<HTMLAttributes<HTMLElement>, 'children'> & {
  text: string;
  /** Optional custom content to render while displaying `text` in the hover tooltip. */
  children?: ReactNode;
  /** Visible line budget before ellipsising (`1` = single line, `2` or `3` = multi-line clamp). */
  lines?: 1 | 2 | 3;
  /** Semantic HTML tag for the clipped element. */
  as?: TruncatedElement;
  /** Tooltip placement relative to the text. */
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Delay before opening the tooltip in milliseconds. */
  delayDuration?: number;
  /** Disable hover tooltip while retaining truncation classes. */
  disableTooltip?: boolean;
  /** Additional classes for the tooltip popup. */
  tooltipClassName?: string;
};

const CLAMP_CLASSES: Record<1 | 2 | 3, string> = {
  1: 'block min-w-0 truncate',
  2: 'min-w-0 line-clamp-2 break-words',
  3: 'min-w-0 line-clamp-3 break-words',
};

/**
 * Text that ellipsises at 1-3 lines; when (and only when) it overflows horizontally
 * or vertically, hovering or focusing it reveals the full text in a tooltip.
 */
export default function TruncatedText({
  text,
  children,
  lines = 1,
  as = 'span',
  side = 'top',
  delayDuration = 150,
  disableTooltip = false,
  className,
  tooltipClassName,
  ...rest
}: TruncatedTextProps) {
  const ref = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);

  const isClipped = useCallback(() => {
    const el = ref.current;
    if (!el) return false;
    return el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight;
  }, []);

  const setElementRef = useCallback((node: HTMLElement | null) => {
    ref.current = node;
  }, []);

  // eslint-disable-next-line security/detect-object-injection -- `lines` is constrained to 1 | 2 | 3
  const clampClass = CLAMP_CLASSES[lines];
  const Tag = as as ElementType;
  const content = children ?? text;

  if (disableTooltip || !text) {
    return (
      <Tag ref={setElementRef} className={cn(clampClass, className)} {...rest}>
        {content}
      </Tag>
    );
  }

  return (
    <TooltipProvider delayDuration={delayDuration}>
      <Tooltip open={open} onOpenChange={next => setOpen(Boolean(next && isClipped()))}>
        <TooltipTrigger asChild>
          <Tag ref={setElementRef} className={cn(clampClass, className)} {...rest}>
            {content}
          </Tag>
        </TooltipTrigger>
        <TooltipContent
          side={side}
          className={cn(
            'z-1070 max-w-sm whitespace-normal break-words text-left font-normal normal-case tracking-normal leading-relaxed shadow-lg',
            tooltipClassName
          )}
        >
          {text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
