import 'server-only';
import prisma from '@/lib/prisma';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { incidentReadWhere } from '@/lib/authorization-filters';
import { AppError } from '@/lib/errors';

/** Answer usefulness is distinct from mapping correctness; ratings never alter binding confidence. */
export type AutoInvestigationVerdict = 'HELPFUL' | 'NOT_HELPFUL';

export async function recordAutoInvestigationFeedback(
  actor: AuthorizationActor,
  incidentId: string,
  verdict: AutoInvestigationVerdict
): Promise<void> {
  if (!hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_SUGGESTIONS_READ))
    throw new AppError({ code: 'AUTHORIZATION_DENIED' });
  const incident = await prisma.incident.findFirst({
    where: { AND: [{ id: incidentId }, incidentReadWhere(actor)] },
    select: { id: true, serviceId: true },
  });
  if (!incident) throw new AppError({ code: 'RESOURCE_NOT_FOUND' });
  const decision = await prisma.autoInvestigationDecision.findFirst({
    where: { incidentId, mode: 'ON', completedAt: { not: null }, ranDepth: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, feedback: true },
  });
  if (!decision) throw new AppError({ code: 'RESOURCE_NOT_FOUND' });
  await prisma.autoInvestigationDecision.update({
    where: { id: decision.id },
    data: { feedback: verdict, feedbackById: actor.id, feedbackAt: new Date() },
  });
}
