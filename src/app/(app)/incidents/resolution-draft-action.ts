'use server';

import * as z from 'zod/v3';
import type { ResolutionDraftResult } from '@/lib/intelligence/helpers/resolution-draft';

const incidentIdSchema = z.string().trim().min(1).max(64);

/**
 * Generates an editable resolution note draft from real incident timeline facts for a responder
 * authorized to resolve that incident. Spends zero tokens unless AI helpers are enabled and clicked.
 */
export async function draftIncidentResolutionAction(
  incidentId: unknown
): Promise<ResolutionDraftResult> {
  const parsed = incidentIdSchema.safeParse(incidentId);
  if (!parsed.success) return { ok: false, message: 'Invalid incident reference.' };

  try {
    const [{ assertCanResolveIncident, getCurrentAuthorizationActor }, { draftIncidentResolutionNote }] =
      await Promise.all([
        import('@/lib/rbac'),
        import('@/lib/intelligence/helpers/resolution-draft'),
      ]);
    await assertCanResolveIncident(parsed.data);
    const actor = await getCurrentAuthorizationActor();
    return await draftIncidentResolutionNote(actor, parsed.data);
  } catch {
    return { ok: false, message: 'Unable to draft a resolution note right now.' };
  }
}
