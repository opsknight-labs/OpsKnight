import 'server-only';
import prisma from '@/lib/prisma';
import { CAPABILITIES } from '@/lib/authorization';
import { incidentReadWhere } from '@/lib/authorization-filters';
import { actorHasCapability, type AuthorizationActor } from '@/lib/authorization-policy';
import { changeReadWhere } from '../lists/changes';
import { opsHelpersOn, phraseOnDemand } from './on-demand';

export const RESOLUTION_DRAFT_PROMPT = { id: 'incidents.resolution-draft', version: 1 } as const;
const MAX_RESOLUTION_CHARS = 1000;

const INSTRUCTION =
  'Draft a concise 1-2 sentence incident resolution note for the resolution form using only the timeline facts provided (duration, runbook status, responder notes, preceding changes). Never claim recovery was confirmed or monitoring metrics stabilized unless explicitly stated in notes, and never claim a preceding change was investigated unless stated. Keep under 600 characters, plain text only, no markdown headings.';

export type ResolutionFactsInput = {
  title: string;
  serviceName: string;
  durationMinutes: number | null;
  notes: string[];
  runbooks: Array<{ name: string; status: string }>;
  recentChanges: Array<{ summary: string; version: string | null }>;
};

const cleanSnippet = (value: string, max = 180) =>
  value
    .replace(/\s+/g, ' ')
    .replace(/[#*_`>]/g, '')
    .trim()
    .slice(0, max);

/**
 * Zero-token deterministic resolution summary built from verified incident duration, notes,
 * executed runbooks, and preceding changes.
 */
export function buildDeterministicResolutionDraft(input: ResolutionFactsInput): string {
  const durationLabel =
    input.durationMinutes !== null ? `${Math.max(1, Math.round(input.durationMinutes))}m` : null;
  const succeeded = input.runbooks.find(rb => rb.status === 'SUCCEEDED');

  if (!succeeded && input.notes.length === 0 && input.recentChanges.length === 0) {
    const durationText = durationLabel ? ` (open ${durationLabel})` : '';
    return `No responder notes, runbooks, or preceding changes were recorded on the timeline for "${cleanSnippet(input.title, 100)}" on ${input.serviceName}${durationText} — describe the fix applied before resolving.`.slice(
      0,
      MAX_RESOLUTION_CHARS
    );
  }

  const durationPart = durationLabel ? ` after ${durationLabel}` : '';
  const sentences: string[] = [
    `Resolved "${cleanSnippet(input.title, 100)}" on ${input.serviceName}${durationPart}.`,
  ];

  if (succeeded) {
    sentences.push(`Executed runbook: ${cleanSnippet(succeeded.name, 80)}.`);
  }

  if (input.notes.length > 0) {
    sentences.push(`Operator notes: ${cleanSnippet(input.notes[0], 220)}.`);
  } else if (input.recentChanges.length > 0) {
    const chg = input.recentChanges[0];
    sentences.push(
      `Preceding change recorded: ${cleanSnippet(chg.summary, 100)}${chg.version ? ` (${chg.version})` : ''}. Add root cause or fix details before resolving.`
    );
  }

  return sentences.join(' ').slice(0, MAX_RESOLUTION_CHARS);
}

export type ResolutionDraftResult =
  | { ok: true; text: string; source: 'ai' | 'timeline' }
  | { ok: false; message: string };

/**
 * Generates an editable resolution note from the incident's real timeline facts.
 * Zero tokens when AI helpers are off; falls back cleanly to deterministic draft on AI failure.
 */
export async function draftIncidentResolutionNote(
  actor: AuthorizationActor,
  incidentId: string,
  now: Date = new Date()
): Promise<ResolutionDraftResult> {
  if (actor.status !== 'ACTIVE') {
    return { ok: false, message: 'Active session required to draft resolution notes.' };
  }

  const incident = await prisma.incident.findFirst({
    where: { AND: [{ id: incidentId }, incidentReadWhere(actor)] },
    select: {
      id: true,
      title: true,
      createdAt: true,
      serviceId: true,
      service: { select: { name: true } },
    },
  });
  if (!incident) {
    return { ok: false, message: 'Incident not found or outside your visibility scope.' };
  }

  const lookbackStart = new Date(incident.createdAt.getTime() - 24 * 3_600_000);
  const changeAccess = actorHasCapability(actor, CAPABILITIES.INTELLIGENCE_SUGGESTIONS_READ)
    ? changeReadWhere(actor)
    : null;
  const [notes, runbookExecutions, recentChanges] = await Promise.all([
    prisma.incidentNote.findMany({
      where: { incidentId: incident.id, userId: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 3,
      select: { content: true },
    }),
    prisma.runbookExecution.findMany({
      where: { incidentId: incident.id, status: { in: ['SUCCEEDED', 'FAILED'] } },
      orderBy: [{ createdAt: 'desc' }],
      take: 2,
      select: { status: true, runbook: { select: { name: true } } },
    }),
    changeAccess
      ? prisma.changeEvent.findMany({
          where: {
            AND: [
              {
                serviceId: incident.serviceId,
                occurredAt: { gte: lookbackStart, lte: incident.createdAt },
              },
              changeAccess,
            ],
          },
          orderBy: [{ occurredAt: 'desc' }],
          take: 2,
          select: { summary: true, version: true },
        })
      : Promise.resolve([]),
  ]);

  const durationMinutes = Math.max(1, (now.getTime() - incident.createdAt.getTime()) / 60_000);
  const factsInput: ResolutionFactsInput = {
    title: incident.title,
    serviceName: incident.service.name,
    durationMinutes,
    notes: notes.map(n => n.content),
    runbooks: runbookExecutions.map(r => ({ name: r.runbook.name, status: r.status })),
    recentChanges,
  };

  const deterministic = buildDeterministicResolutionDraft(factsInput);

  if (await opsHelpersOn().catch(() => false)) {
    const factLines = [
      `Incident: ${cleanSnippet(factsInput.title, 140)}`,
      `Service: ${factsInput.serviceName}`,
      `Duration: ${Math.round(durationMinutes)} minutes`,
      factsInput.runbooks.length
        ? `Runbooks: ${factsInput.runbooks.map(r => `${cleanSnippet(r.name, 60)} (${r.status})`).join(', ')}`
        : '',
      factsInput.notes.length
        ? `Latest responder notes: ${factsInput.notes.map(n => cleanSnippet(n, 200)).join(' | ')}`
        : '',
      factsInput.recentChanges.length
        ? `Preceding changes: ${factsInput.recentChanges.map(c => cleanSnippet(c.summary, 100)).join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const phrasing = await phraseOnDemand(actor, {
      feature: 'incidents.resolution-draft',
      capability: 'SUMMARIZE',
      prompt: RESOLUTION_DRAFT_PROMPT,
      instruction: INSTRUCTION,
      facts: factLines,
      scope: `user:${actor.id}`,
      // Titles and responder notes are free text and may mention people.
      dataClass: 'PERSONAL',
    });

    if (phrasing) {
      return {
        ok: true,
        text: phrasing.trim().slice(0, MAX_RESOLUTION_CHARS),
        source: 'ai',
      };
    }
  }

  return { ok: true, text: deterministic, source: 'timeline' };
}
