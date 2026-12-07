import type { AuthorizationActor } from '@/lib/authorization-policy';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import { buildCatchUp } from '@/lib/intelligence/squire/catch-up';
import ShiftHandoffTile from './ShiftHandoffTile';

const TWENTY_FOUR_HOURS_MS = 24 * 3_600_000;

/**
 * Zero-token shift handoff summary shown in the right rail only when the signed-in responder is
 * actively on call, starts a shift within 24 hours, or has assigned/mentioned work to catch up on.
 */
export default async function ShiftHandoffSection({ actor }: { actor: AuthorizationActor }) {
  const [catchUp, aiStatus] = await Promise.all([
    buildCatchUp(actor).catch(() => null),
    getAiPublicStatus().catch(() => null),
  ]);
  if (!catchUp) return null;

  const nowMs = new Date(catchUp.until).getTime();
  const startsSoon =
    catchUp.nextShift &&
    new Date(catchUp.nextShift.start).getTime() - nowMs <= TWENTY_FOUR_HOURS_MS;
  const relevant =
    Boolean(catchUp.onCallNow) ||
    Boolean(startsSoon) ||
    catchUp.assignedToMe.length > 0 ||
    catchUp.notesMentioningMe.length > 0;

  if (!relevant) return null;

  return (
    <ShiftHandoffTile
      catchUp={catchUp}
      squireEnabled={Boolean(aiStatus?.squireEnabled)}
      assistantName={aiStatus?.squireName ?? 'Squire'}
    />
  );
}
