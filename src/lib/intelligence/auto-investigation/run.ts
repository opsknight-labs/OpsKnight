import { evidenceCoverage } from './coverage';
import { kumaContext } from '@/lib/integrations/uptime-kuma-context';
import 'server-only';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { addOperationalMetric } from '@/lib/metrics/operational/registry';
import { dbNow, withDbBudget } from '../jobs/db-budget';
import { deferWorkItem, WORK_KINDS, type ClaimedWorkItem } from '../jobs/work-queue';
import { resolveEffectivePolicy } from '../settings/service';
import { getAiSettings } from '../ai/settings';
import { PROACTIVE_LIMITS } from '../memory/contract';
import { investigateIncident } from '../memory/proactive-investigation';
import { writeProactiveNote } from '../memory/proactive';
import { investigationContentSchema, type InvestigationContent } from '../memory/proactive-content';
import {
  assessedSince,
  hasNewSignals,
  nextInvestigationContent,
  readNewSignals,
  reassessmentsToday,
  signalLines,
  withAttempt,
} from '../memory/proactive-live';
import {
  MATCH_TRIGGERS,
  estimatedTokens,
  parseDefinition,
  usesModel,
  type Depth,
  type RuleAction,
  type Trigger,
} from './contract';
import { classificationTrigger, selectRule, type PolicyLink } from './evaluate';
import { buildFacts, loadIncidentForFacts, leadAlert } from './facts';
import { getPolicy, policyChain } from './policy';
import {
  collectEvidence,
  evidencePackSchema,
  type EvidenceDependencies,
  type EvidencePack,
} from './evidence';
import { readVerdict, readVerdictReason, renderSummary, synthesizeSummary } from './synthesize';
import {
  DELIVERY_RETRY_MAX_ATTEMPTS,
  deliverAutoInvestigation,
  destinationEndpointDigest,
  destinationKey,
  findLatestDeliveryDecisionId,
  initialDeliveryReceipt,
  isDeliveryReceiptOutstanding,
  isRetryableDestination,
  nextDeliveryRetryAt,
  persistDeliveryReceipt,
  readDeliveryReceipt,
  readDeliverySnapshot,
  supersedePriorDeliveries,
  suppressDisallowedDeliveryTargets,
  type DeliveryInput,
  type DeliveryReceipt,
  type DeliveryTarget,
} from './deliver';
import {
  ABANDONED_AFTER_MS,
  AUTO_INVESTIGATION_BUDGET_MS,
  correlatedRun,
  reconcileWaitingOrDedupedRun,
} from './linked-recovery';
import {
  admitAutoRun,
  currentActiveRuleForScope,
  lockAdmissionScopes,
  microsPerToken,
  spentOnIncident,
} from './admission';
import { EVIDENCE_NOTE_KIND } from './view';

type Budget = { maxDbMs: number };
type DbClient = Prisma.TransactionClient | typeof prisma;

export { AUTO_INVESTIGATION_BUDGET_MS };

/**
 * The AUTO_INVESTIGATION lane job: decide (policy), then gather evidence (no model), then summarise or
 * investigate as the matched rule allows, within its budget, then deliver. Never on the paging path; the
 * ingestion side only enqueues. Every decision is recorded (SHADOW too), so administrators can see and simulate
 * what the rules do. Idempotent per incident: a later pass acts only on something new (a reopen, a raised
 * urgency or priority, or new signals for a live re-assessment).
 */

export type AutoInvestigationOutcome = 'ran' | 'shadow' | 'waiting' | 'deduped' | 'skipped' | 'off';

const INVESTIGATION_DEADLINE_MS = 150_000;
/** An escalating summary below this top confidence hands over to the full investigation. */
const ESCALATE_BELOW = 0.5;

export interface RunDependencies extends EvidenceDependencies {
  now?: () => Date;
  beforeReserveLock?: () => Promise<void>;
}

const metric = (mode: string, depth: string, outcome: string) => {
  try {
    addOperationalMetric('opsknight_squire_auto_investigations_total', 1, { mode, depth, outcome });
  } catch {
    // Metrics never break the lane.
  }
};

/**
 * Conclusion reuse: a recent run on another incident of the same service, opened by the same alert fingerprint,
 * whose evidence says the same thing (equal pack digest). Its conclusion is reused instead of paying again.
 */
async function reusableConclusion(
  incidentId: string,
  serviceId: string,
  teamId: string | null,
  fingerprint: string | null,
  digest: string,
  windowMinutes: number,
  now: Date,
  requiredDepth?: Depth
): Promise<{ incidentId: string; content: InvestigationContent } | null> {
  if (!fingerprint || windowMinutes <= 0) return null;
  const since = new Date(now.getTime() - windowMinutes * 60_000);
  const peers = await prisma.alert.findMany({
    where: {
      serviceId,
      fingerprintHash: fingerprint,
      createdAt: { gte: since },
      incidentId: { not: incidentId },
    },
    distinct: ['incidentId'],
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: { incidentId: true },
  });
  const ids = peers.flatMap(row => (row.incidentId ? [row.incidentId] : []));
  if (!ids.length) return null;
  const [notes, decisions, latestBinding, latestConnection] = await Promise.all([
    prisma.squireProactiveNote.findMany({
      where: {
        incidentId: { in: ids },
        kind: { in: [EVIDENCE_NOTE_KIND, 'INVESTIGATION'] },
        updatedAt: { gte: since },
      },
      select: { incidentId: true, kind: true, content: true, updatedAt: true },
    }),
    prisma.autoInvestigationDecision.findMany({
      where: { incidentId: { in: ids }, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      select: { incidentId: true, outcome: true },
    }),
    prisma.telemetryBinding
      ?.findFirst?.({
        where: { serviceId },
        orderBy: { updatedAt: 'desc' },
        select: { updatedAt: true },
      })
      ?.catch(() => null) ?? Promise.resolve(null),
    prisma.observabilityConnection
      ?.findFirst?.({
        where: {
          OR: [
            { telemetryBindings: { some: { serviceId } } },
            { allowedTeamIds: { isEmpty: true } },
            ...(teamId ? [{ allowedTeamIds: { has: teamId } }] : []),
          ],
        },
        orderBy: { updatedAt: 'desc' },
        select: { updatedAt: true },
      })
      ?.catch(() => null) ?? Promise.resolve(null),
  ]);
  const latestDecisionByIncident = new Map<string, string>();
  for (const row of decisions) {
    if (!latestDecisionByIncident.has(row.incidentId)) {
      latestDecisionByIncident.set(row.incidentId, row.outcome);
    }
  }
  const latestConfigMs = Math.max(
    latestBinding?.updatedAt?.getTime() ?? 0,
    latestConnection?.updatedAt?.getTime() ?? 0
  );
  for (const id of ids) {
    const decisionOutcome = latestDecisionByIncident.get(id);
    // Never reuse unavailable, error, evidence-only, or degraded fallback outcomes across incidents.
    if (decisionOutcome !== 'DONE' && decisionOutcome !== 'REUSED') continue;
    const evidence = notes.find(note => note.incidentId === id && note.kind === EVIDENCE_NOTE_KIND);
    const conclusion = notes.find(note => note.incidentId === id && note.kind === 'INVESTIGATION');
    if (latestConfigMs > 0 && (!conclusion || conclusion.updatedAt.getTime() < latestConfigMs)) {
      continue;
    }
    const sameEvidence =
      evidence &&
      typeof evidence.content === 'object' &&
      evidence.content !== null &&
      Reflect.get(evidence.content, 'digest') === digest;
    const parsed = conclusion ? investigationContentSchema.safeParse(conclusion.content) : null;
    if (
      requiredDepth === 'INVESTIGATE' &&
      parsed?.success &&
      parsed.data.auto?.depth !== 'INVESTIGATE'
    ) {
      continue;
    }
    if (sameEvidence && parsed?.success && parsed.data.auto && !parsed.data.partial)
      return { incidentId: id, content: parsed.data };
  }
  return null;
}

/** An OpsKnight service name as tools usually spell it: "Checkout API" → "checkout-api". */
export const serviceSlug = (name: string | null | undefined): string | null => {
  const slug = (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 128);
  return slug || null;
};

/** Reconciles an outstanding delivery receipt against current policy rules and retries allowed targets. */
async function reconcilePendingDelivery(input: {
  incident: { id: string; title: string };
  deliveryDecision: {
    id: string;
    scopeKey: string | null;
    ruleId: string | null;
    ranDepth: string | null;
    outcome: string;
    facts: unknown;
  } | null;
  chain: readonly PolicyLink[];
  intelligenceOff: boolean;
  existingNote: ReturnType<typeof investigationContentSchema.safeParse> | null | undefined;
  now: Date;
  forceDueCheck: boolean;
}): Promise<void> {
  const { deliveryDecision, chain, intelligenceOff, existingNote, now, forceDueCheck } = input;
  const priorReceipt = deliveryDecision ? readDeliveryReceipt(deliveryDecision.facts) : null;
  if (!deliveryDecision || !isDeliveryReceiptOutstanding(priorReceipt, now, forceDueCheck)) {
    return;
  }
  const activeRule = intelligenceOff
    ? null
    : currentActiveRuleForScope(chain, deliveryDecision.scopeKey, deliveryDecision.ruleId);
  const deliveryPlan = activeRule?.rule.action.delivery?.targets.length
    ? activeRule.rule.action.delivery
    : null;
  const reconciledReceipt = suppressDisallowedDeliveryTargets(
    priorReceipt,
    deliveryPlan,
    intelligenceOff ? 'intelligence_off' : 'policy_disabled',
    now
  );
  const retryTargets = new Set<DeliveryTarget>(
    reconciledReceipt.destinations
      .filter(dest => isRetryableDestination(dest, reconciledReceipt.pendingDispatch))
      .map(dest => dest.target)
  );
  if (deliveryPlan && retryTargets.size) {
    const snapshot = readDeliverySnapshot(deliveryDecision.facts);
    const parsedPack = snapshot
      ? null
      : await prisma.squireProactiveNote
          .findUnique({
            where: { incidentId_kind: { incidentId: input.incident.id, kind: EVIDENCE_NOTE_KIND } },
            select: { content: true },
          })
          .then(noteRow => (noteRow ? evidencePackSchema.safeParse(noteRow.content) : null));
    const depth =
      deliveryDecision.ranDepth === 'INVESTIGATE' ||
      deliveryDecision.ranDepth === 'SUMMARY' ||
      deliveryDecision.ranDepth === 'EVIDENCE'
        ? (deliveryDecision.ranDepth as Depth)
        : 'EVIDENCE';
    const evidenceOnlyDecision =
      deliveryDecision.outcome.startsWith('EVIDENCE_ONLY') ||
      deliveryDecision.outcome.startsWith('EMPTY') ||
      depth === 'EVIDENCE';
    const noteMatchesDecision = Boolean(
      !evidenceOnlyDecision &&
      existingNote?.success &&
      (!existingNote.data.auto?.decisionId ||
        existingNote.data.auto.decisionId === deliveryDecision.id)
    );
    await deliverAndRecordReceipt(deliveryDecision.id, deliveryDecision.facts, {
      incidentId: input.incident.id,
      decisionId: deliveryDecision.id,
      title: input.incident.title,
      depth,
      plan: deliveryPlan,
      answer: evidenceOnlyDecision
        ? null
        : snapshot
          ? snapshot.answer
          : noteMatchesDecision && existingNote?.success
            ? chatSafeAnswer(existingNote.data)
            : null,
      pack: snapshot ? snapshot.pack : parsedPack?.success ? parsedPack.data : null,
      revision:
        reconciledReceipt.revision ??
        (noteMatchesDecision && existingNote?.success ? existingNote.data.revision : undefined) ??
        1,
      ...(snapshot?.verdictReason ? { verdictReason: snapshot.verdictReason } : {}),
      ...(snapshot?.fellBackToBrief ? { fellBackToBrief: true } : {}),
      onlyTargets: retryTargets,
      priorDestinations: reconciledReceipt.destinations,
      attempt: reconciledReceipt.attempts + 1,
      now,
    });
  } else {
    await persistDeliveryReceipt(deliveryDecision.id, deliveryDecision.facts, reconciledReceipt);
  }
}

/** A workspace-wide run's findings stay on the incident page (checked per viewer); chat gets the link only. */
const chatSafeAnswer = (content: InvestigationContent | null | undefined) =>
  content && content.readScope !== 'WORKSPACE' ? content.answer : null;

function outcomeVerdictFields(
  content: InvestigationContent | null,
  pack: EvidencePack | null,
  fallback: string | null,
  initialDelivery: DeliveryReceipt | null
) {
  const fellBackToBrief = Boolean(fallback && content);
  const verdictMeta = content ? readVerdict(content.answer) : null;
  const verdictReason =
    content && verdictMeta?.inconclusive ? readVerdictReason(content.answer) : null;
  return {
    verdictReason,
    fellBackToBrief,
    facts: {
      ...(pack ? { evidenceQuality: evidenceCoverage(pack) } : {}),
      ...(content && verdictMeta
        ? {
            verdict: {
              ...verdictMeta,
              ...(verdictReason ? { reason: verdictReason } : {}),
              ...(fellBackToBrief ? { fallback, fellBackToBrief: true } : {}),
            },
          }
        : {}),
      ...(initialDelivery
        ? {
            delivery: initialDelivery,
            deliverySnapshot: {
              answer: chatSafeAnswer(content),
              pack: pack ?? null,
              ...(verdictReason ? { verdictReason } : {}),
              ...(fellBackToBrief ? { fellBackToBrief: true } : {}),
            },
          }
        : {}),
    },
  };
}

async function deliverAndRecordReceipt(
  decisionId: string,
  baseFacts: unknown,
  input: DeliveryInput
): Promise<DeliveryReceipt> {
  const now = input.now ?? new Date();
  const attempt = input.attempt ?? 1;
  let receipt: DeliveryReceipt;
  try {
    receipt = await deliverAutoInvestigation({ ...input, now, attempt });
  } catch (error) {
    const errorName = error instanceof Error ? error.name : 'error';
    logger.warn('[Squire] Auto-investigation delivery failed', { error: errorName });
    const iso = now.toISOString();
    const priorMap = new Map((input.priorDestinations ?? []).map(item => [item.target, item]));
    const destinations = input.plan.targets.map(target => {
      const prior = priorMap.get(target);
      if (input.onlyTargets && !input.onlyTargets.has(target) && prior) return prior;
      const endpointDigest = prior?.endpointDigest ?? destinationEndpointDigest(target, input.plan);
      return {
        target,
        idempotencyKey:
          prior?.idempotencyKey ??
          destinationKey(input.incidentId, decisionId, target, endpointDigest),
        endpointDigest,
        ...(prior?.emailHashes ? { emailHashes: prior.emailHashes } : {}),
        status: 'failed' as const,
        error: errorName,
        attempts: attempt,
        updatedAt: iso,
      };
    });
    receipt = {
      decisionId,
      outcome: 'failed',
      destinations,
      hasFailed: true,
      pendingDispatch: false,
      attempts: attempt,
      nextRetryAt: attempt < DELIVERY_RETRY_MAX_ATTEMPTS ? nextDeliveryRetryAt(now, attempt) : null,
      revision: input.revision,
    };
  }
  await persistDeliveryReceipt(decisionId, baseFacts, receipt);
  return receipt;
}

async function resolveIncidentResolutionHints(
  incident: NonNullable<Awaited<ReturnType<typeof loadIncidentForFacts>>>,
  extraction: ReturnType<typeof parseDefinition>['extraction']
): Promise<Parameters<typeof collectEvidence>[0]['resolution']> {
  const facts = buildFacts(incident, 'CREATED', extraction);
  const kuma =
    facts.source === 'UPTIME_KUMA'
      ? kumaContext(
          (leadAlert(incident.alerts)?.payload as { custom_details?: unknown } | undefined)
            ?.custom_details
        )
      : null;
  const telemetryService =
    kuma && facts.serviceName === kuma.monitorName ? kuma.service : facts.serviceName;
  const [alias, service] = await Promise.all([
    prisma.catalogServiceAlias.findFirst({
      where: { serviceId: incident.serviceId },
      orderBy: { name: 'asc' },
      select: { name: true },
    }),
    prisma.service.findUnique({
      where: { id: incident.serviceId },
      select: { name: true },
    }),
  ]);
  return {
    service: telemetryService ?? alias?.name ?? serviceSlug(service?.name) ?? null,
    alternates: [alias?.name, serviceSlug(service?.name)].filter(
      (name): name is string => Boolean(name) && name !== facts.serviceName
    ),
    env: facts.environment,
    entity: facts.entity,
    source: facts.source,
  };
}

export async function runAutoInvestigation(
  item: Pick<ClaimedWorkItem, 'subjectKey' | 'generation' | 'force'>,
  budget: Budget,
  signal?: AbortSignal,
  deps: RunDependencies = {}
): Promise<AutoInvestigationOutcome> {
  const incidentId = item.subjectKey;
  const startedAt = deps.now?.() ?? new Date();
  const deadline = startedAt.getTime() + INVESTIGATION_DEADLINE_MS;
  const loaded = await withDbBudget(budget, async tx => {
    const incident = await loadIncidentForFacts(tx, incidentId);
    if (!incident) return null;
    const decisionSelect = {
      id: true,
      createdAt: true,
      urgency: true,
      priority: true,
      trigger: true,
      outcome: true,
      linkedIncidentId: true,
      scopeKey: true,
      ruleId: true,
      depth: true,
      ranDepth: true,
      facts: true,
    } as const;
    const [now, chain, workspace, previous, note] = await Promise.all([
      deps.now ? Promise.resolve(deps.now()) : dbNow(tx),
      policyChain(incident.serviceId, incident.teamId, tx),
      getPolicy('WORKSPACE', tx),
      tx.autoInvestigationDecision.findFirst({
        where: { incidentId },
        orderBy: { createdAt: 'desc' },
        select: decisionSelect,
      }),
      tx.squireProactiveNote.findUnique({
        where: { incidentId_kind: { incidentId, kind: 'INVESTIGATION' } },
        select: { content: true, mode: true, model: true, createdAt: true, updatedAt: true },
      }),
    ]);
    const deliveryDecision =
      previous && readDeliveryReceipt(previous.facts)
        ? previous
        : previous
          ? await findLatestDeliveryDecisionId(tx, incidentId).then(id =>
              id
                ? tx.autoInvestigationDecision.findUnique({
                    where: { id },
                    select: decisionSelect,
                  })
                : null
            )
          : null;
    const reopened = previous
      ? Boolean(
          await tx.incidentEvent.findFirst({
            where: { incidentId, type: 'REOPENED', createdAt: { gt: previous.createdAt } },
            select: { id: true },
          })
        )
      : false;
    return { incident, now, chain, workspace, previous, deliveryDecision, note, reopened };
  });
  if (!loaded) return 'skipped';
  const { incident, now, chain, previous, deliveryDecision, note } = loaded;
  // Close runs whose process died (deploy, OOM, reclaim) so they stop blocking dedup and counting as in flight.
  await prisma.autoInvestigationDecision.updateMany({
    where: {
      incidentId,
      outcome: 'RUNNING',
      createdAt: { lt: new Date(now.getTime() - ABANDONED_AFTER_MS) },
    },
    data: { outcome: 'ABANDONED', completedAt: now },
  });
  const open = incident.status === 'OPEN' || incident.status === 'ACKNOWLEDGED';
  const existing = note ? investigationContentSchema.safeParse(note.content) : null;
  const auto = existing?.success ? existing.data.auto : undefined;

  const extraction = parseDefinition(loaded.workspace?.definition ?? {}).extraction;

  const linkedResolution = await reconcileWaitingOrDedupedRun(previous ?? null, {
    now,
    force: item.force,
    reopened: loaded.reopened,
  });
  if (linkedResolution === 'deduped') return 'deduped';
  if (linkedResolution === 'waiting') return 'waiting';
  const linkedRecoveryDue = linkedResolution === 'recover';

  const computedTrigger = classificationTrigger(incident, previous, loaded.reopened, now, {
    abandonedAfterMs: ABANDONED_AFTER_MS,
    linkedRecoveryDue,
  });
  const forcedTrigger: Trigger =
    previous && (MATCH_TRIGGERS as readonly string[]).includes(previous.trigger)
      ? (previous.trigger as Trigger)
      : 'CREATED';
  const trigger =
    item.force && (!computedTrigger || computedTrigger === 'CHANGED')
      ? forcedTrigger
      : computedTrigger;
  const intelligenceOff =
    (await resolveEffectivePolicy(incident.serviceId)).effectiveMode === 'OFF';
  const processPendingDeliveryRetry = (forceDueCheck: boolean) =>
    reconcilePendingDelivery({
      incident: { id: incidentId, title: incident.title },
      deliveryDecision,
      chain,
      intelligenceOff,
      existingNote: existing,
      now,
      forceDueCheck,
    });

  if (trigger === null) {
    await processPendingDeliveryRetry(false);
    const retireNote = async () => {
      if (!auto || !existing?.success || !note || auto.action.reassess.mode === 'OFF') return;
      const retired: InvestigationContent = {
        ...existing.data,
        auto: {
          ...auto,
          action: {
            ...auto.action,
            reassess: { ...auto.action.reassess, mode: 'OFF' },
          },
        },
      };
      await withDbBudget(budget, tx =>
        writeProactiveNote(tx, {
          incidentId,
          kind: 'INVESTIGATION',
          generation: item.generation,
          mode: note.mode,
          model: note.model,
          content: retired as unknown as Prisma.InputJsonValue,
        })
      ).catch(() => undefined);
    };
    if (intelligenceOff) {
      await retireNote();
      return 'off';
    }
    // Nothing about the incident changed: only a live re-assessment of an earlier auto run can be due.
    if (!auto || !existing?.success || !note || !open) return 'skipped';
    // The note holds a frozen copy of the rule: re-check that the policy is still ON and the rule still exists.
    const governing = currentActiveRuleForScope(chain, auto.scopeKey, auto.ruleId);
    if (!governing || governing.rule.action.reassess.mode === 'OFF') {
      await retireNote();
      return 'skipped';
    }
    return reassess({
      chain,
      policy: governing.policy,
      action: governing.rule.action,
      stormCap: parseDefinition(loaded.workspace?.definition ?? {}).stormCap,
      incidentId,
      incident,
      previous: existing.data,
      auto,
      note,
      now,
      generation: item.generation,
      budget,
      signal,
      deadline,
      deps,
      resolution: (() => {
        const current = buildFacts(incident, 'CREATED', extraction);
        return {
          service: current.serviceName,
          env: current.environment,
          entity: current.entity,
          source: current.source,
        };
      })(),
    });
  }
  const facts = buildFacts(incident, trigger === 'CHANGED' ? 'CREATED' : trigger, extraction);
  const baseFacts = {
    ...facts,
    labels: undefined,
    labelCount: Object.keys(facts.labels).length,
  };
  const record = (
    data: {
      mode: string;
      depth: Depth;
      outcome: string;
      policy?: { id: string | null; revision: number; scopeKey: string } | null;
      ruleId?: string | null;
      ranDepth?: Depth | null;
      estimatedCostMicros?: number;
      linkedIncidentId?: string | null;
      completedAt?: Date | null;
      facts?: Record<string, unknown>;
    },
    client: DbClient = prisma
  ) =>
    client.autoInvestigationDecision.create({
      data: {
        incidentId,
        policyId: data.policy?.id ?? null,
        policyRevision: data.policy?.revision ?? null,
        scopeKey: data.policy?.scopeKey ?? null,
        ruleId: data.ruleId ?? null,
        mode: data.mode,
        trigger: trigger === 'CHANGED' ? 'CLASSIFICATION_CHANGED' : trigger,
        depth: data.depth,
        ranDepth: data.ranDepth ?? null,
        urgency: incident.urgency,
        priority: incident.priority,
        facts: {
          ...baseFacts,
          ...data.facts,
        } as unknown as Prisma.InputJsonValue,
        estimatedCostMicros: data.estimatedCostMicros ?? 0,
        outcome: data.outcome,
        linkedIncidentId: data.linkedIncidentId ?? null,
        serviceId: incident.serviceId,
        teamId: incident.teamId,
        completedAt: data.completedAt === undefined ? now : data.completedAt,
      },
      select: { id: true },
    });

  // Recorded, so the scan does not re-enqueue the incident every minute while intelligence is off.
  if (intelligenceOff) {
    await processPendingDeliveryRetry(true);
    await record({ mode: 'OFF', depth: 'NONE', outcome: 'INTELLIGENCE_OFF' });
    return 'off';
  }
  if (trigger === 'CHANGED') {
    await processPendingDeliveryRetry(false);
    await record({ mode: 'OFF', depth: 'NONE', outcome: 'BASELINE' });
    return 'skipped';
  }
  const selection = selectRule(chain, facts, now);
  if (selection.kind === 'none') {
    await processPendingDeliveryRetry(false);
    await record({
      mode: selection.policy?.mode ?? 'OFF',
      depth: 'NONE',
      outcome: selection.reason === 'OFF' ? 'POLICY_OFF' : chain.length ? 'NO_MATCH' : 'NO_POLICY',
      policy: selection.policy,
    });
    return 'skipped';
  }
  const { policy, rule } = selection;
  const action = rule.action;
  const [estimate, aiSettings] = await Promise.all([
    usesModel(action.depth)
      ? microsPerToken().then(rate => Math.round(estimatedTokens(action) * rate))
      : Promise.resolve(0),
    usesModel(action.depth) ? getAiSettings().catch(() => null) : Promise.resolve(null),
  ]);
  const aiGates = {
    aiReady: Boolean(aiSettings?.enabled && aiSettings.squireEnabled),
    investigateReady: Boolean(
      aiSettings?.enabled && aiSettings.squireEnabled && aiSettings.squireInvestigationEnabled
    ),
  };
  const base = { policy, ruleId: rule.id, estimatedCostMicros: estimate };

  if (policy.mode === 'SHADOW') {
    await record({ ...base, mode: 'SHADOW', depth: action.depth, outcome: 'SHADOW' });
    metric('SHADOW', action.depth, 'SHADOW');
    return 'shadow';
  }
  if (action.depth === 'NONE') {
    await record({ ...base, mode: 'ON', depth: 'NONE', outcome: 'NONE' });
    return 'skipped';
  }
  // Let grouping settle and flapping alerts auto-resolve first; only the first trigger waits.
  if (trigger === 'CREATED') {
    const due = new Date(incident.createdAt.getTime() + action.startDelaySeconds * 1_000);
    if (due > now && (await deferWorkItem(WORK_KINDS.AUTO_INVESTIGATION, incidentId, due)))
      return 'waiting';
  }
  if (action.onlyIfStillOpen && !open) {
    await record({ ...base, mode: 'ON', depth: action.depth, outcome: 'SKIPPED_RESOLVED' });
    metric('ON', action.depth, 'SKIPPED_RESOLVED');
    return 'skipped';
  }

  const stormCap = parseDefinition(loaded.workspace?.definition ?? {}).stormCap;
  if (deps.beforeReserveLock) await deps.beforeReserveLock();
  const reservation = await prisma.$transaction(async tx => {
    await lockAdmissionScopes(tx, policy.scopeKey, rule.id, chain, 'run');
    const admitted = await admitAutoRun(
      {
        policy,
        ruleId: rule.id,
        action,
        chain,
        estimate,
        now,
        stormCap,
        aiGates,
      },
      tx
    );
    if (admitted === 'BUDGET_SKIPPED') {
      await record({ ...base, mode: 'ON', depth: action.depth, outcome: 'BUDGET_SKIPPED' }, tx);
      return { status: 'budget_skipped' as const };
    }
    const { depth, downgrade } = admitted;
    if (!item.force && usesModel(depth)) {
      const linked = await correlatedRun(incidentId, action.dedupWindowMinutes, now, tx);
      if (linked?.status === 'DONE') {
        await record(
          {
            ...base,
            mode: 'ON',
            depth: action.depth,
            outcome: 'DEDUPED',
            linkedIncidentId: linked.incidentId,
          },
          tx
        );
        return { status: 'deduped' as const };
      }
      if (linked?.status === 'RUNNING') {
        return {
          status: 'wait_linked' as const,
          linkedIncidentId: linked.incidentId,
          depth,
          downgrade,
        };
      }
    }
    const decision = await record(
      {
        ...base,
        estimatedCostMicros: usesModel(depth) ? estimate : 0,
        mode: 'ON',
        depth: action.depth,
        ranDepth: depth,
        outcome: 'RUNNING',
        completedAt: null,
      },
      tx
    );
    return { status: 'reserved' as const, decision, depth, downgrade };
  });

  if (reservation.status === 'budget_skipped') {
    metric('ON', action.depth, 'BUDGET_SKIPPED');
    return 'skipped';
  }
  if (reservation.status === 'deduped') {
    metric('ON', action.depth, 'DEDUPED');
    return 'deduped';
  }
  if (reservation.status === 'wait_linked') {
    const autoUseAbove = parseDefinition(
      loaded.workspace?.definition ?? {}
    ).autoUseSuggestionsAbove;
    const resolution = await resolveIncidentResolutionHints(incident, extraction);
    const localPack = await collectEvidence(
      {
        incidentId,
        serviceId: incident.serviceId,
        teamId: incident.teamId,
        openedAt: incident.createdAt,
        now,
        resolution,
        options: action.evidence,
        leadAlert: leadAlert(incident.alerts) ?? null,
        signal,
        ...(autoUseAbove !== undefined ? { autoUseSuggestionsAbove: autoUseAbove } : {}),
      },
      deps
    ).catch(() => null);
    if (localPack) {
      await withDbBudget(budget, tx =>
        writeProactiveNote(tx, {
          incidentId,
          kind: EVIDENCE_NOTE_KIND,
          generation: item.generation,
          mode: 'BASIC',
          model: null,
          content: localPack as unknown as Prisma.InputJsonValue,
        })
      );
    }
    await record({
      ...base,
      mode: 'ON',
      depth: action.depth,
      ranDepth: localPack ? 'EVIDENCE' : null,
      outcome: 'WAITING_LINKED',
      linkedIncidentId: reservation.linkedIncidentId,
      completedAt: null,
      facts: {
        waitingDeadlineAt: new Date(now.getTime() + ABANDONED_AFTER_MS).toISOString(),
      },
    });
    metric('ON', action.depth, 'WAITING_LINKED');
    return 'waiting';
  }

  const { decision, depth, downgrade } = reservation;

  let pack: EvidencePack | null = null;
  let ran: Depth = 'EVIDENCE';
  let content: InvestigationContent | null = null;
  let outcome = 'DONE';
  let linkedIncidentId: string | null = null;
  let evidenceAt = 0;
  const usage = { inputTokens: 0, cacheReadTokens: 0 };
  const addUsage = (part: { inputTokens: number; cacheReadTokens: number }) => {
    usage.inputTokens += part.inputTokens;
    usage.cacheReadTokens += part.cacheReadTokens;
  };
  // A catalog alias of the incident's service: the name used when the alert gives none, and a retry name.
  const alias = await prisma.catalogServiceAlias.findFirst({
    where: { serviceId: incident.serviceId },
    orderBy: { name: 'asc' },
    select: { name: true },
  });
  const autoUseAbove = parseDefinition(loaded.workspace?.definition ?? {}).autoUseSuggestionsAbove;
  const service = await prisma.service.findUnique({
    where: { id: incident.serviceId },
    select: { name: true },
  });
  const kuma =
    facts.source === 'UPTIME_KUMA'
      ? kumaContext(
          (leadAlert(incident.alerts)?.payload as { custom_details?: unknown } | undefined)
            ?.custom_details
        )
      : null;
  // A monitor label names the check; only an explicit service tag/mapping can name telemetry.
  const telemetryService =
    kuma && facts.serviceName === kuma.monitorName ? kuma.service : facts.serviceName;
  // Why a model-backed run came out lighter than its rule asked (recorded with the outcome).
  let fallback: string | null = null;
  try {
    pack = await collectEvidence(
      {
        incidentId,
        serviceId: incident.serviceId,
        teamId: incident.teamId,
        openedAt: incident.createdAt,
        now,
        resolution: {
          // Last resort: the OpsKnight service's own name, as most teams name it the same everywhere.
          service: telemetryService ?? alias?.name ?? serviceSlug(service?.name) ?? null,
          // Retried, in order, by a read that finds nothing under the first name.
          alternates: [alias?.name, serviceSlug(service?.name)].filter(
            (name): name is string => Boolean(name) && name !== facts.serviceName
          ),
          env: facts.environment,
          entity: facts.entity,
          source: facts.source,
        },
        options: action.evidence,
        leadAlert: leadAlert(incident.alerts) ?? null,
        signal,
        ...(autoUseAbove !== undefined ? { autoUseSuggestionsAbove: autoUseAbove } : {}),
      },
      deps
    ).catch(error => {
      if (signal?.aborted) throw error;
      logger.info('[Squire] Evidence pack unavailable', {
        error: error instanceof Error ? error.name : 'error',
      });
      return null;
    });
    evidenceAt = Date.now();
    if (pack)
      await withDbBudget(budget, tx =>
        writeProactiveNote(tx, {
          incidentId,
          kind: EVIDENCE_NOTE_KIND,
          generation: item.generation,
          mode: 'BASIC',
          model: null,
          content: pack as unknown as Prisma.InputJsonValue,
        })
      );

    const meta = (
      ranDepth: 'SUMMARY' | 'INVESTIGATE'
    ): NonNullable<InvestigationContent['auto']> => ({
      decisionId: decision.id,
      ruleId: rule.id,
      scopeKey: policy.scopeKey,
      depth: ranDepth,
      action,
    });
    const reused =
      !item.force && pack && usesModel(depth)
        ? await reusableConclusion(
            incidentId,
            incident.serviceId,
            incident.teamId,
            leadAlert(incident.alerts)?.fingerprintHash ?? null,
            pack.digest,
            action.dedupWindowMinutes,
            now,
            depth
          )
        : null;
    if (reused) {
      content = { ...reused.content, auto: meta(reused.content.auto?.depth ?? 'SUMMARY') };
      ran = reused.content.auto?.depth ?? 'SUMMARY';
      linkedIncidentId = reused.incidentId;
      outcome = 'REUSED';
    }
    let summaryTried = false;
    const summarize = async (): Promise<boolean> => {
      if (!pack || summaryTried) return false;
      summaryTried = true;
      const summary = await synthesizeSummary({
        incidentId,
        title: incident.title,
        serviceName: service?.name ?? 'the service',
        pack,
        route: action.synthesisRoute,
        signal,
      });
      if (summary) {
        addUsage(summary.usage);
        const rendered = renderSummary(summary.summary, pack);
        content = summaryContent(
          incidentId,
          incident.teamId,
          pack,
          rendered.answer,
          meta('SUMMARY')
        );
        ran = 'SUMMARY';
        weak = rendered.inconclusive || rendered.topConfidence < ESCALATE_BELOW;
        return true;
      }
      return false;
    };
    let weak = false;
    let escalate = !reused && depth === 'ESCALATING' && !pack;
    if (!reused && (depth === 'SUMMARY' || depth === 'ESCALATING') && pack) {
      const summarized = await summarize();
      escalate = depth === 'ESCALATING' && (!summarized || weak);
    }
    if (!reused && (depth === 'INVESTIGATE' || escalate)) {
      const investigation = await investigateIncident(
        incidentId,
        incident.serviceId,
        signal,
        undefined,
        deadline,
        {
          ...(action.budget.maxTokens ? { tokenCeiling: action.budget.maxTokens } : {}),
          ...(action.maxSteps ? { maxSteps: action.maxSteps } : {}),
          ...(action.routes ? { routes: action.routes } : {}),
          onUsage: addUsage,
        }
      ).catch(error => {
        if (signal?.aborted) throw error;
        logger.info('[Squire] Auto-investigation unavailable', {
          error: error instanceof Error ? error.name : 'error',
        });
        return null;
      });
      if (investigation) {
        content = { ...investigation, auto: meta('INVESTIGATE') };
        ran = 'INVESTIGATE';
      } else fallback = 'INVESTIGATION_UNAVAILABLE';
    }
    // Never end a model-backed run with nothing to show: the one-call brief from the evidence instead.
    if (fallback && !content && !reused) await summarize();
    if (content) {
      const prior = existing?.success ? existing.data : null;
      const written: InvestigationContent = {
        ...content,
        assessedAt: now.toISOString(),
        revision: (prior?.revision ?? 0) + 1,
        ...(prior?.updates ? { updates: prior.updates } : {}),
      };
      content = written;
      await withDbBudget(budget, tx =>
        writeProactiveNote(tx, {
          incidentId,
          kind: 'INVESTIGATION',
          generation: item.generation,
          mode: 'AI',
          model: null,
          content: written as unknown as Prisma.InputJsonValue,
        })
      );
    } else if (usesModel(depth)) outcome = pack ? 'EVIDENCE_ONLY' : 'EMPTY';
    else if (!pack) outcome = 'EMPTY';
  } catch (error) {
    await prisma.autoInvestigationDecision
      .update({
        where: { id: decision.id },
        data: { outcome: 'FAILED', completedAt: new Date() },
      })
      .catch(() => undefined);
    throw error;
  }

  const cost =
    usesModel(depth) && !linkedIncidentId ? await spentOnIncident(incidentId, startedAt) : 0;
  const completedAt = new Date();
  const revision = content?.revision ?? 1;
  const shouldDeliver = Boolean((content || pack) && action.delivery.targets.length);
  const initialDelivery = shouldDeliver
    ? initialDeliveryReceipt(incidentId, decision.id, revision, action.delivery, completedAt)
    : null;
  const {
    verdictReason,
    fellBackToBrief,
    facts: outcomeFacts,
  } = outcomeVerdictFields(content, pack, fallback, initialDelivery);
  const completionFacts: Record<string, unknown> = {
    ...baseFacts,
    ...outcomeFacts,
  };
  await prisma.autoInvestigationDecision.update({
    where: { id: decision.id },
    data: {
      outcome: (downgrade ?? fallback) ? `${outcome}:${downgrade ?? fallback}` : outcome,
      ranDepth: content ? ran : 'EVIDENCE',
      costMicros: cost,
      linkedIncidentId,
      evidenceMs: pack ? Math.max(0, evidenceAt - incident.createdAt.getTime()) : null,
      // The verdict and initial durable delivery intent stored atomically with completion.
      ...(content || initialDelivery
        ? {
            facts: completionFacts as unknown as Prisma.InputJsonValue,
          }
        : {}),
      ...(usage.inputTokens
        ? { inputTokens: usage.inputTokens, cacheReadTokens: usage.cacheReadTokens }
        : {}),
      completedAt,
    },
  });
  if (content || pack) {
    await supersedePriorDeliveries(prisma, incidentId, decision.id, completedAt).catch(
      () => undefined
    );
  }
  metric('ON', content ? ran : 'EVIDENCE', outcome);
  if (shouldDeliver) {
    await deliverAndRecordReceipt(decision.id, completionFacts, {
      incidentId,
      decisionId: decision.id,
      title: incident.title,
      depth: content ? ran : 'EVIDENCE',
      plan: action.delivery,
      answer: chatSafeAnswer(content),
      pack,
      revision,
      ...(verdictReason ? { verdictReason } : {}),
      ...(fellBackToBrief ? { fellBackToBrief: true } : {}),
      now: completedAt,
    });
  }
  return 'ran';
}

/** A one-call summary stored as an investigation note: the incident and every connection it read are its sources. */
function summaryContent(
  incidentId: string,
  teamId: string | null,
  pack: EvidencePack,
  answer: string,
  auto: NonNullable<InvestigationContent['auto']>
): InvestigationContent {
  const connections = [
    ...new Map(
      pack.sections.flatMap(section =>
        section.connection ? [[section.connection.id, section.connection] as const] : []
      )
    ).values(),
  ];
  return {
    v: 1,
    answer: answer.slice(0, 20_000),
    partial: false,
    teamId: teamId ?? '',
    sources: [
      { kind: 'incident', id: incidentId },
      ...connections.map(connection => ({ kind: 'observability', id: connection.id })),
    ].slice(0, 64),
    citations: [
      {
        kind: 'incident',
        id: incidentId,
        label: 'Telemetry evidence',
        href: `/incidents/${encodeURIComponent(incidentId)}?insights=why`,
      },
    ],
    auto,
  };
}

/**
 * A live re-assessment of an earlier auto run: only after its rule's debounce, under its daily cap, and only when
 * something new arrived. Fresh evidence, then the same depth again with the previous conclusion as context; the
 * result becomes the next revision with a "What changed" digest. An attempt that produces nothing still counts.
 */
async function reassess(input: {
  incidentId: string;
  incident: NonNullable<Awaited<ReturnType<typeof loadIncidentForFacts>>>;
  previous: InvestigationContent;
  auto: NonNullable<InvestigationContent['auto']>;
  note: { mode: string; model: string | null; createdAt: Date; updatedAt: Date };
  now: Date;
  generation: number;
  budget: Budget;
  signal?: AbortSignal;
  deadline: number;
  deps: RunDependencies;
  resolution: Parameters<typeof collectEvidence>[0]['resolution'];
  chain: readonly PolicyLink[];
  policy: PolicyLink;
  action: RuleAction;
  stormCap: { windowMinutes: number; maxRuns: number };
}): Promise<AutoInvestigationOutcome> {
  const { incidentId, incident, previous, note, now, budget, signal, action } = input;
  const auto = { ...input.auto, action };
  if (action.reassess.mode === 'OFF') return 'skipped';
  const interval = action.reassess.mode === 'INTERVAL';
  if (now.getTime() - note.updatedAt.getTime() < action.reassess.debounceMinutes * 60_000)
    return 'waiting';
  const attempted: InvestigationContent = { ...previous, reassessedAt: withAttempt(previous, now) };
  const keep = async () => {
    await withDbBudget(budget, tx =>
      writeProactiveNote(tx, {
        incidentId,
        kind: 'INVESTIGATION',
        generation: input.generation,
        mode: note.mode,
        model: note.model,
        content: attempted as unknown as Prisma.InputJsonValue,
      })
    );
    return 'skipped' as const;
  };
  if (
    reassessmentsToday(previous, now) >= action.reassess.maxPerDay ||
    now.getTime() - incident.createdAt.getTime() > PROACTIVE_LIMITS.reassessWindowMs
  )
    return keep();
  const signals = await withDbBudget(budget, tx =>
    readNewSignals(tx, {
      incidentId,
      serviceId: incident.serviceId,
      since: assessedSince(previous, note.createdAt),
    })
  );
  // INTERVAL re-runs on its schedule; ON_SIGNAL only after something new.
  if (!interval && !hasNewSignals(signals)) return keep();
  // The rule no longer asks for a model run (depth lowered to EVIDENCE or NONE): nothing to re-assess.
  if (!usesModel(action.depth)) return keep();
  const ran = { depth: auto.depth, budget: action.budget };
  const [estimate, aiSettings] = await Promise.all([
    microsPerToken().then(rate => Math.round(estimatedTokens(ran) * rate)),
    getAiSettings().catch(() => null),
  ]);
  const aiGates = {
    aiReady: Boolean(aiSettings?.enabled && aiSettings.squireEnabled),
    investigateReady: Boolean(
      aiSettings?.enabled && aiSettings.squireEnabled && aiSettings.squireInvestigationEnabled
    ),
  };
  const reassessFacts = { signals: signalLines(signals) };
  // Same money controls as a first run, serialized with other concurrent runs across matching scopes.
  const decision = await prisma.$transaction(async tx => {
    await lockAdmissionScopes(
      tx,
      input.policy.scopeKey,
      auto.ruleId ?? '',
      input.chain,
      'reassess'
    );
    const admitted = await admitAutoRun(
      {
        policy: input.policy,
        ruleId: auto.ruleId ?? '',
        action: ran,
        chain: input.chain,
        estimate,
        now,
        stormCap: input.stormCap,
        aiGates,
      },
      tx
    );
    if (admitted === 'BUDGET_SKIPPED' || admitted.depth !== auto.depth) return null;
    return tx.autoInvestigationDecision.create({
      data: {
        incidentId,
        scopeKey: auto.scopeKey,
        ruleId: auto.ruleId,
        mode: 'ON',
        trigger: 'NEW_SIGNAL',
        depth: auto.depth,
        ranDepth: auto.depth,
        urgency: incident.urgency,
        priority: incident.priority,
        facts: reassessFacts as Prisma.InputJsonValue,
        serviceId: incident.serviceId,
        teamId: incident.teamId,
        estimatedCostMicros: estimate,
        outcome: 'RUNNING',
        completedAt: null,
      },
      select: { id: true },
    });
  });
  if (!decision) return keep();
  const before = await prisma.squireProactiveNote.findUnique({
    where: { incidentId_kind: { incidentId, kind: EVIDENCE_NOTE_KIND } },
    select: { content: true },
  });

  const startedAt = new Date();
  const usage = { inputTokens: 0, cacheReadTokens: 0 };
  const addUsage = (part: { inputTokens: number; cacheReadTokens: number }) => {
    usage.inputTokens += part.inputTokens;
    usage.cacheReadTokens += part.cacheReadTokens;
  };
  const pack = await collectEvidence(
    {
      incidentId,
      serviceId: incident.serviceId,
      teamId: incident.teamId,
      openedAt: incident.createdAt,
      now,
      resolution: input.resolution,
      options: action.evidence,
      leadAlert: leadAlert(incident.alerts) ?? null,
      signal,
    },
    input.deps
  ).catch(() => null);
  if (pack)
    await withDbBudget(budget, tx =>
      writeProactiveNote(tx, {
        incidentId,
        kind: EVIDENCE_NOTE_KIND,
        generation: input.generation,
        mode: 'BASIC',
        model: null,
        content: pack as unknown as Prisma.InputJsonValue,
      })
    );
  // Re-run discipline: with no new alert or deploy, only a golden signal that moved enough is worth a model call.
  if (
    pack &&
    !interval &&
    action.reassess.minDeltaPct > 0 &&
    signals.alerts === 0 &&
    signals.changes === 0 &&
    !materialShift(before?.content, pack, action.reassess.minDeltaPct)
  ) {
    await prisma.autoInvestigationDecision.update({
      where: { id: decision.id },
      // No model call: it neither spends nor counts toward the storm cap.
      data: { outcome: 'NOT_MATERIAL', ranDepth: null, costMicros: 0, completedAt: new Date() },
    });
    return keep();
  }
  let next: InvestigationContent | null = null;
  let fallback: 'INVESTIGATION_UNAVAILABLE' | null = null;
  const summarize = async (current: EvidencePack) => {
    const service = await prisma.service.findUnique({
      where: { id: incident.serviceId },
      select: { name: true },
    });
    const summary = await synthesizeSummary({
      incidentId,
      title: incident.title,
      serviceName: service?.name ?? 'the service',
      pack: current,
      route: action.synthesisRoute,
      signal,
    });
    if (!summary) return null;
    addUsage(summary.usage);
    return summaryContent(
      incidentId,
      incident.teamId,
      current,
      renderSummary(summary.summary, current).answer,
      { ...auto, decisionId: decision.id }
    );
  };
  if (auto.depth === 'INVESTIGATE') {
    const run = await investigateIncident(
      incidentId,
      incident.serviceId,
      signal,
      { answer: previous.answer, signals: signalLines(signals) },
      input.deadline,
      {
        ...(action.budget.maxTokens ? { tokenCeiling: action.budget.maxTokens } : {}),
        ...(action.maxSteps ? { maxSteps: action.maxSteps } : {}),
        ...(action.routes ? { routes: action.routes } : {}),
        onUsage: addUsage,
      }
    ).catch(() => null);
    if (run) next = { ...run, auto: { ...auto, decisionId: decision.id } };
    else if (!signal?.aborted) fallback = 'INVESTIGATION_UNAVAILABLE';
  }
  if ((auto.depth === 'SUMMARY' || fallback) && pack) next = await summarize(pack);
  const cost = await spentOnIncident(incidentId, startedAt);
  if (!next) {
    await prisma.autoInvestigationDecision.update({
      where: { id: decision.id },
      data: {
        outcome: fallback ? `NO_RESULT:${fallback}` : 'NO_RESULT',
        costMicros: cost,
        completedAt: new Date(),
      },
    });
    if (signal?.aborted) return 'skipped';
    return keep();
  }
  const { content } = nextInvestigationContent(previous, next, { startedAt: now, signals });
  const written: InvestigationContent = { ...content, auto: next.auto };
  const saved = await withDbBudget(budget, tx =>
    writeProactiveNote(tx, {
      incidentId,
      kind: 'INVESTIGATION',
      generation: input.generation,
      mode: 'AI',
      model: null,
      content: written as unknown as Prisma.InputJsonValue,
    })
  );
  // The depth that actually ran: a fallback brief is recorded and delivered as a brief.
  const ranDepth = fallback ? 'SUMMARY' : auto.depth;
  const completedAt = new Date();
  const revision = written.revision ?? 2;
  const shouldDeliver = Boolean(saved && action.delivery.targets.length);
  const initialDelivery = shouldDeliver
    ? initialDeliveryReceipt(incidentId, decision.id, revision, action.delivery, completedAt)
    : null;
  const {
    verdictReason,
    fellBackToBrief,
    facts: reassessOutcomeFacts,
  } = outcomeVerdictFields(written, pack, fallback, initialDelivery);
  const finalReassessFacts: Record<string, unknown> = {
    ...reassessFacts,
    ...reassessOutcomeFacts,
  };
  await prisma.autoInvestigationDecision.update({
    where: { id: decision.id },
    data: {
      outcome: `${saved ? 'DONE' : 'STALE'}${fallback ? `:${fallback}` : ''}`,
      ranDepth,
      costMicros: cost,
      facts: finalReassessFacts as unknown as Prisma.InputJsonValue,
      ...(usage.inputTokens
        ? { inputTokens: usage.inputTokens, cacheReadTokens: usage.cacheReadTokens }
        : {}),
      completedAt,
    },
  });
  if (saved) {
    await supersedePriorDeliveries(prisma, incidentId, decision.id, completedAt).catch(
      () => undefined
    );
  }
  metric('ON', ranDepth, 'REASSESSED');
  if (shouldDeliver) {
    await deliverAndRecordReceipt(decision.id, finalReassessFacts, {
      incidentId,
      decisionId: decision.id,
      title: incident.title,
      depth: ranDepth,
      plan: action.delivery,
      answer: chatSafeAnswer(written),
      pack,
      revision,
      ...(verdictReason ? { verdictReason } : {}),
      ...(fellBackToBrief ? { fellBackToBrief: true } : {}),
      now: completedAt,
    });
  }
  return 'ran';
}

/** Whether any golden-signal metric's week-over-week change moved by at least `minDeltaPct` points. */
export function materialShift(previous: unknown, pack: EvidencePack, minDeltaPct: number): boolean {
  const parsed = evidencePackSchema.safeParse(previous);
  const old = new Map(
    (parsed.success ? parsed.data.sections : []).map(section => [
      `${section.connection?.id ?? ''}:${section.recipeId}`,
      section.metric?.deltaPct ?? null,
    ])
  );
  return pack.sections.some(section => {
    const delta = section.metric?.deltaPct;
    if (delta === null || delta === undefined) return false;
    const before = old.get(`${section.connection?.id ?? ''}:${section.recipeId}`);
    return Math.abs(delta - (before ?? 0)) >= minDeltaPct;
  });
}
