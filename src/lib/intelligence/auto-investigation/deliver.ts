import 'server-only';
import { createHash, createHmac } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { redactPersonalData, redactSecrets } from '@/lib/intelligence/ai/redact';
import { logger } from '@/lib/logger';
import { addOperationalMetric } from '@/lib/metrics/operational/registry';
import { checkRateLimit } from '@/lib/rate-limit';
import { getEncryptionKey } from '@/lib/encryption';
import { enqueueCentralNotification } from '@/lib/notification-control-plane';
import { getBaseUrl } from '@/lib/env-validation';
import {
  publishSquireUpdate,
  type SquireBriefCard,
  type SquireDestination,
} from '@/lib/chatops/squire/publish';
import { channelSafeInvestigation } from '../memory/proactive-digest';
import { renderDeliveryTemplate, type DeliveryPlan, type Depth } from './contract';
import { inTimeWindow } from './evaluate';
import {
  enqueueJiraCommentOperations,
  jiraCommentableIncidentLinksWhere,
} from '@/lib/external-operations';
import { evidenceChannelLines, evidencePackSchema, type EvidencePack } from './evidence';
import { INCONCLUSIVE_REASONS } from './claims';
import { readVerdict, readVerdictReason } from './synthesize';

/**
 * Posts an auto-investigation result where its rule's delivery plan says, after the original alert notification
 * (the run itself starts after paging). Chat and webhooks only ever get channel-safe content: hypothesis titles,
 * confidence, metric deltas and a link; never log lines, error text or the model's explanations.
 */

export interface DeliveryInput {
  incidentId: string;
  /** Owning AutoInvestigationDecision id; keeps separate briefs (e.g. evidence-only -> conclusion) distinct. */
  decisionId: string;
  title: string;
  depth: Depth;
  plan: DeliveryPlan;
  /** The AI conclusion's markdown, when a model ran. */
  answer: string | null;
  pack: EvidencePack | null;
  /** 1 for the first run; later runs are live re-assessments (display revision, separate from delivery id). */
  revision: number;
  /** Fixed allow-listed reason when an AI verdict is inconclusive. */
  verdictReason?: string | null;
  /** True when a Full investigation could not complete and fell back to the Summary brief. */
  fellBackToBrief?: boolean;
  /** Retry subset: when provided, only these destinations are attempted and prior states preserved. */
  onlyTargets?: ReadonlySet<DeliveryPlan['targets'][number]>;
  priorDestinations?: readonly DestinationDeliveryState[];
  attempt?: number;
  now?: Date;
}

export type DeliveryOutcome =
  'delivered' | 'quiet' | 'nothing' | 'resolved' | 'rate_limited' | 'failed' | 'partial';

export type DestinationStatus = 'queued' | 'delivered' | 'suppressed' | 'failed';
export type DeliveryTarget = DeliveryPlan['targets'][number];

export interface DestinationDeliveryState {
  target: DeliveryTarget;
  idempotencyKey: string;
  endpointDigest?: string;
  emailHashes?: string[];
  status: DestinationStatus;
  reason?: string;
  error?: string;
  attempts: number;
  updatedAt: string;
}

export interface DeliveryReceipt {
  decisionId?: string;
  outcome: DeliveryOutcome;
  destinations: DestinationDeliveryState[];
  hasFailed: boolean;
  pendingDispatch: boolean;
  attempts: number;
  nextRetryAt: string | null;
  revision: number;
}

export const DELIVERY_RETRY_MAX_ATTEMPTS = 5;

const shortHash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16);

export function destinationEndpointDigest(target: DeliveryTarget, plan: DeliveryPlan): string {
  switch (target) {
    case 'WEBHOOK':
      return plan.webhookUrl ? shortHash(plan.webhookUrl) : 'unconfigured';
    case 'CHANNEL':
      return plan.channel
        ? shortHash(
            `${plan.channel.provider}:${plan.channel.teamId ?? ''}:${plan.channel.tenantId ?? ''}:${plan.channel.channel}`
          )
        : 'unconfigured';
    case 'EMAIL':
      return plan.emails?.length
        ? shortHash(
            plan.emails
              .map(email => email.trim().toLowerCase())
              .sort()
              .join(',')
          )
        : 'unconfigured';
    case 'WAR_ROOM':
    case 'ALERT_THREAD':
    case 'JIRA':
      return 'incident';
  }
}

export function destinationEmailHashes(plan: DeliveryPlan): string[] | undefined {
  if (!plan.emails?.length) return undefined;
  return [...new Set(plan.emails.map(email => shortHash(email.trim().toLowerCase())))].sort();
}

export function destinationKey(
  incidentId: string,
  decisionId: string,
  target: DeliveryTarget,
  endpointDigest = 'incident'
): string {
  return `squire-auto-investigation:${incidentId}:${decisionId}:${target.toLowerCase()}:${endpointDigest}`;
}

export function nextDeliveryRetryAt(now: Date, attempts: number): string {
  const backoffMs = Math.min(30 * 60_000, 60_000 * Math.pow(2, Math.max(0, attempts - 1)));
  return new Date(now.getTime() + backoffMs).toISOString();
}

export function isWorkerPendingDestination(
  dest: Pick<DestinationDeliveryState, 'status' | 'reason'>,
  receiptPendingDispatch: boolean
): boolean {
  if (dest.status !== 'queued') return false;
  if (dest.reason === 'pending_handoff' || dest.reason === 'rate_limited') return true;
  if (!dest.reason && receiptPendingDispatch) return true;
  return false;
}

export function isRetryableDestination(
  dest: Pick<DestinationDeliveryState, 'status' | 'reason'>,
  receiptPendingDispatch: boolean
): boolean {
  return dest.status === 'failed' || isWorkerPendingDestination(dest, receiptPendingDispatch);
}

/**
 * Returns whether `dest`'s configured routing endpoint/recipients changed since the original decision
 * was created, preventing an old brief from being sent silently to a newly edited recipient.
 */
export function authorizedEmailsForRetry(
  prior: DestinationDeliveryState | undefined,
  plan: DeliveryPlan
): { authorized: boolean; emails: string[]; reason?: string } {
  const configured = plan.emails ?? [];
  if (!configured.length) return { authorized: false, emails: [], reason: 'target_unconfigured' };
  if (!prior?.endpointDigest && !prior?.emailHashes?.length) {
    return { authorized: true, emails: configured };
  }
  if (prior.emailHashes?.length) {
    const allowed = new Set(prior.emailHashes);
    const matching = configured.filter(email => allowed.has(shortHash(email.trim().toLowerCase())));
    return matching.length
      ? { authorized: true, emails: matching }
      : { authorized: false, emails: [], reason: 'destination_changed' };
  }
  const currentDigest = destinationEndpointDigest('EMAIL', plan);
  return currentDigest === prior.endpointDigest
    ? { authorized: true, emails: configured }
    : { authorized: false, emails: [], reason: 'destination_changed' };
}

export function destinationAuthorizedForRetry(
  prior: DestinationDeliveryState | undefined,
  target: DeliveryTarget,
  plan: DeliveryPlan | null
): { authorized: boolean; reason?: string } {
  if (!plan || !plan.targets.includes(target)) {
    return { authorized: false };
  }
  if (!prior?.endpointDigest && !(target === 'EMAIL' && prior?.emailHashes?.length)) {
    return { authorized: true };
  }
  if (target === 'EMAIL') {
    const emailAuth = authorizedEmailsForRetry(prior, plan);
    return {
      authorized: emailAuth.authorized,
      ...(emailAuth.reason ? { reason: emailAuth.reason } : {}),
    };
  }
  if (target === 'CHANNEL' || target === 'WEBHOOK') {
    const currentDigest = destinationEndpointDigest(target, plan);
    if (prior.endpointDigest && prior.endpointDigest !== currentDigest) {
      return { authorized: false, reason: 'destination_changed' };
    }
  }
  return { authorized: true };
}

export function initialDeliveryReceipt(
  incidentId: string,
  decisionId: string,
  revision: number,
  plan: DeliveryPlan,
  now: Date
): DeliveryReceipt | null {
  if (!plan.targets.length) return null;
  const iso = now.toISOString();
  const emailHashes = destinationEmailHashes(plan);
  return {
    decisionId,
    outcome: 'delivered',
    destinations: plan.targets.map(target => {
      const endpointDigest = destinationEndpointDigest(target, plan);
      return {
        target,
        idempotencyKey: destinationKey(incidentId, decisionId, target, endpointDigest),
        endpointDigest,
        ...(target === 'EMAIL' && emailHashes ? { emailHashes } : {}),
        status: 'queued',
        reason: 'pending_handoff',
        attempts: 0,
        updatedAt: iso,
      };
    }),
    hasFailed: false,
    pendingDispatch: true,
    attempts: 0,
    nextRetryAt: new Date(now.getTime() + 60_000).toISOString(),
    revision,
  };
}

/**
 * Reconciles pending/failed destinations against the current policy and delivery plan: marks removed targets
 * or edited destinations (Slack channel, webhook URL, replaced email recipients) as suppressed so the scanner
 * stops retrying them and never sends an old brief to a newly configured recipient.
 */
export function suppressDisallowedDeliveryTargets(
  receipt: DeliveryReceipt,
  allowedOrPlan: ReadonlySet<DeliveryTarget> | DeliveryPlan | null,
  reason: string,
  now: Date
): DeliveryReceipt {
  const iso = now.toISOString();
  const plan =
    allowedOrPlan && typeof allowedOrPlan === 'object' && 'targets' in allowedOrPlan
      ? (allowedOrPlan as DeliveryPlan)
      : null;
  const allowedTargets = plan
    ? new Set<DeliveryTarget>(plan.targets)
    : ((allowedOrPlan as ReadonlySet<DeliveryTarget> | null) ?? new Set<DeliveryTarget>());

  const destinations = receipt.destinations.map((dest): DestinationDeliveryState => {
    if (!isRetryableDestination(dest, receipt.pendingDispatch)) {
      return dest;
    }
    const targetAllowed = allowedTargets.has(dest.target);
    const auth = plan
      ? destinationAuthorizedForRetry(dest, dest.target, plan)
      : { authorized: targetAllowed };
    if (targetAllowed && auth.authorized) {
      return dest;
    }
    return {
      ...dest,
      status: 'suppressed',
      reason: auth.reason ?? reason,
      error: undefined,
      updatedAt: iso,
    };
  });
  const hasFailed = destinations.some(d => d.status === 'failed');
  const pendingDispatch = destinations.some(d =>
    isWorkerPendingDestination(d, receipt.pendingDispatch)
  );
  const anySucceeded = destinations.some(d => d.status === 'delivered' || d.status === 'queued');
  return {
    ...receipt,
    destinations,
    hasFailed,
    pendingDispatch,
    nextRetryAt:
      (hasFailed || pendingDispatch) && receipt.attempts < DELIVERY_RETRY_MAX_ATTEMPTS
        ? receipt.nextRetryAt
        : null,
    outcome: hasFailed
      ? anySucceeded
        ? 'partial'
        : 'failed'
      : anySucceeded
        ? 'delivered'
        : 'nothing',
  };
}

/**
 * Shared receipt parser & SQL/TS selection rule so `scan.ts` and `run.ts` agree on which decision owns
 * outstanding delivery retries and when a newer brief decision supersedes an older pending delivery.
 */
export function readDeliveryReceipt(facts: unknown): DeliveryReceipt | null {
  if (!facts || typeof facts !== 'object') return null;
  const raw = Reflect.get(facts, 'delivery');
  if (!raw || typeof raw !== 'object') return null;
  const destinations = Reflect.get(raw, 'destinations');
  if (!Array.isArray(destinations)) return null;
  const decisionId = Reflect.get(raw, 'decisionId');
  const attempts = Number(Reflect.get(raw, 'attempts') ?? 0);
  const hasFailed = Boolean(Reflect.get(raw, 'hasFailed'));
  const pendingDispatch = Boolean(Reflect.get(raw, 'pendingDispatch'));
  const nextRetryAt = Reflect.get(raw, 'nextRetryAt');
  const revision = Number(Reflect.get(raw, 'revision') ?? 1);
  return {
    ...(typeof decisionId === 'string' && decisionId ? { decisionId } : {}),
    outcome: (Reflect.get(raw, 'outcome') as DeliveryReceipt['outcome']) ?? 'delivered',
    destinations: destinations as DeliveryReceipt['destinations'],
    hasFailed,
    pendingDispatch,
    attempts: Number.isFinite(attempts) ? attempts : 0,
    nextRetryAt: typeof nextRetryAt === 'string' ? nextRetryAt : null,
    revision: Number.isFinite(revision) ? revision : 1,
  };
}

export function readDeliverySnapshot(facts: unknown): {
  answer: string | null;
  pack: EvidencePack | null;
  verdictReason: string | null;
  fellBackToBrief: boolean;
} | null {
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return null;
  const raw = Reflect.get(facts, 'deliverySnapshot');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rawAnswer = Reflect.get(raw, 'answer');
  const rawPack = Reflect.get(raw, 'pack');
  const rawReason = Reflect.get(raw, 'verdictReason');
  const parsedPack = rawPack ? evidencePackSchema.safeParse(rawPack) : null;
  return {
    answer: typeof rawAnswer === 'string' ? rawAnswer : null,
    pack: parsedPack?.success ? parsedPack.data : null,
    verdictReason:
      typeof rawReason === 'string' && INCONCLUSIVE_REASONS.has(rawReason) ? rawReason : null,
    fellBackToBrief: Boolean(Reflect.get(raw, 'fellBackToBrief')),
  };
}

export function deliveryFactsWith(
  facts: unknown,
  delivery: DeliveryReceipt
): Prisma.InputJsonValue {
  const base =
    facts && typeof facts === 'object' && !Array.isArray(facts)
      ? { ...(facts as Record<string, unknown>) }
      : {};
  if (!delivery.hasFailed && !delivery.pendingDispatch) {
    delete base.deliverySnapshot;
  }
  return { ...base, delivery } as unknown as Prisma.InputJsonValue;
}

export function isDeliveryReceiptOutstanding(
  receipt: DeliveryReceipt | null,
  now: Date,
  forceDueCheck = false
): receipt is DeliveryReceipt {
  return Boolean(
    receipt &&
    (receipt.hasFailed || receipt.pendingDispatch) &&
    receipt.attempts < DELIVERY_RETRY_MAX_ATTEMPTS &&
    (forceDueCheck || !receipt.nextRetryAt || Date.parse(receipt.nextRetryAt) <= now.getTime())
  );
}

/** Shared SQL lateral join picking the newest brief decision with a persisted `facts.delivery` receipt. */
export const LATEST_DELIVERY_DECISION_LATERAL_SQL = Prisma.sql`
  CROSS JOIN LATERAL (
    SELECT d."id", d."mode", d."outcome", d."facts"
    FROM "AutoInvestigationDecision" d
    WHERE d."incidentId" = i."id"
      AND jsonb_typeof(d."facts"->'delivery') = 'object'
    ORDER BY d."createdAt" DESC, d."id" DESC
    LIMIT 1
  ) last`;

export function outstandingDeliveryConditionSql(now: Date): Prisma.Sql {
  return Prisma.sql`(
    (last."facts"->'delivery'->>'hasFailed') = 'true'
    OR (last."facts"->'delivery'->>'pendingDispatch') = 'true'
  )
  AND COALESCE((last."facts"->'delivery'->>'attempts')::int, 0) < ${DELIVERY_RETRY_MAX_ATTEMPTS}
  AND (
    (last."facts"->'delivery'->>'nextRetryAt') IS NULL
    OR (last."facts"->'delivery'->>'nextRetryAt')::timestamptz <= ${now}
  )`;
}

type DeliveryDbClient = Pick<typeof prisma, '$queryRaw' | 'autoInvestigationDecision'>;

export async function findLatestDeliveryDecisionId(
  client: Pick<typeof prisma, '$queryRaw'>,
  incidentId: string
): Promise<string | null> {
  const rows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT d."id"
    FROM "AutoInvestigationDecision" d
    WHERE d."incidentId" = ${incidentId}
      AND jsonb_typeof(d."facts"->'delivery') = 'object'
    ORDER BY d."createdAt" DESC, d."id" DESC
    LIMIT 1
  `);
  return rows[0]?.id ?? null;
}

/** Marks earlier unresolved delivery receipts on an incident as superseded once a newer brief supersedes them. */
export async function supersedePriorDeliveries(
  client: DeliveryDbClient,
  incidentId: string,
  newerDecisionId: string,
  now: Date
): Promise<number> {
  const rows = await client.$queryRaw<Array<{ id: string; facts: unknown }>>(Prisma.sql`
    SELECT d."id", d."facts"
    FROM "AutoInvestigationDecision" d
    WHERE d."incidentId" = ${incidentId}
      AND d."id" <> ${newerDecisionId}
      AND jsonb_typeof(d."facts"->'delivery') = 'object'
      AND (
        (d."facts"->'delivery'->>'hasFailed') = 'true'
        OR (d."facts"->'delivery'->>'pendingDispatch') = 'true'
      )
    ORDER BY d."createdAt" DESC
    LIMIT 20
  `);
  if (!rows.length) return 0;
  let updated = 0;
  for (const row of rows) {
    const receipt = readDeliveryReceipt(row.facts);
    if (!receipt || (!receipt.hasFailed && !receipt.pendingDispatch)) continue;
    const superseded = suppressDisallowedDeliveryTargets(receipt, null, 'superseded', now);
    await client.autoInvestigationDecision.update({
      where: { id: row.id },
      data: { facts: deliveryFactsWith(row.facts, superseded) },
    });
    updated += 1;
  }
  return updated;
}

export async function persistDeliveryReceipt(
  decisionId: string,
  baseFacts: unknown,
  receipt: DeliveryReceipt
): Promise<boolean> {
  try {
    await prisma.autoInvestigationDecision.update({
      where: { id: decisionId },
      data: { facts: deliveryFactsWith(baseFacts, receipt) },
    });
    return true;
  } catch (error) {
    const errorName = error instanceof Error ? error.name : 'error';
    logger.error('[Squire] Failed to persist auto-investigation delivery receipt', {
      decisionId,
      outcome: receipt.outcome,
      attempts: receipt.attempts,
      error: errorName,
    });
    try {
      addOperationalMetric('opsknight_auto_investigation_delivery_receipt_write_failed_total', 1, {
        outcome: receipt.outcome,
      });
    } catch {
      // Metrics never break delivery.
    }
    return false;
  }
}

// shortcut: the signing secret is derived from the active encryption key, so rotating that key changes it;
// store a dedicated secret if receivers need it to survive key rotation.
export function autoInvestigationWebhookSecret(): string | null {
  const key = getEncryptionKey();
  return key
    ? createHmac('sha256', key).update('squire-auto-investigation-webhook').digest('hex')
    : null;
}

const link = (incidentId: string) => `/incidents/${encodeURIComponent(incidentId)}?insights=why`;

/** The channel-safe values a template may use: verdict lines from the channel rendering, numbers, a link. */
function templateValues(
  input: DeliveryInput,
  channelBody: string,
  verdict: { topConfidence: number; inconclusive: boolean } | null
) {
  const hypotheses = channelBody
    .split('\n')
    .filter(line => /^\d+\. \*\*/.test(line) || /^Result: inconclusive/.test(line));
  return {
    title: input.title.replace(/[*_~`[\]<>|]/g, '').slice(0, 200),
    verdict:
      hypotheses.join('\n') || (input.answer ? 'Inconclusive so far.' : 'Evidence gathered.'),
    confidence: verdict ? `${Math.round(verdict.topConfidence * 100)}%` : 'n/a',
    signals: input.pack
      ? evidenceChannelLines(input.pack)
          .map(line => `- ${line}`)
          .join('\n')
      : '',
    link: link(input.incidentId),
    depth: input.depth.toLowerCase(),
  };
}

/** Inside the plan's quiet hours nothing is sent; the in-app note is written regardless. */
export function inQuietHours(plan: DeliveryPlan, now = new Date()): boolean {
  return Boolean(plan.quietHours && inTimeWindow({ ...plan.quietHours, when: 'INSIDE' }, now));
}

/** Channel-safe markdown for this delivery, or null when the plan's quiet rules hold it back. */
export function deliveryMarkdown(input: DeliveryInput): string | null {
  const { plan, answer, pack, incidentId } = input;
  const kpis = pack && plan.content === 'SUMMARY' ? evidenceChannelLines(pack) : [];
  if (answer) {
    const verdict = readVerdict(answer);
    if (plan.suppressInconclusive && verdict.inconclusive) return null;
    if (verdict.topConfidence < plan.minConfidence) return null;
    const body = channelSafeInvestigation(answer, incidentId);
    if (plan.template)
      return renderDeliveryTemplate(plan.template, templateValues(input, body, verdict));
    return kpis.length
      ? [body, '**Key signals**', ...kpis.map(line => `- ${line}`)].join('\n')
      : body;
  }
  // Evidence only: worth a post only when there is a metric to show.
  const lines = pack ? evidenceChannelLines(pack) : [];
  if (!lines.length) return null;
  if (plan.template) return renderDeliveryTemplate(plan.template, templateValues(input, '', null));
  const gaps = pack?.missing.length ?? 0;
  return [
    '**Squire evidence**',
    ...lines.map(line => `- ${line}`),
    ...(gaps ? [`_${gaps} source${gaps === 1 ? '' : 's'} could not be read._`] : []),
    `_Details: [open the incident in OpsKnight](${link(incidentId)})._`,
  ].join('\n');
}

/**
 * The brief as a chat card, from the same channel-safe parts as the text: hypothesis titles and confidence
 * (via channelSafeInvestigation), metric lines, which sources were checked and up to three next checks
 * (short steps for the responder). Never explanation prose or log text: they can quote records the channel's
 * members may not read.
 */
export function briefCard(input: DeliveryInput): SquireBriefCard {
  const safe = input.answer ? channelSafeInvestigation(input.answer, input.incidentId) : '';
  const causes = [...safe.matchAll(/^\d+\.\s+\*\*(.+?)\*\*\s+—\s+confidence (\d{1,3})%/gm)].map(
    match => ({
      title: match[1]!.slice(0, 200),
      confidence: Number(match[2]) / 100,
    })
  );
  const verdict = input.answer ? readVerdict(input.answer) : null;
  const inconclusive = !input.answer || Boolean(verdict?.inconclusive) || causes.length === 0;
  const safeVerdictReason =
    input.answer && inconclusive
      ? input.verdictReason && INCONCLUSIVE_REASONS.has(input.verdictReason)
        ? input.verdictReason
        : readVerdictReason(input.answer)
      : null;
  const seen = new Map<string, SquireBriefCard['sources'][number]>();
  for (const section of input.pack?.sections ?? []) {
    const label = section.connection?.name ?? (section.recipeId === 'changes' ? 'Changes' : null);
    if (!label) continue;
    const current = seen.get(label);
    // A source counts as read when any of its reads worked.
    const rank = { ok: 4, error: 3, empty: 2, skipped: 1 };
    if (!current || rank[section.status] > rank[current.status])
      seen.set(label, {
        label: label.slice(0, 80),
        status: section.status,
        // The source's own deep link (vendor view, commit or pull request); https only.
        ...(section.link && /^https:\/\//.test(section.link)
          ? { link: section.link.slice(0, 500) }
          : {}),
      });
    const source = seen.get(label);
    if (
      source &&
      source.status === 'ok' &&
      (section.coverage === 'partial' ||
        section.status === 'error' ||
        section.status === 'skipped' ||
        current?.status === 'error' ||
        current?.status === 'skipped')
    )
      source.label = `${label} (partial)`.slice(0, 80);
  }
  return {
    headline: input.answer
      ? inconclusive
        ? 'The evidence read so far does not establish a cause.'
        : causes[0]!.title
      : 'Evidence gathered; no AI conclusion for this incident.',
    inconclusive,
    concluded: Boolean(input.answer),
    ...(safeVerdictReason ? { verdictReason: safeVerdictReason } : {}),
    ...(input.fellBackToBrief ? { fellBackToBrief: true } : {}),
    causes: causes.slice(0, 3),
    signals: input.pack ? evidenceChannelLines(input.pack, 5) : [],
    sources: [...seen.values()].slice(0, 12),
    nextChecks: nextChecksOf(input.answer),
  };
}

/** The brief's first three "Next checks" as one-line steps, secrets and personal data masked (240 chars each). */
export function nextChecksOf(answer: string | null | undefined): string[] {
  const section = answer?.split(/^### Next checks\s*$/m)[1]?.split(/^#{1,3} /m)[0] ?? '';
  return [...section.matchAll(/^- (.+)$/gm)]
    .map(match => redactPersonalData(redactSecrets(match[1]!)).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 3)
    .map(line => (line.length > 240 ? `${line.slice(0, 239)}…` : line));
}

async function resolveNotificationResult(result: {
  id?: string;
  created?: boolean;
  skipped?: boolean;
  delivered?: boolean;
}): Promise<{ status: DestinationStatus; reason?: string }> {
  if (result.skipped) return { status: 'suppressed', reason: 'notification_skipped' };
  if (result.delivered === true) return { status: 'delivered' };
  // Crash-after-enqueue recovery: inspect the existing durable Notification row so already-delivered
  // or permanently failed dispatches reflect downstream truth without creating a second notification.
  if (result.created === false && result.id && prisma.notification?.findUnique) {
    const existing = await prisma.notification
      .findUnique({ where: { id: result.id }, select: { status: true } })
      .catch(() => null);
    if (existing?.status === 'DELIVERED' || existing?.status === 'SENT') {
      return { status: 'delivered' };
    }
    if (existing?.status === 'SKIPPED') {
      return { status: 'suppressed', reason: 'notification_skipped' };
    }
  }
  return { status: 'queued' };
}

function parsePublishStatus(result: unknown): {
  status: DestinationStatus;
  error?: string;
} {
  if (
    result === 'delivered' ||
    result === 'queued' ||
    result === 'suppressed' ||
    result === 'failed'
  ) {
    return { status: result };
  }
  return { status: 'failed', error: 'unconfirmed_publish_status' };
}

export async function deliverAutoInvestigation(input: DeliveryInput): Promise<DeliveryReceipt> {
  const { plan, incidentId, decisionId } = input;
  const now = input.now ?? new Date();
  const attempt = input.attempt ?? 1;
  const nowIso = now.toISOString();
  const previousMap = new Map((input.priorDestinations ?? []).map(item => [item.target, item]));
  const currentEmailHashes = destinationEmailHashes(plan);

  const buildSuppressedReceipt = (outcome: DeliveryOutcome, reason: string): DeliveryReceipt => ({
    decisionId,
    outcome,
    destinations: plan.targets.map(target => {
      const prior = previousMap.get(target);
      if (prior && !input.onlyTargets?.has(target) && input.onlyTargets) return prior;
      const endpointDigest = prior?.endpointDigest ?? destinationEndpointDigest(target, plan);
      const emailHashes =
        prior?.emailHashes ?? (target === 'EMAIL' ? currentEmailHashes : undefined);
      return {
        target,
        idempotencyKey:
          prior?.idempotencyKey ?? destinationKey(incidentId, decisionId, target, endpointDigest),
        endpointDigest,
        ...(emailHashes ? { emailHashes } : {}),
        status: 'suppressed',
        reason,
        attempts: attempt,
        updatedAt: nowIso,
      };
    }),
    hasFailed: false,
    pendingDispatch: false,
    attempts: attempt,
    nextRetryAt: null,
    revision: input.revision,
  });

  if (!plan.targets.length) {
    return buildSuppressedReceipt('nothing', 'no_targets');
  }
  const incident = await prisma.incident.findUnique({
    where: { id: incidentId },
    select: { status: true },
  });
  if (!incident) return buildSuppressedReceipt('nothing', 'incident_missing');
  if (plan.suppressIfResolved && incident.status === 'RESOLVED')
    return buildSuppressedReceipt('resolved', 'incident_resolved');
  if (inQuietHours(plan, now)) return buildSuppressedReceipt('quiet', 'quiet_hours');
  const markdown = deliveryMarkdown(input);
  if (!markdown) return buildSuppressedReceipt('quiet', 'suppressed_by_policy');
  // POST_ONCE: later runs only update the in-app note.
  if (plan.updates === 'POST_ONCE' && input.revision > 1)
    return buildSuppressedReceipt('quiet', 'post_once');
  const deliveryLimit = await checkRateLimit(
    `squire:auto-investigation:delivery:${incidentId}`,
    plan.maxPostsPerHour,
    3_600_000
  );
  if (!deliveryLimit.allowed) {
    const destinations = plan.targets.map((target): DestinationDeliveryState => {
      const prior = previousMap.get(target);
      if (prior && input.onlyTargets && !input.onlyTargets.has(target)) return prior;
      const endpointDigest = prior?.endpointDigest ?? destinationEndpointDigest(target, plan);
      const emailHashes =
        prior?.emailHashes ?? (target === 'EMAIL' ? currentEmailHashes : undefined);
      const auth = prior
        ? destinationAuthorizedForRetry(prior, target, plan)
        : { authorized: true };
      if (!auth.authorized) {
        return {
          target,
          idempotencyKey:
            prior?.idempotencyKey ?? destinationKey(incidentId, decisionId, target, endpointDigest),
          endpointDigest,
          ...(emailHashes ? { emailHashes } : {}),
          status: 'suppressed',
          reason: auth.reason ?? 'destination_changed',
          attempts: prior?.attempts ?? attempt,
          updatedAt: nowIso,
        };
      }
      return {
        target,
        idempotencyKey:
          prior?.idempotencyKey ?? destinationKey(incidentId, decisionId, target, endpointDigest),
        endpointDigest,
        ...(emailHashes ? { emailHashes } : {}),
        status: prior?.status === 'failed' ? 'failed' : 'queued',
        reason: 'rate_limited',
        ...(prior?.error ? { error: prior.error } : {}),
        attempts: prior?.attempts ?? attempt,
        updatedAt: nowIso,
      };
    });
    const hasFailed = destinations.some(d => d.status === 'failed');
    const pendingDispatch = destinations.some(d => isWorkerPendingDestination(d, true));
    const deferUntil = Math.max(deliveryLimit.resetAt, now.getTime() + 60_000);
    return {
      decisionId,
      outcome: 'rate_limited',
      destinations,
      hasFailed,
      pendingDispatch,
      attempts: attempt,
      nextRetryAt:
        (hasFailed || pendingDispatch) && attempt < DELIVERY_RETRY_MAX_ATTEMPTS
          ? new Date(deferUntil).toISOString()
          : null,
      revision: input.revision,
    };
  }

  const verdict = input.answer ? readVerdict(input.answer) : null;
  const heading = input.answer
    ? `Squire ${input.depth === 'SUMMARY' ? 'summary' : 'investigation'}${input.revision > 1 ? ` (update ${input.revision - 1})` : ''}: ${input.title}`
    : `Squire evidence: ${input.title}`;
  // THREAD_UPDATES: the first result is edited in place, every later one is a new threaded reply.
  const kind = plan.updates === 'THREAD_UPDATES' && input.revision > 1 ? 'DIGEST' : 'INVESTIGATION';
  const post = (destination: SquireDestination) =>
    publishSquireUpdate({
      incidentId,
      kind,
      title: heading.slice(0, 200),
      markdown,
      destination,
      // Digests stay threaded text; the brief itself is a card (a custom template keeps its own text).
      ...(kind === 'INVESTIGATION' && !plan.template ? { card: briefCard(input) } : {}),
    });

  const destinations: DestinationDeliveryState[] = [];
  for (const target of plan.targets) {
    const prior = previousMap.get(target);
    if (input.onlyTargets && !input.onlyTargets.has(target)) {
      if (prior) destinations.push(prior);
      continue;
    }
    const endpointDigest = prior?.endpointDigest ?? destinationEndpointDigest(target, plan);
    const emailHashes = prior?.emailHashes ?? (target === 'EMAIL' ? currentEmailHashes : undefined);
    const idempotencyKey =
      prior?.idempotencyKey ?? destinationKey(incidentId, decisionId, target, endpointDigest);

    const auth = prior ? destinationAuthorizedForRetry(prior, target, plan) : { authorized: true };
    if (!auth.authorized) {
      destinations.push({
        target,
        idempotencyKey,
        endpointDigest,
        ...(emailHashes ? { emailHashes } : {}),
        status: 'suppressed',
        reason: auth.reason ?? 'destination_changed',
        attempts: attempt,
        updatedAt: nowIso,
      });
      continue;
    }

    let status: DestinationStatus = 'suppressed';
    let reason: string | undefined;
    let errorMessage: string | undefined;
    try {
      if (target === 'WAR_ROOM') {
        const parsed = parsePublishStatus(await post('WAR_ROOM'));
        status = parsed.status;
        if (parsed.error) errorMessage = parsed.error;
      } else if (target === 'ALERT_THREAD') {
        const parsed = parsePublishStatus(await post('ALERT_THREAD'));
        status = parsed.status;
        if (parsed.error) errorMessage = parsed.error;
      } else if (target === 'CHANNEL' && plan.channel) {
        const notifResult = await enqueueCentralNotification({
          category: 'INCIDENT',
          channel: plan.channel.provider === 'SLACK' ? 'SLACK' : 'MICROSOFT_TEAMS',
          recipientType:
            plan.channel.provider === 'SLACK' ? 'SLACK_CHANNEL' : 'MICROSOFT_TEAMS_CHANNEL',
          recipientAddress: plan.channel.channel,
          incidentId,
          templateKey: 'squire-auto-investigation-channel',
          sourceType: 'SQUIRE_AUTO_INVESTIGATION',
          sourceId: incidentId,
          eventKey: `${idempotencyKey}:${plan.channel.channel}`,
          displayMessage: heading.slice(0, 200),
          trafficClass: 'TRANSACTIONAL',
          payload: {
            kind: 'CHAT_TEXT',
            provider: plan.channel.provider,
            channel: plan.channel.channel,
            ...(plan.channel.teamId ? { teamId: plan.channel.teamId } : {}),
            ...(plan.channel.tenantId ? { tenantId: plan.channel.tenantId } : {}),
            title: heading.slice(0, 200),
            text: markdown,
            url: `${getBaseUrl()}${link(incidentId)}`,
          },
        });
        const resolved = await resolveNotificationResult(notifResult);
        status = resolved.status;
        if (resolved.reason) reason = resolved.reason;
        if (status === 'failed') errorMessage = resolved.reason;
      } else if (target === 'EMAIL' && plan.emails?.length) {
        const {
          authorized,
          emails: targetEmails,
          reason: emailReason,
        } = authorizedEmailsForRetry(prior, plan);
        if (!authorized || !targetEmails.length) {
          status = 'suppressed';
          reason = emailReason ?? 'destination_changed';
        } else {
          const [{ renderEmail }, { SquireAutoInvestigationEmail }] = await Promise.all([
            import('@/emails/render'),
            import('@/emails/templates/squire-auto-investigation'),
          ]);
          const card = briefCard(input);
          const template = await renderEmail(
            SquireAutoInvestigationEmail({
              incidentTitle: input.title.slice(0, 200),
              depth: input.answer
                ? input.depth === 'SUMMARY'
                  ? 'summary'
                  : 'investigation'
                : 'evidence',
              outcome: !card.concluded
                ? 'collected'
                : card.inconclusive
                  ? 'inconclusive'
                  : 'concluded',
              notes: [
                ...(card.verdictReason ? [`Reason: ${card.verdictReason}`] : []),
                ...(card.fellBackToBrief
                  ? ['Full investigation could not complete; showing the evidence brief instead.']
                  : []),
              ],
              verdict: templateValues(
                input,
                input.answer ? channelSafeInvestigation(input.answer, incidentId) : '',
                verdict
              )
                .verdict.split('\n')
                .map(line => line.replace(/\*\*/g, ''))
                .filter(Boolean),
              signals: input.pack ? evidenceChannelLines(input.pack) : [],
              incidentUrl: `${getBaseUrl()}${link(incidentId)}`,
              revision: input.revision,
            })
          );
          const outcomes: Array<{ status: DestinationStatus; reason?: string }> = [];
          for (const to of targetEmails) {
            const notifResult = await enqueueCentralNotification({
              category: 'INCIDENT',
              channel: 'EMAIL',
              recipientType: 'EMAIL',
              recipientAddress: to,
              incidentId,
              templateKey: 'squire-auto-investigation',
              sourceType: 'SQUIRE_AUTO_INVESTIGATION',
              sourceId: incidentId,
              eventKey: `${idempotencyKey}:${to.trim().toLowerCase()}`,
              displayMessage: heading.slice(0, 200),
              trafficClass: 'TRANSACTIONAL',
              payload: {
                kind: 'EMAIL',
                to,
                subject: heading.slice(0, 200),
                ...template,
              },
            });
            outcomes.push(await resolveNotificationResult(notifResult));
          }
          if (outcomes.every(o => o.status === 'suppressed')) {
            status = 'suppressed';
            reason = outcomes[0]?.reason ?? 'notification_skipped';
          } else if (outcomes.every(o => o.status === 'delivered')) {
            status = 'delivered';
          } else if (outcomes.some(o => o.status === 'failed')) {
            status = 'failed';
            errorMessage = 'notification_failed';
          } else {
            status = 'queued';
          }
        }
      } else if (target === 'JIRA') {
        // A comment on every Jira issue linked to the incident, through the durable Jira operation queue.
        const links = await prisma.externalIssueLink.findMany({
          where: jiraCommentableIncidentLinksWhere(incidentId),
          select: { externalKey: true },
          take: 5,
        });
        if (links.length) {
          await enqueueJiraCommentOperations(
            links.flatMap(row =>
              row.externalKey
                ? [
                    {
                      incidentId,
                      externalKey: row.externalKey,
                      eventId: `squire-auto-investigation-${decisionId}`,
                      comment:
                        `${heading}\n\n${markdown.replace(/\*\*/g, '').replace(/_/g, '')}\n\n${getBaseUrl()}${link(incidentId)}`.slice(
                          0,
                          8_000
                        ),
                    },
                  ]
                : []
            )
          );
          status = 'queued';
        } else {
          status = 'suppressed';
          reason = 'no_linked_issue';
        }
      } else if (target === 'WEBHOOK' && plan.webhookUrl) {
        // A durable notification intent: the control plane retries, records every attempt and applies the
        // outbound address checks (HTTPS only here, enforced when the rule was saved).
        const secret = autoInvestigationWebhookSecret();
        const endpoint = createHash('sha256').update(plan.webhookUrl).digest('hex').slice(0, 16);
        const notifResult = await enqueueCentralNotification({
          category: 'INCIDENT',
          channel: 'WEBHOOK',
          recipientType: 'WEBHOOK',
          recipientAddress: plan.webhookUrl,
          incidentId,
          templateKey: 'squire-auto-investigation',
          sourceType: 'SQUIRE_AUTO_INVESTIGATION',
          sourceId: incidentId,
          eventKey: `${idempotencyKey}:${endpoint}`,
          displayMessage: heading.slice(0, 200),
          trafficClass: 'TRANSACTIONAL',
          payload: {
            kind: 'WEBHOOK',
            url: plan.webhookUrl,
            ...(secret ? { secret } : {}),
            payload: {
              type: 'squire.auto_investigation',
              incidentId,
              title: input.title.slice(0, 200),
              depth: input.depth,
              revision: input.revision,
              verdict: verdict
                ? { inconclusive: verdict.inconclusive, topConfidence: verdict.topConfidence }
                : null,
              signals: input.pack ? evidenceChannelLines(input.pack, 10) : [],
              missing: input.pack?.missing.length ?? 0,
              markdown,
              url: `${getBaseUrl()}${link(incidentId)}`,
            },
          },
        });
        const resolved = await resolveNotificationResult(notifResult);
        status = resolved.status;
        if (resolved.reason) reason = resolved.reason;
        if (status === 'failed') errorMessage = resolved.reason;
      } else {
        status = 'suppressed';
        reason = 'target_unconfigured';
      }
    } catch (error) {
      status = 'failed';
      errorMessage = error instanceof Error ? error.name : 'error';
      // One failing destination never stops the others; failed states remain retryable on decision facts.
      logger.warn('[Squire] Auto-investigation delivery failed', {
        target,
        error: errorMessage,
      });
    }
    destinations.push({
      target,
      idempotencyKey,
      endpointDigest,
      ...(emailHashes ? { emailHashes } : {}),
      status,
      ...(reason ? { reason } : {}),
      ...(errorMessage ? { error: errorMessage } : {}),
      attempts: attempt,
      updatedAt: nowIso,
    });
  }

  const hasFailed = destinations.some(d => d.status === 'failed');
  const anySucceeded = destinations.some(d => d.status === 'delivered' || d.status === 'queued');
  const outcome: DeliveryOutcome = hasFailed ? (anySucceeded ? 'partial' : 'failed') : 'delivered';
  return {
    decisionId,
    outcome,
    destinations,
    hasFailed,
    pendingDispatch: false,
    attempts: attempt,
    nextRetryAt:
      hasFailed && attempt < DELIVERY_RETRY_MAX_ATTEMPTS ? nextDeliveryRetryAt(now, attempt) : null,
    revision: input.revision,
  };
}
