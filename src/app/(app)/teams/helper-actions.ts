'use server';

import * as z from 'zod/v3';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { explainTeam } from '@/lib/intelligence/helpers/team-explain';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

const idSchema = z.string().trim().min(1).max(64);

/** On-demand team health summary; answers null on error or unauthorized access. */
export async function explainTeamAction(id: unknown): Promise<OnDemandDetail | null> {
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return null;
  try {
    return await explainTeam(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}
