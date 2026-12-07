'use server';

import * as z from 'zod/v3';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import {
  explainChangeDetailRisk,
  explainChangesRisk,
} from '@/lib/intelligence/helpers/change-risk-explain';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

const changesFilterSchema = z.object({
  serviceId: z.string().trim().min(1).max(64).nullable().optional(),
  source: z.string().trim().min(1).max(120).nullable().optional(),
  risk: z.enum(['high', 'medium', 'low', 'unscored']).nullable().optional(),
  q: z.string().trim().min(1).max(100).nullable().optional(),
  window: z.enum(['24h', '7d', '30d']).optional(),
  cursor: z.string().trim().min(1).max(96).nullable().optional(),
});

const changeIdSchema = z.string().trim().min(1).max(64);

/** "Explain risky changes" on /changes: a helper, never a gate; any failure answers null. */
export async function explainChangesRiskAction(rawFilters: unknown): Promise<OnDemandDetail | null> {
  const parsed = changesFilterSchema.safeParse(rawFilters ?? {});
  if (!parsed.success) return null;
  try {
    return await explainChangesRisk(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}

/** "Why this score?" on /changes/[id]: a helper, never a gate; any failure answers null. */
export async function explainChangeDetailRiskAction(
  changeId: unknown
): Promise<OnDemandDetail | null> {
  const parsed = changeIdSchema.safeParse(changeId);
  if (!parsed.success) return null;
  try {
    return await explainChangeDetailRisk(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}
