'use server';

import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { prioritizeActionItems } from '@/lib/intelligence/helpers/action-items-prioritize';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

/** "Prioritize follow-ups": a helper, never a gate; any failure answers null. */
export async function prioritizeActionItemsAction(): Promise<OnDemandDetail | null> {
  try {
    return await prioritizeActionItems(await getCurrentAuthorizationActor());
  } catch {
    return null;
  }
}
