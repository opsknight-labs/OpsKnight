'use client';

import { MessageSquare } from 'lucide-react';
import { openSquire } from '@/components/squire/squire-bus';
import { cn } from '@/lib/utils';

type AskSquireQuestionProps = {
  assistantName: string;
  question: string;
  label?: string;
  subject?: string;
  incidentId?: string;
  /** 'hero' uses high-contrast light text and zinc borders for dark PageHeader surfaces. */
  surface?: 'default' | 'hero';
  className?: string;
};

/**
 * Quiet Control Room trigger that pre-fills the assistant composer without sending automatically,
 * so the user reviews the prompt before any tokens are spent.
 */
export default function AskSquireQuestion({
  assistantName,
  question,
  label,
  subject,
  incidentId,
  surface = 'default',
  className,
}: AskSquireQuestionProps) {
  const buttonText = label ?? `Ask ${assistantName}`;
  const ariaLabel = subject ? `Ask ${assistantName} about ${subject}` : buttonText;

  return (
    <button
      type="button"
      onClick={() =>
        openSquire({
          question: question.slice(0, 400),
          ...(incidentId ? { incidentId } : {}),
        })
      }
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2',
        surface === 'hero'
          ? 'h-11 sm:h-9 border-zinc-700/80 bg-zinc-800/90 text-zinc-100 hover:bg-zinc-700 hover:text-white focus-visible:ring-zinc-400 focus-visible:ring-offset-zinc-950'
          : 'h-8 border-border bg-background text-foreground hover:bg-muted/60 focus-visible:ring-ring',
        className
      )}
    >
      <MessageSquare className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
      <span>{buttonText}</span>
    </button>
  );
}
