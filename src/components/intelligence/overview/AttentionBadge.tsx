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
      className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04] text-zinc-200 transition-colors hover:border-white/[0.18] hover:bg-white/[0.09] hover:text-white focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring min-[480px]:w-auto min-[480px]:gap-1.5 min-[480px]:px-2"
    >
      <Inbox className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span
        aria-hidden="true"
        className="hidden min-[480px]:inline-flex h-4 min-w-4 select-none items-center justify-center rounded-full bg-status-elevated px-1.5 text-[10px] font-bold leading-none tabular-nums text-slate-950"
      >
        {badge.count}
        {badge.more && '+'}
      </span>
      <span
        aria-hidden="true"
        className="min-[480px]:hidden pointer-events-none absolute right-1 top-1 h-2 w-2 rounded-full bg-status-elevated ring-2 ring-[#09090b]"
      />
    </Link>
  );
}
