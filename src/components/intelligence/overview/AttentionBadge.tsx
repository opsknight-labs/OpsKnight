import Link from 'next/link';
import { Inbox } from 'lucide-react';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { logger } from '@/lib/logger';
import { countInsightsInboxBadge } from '@/lib/intelligence/ops-insights/view';

/**
 * Topbar link to the "Needs attention" inbox with the open-insight count. An async server component for its
 * own Suspense boundary, so the shell never waits on it. Renders nothing for roles that cannot read
 * Intelligence, while the count is zero (including when insights are off), or when the read fails.
 */
export default async function AttentionBadge({ actor }: { actor: AuthorizationActor }) {
  if (!hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_READ)) return null;
  let badge: Awaited<ReturnType<typeof countInsightsInboxBadge>>;
  try {
    badge = await countInsightsInboxBadge(actor);
  } catch (error) {
    logger.warn('[Intelligence] Needs-attention badge not shown', {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
  if (badge.count === 0) return null;
  const label = `${badge.more ? 'More than ' : ''}${badge.count} ${
    badge.count === 1 && !badge.more ? 'insight needs' : 'insights need'
  } attention`;
  return (
    <Link
      href="/intelligence"
      aria-label={label}
      title={label}
      className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-zinc-400 transition-colors hover:border-white/[0.1] hover:bg-white/[0.08] hover:text-zinc-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Inbox className="h-4 w-4" aria-hidden="true" />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 select-none items-center justify-center rounded-full bg-status-elevated px-1 text-[10px] font-bold leading-none tabular-nums text-slate-950 ring-2 ring-[#09090b]"
      >
        {badge.count}
        {badge.more && '+'}
      </span>
    </Link>
  );
}
