'use server';

import * as z from 'zod/v3';
import prisma from '@/lib/prisma';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { draftRunbookSteps } from '@/lib/intelligence/helpers/runbook-draft';
import type { RunbookStepDefinition } from '@/lib/runbooks/types';

const requestSchema = z.object({
  runbookId: z.string().trim().min(1).max(64),
  description: z.string().trim().min(1).max(600),
  existingKeys: z.array(z.string().max(80)).max(200),
});

/**
 * Drafts non-persisted workflow steps into the runbook builder. Uses AI phrasing when helpers and
 * AI are enabled, and deterministic rules otherwise. Never modifies saved versions.
 */
export async function draftRunbookStepsAction(
  runbookId: unknown,
  input: unknown
): Promise<{ steps: RunbookStepDefinition[]; source: 'ai' | 'rules' } | null> {
  const parsed = requestSchema.safeParse({
    runbookId,
    ...(typeof input === 'object' && input !== null ? input : {}),
  });
  if (!parsed.success) return null;

  try {
    const actor = await getCurrentAuthorizationActor();
    if (actor.status !== 'ACTIVE' || !actorHasCapability(actor, CAPABILITIES.RUNBOOK_MANAGE)) {
      return null;
    }
    const runbook = await prisma.runbook.findUnique({
      where: { id: parsed.data.runbookId },
      select: { name: true },
    });
    if (!runbook) return null;
    return await draftRunbookSteps(actor, {
      runbookName: runbook.name,
      description: parsed.data.description,
      existingKeys: parsed.data.existingKeys,
    });
  } catch {
    return null;
  }
}
