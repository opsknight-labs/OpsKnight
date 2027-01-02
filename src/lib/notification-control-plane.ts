import {
  invitationDeliveryRevoked,
  type InvitationDeliveryPolicy,
} from '@/lib/users/invitation-policy';
import 'server-only';

import crypto from 'crypto';
import { recoverAbandonedNotificationDispatches } from './notification-dispatch-recovery';
import {
  UNFINISHED_DISPATCH_OUTCOMES,
  notificationClaimAvailable,
  notificationClaimDeadlineSql,
  startNotificationClaimHeartbeat,
  LEGACY_NOTIFICATION_CLAIM_MS,
} from './notification-claim-lease';
import {
  cleanNotificationProviderFeedback,
  reconcileNotificationProviderFeedback,
} from './notification-provider-feedback';
import {
  Prisma,
  type NotificationCategory,
  type NotificationTrafficClass,
  type NotificationChannel,
  type NotificationRecipientType,
} from '@prisma/client';
import prisma from '@/lib/prisma';
import {
  CircuitBreakerError,
  CircuitBreakerTimeoutError,
  CircuitBreakers,
  type CircuitBreaker,
} from './circuit-breaker';
import { decrypt, encrypt } from '@/lib/encryption';
import { readSlackWebhookUrl, slackWebhookHandle } from '@/lib/slack-webhook-secret';
import {
  acquireProviderAdmission,
  acquireProviderConcurrency,
  deferProviderAdmission,
  releaseProviderConcurrency,
  type ProviderAdmissionScope,
} from './provider-admission';
import { defaultNotificationMaxAttempts, notificationRetryDelayMs } from './notification-delivery';
import { logger } from './logger';
import type { SlackLiveCardRequest } from './slack/live-card';
import {
  defaultNotificationPolicy,
  notificationAgingFloor,
  NOTIFICATION_AGING_FLOOR,
} from './notification-priority';
import { z } from 'zod/v3';
import {
  countRelatedNotificationGroups,
  decideNotificationNoise,
  notificationNoiseDecision,
} from './notification-noise-controller';
import {
  notificationEndpointAddressHash,
  syncUserNotificationEndpoint,
} from './user-notification-endpoints';

const MAX_ENCRYPTED_PAYLOAD_BYTES = 768 * 1024;
const MAX_ERROR_LENGTH = 1_000;
const CLAIM_TIMEOUT_MS = LEGACY_NOTIFICATION_CLAIM_MS;
const SYSTEM_NOTIFICATION_BATCH_SIZE = 100;
const SYSTEM_NOTIFICATION_CONCURRENCY = 10;
const EXPIRED_NOTIFICATION_CLEANUP_BATCH_SIZE = 100;
export const UNKNOWN_RECONCILIATION_DELAY_MS = 5 * 60_000;
const UNKNOWN_CALLBACK_MAX_AGE_MS = 15 * 60_000;

export type DeliveryReconciliationCapability = 'CALLBACK' | 'IDEMPOTENT_RETRY' | 'UNSUPPORTED';

export function deliveryReconciliationCapability(
  channel: NotificationChannel,
  provider?: string | null
): DeliveryReconciliationCapability {
  const normalized = provider?.toLowerCase() ?? '';
  if (
    (channel === 'SMS' || channel === 'VOICE' || channel === 'WHATSAPP') &&
    normalized.includes('twilio')
  )
    return 'CALLBACK';
  // Push dispatches are keyed by the durable notification id, which providers
  // supporting collapse/idempotency can safely receive again.
  if (channel === 'PUSH') return 'IDEMPOTENT_RETRY';
  return 'UNSUPPORTED';
}

type IncidentPresentation = {
  id: string;
  title: string;
  status: string;
  urgency: string;
  serviceName: string;
  assigneeName?: string;
};

type LifecycleDeliveryPolicy = {
  incidentId: string;
  eventType: string;
  expectedStatus?: string;
  escalationGeneration?: number | null;
  serviceId?: string;
  targetKind?:
    | 'SERVICE_SLACK_CHANNEL'
    | 'SERVICE_SLACK_WEBHOOK'
    | 'SERVICE_MICROSOFT_TEAMS_CHANNEL'
    | 'WEBHOOK_INTEGRATION'
    | 'LEGACY_SERVICE_WEBHOOK';
  targetId?: string;
  targetAddress?: string;
  /** Webhook integration type the payload was formatted for. */
  targetType?: string;
};

export type CentralNotificationPayload =
  | {
      kind:
        | 'INCIDENT_EMAIL'
        | 'INCIDENT_SMS'
        | 'INCIDENT_VOICE'
        | 'INCIDENT_PUSH'
        | 'INCIDENT_WHATSAPP'
        | 'INCIDENT_SLACK';
      userId: string;
      incidentId: string;
      eventType: 'triggered' | 'acknowledged' | 'resolved' | 'updated';
      eventAt: string;
      escalationGeneration?: number;
      escalationStep?: number;
      /** A hand-paged responder: only resolution supersedes it (see escalation/notification-intents). */
      responderPage?: boolean;
      /** Responder pages: the incident status and instant when paged. */
      statusAtPage?: string;
      pagedAt?: string;
      durableMessage: string;
      providerKey?: string;
      emailRoute?: string[];
      /** Set on a delayed personal-rule step (see notifications/rules.ts). */
      ruleDelayMinutes?: number;
      assigneeAtPage?: string | null;
    }
  | {
      kind: 'EMAIL';
      invitationPolicy?: InvitationDeliveryPolicy;
      to: string;
      subject: string;
      html?: string;
      contentId?: string;
      unsubscribeUrl?: string;
      /** RFC 8058 one-click endpoint; sent as List-Unsubscribe + List-Unsubscribe-Post. */
      listUnsubscribeUrl?: string;
      startTime?: string;
      endTimeSection?: string;
      postedAtSection?: string;
      text?: string;
      providerScope?: {
        statusPageId: string;
        subscriptionId?: string;
        incidentId?: string;
        eventType?: string;
        expectedStatus?: string;
        escalationGeneration?: number | null;
      };
      providerKey?: string;
      emailRoute?: string[];
    }
  | { kind: 'SMS'; to: string; message: string; providerKey?: string }
  | { kind: 'VOICE'; to: string; message: string; providerKey?: string }
  | { kind: 'WHATSAPP'; to: string; message: string; from?: string; providerKey?: string }
  | {
      kind: 'PUSH';
      userId: string;
      title: string;
      body: string;
      data?: Record<string, unknown>;
      badge?: number;
      providerKey?: string;
      targetDeviceId?: string;
    }
  | {
      kind: 'SLACK_CHANNEL';
      channel: string;
      incident: IncidentPresentation;
      eventType: 'triggered' | 'acknowledged' | 'resolved';
      includeInteractiveButtons?: boolean;
      serviceId?: string;
      additionalMessage?: string;
      lifecyclePolicy?: LifecycleDeliveryPolicy;
      /** Live-card delivery (edit in place + thread reply); absent on older queued rows. */
      card?: SlackLiveCardRequest;
    }
  | {
      kind: 'SLACK_WEBHOOK';
      incident: IncidentPresentation;
      eventType: 'triggered' | 'acknowledged' | 'resolved';
      webhookUrl?: string;
      serviceId?: string;
      additionalMessage?: string;
      lifecyclePolicy?: LifecycleDeliveryPolicy;
    }
  | {
      kind: 'WEBHOOK';
      url: string;
      payload: Record<string, unknown>;
      headers?: Record<string, string>;
      secret?: string;
      method?: 'POST' | 'PUT' | 'PATCH';
      timeout?: number;
      lifecyclePolicy?: LifecycleDeliveryPolicy;
    }
  | {
      kind: 'STATUS_PAGE_WEBHOOK';
      url: string;
      secret: string;
      payload: { event: string; timestamp: string; data: unknown };
      deliveryId: string;
      webhookId: string;
      statusPageId?: string;
      incidentId?: string;
      serviceId?: string;
      expectedStatus?: string;
      escalationGeneration?: number | null;
    }
  | {
      /** A plain, non-incident message posted by the bot (business-service status, error budget). */
      kind: 'CHAT_TEXT';
      provider: 'SLACK' | 'MICROSOFT_TEAMS';
      /** Slack channel id or #name; Teams channel id. */
      channel: string;
      /** Teams only. */
      tenantId?: string;
      teamId?: string;
      title: string;
      text: string;
      url?: string;
    }
  | {
      kind: 'MICROSOFT_TEAMS_CHANNEL';
      destinationId: string;
      incident: IncidentPresentation & {
        description?: string | null;
        priority?: string | null;
        assigneeName?: string | null;
        incidentUrl: string;
        createdAt: Date;
        acknowledgedAt?: Date | null;
        resolvedAt?: Date | null;
      };
      eventType: 'triggered' | 'acknowledged' | 'resolved';
      lifecyclePolicy?: LifecycleDeliveryPolicy;
    };

type IncidentCentralPayload = Extract<
  CentralNotificationPayload,
  {
    kind:
      | 'INCIDENT_EMAIL'
      | 'INCIDENT_SMS'
      | 'INCIDENT_VOICE'
      | 'INCIDENT_PUSH'
      | 'INCIDENT_WHATSAPP'
      | 'INCIDENT_SLACK';
  }
>;

export type CentralNotificationInput = {
  category: NotificationCategory;
  channel: NotificationChannel;
  recipientType: NotificationRecipientType;
  recipientId?: string;
  recipientAddress: string;
  userId?: string;
  incidentId?: string;
  templateKey: string;
  sourceType: string;
  sourceId: string;
  eventKey: string;
  displayMessage: string;
  payload: CentralNotificationPayload;
  priority?: number;
  trafficClass?: NotificationTrafficClass;
  scheduledAt?: Date;
  expiresAt?: Date;
  eventAt?: Date | string;
  maxAttempts?: number;
  contentId?: string;
  fanoutId?: string;
  tenantKey?: string;
  /** Pre-paging storm child: roll this notification up under the parent incident's (noise controller). */
  rollUpParentId?: string;
  /** Recipient opted in to bundling and this page is low urgency (noise controller decides). */
  bundle?: boolean;
  /** Escalation step that sent this page, stored for step analytics. */
  escalationStepIndex?: number;
  /** Record the page as SKIPPED for this reason (for example quiet hours) instead of delivering it. */
  suppressedReason?: string;
};

const centralNotificationInputSchema = z
  .object({
    category: z.enum(['INCIDENT', 'SECURITY', 'STATUS_PAGE', 'SLA', 'ADMINISTRATION', 'SYSTEM']),
    channel: z.enum([
      'EMAIL',
      'SMS',
      'VOICE',
      'PUSH',
      'SLACK',
      'WEBHOOK',
      'WHATSAPP',
      'MICROSOFT_TEAMS',
    ]),
    recipientType: z.enum([
      'USER',
      'EMAIL',
      'PHONE',
      'SUBSCRIBER',
      'SLACK_CHANNEL',
      'WEBHOOK',
      'MICROSOFT_TEAMS_CHANNEL',
    ]),
    recipientId: z.string().max(191).optional(),
    recipientAddress: z.string().max(2_048),
    userId: z.string().max(191).optional(),
    incidentId: z.string().max(191).optional(),
    templateKey: z.string().max(191),
    sourceType: z.string().max(191),
    sourceId: z.string().max(191),
    eventKey: z.string().max(512),
    displayMessage: z.string().max(2_000),
    payload: z.unknown(),
    priority: z.number().int().optional(),
    trafficClass: z.enum(['CRITICAL', 'TRANSACTIONAL', 'PUBLIC_INCIDENT', 'BULK']).optional(),
    scheduledAt: z.date().optional(),
    expiresAt: z.date().optional(),
    eventAt: z.union([z.date(), z.string()]).optional(),
    maxAttempts: z.number().int().optional(),
    contentId: z.string().max(191).optional(),
    fanoutId: z.string().max(191).optional(),
    tenantKey: z.string().trim().min(1).max(191).optional(),
    rollUpParentId: z.string().max(191).optional(),
    bundle: z.boolean().optional(),
    escalationStepIndex: z.number().int().min(0).max(1_000).optional(),
    suppressedReason: z.string().max(500).optional(),
  })
  .strict();

type NotificationStore = Pick<Prisma.TransactionClient, 'notification'> &
  Partial<Pick<Prisma.TransactionClient, 'userNotificationEndpoint'>>;

type DeliveryResult = {
  success: boolean;
  skipped?: boolean;
  error?: string;
  providerMessageId?: string;
  statusCode?: number;
  retryAfterMs?: number;
  errorCode?: string;
  /** When set, indicates the delivery attempt was pre-created before the provider
   *  call (e.g. Voice needs the attempt ID for callback URL correlation). The
   *  post-dispatch flow should update the existing attempt instead of creating one. */
  preCreatedAttemptId?: string;
};

function normalizedRecipient(channel: NotificationChannel, recipient: string): string {
  const value = recipient.trim();
  if (channel === 'EMAIL') return value.toLowerCase();
  if (channel === 'SMS' || channel === 'VOICE' || channel === 'WHATSAPP')
    return value.replace(/[\s().-]/g, '');
  return value;
}

export function maskedNotificationRecipient(
  channel: NotificationChannel,
  recipient: string
): string {
  const value = normalizedRecipient(channel, recipient);
  if (channel === 'EMAIL') {
    const separator = value.lastIndexOf('@');
    if (separator <= 0) return '***';
    const local = value.slice(0, separator);
    return `${local.slice(0, 1)}***@${value.slice(separator + 1)}`;
  }
  if (channel === 'SMS' || channel === 'VOICE' || channel === 'WHATSAPP') {
    return value.length > 4 ? `***${value.slice(-4)}` : '***';
  }
  if (channel === 'WEBHOOK') {
    try {
      return new URL(value).origin;
    } catch {
      return 'Webhook endpoint';
    }
  }
  return value.length > 24 ? `${value.slice(0, 21)}...` : value;
}

function recipientDigest(channel: NotificationChannel, recipient: string): string {
  return notificationEndpointAddressHash(channel, recipient);
}

function stableDigest(...parts: string[]): string {
  return crypto.createHash('sha256').update(parts.join('\u001f')).digest('hex');
}

function intentId(deliveryKey: string): string {
  return `notification_${deliveryKey.slice(0, 31)}`;
}

function channelForPayload(payload: CentralNotificationPayload): NotificationChannel {
  if (payload.kind === 'INCIDENT_EMAIL') return 'EMAIL';
  if (payload.kind === 'INCIDENT_SMS') return 'SMS';
  if (payload.kind === 'INCIDENT_VOICE') return 'VOICE';
  if (payload.kind === 'INCIDENT_PUSH') return 'PUSH';
  if (payload.kind === 'INCIDENT_WHATSAPP') return 'WHATSAPP';
  if (payload.kind === 'INCIDENT_SLACK') return 'SLACK';
  if (payload.kind === 'SLACK_CHANNEL' || payload.kind === 'SLACK_WEBHOOK') return 'SLACK';
  if (payload.kind === 'MICROSOFT_TEAMS_CHANNEL') return 'MICROSOFT_TEAMS';
  if (payload.kind === 'CHAT_TEXT') return payload.provider;
  if (payload.kind === 'STATUS_PAGE_WEBHOOK') return 'WEBHOOK';
  return payload.kind;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isCentralNotificationPayload(value: unknown): value is CentralNotificationPayload {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case 'INCIDENT_EMAIL':
    case 'INCIDENT_SMS':
    case 'INCIDENT_VOICE':
    case 'INCIDENT_PUSH':
    case 'INCIDENT_WHATSAPP':
    case 'INCIDENT_SLACK':
      return (
        hasText(value.userId) &&
        hasText(value.incidentId) &&
        hasText(value.eventType) &&
        hasText(value.eventAt) &&
        hasText(value.durableMessage)
      );
    case 'EMAIL':
      return (
        hasText(value.to) &&
        hasText(value.subject) &&
        (hasText(value.html) || hasText(value.contentId))
      );
    case 'SMS':
    case 'VOICE':
    case 'WHATSAPP':
      return hasText(value.to) && hasText(value.message);
    case 'PUSH':
      return hasText(value.userId) && hasText(value.title) && hasText(value.body);
    case 'SLACK_CHANNEL':
      return hasText(value.channel) && isRecord(value.incident) && hasText(value.incident.id);
    case 'SLACK_WEBHOOK':
      return isRecord(value.incident) && hasText(value.incident.id);
    case 'MICROSOFT_TEAMS_CHANNEL':
      return hasText(value.destinationId) && isRecord(value.incident) && hasText(value.incident.id);
    case 'CHAT_TEXT':
      return (
        hasText(value.channel) &&
        hasText(value.title) &&
        hasText(value.text) &&
        (value.provider === 'SLACK' ||
          (value.provider === 'MICROSOFT_TEAMS' &&
            hasText(value.tenantId) &&
            hasText(value.teamId)))
      );
    case 'WEBHOOK':
      return hasText(value.url) && isRecord(value.payload);
    case 'STATUS_PAGE_WEBHOOK':
      return (
        hasText(value.url) &&
        hasText(value.secret) &&
        hasText(value.deliveryId) &&
        hasText(value.webhookId) &&
        isRecord(value.payload) &&
        hasText(value.payload.event) &&
        hasText(value.payload.timestamp)
      );
    default:
      return false;
  }
}

function assertValidInput(input: CentralNotificationInput): void {
  if (!centralNotificationInputSchema.safeParse(input).success) {
    throw new Error('Notification input is invalid');
  }
  if (!isCentralNotificationPayload(input.payload)) {
    throw new Error('Notification payload is incomplete or unsupported');
  }
  if (channelForPayload(input.payload) !== input.channel) {
    throw new Error('Notification payload does not match the selected channel');
  }
  if (!input.templateKey.trim() || !input.sourceType.trim() || !input.sourceId.trim()) {
    throw new Error('Notification template and source identity are required');
  }
  if (!hasText(input.recipientAddress)) {
    throw new Error('Notification recipient is required');
  }
  if (!input.eventKey.trim()) throw new Error('A stable notification event key is required');
  if (input.expiresAt && input.scheduledAt && input.expiresAt <= input.scheduledAt) {
    throw new Error('Notification expiry must be later than its scheduled time');
  }
}

function tenantKeyForInput(input: CentralNotificationInput): string {
  if (input.tenantKey?.trim()) return input.tenantKey.trim().slice(0, 191);
  const payload = input.payload;
  if (payload.kind === 'EMAIL' && payload.providerScope?.statusPageId) {
    return `status-page:${payload.providerScope.statusPageId}`;
  }
  if (payload.kind === 'STATUS_PAGE_WEBHOOK' && payload.statusPageId) {
    return `status-page:${payload.statusPageId}`;
  }
  return input.userId ? `user:${input.userId}` : 'system';
}

function isUniqueConstraintError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === 'P2002';
  }
  return Boolean(
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

export const NOTIFICATION_FRESHNESS_TTL_MS = {
  RESPONDER_CRITICAL: 30 * 60 * 1_000, // 30 minutes for incident/escalation pages
  TRANSACTIONAL: 2 * 60 * 60 * 1_000, // 2 hours for auth, user invites, verifications
  PUBLIC_INCIDENT: 6 * 60 * 60 * 1_000, // 6 hours for public status incident updates
  BULK: 24 * 60 * 60 * 1_000, // 24 hours for broad subscriber broadcasts
} as const;

/**
 * Maximum permitted age for a notification based on its traffic class.
 * Used as a fallback when `expiresAt` is NULL (pre-upgrade rows or rows
 * created before the freshness policy was introduced).
 */
export function ttlMsForTrafficClass(
  trafficClass: string | null | undefined,
  category?: string | null
): number {
  if (trafficClass === 'CRITICAL' || category === 'INCIDENT')
    return NOTIFICATION_FRESHNESS_TTL_MS.RESPONDER_CRITICAL;
  if (trafficClass === 'TRANSACTIONAL') return NOTIFICATION_FRESHNESS_TTL_MS.TRANSACTIONAL;
  if (trafficClass === 'PUBLIC_INCIDENT') return NOTIFICATION_FRESHNESS_TTL_MS.PUBLIC_INCIDENT;
  return NOTIFICATION_FRESHNESS_TTL_MS.BULK;
}

export function resolveNotificationExpiry(
  input: CentralNotificationInput,
  scheduledAt: Date
): Date {
  if (input.expiresAt) return input.expiresAt;
  const policy = defaultNotificationPolicy(input.category, input.templateKey);
  const trafficClass = input.trafficClass ?? policy.trafficClass;
  const ttlMs =
    trafficClass === 'CRITICAL' || input.category === 'INCIDENT'
      ? NOTIFICATION_FRESHNESS_TTL_MS.RESPONDER_CRITICAL
      : trafficClass === 'TRANSACTIONAL'
        ? NOTIFICATION_FRESHNESS_TTL_MS.TRANSACTIONAL
        : trafficClass === 'PUBLIC_INCIDENT'
          ? NOTIFICATION_FRESHNESS_TTL_MS.PUBLIC_INCIDENT
          : NOTIFICATION_FRESHNESS_TTL_MS.BULK;

  let originTime = scheduledAt.getTime();
  // A triggered page's eventAt is the incident's creation instant (its identity),
  // but each escalation step/repeat is a fresh page: freshness starts when it is sent.
  const isTriggeredPage =
    input.category === 'INCIDENT' &&
    !!input.payload &&
    typeof input.payload === 'object' &&
    (input.payload as { eventType?: unknown }).eventType === 'triggered';
  if (isTriggeredPage) return new Date(originTime + ttlMs);
  if (input.eventAt) {
    const parsed = new Date(input.eventAt).getTime();
    if (!Number.isNaN(parsed)) originTime = parsed;
  } else if (
    input.payload &&
    typeof input.payload === 'object' &&
    'eventAt' in input.payload &&
    typeof (input.payload as { eventAt?: unknown }).eventAt === 'string'
  ) {
    const parsed = new Date((input.payload as { eventAt: string }).eventAt).getTime();
    if (!Number.isNaN(parsed)) originTime = parsed;
  }

  return new Date(originTime + ttlMs);
}

export async function createCentralNotificationIntent(
  input: CentralNotificationInput,
  store: NotificationStore = prisma
): Promise<{ id: string; created: boolean; skipped?: boolean }> {
  assertValidInput(input);
  const recipientHash = recipientDigest(input.channel, input.recipientAddress);
  const deliveryKey = stableDigest(
    input.category,
    input.channel,
    recipientHash,
    input.templateKey,
    input.sourceType,
    input.sourceId,
    input.eventKey
  );
  let unavailableEndpointStatus: string | undefined;
  if (input.recipientType === 'USER' && input.userId) {
    const endpoint = await syncUserNotificationEndpoint(
      { userId: input.userId, channel: input.channel, address: input.recipientAddress },
      store.userNotificationEndpoint
        ? { userNotificationEndpoint: store.userNotificationEndpoint }
        : undefined
    );
    if (!endpoint.available) unavailableEndpointStatus = endpoint.status;
  }
  const serializedPayload = JSON.stringify(input.payload);
  if (Buffer.byteLength(serializedPayload, 'utf8') > MAX_ENCRYPTED_PAYLOAD_BYTES) {
    throw new Error('Notification payload exceeds the durable delivery limit');
  }
  const payloadEncrypted = await encrypt(serializedPayload);
  const scheduledAt = input.scheduledAt ?? new Date();
  const policy = defaultNotificationPolicy(input.category, input.templateKey);
  const trafficClass = input.trafficClass ?? policy.trafficClass;
  const maxAttempts = Math.min(
    Math.max(input.maxAttempts ?? defaultNotificationMaxAttempts(trafficClass), 1),
    20
  );
  const priority = Math.min(
    Math.max(input.priority ?? policy.priority, notificationAgingFloor(trafficClass)),
    9
  );
  const id = intentId(deliveryKey);
  const suppressedReason = input.suppressedReason;
  const noiseDecision =
    unavailableEndpointStatus || suppressedReason
      ? ({ action: 'DELIVER' } as const)
      : await notificationNoiseDecision(store, {
          recipientId: input.recipientId || recipientHash,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          eventType: input.templateKey,
          trafficClass,
          priority,
          rollUpParentId: input.rollUpParentId,
          bundle: input.bundle,
          channel: input.channel,
        });
  const effectiveScheduledAt =
    noiseDecision.action === 'DEFER' || noiseDecision.action === 'BUNDLE'
      ? noiseDecision.until
      : scheduledAt;

  // Inside a caller's transaction a failed insert aborts the whole transaction, so a retried
  // intent (same delivery key) must be found first, not recovered in the catch below.
  const already =
    store === prisma
      ? null
      : await store.notification.findUnique({
          where: { deliveryKey },
          select: { id: true, status: true },
        });
  if (already)
    return already.status === 'SKIPPED'
      ? { id: already.id, created: false, skipped: true }
      : { id: already.id, created: false };

  try {
    await store.notification.create({
      data: {
        id,
        incidentId: input.incidentId,
        userId: input.userId,
        channel: input.channel,
        status:
          unavailableEndpointStatus || suppressedReason || noiseDecision.action === 'SUPPRESS'
            ? 'SKIPPED'
            : 'PENDING',
        message:
          noiseDecision.action === 'GROUP'
            ? `Grouped notification: ${input.displayMessage}`.slice(0, 2_000)
            : noiseDecision.action === 'BUNDLE'
              ? `Bundled low-urgency pages: ${input.displayMessage}`.slice(0, 2_000)
              : input.displayMessage.slice(0, 2_000),
        eventType: input.templateKey,
        category: input.category,
        recipientType: input.recipientType,
        recipientId: input.recipientId || recipientHash,
        recipientDisplay: maskedNotificationRecipient(input.channel, input.recipientAddress),
        recipientHash,
        templateKey: input.templateKey,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        escalationStepIndex: input.escalationStepIndex,
        deliveryKey,
        payloadEncrypted,
        contentId: input.contentId,
        fanoutId: input.fanoutId,
        priority,
        trafficClass,
        tenantKey: tenantKeyForInput(input),
        scheduledAt: effectiveScheduledAt,
        nextAttemptAt: effectiveScheduledAt,
        maxAttempts,
        expiresAt: input.expiresAt ?? resolveNotificationExpiry(input, scheduledAt),
        errorMsg: unavailableEndpointStatus
          ? `Notification endpoint is unavailable: ${unavailableEndpointStatus}`
          : (suppressedReason ??
            (noiseDecision.action === 'SUPPRESS' ? noiseDecision.reason : undefined)),
      },
      select: { id: true },
    });
    return unavailableEndpointStatus || suppressedReason
      ? { id, created: true, skipped: true }
      : { id, created: true };
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const existing = await store.notification.findUnique({
      where: { deliveryKey },
      select: { id: true, status: true },
    });
    if (!existing) throw error;
    return existing.status === 'SKIPPED'
      ? { id: existing.id, created: false, skipped: true }
      : { id: existing.id, created: false };
  }
}

export async function createCentralNotificationIntentsBatch(
  inputs: CentralNotificationInput[]
): Promise<{ created: number; skipped: number }> {
  const now = new Date();
  const batchNoiseCounts = new Map<string, number>();
  inputs.forEach(assertValidInput);
  const noiseInputs = inputs.map(input => {
    const recipientHash = recipientDigest(input.channel, input.recipientAddress);
    return {
      recipientId: input.recipientId || recipientHash,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      eventType: input.templateKey,
    };
  });
  const persistedNoiseCounts = await countRelatedNotificationGroups(prisma, noiseInputs, now);
  const rows: Prisma.NotificationCreateManyInput[] = await Promise.all(
    inputs.map(async (input, index) => {
      const recipientHash = recipientDigest(input.channel, input.recipientAddress);
      const deliveryKey = stableDigest(
        input.category,
        input.channel,
        recipientHash,
        input.templateKey,
        input.sourceType,
        input.sourceId,
        input.eventKey
      );
      const serializedPayload = JSON.stringify(input.payload);
      if (Buffer.byteLength(serializedPayload, 'utf8') > MAX_ENCRYPTED_PAYLOAD_BYTES) {
        throw new Error('Notification payload exceeds the durable delivery limit');
      }
      const scheduledAt = input.scheduledAt ?? now;
      const policy = defaultNotificationPolicy(input.category, input.templateKey);
      const trafficClass = input.trafficClass ?? policy.trafficClass;
      const priority = Math.min(
        Math.max(input.priority ?? policy.priority, notificationAgingFloor(trafficClass)),
        9
      );
      const noiseInput = noiseInputs.at(index)!;
      const noiseKey = JSON.stringify(Object.values(noiseInput));
      const inputNoiseCount = batchNoiseCounts.get(noiseKey) ?? 0;
      batchNoiseCounts.set(noiseKey, inputNoiseCount + 1);
      const persistedNoiseCount = persistedNoiseCounts.get(noiseKey) ?? 0;
      const noiseDecision = decideNotificationNoise(
        {
          recipientId: input.recipientId || recipientHash,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          eventType: input.templateKey,
          trafficClass,
          priority,
          rollUpParentId: input.rollUpParentId,
        },
        persistedNoiseCount + inputNoiseCount,
        now
      );
      const effectiveScheduledAt =
        noiseDecision.action === 'DEFER' ? noiseDecision.until : scheduledAt;
      return {
        id: intentId(deliveryKey),
        incidentId: input.incidentId,
        userId: input.userId,
        channel: input.channel,
        status: noiseDecision.action === 'SUPPRESS' ? 'SKIPPED' : 'PENDING',
        message:
          noiseDecision.action === 'GROUP'
            ? `Grouped notification: ${input.displayMessage}`.slice(0, 2_000)
            : input.displayMessage.slice(0, 2_000),
        eventType: input.templateKey,
        category: input.category,
        recipientType: input.recipientType,
        recipientId: input.recipientId || recipientHash,
        recipientDisplay: maskedNotificationRecipient(input.channel, input.recipientAddress),
        recipientHash,
        templateKey: input.templateKey,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        deliveryKey,
        payloadEncrypted: await encrypt(serializedPayload),
        contentId: input.contentId,
        fanoutId: input.fanoutId,
        priority,
        trafficClass,
        tenantKey: tenantKeyForInput(input),
        scheduledAt: effectiveScheduledAt,
        nextAttemptAt: effectiveScheduledAt,
        maxAttempts: Math.min(
          Math.max(input.maxAttempts ?? defaultNotificationMaxAttempts(trafficClass), 1),
          20
        ),
        expiresAt: input.expiresAt ?? resolveNotificationExpiry(input, scheduledAt),
        errorMsg: noiseDecision.action === 'SUPPRESS' ? noiseDecision.reason : undefined,
      };
    })
  );
  if (rows.length === 0) return { created: 0, skipped: 0 };
  const result = await prisma.notification.createMany({ data: rows, skipDuplicates: true });
  return { created: result.count, skipped: rows.length - result.count };
}

export async function pinNotificationProviderKeys(
  channels: readonly NotificationChannel[]
): Promise<Map<NotificationChannel, string | undefined>> {
  const wanted = new Set(channels);
  const providers = await import('./notification-providers');
  const pinned = new Map<NotificationChannel, string | undefined>();

  if (wanted.has('EMAIL')) {
    const configs = await providers.getAllConfiguredEmailProviders();
    pinned.set(
      'EMAIL',
      configs.find(config => config.enabled && config.provider)?.provider ?? undefined
    );
  }
  if (wanted.has('SMS')) {
    pinned.set('SMS', (await providers.getSMSConfig()).provider || undefined);
  }
  if (wanted.has('VOICE')) {
    pinned.set('VOICE', (await providers.getVoiceConfig()).provider || undefined);
  }
  if (wanted.has('WHATSAPP')) {
    pinned.set('WHATSAPP', (await providers.getWhatsAppConfig()).provider || undefined);
  }
  if (wanted.has('PUSH')) {
    pinned.set('PUSH', (await providers.getPushConfig()).provider || undefined);
  }

  return pinned;
}

export async function enqueueCentralNotification(
  input: CentralNotificationInput,
  options: { dispatchImmediately?: boolean } = {}
): Promise<{
  id: string;
  created: boolean;
  skipped?: boolean;
  delivered?: boolean;
  error?: string;
}> {
  let pinnedInput = input;
  if (input.payload.kind === 'EMAIL' || input.payload.kind === 'INCIDENT_EMAIL') {
    const emailPayload = input.payload;
    let emailRoute = emailPayload.emailRoute;
    let providerKey = emailPayload.providerKey;

    if (!emailRoute || emailRoute.length === 0) {
      if (emailPayload.kind === 'EMAIL' && emailPayload.providerScope?.statusPageId) {
        const spConfig = await import('./notification-providers')
          .then(module => module.getStatusPageEmailConfig(emailPayload.providerScope!.statusPageId))
          .catch(() => null);
        const spProvider = spConfig?.provider || undefined;
        if (spProvider) {
          providerKey = providerKey || spProvider;
          emailRoute = [spProvider];
        }
      } else if (providerKey) {
        emailRoute = [providerKey];
      } else {
        const emailConfigs = await import('./notification-providers')
          .then(module => module.getAllConfiguredEmailProviders())
          .catch(() => []);
        emailRoute = emailConfigs
          .filter(item => item.enabled && item.provider)
          .map(item => item.provider as string);
        if (emailRoute.length > 0) {
          providerKey = emailRoute[0];
        }
      }
    } else if (!providerKey && emailRoute.length > 0) {
      providerKey = emailRoute[0];
    }

    if (emailRoute && emailRoute.length > 0) {
      pinnedInput = {
        ...input,
        payload: {
          ...input.payload,
          providerKey,
          emailRoute,
        },
      };
    }
  } else if (
    (input.payload.kind === 'SMS' || input.payload.kind === 'INCIDENT_SMS') &&
    !input.payload.providerKey
  ) {
    const providerKey = await import('./notification-providers').then(module =>
      module.getSMSConfig().then(config => config.provider || undefined)
    );
    if (providerKey) pinnedInput = { ...input, payload: { ...input.payload, providerKey } };
  } else if (
    (input.payload.kind === 'VOICE' || input.payload.kind === 'INCIDENT_VOICE') &&
    !input.payload.providerKey
  ) {
    const providerKey = await import('./notification-providers').then(module =>
      module.getVoiceConfig().then(config => config.provider || undefined)
    );
    if (providerKey) pinnedInput = { ...input, payload: { ...input.payload, providerKey } };
  } else if (
    (input.payload.kind === 'WHATSAPP' || input.payload.kind === 'INCIDENT_WHATSAPP') &&
    !input.payload.providerKey
  ) {
    const providerKey = await import('./notification-providers').then(module =>
      module.getWhatsAppConfig().then(config => config.provider || undefined)
    );
    if (providerKey) pinnedInput = { ...input, payload: { ...input.payload, providerKey } };
  } else if (
    (input.payload.kind === 'PUSH' || input.payload.kind === 'INCIDENT_PUSH') &&
    !input.payload.providerKey
  ) {
    const providerKey = await import('./notification-providers').then(module =>
      module.getPushConfig().then(config => config.provider || undefined)
    );
    if (providerKey) pinnedInput = { ...input, payload: { ...input.payload, providerKey } };
  }
  const intent = await createCentralNotificationIntent(pinnedInput);
  if (intent.skipped || !intent.created || options.dispatchImmediately === false) return intent;
  const result = await deliverCentralNotification(intent.id);
  return { ...intent, delivered: result.success, error: result.error };
}

function payloadProviderKey(payload: CentralNotificationPayload): string {
  if (payload.kind === 'WEBHOOK' || payload.kind === 'STATUS_PAGE_WEBHOOK') {
    try {
      // Scope deferral to the individual webhook, not the whole host: one
      // service's Discord 429 must not defer every Discord webhook. The path is
      // hashed because it usually carries the webhook token.
      const url = new URL(payload.url);
      const pathHash = crypto.createHash('sha256').update(url.pathname).digest('hex').slice(0, 16);
      return `${url.origin}#${pathHash}`;
    } catch {
      return 'invalid-webhook';
    }
  }
  if (payload.kind === 'MICROSOFT_TEAMS_CHANNEL' && payload.lifecyclePolicy?.serviceId) {
    return 'default';
  }
  if ('providerKey' in payload && payload.providerKey) return payload.providerKey;
  return 'default';
}

async function payloadProviderKeyAsync(payload: CentralNotificationPayload): Promise<string> {
  if (payload.kind === 'MICROSOFT_TEAMS_CHANNEL') {
    try {
      const anyPrisma = prisma as unknown as {
        microsoftTeamsDestination: {
          findUnique: (a: unknown) => Promise<{ tenantId: string } | null>;
        };
      };
      const dest = await anyPrisma.microsoftTeamsDestination.findUnique({
        where: { id: payload.destinationId },
        select: { tenantId: true },
      } as never);
      if (dest?.tenantId) return `tenant:${dest.tenantId}`;
    } catch {
      // best-effort
    }
  }
  return payloadProviderKey(payload);
}

async function _providerAdmission(
  payload: CentralNotificationPayload,
  trafficClass: NotificationTrafficClass
) {
  const channel = channelForPayload(payload);
  const key = await payloadProviderKeyAsync(payload);
  return acquireProviderAdmission(channel as ProviderAdmissionScope, key, new Date(), trafficClass);
}

function _providerAdmissionIdentity(payload: CentralNotificationPayload) {
  return {
    scope: channelForPayload(payload) as ProviderAdmissionScope,
    providerKey: payloadProviderKey(payload),
  };
}

async function _providerAdmissionIdentityAsync(payload: CentralNotificationPayload) {
  return {
    scope: channelForPayload(payload) as ProviderAdmissionScope,
    providerKey: await payloadProviderKeyAsync(payload),
  };
}

function providerFailureAffectsCircuit(result: DeliveryResult): boolean {
  if (result.success || result.statusCode === 429) return false;
  if (result.statusCode != null) return result.statusCode >= 500;
  const code = (result.errorCode || '').toUpperCase();
  if (
    new Set([
      'ECONNRESET',
      'ECONNREFUSED',
      'ECONNABORTED',
      'ETIMEDOUT',
      'SMTP_SETUP_EXPIRED',
      'ESOCKETTIMEDOUT',
      'EAI_AGAIN',
      'ENOTFOUND',
      'ENETUNREACH',
      'EHOSTUNREACH',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_SOCKET',
    ]).has(code)
  )
    return true;
  const message = (result.error || '').toLowerCase();
  if (!message || isPermanentProviderError(message)) return false;
  if (
    /authentication|unauthori[sz]ed|forbidden|invalid api key|invalid recipient|invalid phone|insufficient balance|opted out|rate.?limit|quota|too many requests|channel_not_found|message_limit_exceeded/.test(
      message
    )
  )
    return false;
  return /timeout|timed out|network|fetch failed|socket|connection reset|connection refused|temporar(?:y|ily) unavailable|service unavailable|econn|enotfound|eai_again/.test(
    message
  );
}

function executeProvider<T extends DeliveryResult>(
  breaker: CircuitBreaker,
  operation: () => Promise<T>
): Promise<T> {
  return breaker.execute(operation, {
    shouldCountFailure: (result: T) => providerFailureAffectsCircuit(result),
  });
}

type AuthenticationDeliveryMetadata = {
  sourceType: string | null;
  templateKey: string | null;
  recipientId: string | null;
  userId: string | null;
};

/** New invitation payloads bind the recipient, immutable user and current generation. */
async function userInvitationDeliveryRevoked(
  payload: CentralNotificationPayload,
  candidate?: AuthenticationDeliveryMetadata
): Promise<string | null> {
  if (payload.kind !== 'EMAIL' || payload.invitationPolicy === undefined) return null;
  if (
    !candidate ||
    candidate.sourceType !== 'USER_INVITATION' ||
    candidate.userId !== payload.invitationPolicy?.userId ||
    candidate.recipientId !== candidate.userId
  )
    return 'Invitation delivery has invalid recipient metadata.';
  return invitationDeliveryRevoked(payload.invitationPolicy, payload.to);
}

/** Recheck queued security mail at dispatch, including address changes after enqueue. */
async function authenticationSecurityDeliveryRevoked(
  payload: CentralNotificationPayload,
  candidate: AuthenticationDeliveryMetadata
): Promise<string | null> {
  if (
    candidate.sourceType !== 'AUTHENTICATION' ||
    candidate.templateKey !== 'authentication-security-alert'
  )
    return null;
  if (
    payload.kind !== 'EMAIL' ||
    !candidate.recipientId ||
    candidate.userId !== candidate.recipientId
  )
    return 'Authentication security delivery has invalid recipient metadata.';
  const recipient = await prisma.user.findUnique({
    where: { id: candidate.recipientId },
    select: { role: true, status: true, email: true },
  });
  if (
    !recipient ||
    recipient.role !== 'ADMIN' ||
    recipient.status !== 'ACTIVE' ||
    recipient.email.trim().toLowerCase() !== payload.to.trim().toLowerCase()
  )
    return 'Authentication security recipient is no longer authorized or the address changed.';
  return null;
}

async function dispatchPayload(
  payload: CentralNotificationPayload,
  notificationId: string,
  preCreatedAttemptId?: string,
  authenticationMetadata?: AuthenticationDeliveryMetadata
): Promise<DeliveryResult> {
  switch (payload.kind) {
    case 'INCIDENT_EMAIL': {
      const { sendIncidentEmail } = await import('./email');
      const isPinned = Boolean(payload.providerKey && payload.providerKey !== 'default');
      const config = isPinned
        ? await import('./notification-providers')
            .then(module => module.getAllConfiguredEmailProviders())
            .then(configs => configs.find(item => item.provider === payload.providerKey))
        : undefined;
      if (isPinned && !config)
        return {
          success: false,
          statusCode: 409,
          errorCode: 'PINNED_PROVIDER_UNAVAILABLE',
          error: `Pinned Email provider ${payload.providerKey} is unavailable`,
        };
      return executeProvider(CircuitBreakers.email(payload.providerKey), () =>
        sendIncidentEmail(
          payload.userId,
          payload.incidentId,
          payload.eventType,
          notificationId,
          payload.durableMessage,
          config
        )
      );
    }
    case 'INCIDENT_SMS': {
      const { sendIncidentSMS } = await import('./sms');
      if (payload.providerKey && payload.providerKey !== 'default') {
        const current = await import('./notification-providers').then(module =>
          module.getSMSConfig(payload.providerKey as 'twilio' | 'aws-sns')
        );
        if (current.provider !== payload.providerKey) {
          return {
            success: false,
            statusCode: 409,
            errorCode: 'PINNED_PROVIDER_UNAVAILABLE',
            error: `Pinned SMS provider ${payload.providerKey} is unavailable`,
          };
        }
      }
      return executeProvider(CircuitBreakers.sms(payload.providerKey), async () => {
        const result = await sendIncidentSMS(
          payload.userId,
          payload.incidentId,
          payload.eventType,
          notificationId,
          payload.durableMessage,
          payload.providerKey as 'twilio' | 'aws-sns' | undefined
        );
        return { ...result, providerMessageId: result.messageSid };
      });
    }
    case 'INCIDENT_VOICE': {
      const current = await import('./notification-providers').then(module =>
        module.getVoiceConfig()
      );
      if (!current.enabled) {
        return {
          success: false,
          statusCode: 422,
          errorCode: 'PROVIDER_DISABLED',
          error: 'Voice provider is administratively disabled or not configured',
        };
      }
      if (payload.providerKey && current.provider !== payload.providerKey) {
        return {
          success: false,
          statusCode: 422,
          errorCode: 'PROVIDER_DISABLED',
          error: `Pinned Voice provider ${payload.providerKey} is unavailable`,
        };
      }
      const { sendIncidentVoice } = await import('./voice');
      return executeProvider(CircuitBreakers.voice(), async () => {
        const result = await sendIncidentVoice(
          payload.userId,
          payload.incidentId,
          notificationId,
          payload.durableMessage,
          payload.escalationGeneration,
          preCreatedAttemptId
        );
        return {
          ...result,
          providerMessageId: result.callSid,
          preCreatedAttemptId,
        };
      });
    }
    case 'INCIDENT_PUSH': {
      const { sendNotificationIntentPush } = await import('./incident-push-delivery');
      if (payload.providerKey) {
        const current = await import('./notification-providers').then(module =>
          module.getPushConfig()
        );
        if (current.provider !== payload.providerKey)
          return {
            success: false,
            statusCode: 409,
            errorCode: 'PINNED_PROVIDER_UNAVAILABLE',
            error: `Pinned Push provider ${payload.providerKey} is unavailable`,
          };
      }
      return executeProvider(CircuitBreakers.push(), async () => {
        const result = await sendNotificationIntentPush(
          payload.userId,
          payload.incidentId,
          payload.eventType,
          payload.durableMessage,
          notificationId
        );
        return result.code === 'NO_DEVICE_TOKENS' || result.code === 'NO_WEB_SUBSCRIPTIONS'
          ? { ...result, success: true, skipped: true }
          : { ...result, errorCode: result.reason ?? result.code };
      });
    }
    case 'INCIDENT_WHATSAPP': {
      const { sendIncidentWhatsApp } = await import('./whatsapp');
      if (payload.providerKey) {
        const normalizedKey = payload.providerKey === 'whatsapp' ? 'twilio' : payload.providerKey;
        const current = await import('./notification-providers').then(module =>
          module.getWhatsAppConfig()
        );
        if (current.provider !== normalizedKey)
          return {
            success: false,
            statusCode: 409,
            errorCode: 'PINNED_PROVIDER_UNAVAILABLE',
            error: `Pinned WhatsApp provider ${payload.providerKey} is unavailable`,
          };
      }
      return executeProvider(CircuitBreakers.whatsapp(), async () => {
        const result = await sendIncidentWhatsApp(
          payload.userId,
          payload.incidentId,
          payload.eventType,
          notificationId,
          payload.durableMessage
        );
        return { ...result, providerMessageId: result.messageSid };
      });
    }
    case 'INCIDENT_SLACK': {
      // Personal Slack DM page; one attempt per dispatch, the plane owns retries.
      const { sendSlackIncidentDm } = await import('./slack/dm');
      return executeProvider(CircuitBreakers.slack(), () =>
        sendSlackIncidentDm({
          userId: payload.userId,
          incidentId: payload.incidentId,
          eventType: payload.eventType,
        })
      );
    }
    case 'EMAIL': {
      const { sendEmail } = await import('./email');
      let html = payload.html;
      if (!html && payload.contentId) {
        const content = await prisma.notificationContent.findUnique({
          where: { id: payload.contentId },
          select: { encryptedTemplate: true },
        });
        if (!content)
          return { success: false, statusCode: 410, error: 'Notification content expired' };
        html = (await decrypt(content.encryptedTemplate))
          .replaceAll('{{unsubscribe_url}}', payload.unsubscribeUrl ?? '')
          .replaceAll('{{start_time}}', payload.startTime ?? '')
          .replaceAll('{{end_time_section}}', payload.endTimeSection ?? '')
          .replaceAll('{{posted_at_section}}', payload.postedAtSection ?? '');
      }
      if (!html) return { success: false, statusCode: 422, error: 'Email content is missing' };
      const isPinned = Boolean(payload.providerKey && payload.providerKey !== 'default');
      const config = isPinned
        ? await import('./notification-providers')
            .then(module => module.getAllConfiguredEmailProviders())
            .then(configs => configs.find(item => item.provider === payload.providerKey))
        : undefined;
      if (isPinned && (!config || config.provider !== payload.providerKey))
        return {
          success: false,
          statusCode: 409,
          errorCode: 'PINNED_PROVIDER_UNAVAILABLE',
          error: `Pinned Email provider ${payload.providerKey} is unavailable`,
        };
      return executeProvider(CircuitBreakers.email(payload.providerKey), async () => {
        try {
          const revoked = await userInvitationDeliveryRevoked(payload, authenticationMetadata);
          if (revoked) return { success: true, skipped: true, error: revoked };
        } catch {
          return {
            success: false,
            errorCode: 'INVITATION_POLICY_UNAVAILABLE',
            error: 'Invitation recipient policy unavailable.',
          };
        }
        if (authenticationMetadata) {
          try {
            const revoked = await authenticationSecurityDeliveryRevoked(
              payload,
              authenticationMetadata
            );
            if (revoked) return { success: true, skipped: true, error: revoked };
          } catch {
            return {
              success: false,
              errorCode: 'AUTH_SECURITY_POLICY_UNAVAILABLE',
              error: 'Authentication recipient policy unavailable.',
            };
          }
        }
        return sendEmail(
          {
            to: payload.to,
            subject: payload.subject,
            html,
            text: payload.text,
            idempotencyKey: notificationId,
            headers: listUnsubscribeHeaders(payload.listUnsubscribeUrl),
          },
          config
        );
      });
    }
    case 'SMS': {
      const { sendSMS } = await import('./sms');
      if (payload.providerKey) {
        const current = await import('./notification-providers').then(module =>
          module.getSMSConfig(payload.providerKey as 'twilio' | 'aws-sns')
        );
        if (current.provider !== payload.providerKey)
          return {
            success: false,
            statusCode: 409,
            errorCode: 'PINNED_PROVIDER_UNAVAILABLE',
            error: `Pinned SMS provider ${payload.providerKey} is unavailable`,
          };
      }
      return executeProvider(CircuitBreakers.sms(payload.providerKey), async () => {
        const result = await sendSMS({
          to: payload.to,
          message: payload.message,
          notificationId,
          providerKey: payload.providerKey as 'twilio' | 'aws-sns' | undefined,
        });
        return { ...result, providerMessageId: result.messageSid };
      });
    }
    case 'VOICE': {
      const current = await import('./notification-providers').then(module =>
        module.getVoiceConfig()
      );
      if (!current.enabled) {
        return {
          success: false,
          statusCode: 422,
          errorCode: 'PROVIDER_DISABLED',
          error: 'Voice provider is administratively disabled or not configured',
        };
      }
      if (payload.providerKey && current.provider !== payload.providerKey) {
        return {
          success: false,
          statusCode: 422,
          errorCode: 'PROVIDER_DISABLED',
          error: `Pinned Voice provider ${payload.providerKey} is unavailable`,
        };
      }
      const { sendTestVoice } = await import('./voice');
      return executeProvider(CircuitBreakers.voice(), async () => {
        const result = await sendTestVoice(
          payload.to,
          notificationId,
          payload.message,
          preCreatedAttemptId
        );
        return {
          ...result,
          providerMessageId: result.callSid,
          preCreatedAttemptId,
        };
      });
    }
    case 'WHATSAPP': {
      const { sendWhatsApp } = await import('./whatsapp');
      if (payload.providerKey) {
        const normalizedKey = payload.providerKey === 'whatsapp' ? 'twilio' : payload.providerKey;
        const current = await import('./notification-providers').then(module =>
          module.getWhatsAppConfig()
        );
        if (current.provider !== normalizedKey)
          return {
            success: false,
            statusCode: 409,
            errorCode: 'PINNED_PROVIDER_UNAVAILABLE',
            error: `Pinned WhatsApp provider ${payload.providerKey} is unavailable`,
          };
      }
      return executeProvider(CircuitBreakers.whatsapp(), async () => {
        const result = await sendWhatsApp(
          payload.to,
          payload.message,
          payload.from,
          notificationId
        );
        return { ...result, providerMessageId: result.messageSid };
      });
    }
    case 'PUSH': {
      const { sendPush } = await import('./push');
      if (payload.providerKey) {
        const current = await import('./notification-providers').then(module =>
          module.getPushConfig()
        );
        if (current.provider !== payload.providerKey)
          return {
            success: false,
            statusCode: 409,
            errorCode: 'PINNED_PROVIDER_UNAVAILABLE',
            error: `Pinned Push provider ${payload.providerKey} is unavailable`,
          };
      }
      return executeProvider(CircuitBreakers.push(), async () => {
        const result = await sendPush({
          userId: payload.userId,
          title: payload.title,
          body: payload.body,
          data: payload.data,
          badge: payload.badge,
          deliveryKey: notificationId,
          targetDeviceId: payload.targetDeviceId,
        });
        return result.code === 'NO_DEVICE_TOKENS' || result.code === 'NO_WEB_SUBSCRIPTIONS'
          ? { ...result, success: true, skipped: true }
          : {
              ...result,
              errorCode: result.reason ?? result.code,
            };
      });
    }
    case 'SLACK_CHANNEL': {
      const { sendSlackMessageToChannel } = await import('./slack');
      return executeProvider(CircuitBreakers.slack(), () =>
        sendSlackMessageToChannel(
          payload.channel,
          payload.incident,
          payload.eventType,
          payload.includeInteractiveButtons ?? true,
          payload.serviceId,
          payload.additionalMessage,
          { maxAttempts: 1, card: payload.card }
        )
      );
    }
    case 'SLACK_WEBHOOK': {
      const { sendSlackNotification } = await import('./slack');
      // Rows queued before encryption carry the URL (plaintext or encrypted); newer rows carry none and
      // read the service's current webhook here, so the secret never sits in the queue.
      let webhookUrl = await readSlackWebhookUrl(payload.webhookUrl);
      const policy = payload.lifecyclePolicy;
      if (policy?.targetKind === 'SERVICE_SLACK_WEBHOOK' && policy.serviceId) {
        const service = await prisma.service.findUnique({
          where: { id: policy.serviceId },
          select: { slackWebhookUrl: true },
        });
        webhookUrl = (await readSlackWebhookUrl(service?.slackWebhookUrl)) ?? webhookUrl;
      }
      return executeProvider(CircuitBreakers.slack(), () =>
        sendSlackNotification(
          payload.eventType,
          payload.incident,
          payload.additionalMessage,
          webhookUrl,
          { maxAttempts: 1 }
        )
      );
    }
    case 'WEBHOOK': {
      const { sendWebhook } = await import('./webhooks');
      let secret = payload.secret;
      const policy = payload.lifecyclePolicy;
      if (policy?.targetKind === 'WEBHOOK_INTEGRATION' && policy.targetId) {
        // Sign with the integration's current secret so a rotation applies to
        // queued and retrying deliveries instead of the one frozen at enqueue.
        const integration = await prisma.webhookIntegration.findUnique({
          where: { id: policy.targetId },
          select: { secret: true },
        });
        if (integration) {
          const { decryptStoredSecret } = await import('./encryption');
          secret = integration.secret ? await decryptStoredSecret(integration.secret) : undefined;
        }
      }
      // Service webhooks follow the admin HTTPS setting at send time too, so turning it
      // off stops existing http:// targets, not just new ones.
      const requireHttps =
        policy?.targetKind === 'WEBHOOK_INTEGRATION' &&
        !(await (await import('./webhook-url-policy')).allowsInsecureWebhookUrls());
      return executeProvider(CircuitBreakers.webhook(payload.url), () =>
        sendWebhook({
          requireHttps,
          url: payload.url,
          payload: payload.payload,
          headers: payload.headers,
          secret,
          method: payload.method,
          timeout: payload.timeout,
          deliveryId: notificationId,
          maxAttempts: 1,
          circuitBreaker: false,
        })
      );
    }
    case 'STATUS_PAGE_WEBHOOK': {
      const { deliverWebhook } = await import('./status-page-webhooks');
      const result = await executeProvider(CircuitBreakers.webhook(payload.url), () =>
        deliverWebhook(payload.url, payload.secret, payload.payload, payload.deliveryId, {
          maxAttempts: 1,
          webhookId: payload.webhookId,
          circuitBreaker: false,
        })
      );
      return result.success
        ? { success: true, providerMessageId: payload.deliveryId }
        : {
            success: false,
            error: result.error || 'Status-page webhook delivery failed',
            statusCode: result.statusCode,
            retryAfterMs: result.retryAfterMs,
          };
    }
    case 'CHAT_TEXT': {
      const links = payload.url ? [{ label: 'Open in OpsKnight', url: payload.url }] : [];
      if (payload.provider === 'SLACK') {
        const [{ sendSlackChannelText }, { slackTextBody }] = await Promise.all([
          import('./slack'),
          import('./chat-text'),
        ]);
        return executeProvider(CircuitBreakers.slack(), () =>
          sendSlackChannelText(payload.channel, slackTextBody(payload.title, payload.text, links))
        );
      }
      const [{ postMicrosoftTeamsChannelCard }, { teamsTextCard }] = await Promise.all([
        import('./microsoft-teams/client'),
        import('./chat-text'),
      ]);
      const result = await postMicrosoftTeamsChannelCard({
        tenantId: payload.tenantId ?? '',
        teamId: payload.teamId ?? '',
        channelId: payload.channel,
        incidentId: notificationId,
        card: teamsTextCard(payload.title, payload.text, links),
      });
      // Creating a Teams activity is not idempotent: once the request may have landed, a retry
      // could post it twice, so an ambiguous outcome counts as sent.
      if (!result.success && result.errorCode === 'AMBIGUOUS_SIDE_EFFECT') {
        logger.warn('notification.chat_text_ambiguous', { notificationId, error: result.error });
        return { success: true, errorCode: result.errorCode };
      }
      return result.success
        ? { success: true, providerMessageId: result.providerMessageId }
        : {
            success: false,
            error: result.error,
            statusCode: result.statusCode,
            retryAfterMs: result.retryAfterMs,
            errorCode: result.errorCode,
          };
    }
    case 'MICROSOFT_TEAMS_CHANNEL': {
      return {
        success: false,
        statusCode: 410,
        errorCode: 'DESTINATION_NOT_FOUND',
        error:
          'Microsoft Teams via central Notification is retired — use ExternalOperation delivery.',
      };
    }
  }
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/[\r\n\t]+/g, ' ').slice(0, MAX_ERROR_LENGTH);
}

function terminalPayload(_category: NotificationCategory): { payloadEncrypted: null } {
  return { payloadEncrypted: null };
}

async function cleanupExpiredNotifications(now: Date): Promise<number> {
  // Pass 1: rows with an explicit expiresAt that has elapsed.
  const expired = await prisma.notification.findMany({
    where: {
      payloadEncrypted: { not: null },
      expiresAt: { lte: now },
      status: { in: ['PENDING', 'FAILED'] },
      OR: [{ status: 'FAILED' }, { status: 'PENDING', ...notificationClaimAvailable(now) }],
    },
    orderBy: { expiresAt: 'asc' },
    take: EXPIRED_NOTIFICATION_CLEANUP_BATCH_SIZE,
    select: { id: true, status: true, attempts: true, maxAttempts: true },
  });

  // Pass 2: pre-upgrade rows where expiresAt IS NULL but the row is older than
  // the maximum permitted TTL for any traffic class (BULK = 24 h).  These are
  // guaranteed stale; the delivery fence in deliverCentralNotification applies
  // the per-class TTL for rows still within the BULK window.
  const maxTtlMs = NOTIFICATION_FRESHNESS_TTL_MS.BULK;
  const nullExpiryOlderThan = new Date(now.getTime() - maxTtlMs);
  const nullExpired = await prisma.notification.findMany({
    where: {
      payloadEncrypted: { not: null },
      expiresAt: null,
      createdAt: { lt: nullExpiryOlderThan },
      status: { in: ['PENDING', 'FAILED'] },
      OR: [{ status: 'FAILED' }, { status: 'PENDING', ...notificationClaimAvailable(now) }],
    },
    orderBy: { createdAt: 'asc' },
    take: EXPIRED_NOTIFICATION_CLEANUP_BATCH_SIZE,
    select: { id: true, status: true, attempts: true, maxAttempts: true },
  });

  const rows = [...expired, ...nullExpired];
  if (rows.length === 0) return 0;
  // Terminally failed rows keep their FAILED outcome (and error); only the payload,
  // kept for operator requeue, is scrubbed now that it can no longer be sent.
  const terminalIds = rows
    .filter(row => row.status === 'FAILED' && row.attempts >= row.maxAttempts)
    .map(row => row.id);
  const terminalSet = new Set(terminalIds);
  const allExpiredIds = rows.filter(row => !terminalSet.has(row.id)).map(row => row.id);
  let scrubbed = 0;
  if (terminalIds.length > 0) {
    const terminal = await prisma.notification.updateMany({
      where: { id: { in: terminalIds }, status: 'FAILED' },
      data: { payloadEncrypted: null },
    });
    scrubbed = terminal.count;
  }
  if (allExpiredIds.length === 0) return scrubbed;
  const result = await prisma.notification.updateMany({
    where: {
      id: { in: allExpiredIds },
      OR: [{ status: 'FAILED' }, { status: 'PENDING', ...notificationClaimAvailable(now) }],
    },
    data: {
      status: 'SKIPPED',
      payloadEncrypted: null,
      lastAttemptAt: null,
      errorMsg: 'Notification expired before delivery.',
    },
  });
  return scrubbed + result.count;
}

function isAmbiguousDeliveryError(errorText: string): boolean {
  if (!errorText) return false;
  const normalized = errorText.toLowerCase();
  // Whole tokens only, so "unknown" or "connection" inside another word does not count.
  if (
    /\b(?:ambiguous|unconfirmed|unknown|etimedout|timeout|timed out|esockettimedout|econnreset|socket hang up|epipe|und_err_socket|und_err_connect_timeout)\b/.test(
      normalized
    )
  ) {
    return true;
  }
  // The connection was never made, so nothing was sent and a retry cannot duplicate it.
  if (
    /\b(?:enotfound|econnrefused|enetunreach|ehostunreach|eai_again)\b|network is unreachable|no route to host/.test(
      normalized
    )
  ) {
    return false;
  }
  return /\b(?:network|connection)\b/.test(normalized);
}

function isSafeEmailFailoverCondition(result: DeliveryResult): boolean {
  if (result.success) return false;
  const errorText = `${result.error || ''} ${result.errorCode || ''}`.toLowerCase();
  if (isAmbiguousDeliveryError(errorText)) return false;
  if (
    errorText.includes('invalid recipient') ||
    errorText.includes('invalid email') ||
    errorText.includes('does not exist') ||
    errorText.includes('mailbox unavailable') ||
    errorText.includes('recipient rejected') ||
    errorText.includes('bad request') ||
    errorText.includes('malformed')
  ) {
    return false;
  }
  // Pre-submission pinned provider unavailable (e.g. secret unreadable or provider disabled)
  // Even though it uses statusCode: 409, no request was dispatched to provider, so failover is safe.
  if (
    result.errorCode === 'SMTP_SETUP_EXPIRED' ||
    result.errorCode === 'PINNED_PROVIDER_UNAVAILABLE' ||
    errorText.includes('pinned_provider_unavailable') ||
    errorText.includes('pinned email provider')
  ) {
    return true;
  }

  if (
    typeof result.statusCode === 'number' &&
    result.statusCode >= 400 &&
    result.statusCode < 500 &&
    result.statusCode !== 429
  ) {
    return false;
  }
  // A 5xx can be emitted after provider acceptance; never fail over blindly.
  if (typeof result.statusCode === 'number' && result.statusCode >= 500) return false;
  if (result.statusCode === 429) return true;
  if (
    errorText.includes('enotfound') ||
    errorText.includes('econnrefused') ||
    errorText.includes('not installed') ||
    errorText.includes('not configured') ||
    errorText.includes('configuration incomplete') ||
    errorText.includes('no enabled email provider')
  ) {
    return true;
  }
  return false;
}

function isClientRejectionStatus(statusCode: number | undefined): boolean {
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500;
}

function isPermanentProviderError(message: string): boolean {
  return /not configured|no (?:enabled email|SMS) provider configured|no Slack webhook URL configured|notifications? (?:are )?(?:disabled|not enabled)|package not installed|configuration incomplete|unsupported provider|unknown (?:email |SMS )?provider|invalid phone number format|phone number .* not verified|phone number must include an international country code|no (?:phone number|device|web subscription)|authentication failed|invalid (?:api )?(?:key|credentials)|unauthorized|official Slack host|webhook URL is required|invalid or restricted Webhook URL|message_limit_exceeded|^(?:channel_not_found|not_in_channel|is_archived|invalid_auth|not_authed|token_revoked|token_expired|account_inactive|missing_scope)$/i.test(
    message
  );
}

function isLifecycleEventType(
  value: string
): value is 'triggered' | 'acknowledged' | 'resolved' | 'updated' {
  return (
    value === 'triggered' || value === 'acknowledged' || value === 'resolved' || value === 'updated'
  );
}

/**
 * Why a queued "triggered" page should no longer go out, or null to send it. A hand-made responder
 * page outlives acknowledgement and new escalation generations (only resolution revokes it, and
 * its delayed rule steps stop once the incident is no longer OPEN); a
 * policy page is valid only while the incident is OPEN in the generation that queued it.
 */
export function triggeredPageRevocation(
  page: {
    responderPage?: boolean;
    escalationGeneration?: number | null;
    ruleDelayMinutes?: number;
    statusAtPage?: string;
    pagedAt?: string;
  },
  incident: {
    status: string;
    escalationGeneration: number;
    acknowledgedAt?: Date | null;
    /** Latest reopen, when the caller looked it up (only needed for a responder page's delayed step). */
    reopenedAt?: Date | null;
  }
): string | null {
  if (page.responderPage) {
    if (incident.status === 'RESOLVED') return 'Incident is now RESOLVED';
    // The page itself survives an acknowledgement; a later personal-rule step (call me after 5 min)
    // stops once the incident moved on after the page: a page sent while it was already
    // acknowledged keeps its steps until someone acts again. Pages from before statusAtPage
    // existed were sent on OPEN incidents.
    if (!page.ruleDelayMinutes) return null;
    const statusAtPage = page.statusAtPage ?? 'OPEN';
    if (incident.status !== statusAtPage) return `Incident is now ${incident.status}`;
    const pagedAt = page.pagedAt ? Date.parse(page.pagedAt) : NaN;
    // Resolved and reopened during the delay: the status matches again, but this is a new episode.
    if (incident.reopenedAt && Number.isFinite(pagedAt) && incident.reopenedAt.getTime() > pagedAt)
      return 'Incident was reopened after the page';
    if (
      incident.status === 'ACKNOWLEDGED' &&
      incident.acknowledgedAt &&
      Number.isFinite(pagedAt) &&
      incident.acknowledgedAt.getTime() > pagedAt
    )
      return 'Incident was acknowledged after the page';
    return null;
  }
  if (incident.status !== 'OPEN') return `Incident is now ${incident.status}`;
  if (
    page.escalationGeneration != null &&
    incident.escalationGeneration !== page.escalationGeneration
  )
    return 'Escalation generation was superseded';
  return null;
}

/**
 * A delayed personal-rule step stops once someone else owns the incident and ownership changed
 * since the page (re-escalation is already fenced by the generation). Teammates paged alongside
 * the unchanged owner keep their steps.
 */
export function ruleStepReassignedAway(
  payload: { userId: string; ruleDelayMinutes?: number; assigneeAtPage?: string | null },
  currentAssigneeId: string | null
): boolean {
  return Boolean(
    payload.ruleDelayMinutes &&
    currentAssigneeId &&
    currentAssigneeId !== payload.userId &&
    currentAssigneeId !== (payload.assigneeAtPage ?? null)
  );
}

async function incidentPayloadSuperseded(
  payload: CentralNotificationPayload
): Promise<string | null> {
  if (
    payload.kind !== 'INCIDENT_EMAIL' &&
    payload.kind !== 'INCIDENT_SMS' &&
    payload.kind !== 'INCIDENT_VOICE' &&
    payload.kind !== 'INCIDENT_PUSH' &&
    payload.kind !== 'INCIDENT_WHATSAPP' &&
    payload.kind !== 'INCIDENT_SLACK'
  ) {
    return null;
  }
  const incidentPayload: IncidentCentralPayload = payload;
  const incident = await prisma.incident.findUnique({
    where: { id: incidentPayload.incidentId },
    select: {
      status: true,
      updatedAt: true,
      acknowledgedAt: true,
      resolvedAt: true,
      currentEscalationStep: true,
      escalationGeneration: true,
      assigneeId: true,
      visibility: true,
    },
  });
  if (!incident) return 'Incident no longer exists';
  const expectedAt = new Date(incidentPayload.eventAt).getTime();
  if (!Number.isFinite(expectedAt)) return 'Incident notification has an invalid event instant';
  if (incidentPayload.eventType === 'triggered') {
    const reopenedAt =
      incidentPayload.responderPage && incidentPayload.ruleDelayMinutes
        ? ((
            await prisma.incidentEvent.findFirst({
              where: { incidentId: incidentPayload.incidentId, type: 'REOPENED' },
              orderBy: { createdAt: 'desc' },
              select: { createdAt: true },
            })
          )?.createdAt ?? null)
        : null;
    const revoked = triggeredPageRevocation(incidentPayload, { ...incident, reopenedAt });
    if (revoked) return revoked;
    // A hand-made responder page is deliberately not tied to the owner, so reassignment keeps it.
    if (
      !incidentPayload.responderPage &&
      ruleStepReassignedAway(incidentPayload, incident.assigneeId)
    ) {
      return 'Incident was reassigned away from this responder';
    }
    // Access is checked at page time; a step sent minutes later checks it again (deactivated, or
    // the incident went private and they cannot open it).
    if (incidentPayload.ruleDelayMinutes) {
      const recipient = await prisma.user.findUnique({
        where: { id: incidentPayload.userId },
        select: { status: true },
      });
      if (recipient?.status !== 'ACTIVE') return 'Responder is no longer active';
      const { privateIncidentNonReaders } = await import('./escalation/responder-page');
      const blocked = await privateIncidentNonReaders(
        incidentPayload.incidentId,
        incident.visibility,
        [incidentPayload.userId]
      );
      if (blocked.length > 0) return 'Responder can no longer open this private incident';
    }
    return null;
  }
  if (incidentPayload.eventType === 'acknowledged') {
    return incident.status === 'RESOLVED' || incident.acknowledgedAt?.getTime() !== expectedAt
      ? 'Acknowledgement generation was superseded'
      : null;
  }
  if (incidentPayload.eventType === 'resolved') {
    return incident.status !== 'RESOLVED' || incident.resolvedAt?.getTime() !== expectedAt
      ? 'Resolution generation was superseded'
      : null;
  }
  return incident.status === 'RESOLVED' ? 'Incident update was superseded by resolution' : null;
}

function lifecycleStatusRevocation(
  eventType: 'triggered' | 'acknowledged' | 'resolved' | 'updated',
  status: string
): string | null {
  if (eventType === 'triggered' && status !== 'OPEN')
    return `Triggered event was superseded by ${status}`;
  if (eventType === 'acknowledged' && status === 'RESOLVED')
    return 'Acknowledgement was superseded by resolution';
  if (eventType === 'updated' && status === 'RESOLVED')
    return 'Update was superseded by resolution';
  if (eventType === 'resolved' && status !== 'RESOLVED') return 'Resolution is no longer current';
  return null;
}

function serviceEventEnabled(
  service: {
    serviceNotifyOnTriggered?: boolean | null;
    serviceNotifyOnAck?: boolean | null;
    serviceNotifyOnResolved?: boolean | null;
  },
  eventType: string
): boolean {
  if (eventType === 'triggered') return service.serviceNotifyOnTriggered ?? true;
  if (eventType === 'acknowledged') return service.serviceNotifyOnAck ?? true;
  if (eventType === 'resolved') return service.serviceNotifyOnResolved ?? true;
  return true;
}

async function serviceTargetDeliveryRevoked(
  policy: LifecycleDeliveryPolicy | undefined
): Promise<string | null> {
  if (!policy?.targetKind || !policy.targetId || !policy.serviceId) return null;
  if (policy.targetKind === 'WEBHOOK_INTEGRATION') {
    const target = await prisma.webhookIntegration.findFirst({
      where: {
        id: policy.targetId,
        serviceId: policy.serviceId,
        enabled: true,
        ...(policy.targetAddress ? { url: policy.targetAddress } : {}),
        // The payload body is pre-formatted for one type (Discord, Google Chat...).
        ...(policy.targetType ? { type: policy.targetType } : {}),
        service: { serviceNotificationChannels: { has: 'WEBHOOK' } },
      },
      select: { id: true },
    });
    return target ? null : 'Webhook integration was disabled, removed, or retargeted';
  }
  if (policy.targetKind === 'SERVICE_MICROSOFT_TEAMS_CHANNEL') {
    const prismaAny = prisma as unknown as {
      microsoftTeamsDestination: {
        findUnique: (a: unknown) => Promise<{
          enabled: boolean;
          channelId: string;
          serviceId: string;
        } | null>;
      };
    };
    const dest = await prismaAny.microsoftTeamsDestination.findUnique({
      where: { id: policy.targetId },
    });
    if (!dest || !dest.enabled || dest.serviceId !== policy.serviceId) {
      return 'Microsoft Teams destination was disabled, removed, or retargeted';
    }
    if (policy.targetAddress && dest.channelId !== policy.targetAddress) {
      return 'Microsoft Teams channel was retargeted';
    }
    const service = await prisma.service.findUnique({
      where: { id: policy.serviceId },
      select: {
        serviceNotificationChannels: true,
        serviceNotifyOnTriggered: true,
        serviceNotifyOnAck: true,
        serviceNotifyOnResolved: true,
      },
    });
    if (!service || !serviceEventEnabled(service, policy.eventType))
      return 'Service notification target was disabled';
    if (!service.serviceNotificationChannels.includes('MICROSOFT_TEAMS' as never)) {
      return 'Service Microsoft Teams notifications were disabled';
    }
    return null;
  }
  const service = await prisma.service.findUnique({
    where: { id: policy.serviceId },
    select: {
      slackChannel: true,
      slackWebhookUrl: true,
      webhookUrl: true,
      serviceNotificationChannels: true,
      serviceNotifyOnTriggered: true,
      serviceNotifyOnAck: true,
      serviceNotifyOnResolved: true,
    },
  });
  if (!service || !serviceEventEnabled(service, policy.eventType))
    return 'Service notification target was disabled';
  if (policy.targetKind === 'SERVICE_SLACK_CHANNEL') {
    if (!service.serviceNotificationChannels.includes('SLACK')) {
      return 'Service Slack notifications were disabled';
    }
    if (service.slackChannel?.trim() === policy.targetAddress) return null;
    const dest = await (
      prisma as unknown as {
        slackDestination?: {
          findFirst: (a: unknown) => Promise<{ id: string } | null>;
        };
      }
    ).slackDestination?.findFirst({
      where: {
        serviceId: policy.serviceId,
        enabled: true,
        ...(policy.targetId && policy.targetId !== 'legacy' && policy.targetId !== policy.serviceId
          ? {
              OR: [
                { id: policy.targetId },
                { channelId: policy.targetAddress },
                { channelName: policy.targetAddress },
              ],
            }
          : {
              OR: [{ channelId: policy.targetAddress }, { channelName: policy.targetAddress }],
            }),
      },
      select: { id: true },
    });
    return dest ? null : 'Service Slack channel was disabled or retargeted';
  }
  if (policy.targetKind === 'SERVICE_SLACK_WEBHOOK') {
    const current = await readSlackWebhookUrl(service.slackWebhookUrl);
    if (!service.serviceNotificationChannels.includes('SLACK') || !current)
      return 'Service Slack webhook was disabled or retargeted';
    // New rows hold a handle of the URL they were queued for; older rows hold the URL itself
    // (plaintext or encrypted), so compare decrypted values.
    const queuedFor = policy.targetAddress;
    return queuedFor === slackWebhookHandle(current) ||
      (queuedFor && (await readSlackWebhookUrl(queuedFor)) === current)
      ? null
      : 'Service Slack webhook was disabled or retargeted';
  }
  return !service.serviceNotificationChannels.includes('WEBHOOK') &&
    service.webhookUrl?.trim() === policy.targetAddress
    ? null
    : 'Legacy service webhook was disabled or retargeted';
}

async function lifecycleDeliveryRevoked(
  payload: CentralNotificationPayload
): Promise<string | null> {
  const policy =
    payload.kind === 'SLACK_CHANNEL' ||
    payload.kind === 'SLACK_WEBHOOK' ||
    payload.kind === 'MICROSOFT_TEAMS_CHANNEL'
      ? (payload.lifecyclePolicy ?? {
          incidentId: payload.incident.id,
          eventType: payload.eventType,
        })
      : payload.kind === 'WEBHOOK'
        ? payload.lifecyclePolicy
        : null;
  if (!policy) return null;
  const incident = await prisma.incident.findUnique({
    where: { id: policy.incidentId },
    select: { status: true, escalationGeneration: true },
  });
  if (!incident) return 'Incident no longer exists';
  if (policy.expectedStatus && incident.status !== policy.expectedStatus)
    return `Incident lifecycle moved from ${policy.expectedStatus} to ${incident.status}`;
  if (
    policy.escalationGeneration != null &&
    incident.escalationGeneration !== policy.escalationGeneration
  )
    return 'Incident lifecycle generation was superseded';
  const targetRevoked = await serviceTargetDeliveryRevoked(policy);
  if (targetRevoked) return targetRevoked;
  return isLifecycleEventType(policy.eventType)
    ? lifecycleStatusRevocation(policy.eventType, incident.status)
    : null;
}

async function serviceSlackDeliveryRevoked(
  payload: CentralNotificationPayload,
  notification: {
    sourceType: string | null;
    sourceId: string | null;
    recipientId: string | null;
    templateKey: string | null;
  }
): Promise<string | null> {
  if (payload.kind !== 'SLACK_CHANNEL' && payload.kind !== 'SLACK_WEBHOOK') return null;
  // If the payload already has an authoritative lifecyclePolicy, lifecycleDeliveryRevoked -> serviceTargetDeliveryRevoked
  // handles it with comprehensive event status checking. Skip here to avoid duplicate DB queries.
  if (
    payload.lifecyclePolicy?.targetKind &&
    payload.lifecyclePolicy.targetId &&
    payload.lifecyclePolicy.serviceId
  ) {
    return null;
  }
  const inferredLegacyPolicy =
    notification.sourceType === 'SERVICE_INCIDENT' &&
    notification.templateKey?.startsWith('service-slack-')
      ? {
          serviceId:
            (payload.kind === 'SLACK_CHANNEL' ? payload.serviceId : undefined) ||
            notification.recipientId ||
            notification.sourceId?.split(':')[0] ||
            '',
          targetType:
            payload.kind === 'SLACK_CHANNEL' ? ('CHANNEL' as const) : ('WEBHOOK' as const),
        }
      : null;
  const policy = inferredLegacyPolicy;
  if (!policy?.serviceId) return null;
  const service = await prisma.service.findUnique({
    where: { id: policy.serviceId },
    select: {
      serviceNotificationChannels: true,
      slackChannel: true,
      slackWebhookUrl: true,
    },
  });
  if (!service) return 'Service no longer exists';
  if (!service.serviceNotificationChannels.includes('SLACK'))
    return 'Service Slack notifications were disabled';
  if (payload.kind === 'SLACK_CHANNEL') {
    const currentChannel = service.slackChannel?.trim();
    const targetChannel = payload.channel.trim();
    if (!currentChannel || currentChannel !== targetChannel) {
      const dest = await (
        prisma as unknown as {
          slackDestination?: {
            findFirst: (a: unknown) => Promise<{ id: string } | null>;
          };
        }
      ).slackDestination?.findFirst({
        where: {
          serviceId: policy.serviceId,
          enabled: true,
          OR: [{ channelId: targetChannel }, { channelName: targetChannel }],
        },
        select: { id: true },
      });
      if (!dest) {
        return 'Service Slack channel was removed or changed';
      }
    }
  } else {
    const currentWebhook = await readSlackWebhookUrl(service.slackWebhookUrl);
    if (!currentWebhook || currentWebhook !== (await readSlackWebhookUrl(payload.webhookUrl)))
      return 'Service Slack webhook was removed or changed';
  }
  return null;
}

async function statusSubscriberDeliveryRevoked(
  payload: CentralNotificationPayload
): Promise<string | null> {
  if (payload.kind !== 'EMAIL' || !payload.providerScope?.subscriptionId) return null;

  const scope = payload.providerScope;
  const subscription = await prisma.statusPageSubscription.findFirst({
    where: {
      id: scope.subscriptionId,
      statusPageId: scope.statusPageId,
      email: normalizedRecipient('EMAIL', payload.to),
      verified: true,
      unsubscribedAt: null,
      state: 'ACTIVE',
      statusPage: { enabled: true },
    },
    select: { id: true },
  });
  if (!subscription) return 'Status-page subscription or page was revoked';

  if (!scope.incidentId) return null;

  const incident = await prisma.incident.findUnique({
    where: { id: scope.incidentId },
    select: { visibility: true, serviceId: true, status: true, escalationGeneration: true },
  });
  if (!incident || incident.visibility !== 'PUBLIC')
    return 'Status-page incident is no longer public';
  if (scope.expectedStatus && incident.status !== scope.expectedStatus)
    return `Status-page lifecycle moved from ${scope.expectedStatus} to ${incident.status}`;
  if (
    scope.escalationGeneration != null &&
    incident.escalationGeneration !== scope.escalationGeneration
  )
    return 'Status-page incident generation was superseded';
  if (scope.eventType && isLifecycleEventType(scope.eventType)) {
    const stale = lifecycleStatusRevocation(scope.eventType, incident.status);
    if (stale) return stale;
  }
  const page = await prisma.statusPage.findFirst({
    where: {
      id: scope.statusPageId,
      enabled: true,
      showIncidents: true,
      services: { some: { serviceId: incident.serviceId, showOnPage: true } },
    },
    select: { id: true },
  });
  return page ? null : 'Status-page target or incident visibility was revoked';
}

async function statusWebhookDeliveryRevoked(
  payload: CentralNotificationPayload
): Promise<string | null> {
  if (payload.kind !== 'STATUS_PAGE_WEBHOOK' || !payload.statusPageId) return null;
  if (payload.incidentId) {
    const incident = await prisma.incident.findUnique({
      where: { id: payload.incidentId },
      select: { visibility: true, serviceId: true, status: true, escalationGeneration: true },
    });
    if (!incident || incident.visibility !== 'PUBLIC')
      return 'Status-page incident is no longer public';
    if (payload.serviceId && incident.serviceId !== payload.serviceId)
      return 'Incident service mapping changed';
    if (payload.expectedStatus && incident.status !== payload.expectedStatus)
      return `Status-page lifecycle moved from ${payload.expectedStatus} to ${incident.status}`;
    if (
      payload.escalationGeneration != null &&
      incident.escalationGeneration !== payload.escalationGeneration
    )
      return 'Status-page incident generation was superseded';
  }
  const webhook = await prisma.statusPageWebhook.findFirst({
    where: {
      id: payload.webhookId,
      statusPageId: payload.statusPageId,
      url: payload.url,
      enabled: true,
      events: { array_contains: [payload.payload.event] },
      statusPage: {
        enabled: true,
        showIncidents: payload.incidentId ? true : undefined,
        services: payload.serviceId
          ? { some: { serviceId: payload.serviceId, showOnPage: true } }
          : undefined,
      },
    },
    select: { id: true },
  });
  return webhook ? null : 'Status-page webhook was revoked, disabled, or retargeted';
}

async function finishAttempt(input: {
  notificationId: string;
  ordinal: number;
  outcome: string;
  startedAt: Date;
  attemptId?: string;
  providerMessageId?: string;
  provider?: string;
  errorCode?: string;
  errorMessage?: string;
}) {
  const finishedAt = new Date();
  try {
    if (input.attemptId) {
      const settled = await prisma.notificationDeliveryAttempt.updateMany({
        // A lapsed lease can have parked the attempt as UNKNOWN while the provider call was running;
        // a definite result that arrives afterwards still settles it.
        where: { id: input.attemptId, finishedAt: null, outcome: { in: ['IN_FLIGHT', 'UNKNOWN'] } },
        data: {
          outcome: input.outcome,
          provider: input.provider,
          providerMessageId: input.providerMessageId,
          errorCode: input.errorCode,
          errorMessage: input.errorMessage,
          finishedAt,
          latencyMs: Math.max(0, finishedAt.getTime() - input.startedAt.getTime()),
        },
      });
      return settled.count > 0;
    } else {
      await prisma.notificationDeliveryAttempt.create({
        data: {
          notificationId: input.notificationId,
          ordinal: input.ordinal,
          outcome: input.outcome,
          provider: input.provider,
          providerMessageId: input.providerMessageId,
          errorCode: input.errorCode,
          errorMessage: input.errorMessage,
          startedAt: input.startedAt,
          finishedAt,
          latencyMs: Math.max(0, finishedAt.getTime() - input.startedAt.getTime()),
        },
      });
      return true;
    }
  } catch (error) {
    logger.error('notification.attempt_ledger_write_failed', {
      notificationId: input.notificationId,
      ordinal: input.ordinal,
      outcome: input.outcome,
      error: safeError(error),
    });
    return false;
  }
}

/** A page that can never arrive pulls the recipient's next personal-rule step forward. */
async function failoverToNextNotificationRule(candidate: {
  id: string;
  userId: string | null;
  incidentId: string | null;
  templateKey: string | null;
  category: string | null;
}) {
  if (candidate.category !== 'INCIDENT' || !candidate.userId) return;
  try {
    const { advanceNextNotificationRule } = await import('./notifications/rules');
    await advanceNextNotificationRule(prisma, {
      incidentId: candidate.incidentId,
      userId: candidate.userId,
      templateKey: candidate.templateKey,
    });
  } catch (error) {
    logger.warn('notification.rule_failover_failed', {
      notificationId: candidate.id,
      error: safeError(error),
    });
  }
}

async function recordFanoutTerminal(
  fanoutId: string | null,
  outcome: 'completed' | 'failed' | 'skipped'
) {
  if (!fanoutId) return;
  await prisma.notificationFanout.updateMany({
    where: { id: fanoutId },
    data:
      outcome === 'completed'
        ? { completedTargets: { increment: 1 } }
        : outcome === 'skipped'
          ? { skippedTargets: { increment: 1 } }
          : { failedTargets: { increment: 1 } },
  });
}

export async function deliverCentralNotification(
  notificationId: string,
  options: { claimToken?: string; claimedAt?: Date } = {}
): Promise<{ success: boolean; claimed: boolean; error?: string }> {
  let stopHeartbeat = () => {};
  try {
    return await deliverCentralNotificationOwned(notificationId, options, stop => {
      stopHeartbeat = stop;
    });
  } finally {
    stopHeartbeat();
  }
}

async function deliverCentralNotificationOwned(
  notificationId: string,
  options: { claimToken?: string; claimedAt?: Date },
  ownHeartbeat: (stop: () => void) => void
): Promise<{ success: boolean; claimed: boolean; error?: string }> {
  const now = options.claimedAt ?? new Date();
  const candidate = await prisma.notification.findUnique({
    where: { id: notificationId },
    select: {
      id: true,
      status: true,
      category: true,
      trafficClass: true,
      attempts: true,
      maxAttempts: true,
      nextAttemptAt: true,
      scheduledAt: true,
      lastAttemptAt: true,
      expiresAt: true,
      createdAt: true,
      payloadEncrypted: true,
      sourceType: true,
      sourceId: true,
      recipientId: true,
      userId: true,
      incidentId: true,
      templateKey: true,
      claimToken: true,
      fanoutId: true,
    },
  });
  if (!candidate || !candidate.payloadEncrypted) {
    return { success: false, claimed: false, error: 'Central notification not found' };
  }
  if (candidate.status !== 'PENDING' && candidate.status !== 'FAILED') {
    return { success: false, claimed: false };
  }
  // Compute effective expiry even for pre-upgrade rows where expiresAt is NULL.
  // Fallback chain: stored expiresAt → eventAt + TTL → scheduledAt + TTL.
  // This prevents the queue from re-delivering historical backlog rows indefinitely
  // during or after a rolling upgrade that introduced the freshness policy.
  const ttlMs = ttlMsForTrafficClass(candidate.trafficClass, candidate.category);
  let effectiveExpiry = candidate.expiresAt;
  if (!effectiveExpiry) {
    try {
      const decoded: unknown = JSON.parse(await decrypt(candidate.payloadEncrypted));
      if (
        decoded &&
        typeof decoded === 'object' &&
        'eventAt' in decoded &&
        typeof (decoded as { eventAt?: unknown }).eventAt === 'string'
      ) {
        const eventTime = new Date((decoded as { eventAt: string }).eventAt).getTime();
        if (!Number.isNaN(eventTime)) {
          effectiveExpiry = new Date(eventTime + ttlMs);
        }
      }
    } catch {
      // ignore, fallback to scheduledAt below
    }
    effectiveExpiry = effectiveExpiry ?? new Date(candidate.scheduledAt.getTime() + ttlMs);
  }
  if (effectiveExpiry <= now) {
    await prisma.notification.updateMany({
      where: { id: candidate.id, status: { in: ['PENDING', 'FAILED'] } },
      data: {
        status: 'SKIPPED',
        errorMsg: candidate.expiresAt
          ? 'Notification expired before delivery.'
          : `Notification exceeded class TTL before delivery (no stored expiry; effective TTL: ${Math.round(ttlMs / 60_000)}m).`,
        ...terminalPayload(candidate.category),
      },
    });
    return { success: true, claimed: true };
  }
  if (
    candidate.attempts >= candidate.maxAttempts ||
    candidate.scheduledAt > now ||
    candidate.nextAttemptAt > now
  ) {
    return { success: false, claimed: false };
  }
  const ownershipToken = options.claimToken ?? crypto.randomUUID();
  if (options.claimToken) {
    if (
      candidate.claimToken !== options.claimToken ||
      candidate.lastAttemptAt?.getTime() !== now.getTime()
    ) {
      return { success: false, claimed: false };
    }
  } else {
    const claim = await prisma.notification.updateMany({
      where: {
        id: candidate.id,
        status: candidate.status,
        attempts: candidate.attempts,
        scheduledAt: { lte: now },
        nextAttemptAt: { lte: now },
        ...notificationClaimAvailable(now),
        deliveryAttempts: {
          none: { outcome: { in: UNFINISHED_DISPATCH_OUTCOMES }, finishedAt: null },
        },
      },
      data: {
        status: 'PENDING',
        lastAttemptAt: now,
        claimToken: ownershipToken,
        claimHeartbeatAt: ['CRITICAL', 'TRANSACTIONAL'].includes(candidate.trafficClass)
          ? now
          : null,
        errorMsg: null,
      },
    });
    if (claim.count === 0) {
      await recoverAbandonedNotificationDispatches(
        now,
        UNKNOWN_RECONCILIATION_DELAY_MS,
        1,
        candidate.id
      );
      return { success: false, claimed: false };
    }
  }

  ownHeartbeat(
    startNotificationClaimHeartbeat([{ id: candidate.id, claimToken: ownershipToken }], now)
  );
  let payload: CentralNotificationPayload;
  try {
    const decoded: unknown = JSON.parse(await decrypt(candidate.payloadEncrypted));
    if (!isCentralNotificationPayload(decoded)) throw new Error('Unknown notification payload');
    payload = decoded;
  } catch (error) {
    const errorMessage = safeError(error);
    await prisma.notification.updateMany({
      where: {
        id: candidate.id,
        status: 'PENDING',
        lastAttemptAt: now,
        claimToken: ownershipToken,
      },
      data: {
        status: 'FAILED',
        attempts: candidate.maxAttempts,
        failedAt: new Date(),
        errorMsg: `Unable to decrypt delivery payload: ${errorMessage}`,
      },
    });
    return { success: false, claimed: true, error: errorMessage };
  }

  let supersededReason: string | null;
  try {
    supersededReason =
      (await userInvitationDeliveryRevoked(payload, candidate)) ??
      (await authenticationSecurityDeliveryRevoked(payload, candidate)) ??
      (await statusSubscriberDeliveryRevoked(payload)) ??
      (await statusWebhookDeliveryRevoked(payload)) ??
      (await serviceSlackDeliveryRevoked(payload, candidate)) ??
      (await lifecycleDeliveryRevoked(payload)) ??
      (await incidentPayloadSuperseded(payload));
  } catch (error) {
    const errorMessage = safeError(error);
    await prisma.notification.updateMany({
      where: {
        id: candidate.id,
        status: 'PENDING',
        lastAttemptAt: now,
        claimToken: ownershipToken,
      },
      data: {
        status: 'PENDING',
        failedAt: null,
        lastAttemptAt: null,
        nextAttemptAt: new Date(Date.now() + notificationRetryDelayMs(1)),
        errorMsg: `Delivery policy unavailable: ${errorMessage}`,
      },
    });
    return { success: false, claimed: true, error: errorMessage };
  }
  if (supersededReason) {
    await prisma.notification.updateMany({
      where: {
        id: candidate.id,
        status: 'PENDING',
        lastAttemptAt: now,
        claimToken: ownershipToken,
      },
      data: {
        status: 'SKIPPED',
        lastAttemptAt: null,
        errorMsg: supersededReason,
        ...terminalPayload(candidate.category),
      },
    });
    return { success: true, claimed: true };
  }

  const emailPayload =
    payload.kind === 'EMAIL' || payload.kind === 'INCIDENT_EMAIL' ? payload : undefined;
  const isEmail = Boolean(emailPayload);
  let emailRoute: string[] | undefined = emailPayload?.emailRoute;
  if (emailPayload && (!emailRoute || emailRoute.length === 0)) {
    if (emailPayload.providerKey) {
      emailRoute = [emailPayload.providerKey];
    } else {
      const emailConfigs = await import('./notification-providers')
        .then(m => m.getAllConfiguredEmailProviders())
        .catch(() => []);
      const active = emailConfigs
        .filter(c => c.enabled && c.provider)
        .map(c => c.provider as string);
      emailRoute = active.length > 0 ? active : [await payloadProviderKeyAsync(payload)];
    }
  }

  const defaultKey = await payloadProviderKeyAsync(payload);
  const VALID_EMAIL_PROVIDERS = new Set(['resend', 'sendgrid', 'ses', 'smtp']);
  const sanitizedEmailRoute = (emailRoute || []).filter(
    (item): item is string =>
      typeof item === 'string' && VALID_EMAIL_PROVIDERS.has(item.toLowerCase())
  );
  const route: string[] =
    isEmail && sanitizedEmailRoute.length > 0 ? sanitizedEmailRoute : [defaultKey];

  const channelScope = channelForPayload(payload) as ProviderAdmissionScope;
  let lastFailureResult: { error: string; statusCode?: number; errorCode?: string } = {
    error: 'All configured providers failed',
  };
  let anyAttemptDispatched = false;
  // Counts providers actually dispatched; skipped ones (breaker, concurrency, admission) use no budget.
  let dispatchedInRoute = 0;

  for (const [routeIndex, currentProvider] of route.entries()) {
    const isLastProviderInRoute = routeIndex === route.length - 1;
    const nextProvider = !isLastProviderInRoute ? route[routeIndex + 1] : undefined;

    // 1. Circuit Breaker check
    const breaker = isEmail ? CircuitBreakers.email(currentProvider) : undefined;
    const isCircuitOpen = Boolean(
      breaker &&
      typeof breaker.getState === 'function' &&
      (breaker.getState() === 'OPEN' ||
        (typeof breaker.isAvailable === 'function' && !breaker.isAvailable()))
    );
    if (isCircuitOpen) {
      logger.warn('notification.provider_circuit_open_skipping', {
        notificationId: candidate.id,
        provider: currentProvider,
        routeIndex,
      });
      if (!isLastProviderInRoute) {
        continue;
      }
      if (!anyAttemptDispatched) {
        const retryAt = new Date(
          Date.now() + notificationRetryDelayMs(Math.max(1, candidate.attempts + 1))
        );
        await prisma.notification.updateMany({
          where: {
            id: candidate.id,
            status: 'PENDING',
            lastAttemptAt: now,
            claimToken: ownershipToken,
          },
          data: {
            status: 'PENDING',
            attempts: candidate.attempts,
            failedAt: null,
            lastAttemptAt: null,
            nextAttemptAt: retryAt,
            errorMsg: `Circuit breaker is OPEN for email:${currentProvider}`,
          },
        });
        return {
          success: false,
          claimed: true,
          error: `Circuit breaker is OPEN for email:${currentProvider}`,
        };
      }
      break;
    }

    // 2. Concurrency
    let concurrency;
    try {
      concurrency = await acquireProviderConcurrency(
        channelScope,
        currentProvider,
        now,
        candidate.trafficClass
      );
    } catch (error) {
      const errorMessage = safeError(error);
      if (!isLastProviderInRoute) {
        continue;
      }
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: 'PENDING',
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          status: 'PENDING',
          lastAttemptAt: null,
          nextAttemptAt: new Date(Date.now() + notificationRetryDelayMs(1)),
          errorMsg: `Provider concurrency admission unavailable: ${errorMessage}`,
        },
      });
      return { success: false, claimed: true, error: errorMessage };
    }

    if (!concurrency.allowed) {
      if (!isLastProviderInRoute) {
        continue;
      }
      const isControlPlane = concurrency.reason === 'CONTROL_PLANE_UNAVAILABLE';
      const deferMsg = isControlPlane
        ? `Control-plane DB unavailable (${(concurrency as { cause: string }).cause}); notification deferred until ${concurrency.retryAt.toISOString()}`
        : `Provider concurrency deferred until ${concurrency.retryAt.toISOString()}`;
      if (isControlPlane) {
        logger.warn('notification.control_plane_deferral', {
          notificationId: candidate.id,
          channel: payload.kind,
          trafficClass: candidate.trafficClass,
          retryAt: concurrency.retryAt.toISOString(),
          cause: (concurrency as { cause: string }).cause,
        });
      }
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: 'PENDING',
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          status: 'PENDING',
          lastAttemptAt: null,
          nextAttemptAt: concurrency.retryAt,
          errorMsg: deferMsg,
        },
      });
      return { success: false, claimed: true };
    }

    // 3. Rate admission
    let admission;
    try {
      admission = await acquireProviderAdmission(
        channelScope,
        currentProvider,
        now,
        candidate.trafficClass
      );
    } catch (error) {
      const errorMessage = safeError(error);
      await releaseProviderConcurrency(concurrency.leaseKey).catch(() => undefined);
      if (!isLastProviderInRoute) {
        continue;
      }
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: 'PENDING',
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          status: 'PENDING',
          failedAt: null,
          lastAttemptAt: null,
          nextAttemptAt: new Date(Date.now() + notificationRetryDelayMs(1)),
          errorMsg: `Provider admission unavailable: ${errorMessage}`,
        },
      });
      return { success: false, claimed: true, error: errorMessage };
    }

    if (!admission.allowed) {
      await releaseProviderConcurrency(concurrency.leaseKey).catch(() => undefined);
      if (!isLastProviderInRoute) {
        continue;
      }
      const isControlPlane = admission.reason === 'CONTROL_PLANE_UNAVAILABLE';
      const deferMsg = isControlPlane
        ? `Control-plane DB unavailable (${(admission as { cause?: string }).cause || 'rate admission'}); notification deferred until ${admission.retryAt.toISOString()}`
        : `Provider admission deferred until ${admission.retryAt.toISOString()}`;
      if (isControlPlane) {
        logger.warn('notification.control_plane_admission_deferral', {
          notificationId: candidate.id,
          channel: payload.kind,
          trafficClass: candidate.trafficClass,
          retryAt: admission.retryAt.toISOString(),
          cause: (admission as { cause?: string }).cause,
        });
      }
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: 'PENDING',
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          status: 'PENDING',
          failedAt: null,
          lastAttemptAt: null,
          nextAttemptAt: admission.retryAt,
          errorMsg: deferMsg,
        },
      });
      return { success: false, claimed: true };
    }

    // 4. Claim attempt & increment attempts
    let ordinal: number;
    try {
      ordinal =
        (await prisma.notificationDeliveryAttempt.count({
          where: { notificationId: candidate.id },
        })) + 1;
    } catch (error) {
      await releaseProviderConcurrency(concurrency.leaseKey).catch(() => undefined);
      const errorMessage = safeError(error);
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: 'PENDING',
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          lastAttemptAt: null,
          nextAttemptAt: new Date(Date.now() + notificationRetryDelayMs(1)),
          errorMsg: `Attempt history unavailable: ${errorMessage}`,
        },
      });
      return { success: false, claimed: true, error: errorMessage };
    }

    const startedAt = new Date();
    const isVoicePayload = payload.kind === 'INCIDENT_VOICE' || payload.kind === 'VOICE';
    const preCreatedAttemptId = crypto.randomUUID();
    // The ownership fence, attempt budget and dispatch marker commit atomically.
    // Every channel needs this marker before an external request can be accepted.
    try {
      await prisma.notification.update({
        where: {
          id: candidate.id,
          status: 'PENDING',
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          attempts: { increment: 1 },
          claimHeartbeatAt: ['CRITICAL', 'TRANSACTIONAL'].includes(candidate.trafficClass)
            ? new Date()
            : null,
          deliveryAttempts: {
            create: {
              id: preCreatedAttemptId,
              ordinal,
              outcome: 'IN_FLIGHT',
              provider: currentProvider,
              startedAt,
            },
          },
        },
        select: { id: true },
      });
    } catch (error) {
      await releaseProviderConcurrency(concurrency.leaseKey).catch(() => undefined);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        return { success: false, claimed: false };
      }
      const errorMessage = safeError(error);
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: 'PENDING',
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          lastAttemptAt: null,
          claimHeartbeatAt: null,
          claimToken: null,
          nextAttemptAt: new Date(Date.now() + notificationRetryDelayMs(1)),
          errorMsg: `Dispatch ledger unavailable; no provider request was sent: ${errorMessage}`,
        },
      });
      return { success: false, claimed: true, error: errorMessage };
    }
    anyAttemptDispatched = true;
    dispatchedInRoute += 1;
    const currentDeliveryAttempt = candidate.attempts + dispatchedInRoute;
    let result: DeliveryResult;
    let releaseConcurrencyLease = true;
    let circuitTimeout = false;
    let circuitOpen = false;

    try {
      const payloadForProvider =
        currentProvider && currentProvider !== 'default'
          ? { ...payload, providerKey: currentProvider }
          : { ...payload, providerKey: undefined };
      result = await dispatchPayload(
        payloadForProvider as CentralNotificationPayload,
        candidate.id,
        preCreatedAttemptId,
        candidate
      );
    } catch (dispatchError) {
      if (dispatchError instanceof CircuitBreakerTimeoutError) {
        circuitTimeout = true;
        releaseConcurrencyLease = false;
      } else if (dispatchError instanceof CircuitBreakerError) {
        circuitOpen = true;
      }
      result = {
        success: false,
        error: safeError(dispatchError),
        errorCode: circuitTimeout ? 'TIMEOUT' : circuitOpen ? 'CIRCUIT_OPEN' : 'DISPATCH_ERROR',
      };
    } finally {
      if (releaseConcurrencyLease) {
        await releaseProviderConcurrency(concurrency.leaseKey).catch(() => undefined);
      }
    }

    if (result.errorCode === 'AUTH_SECURITY_POLICY_UNAVAILABLE') {
      const policyError = 'Authentication recipient policy unavailable.';
      // Nothing was sent. Close the IN_FLIGHT marker, or recovery would park the row as UNKNOWN.
      const settled = await finishAttempt({
        notificationId: candidate.id,
        ordinal,
        outcome: 'NOT_DISPATCHED',
        startedAt,
        attemptId: preCreatedAttemptId,
        provider: currentProvider,
        errorCode: result.errorCode,
        errorMessage: policyError,
      });
      if (!settled) return { success: false, claimed: true, error: policyError };
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: 'PENDING',
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          status: 'PENDING',
          attempts: { decrement: 1 },
          lastAttemptAt: null,
          claimToken: null,
          claimedBy: null,
          claimHeartbeatAt: null,
          nextAttemptAt: new Date(Date.now() + notificationRetryDelayMs(1)),
          errorMsg: 'Authentication recipient policy unavailable; delivery deferred.',
        },
      });
      return { success: false, claimed: true, error: policyError };
    }
    if (result.success) {
      const finishedAt = new Date();
      const acceptedState = {
        status: result.skipped ? ('SKIPPED' as const) : ('SENT' as const),
        sentAt: result.skipped ? null : finishedAt,
        failedAt: null,
        errorMsg: result.skipped ? (result.error ?? null) : null,
        providerMessageId: result.providerMessageId ?? null,
        feedbackPending: Boolean(result.providerMessageId),
        deliveryProvider:
          (result as { selectedProvider?: string }).selectedProvider || currentProvider,
        ...terminalPayload(candidate.category),
      };
      let committed: { count: number };
      const attemptFinishedAt = isVoicePayload ? null : finishedAt;
      // ACTIVE_OUTCOMES: states that the success-persistence path is permitted to update.
      // Any attempt that has already reached a terminal state via a concurrent Twilio
      // callback (finishedAt IS NOT NULL) must not be touched — the CAS guard enforces this.
      const VOICE_ACTIVE_OUTCOMES = ['IN_FLIGHT', 'ACCEPTED', 'RINGING', 'IN-PROGRESS', 'ANSWERED'];
      const attemptOperation = preCreatedAttemptId
        ? prisma.notificationDeliveryAttempt.updateMany({
            where: {
              id: preCreatedAttemptId,
              // CAS guard: only update if the attempt has not yet been completed by a
              // concurrent Twilio callback. Prevents overwriting a terminal finishedAt.
              finishedAt: null,
              outcome: { in: [...VOICE_ACTIVE_OUTCOMES, 'UNKNOWN'] },
            },
            data: {
              provider:
                (result as { selectedProvider?: string }).selectedProvider || currentProvider,
              providerMessageId: result.providerMessageId,
              finishedAt: attemptFinishedAt, // always null for voice (set by Twilio callback)
              latencyMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            },
          })
        : prisma.notificationDeliveryAttempt.create({
            data: {
              notificationId: candidate.id,
              ordinal,
              outcome: result.skipped ? 'SKIPPED' : 'ACCEPTED',
              provider:
                (result as { selectedProvider?: string }).selectedProvider || currentProvider,
              providerMessageId: result.providerMessageId,
              startedAt,
              finishedAt: attemptFinishedAt,
              latencyMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            },
          });
      try {
        [committed] = await prisma.$transaction([
          prisma.notification.updateMany({
            where: {
              id: candidate.id,
              // SENT: a provider's queued/sent callback can land before this commit.
              status: { in: ['PENDING', 'UNKNOWN', 'SENT'] },
              lastAttemptAt: now,
              claimToken: ownershipToken,
            },
            data: acceptedState,
          }),
          attemptOperation,
        ]);
        if (preCreatedAttemptId) {
          // If still IN_FLIGHT, mark it as ACCEPTED (or SKIPPED). If a concurrent callback
          // already set a richer status (e.g. ANSWERED, COMPLETED), do not regress it.
          await prisma.notificationDeliveryAttempt.updateMany({
            where: { id: preCreatedAttemptId, outcome: { in: ['IN_FLIGHT', 'UNKNOWN'] } },
            data: { outcome: result.skipped ? 'SKIPPED' : 'ACCEPTED' },
          });
        }
      } catch (persistenceError) {
        committed = await prisma.notification.updateMany({
          where: {
            id: candidate.id,
            status: { in: ['PENDING', 'UNKNOWN', 'SENT'] },
            lastAttemptAt: now,
            claimToken: ownershipToken,
          },
          data: acceptedState,
        });
        if (preCreatedAttemptId) {
          await prisma.notificationDeliveryAttempt
            .updateMany({
              where: {
                id: preCreatedAttemptId,
                // Same CAS guard as primary path — never overwrite a terminal attempt.
                finishedAt: null,
                outcome: { in: [...VOICE_ACTIVE_OUTCOMES, 'UNKNOWN'] },
              },
              data: {
                provider:
                  (result as { selectedProvider?: string }).selectedProvider || currentProvider,
                providerMessageId: result.providerMessageId,
                finishedAt: attemptFinishedAt, // always null for voice
                latencyMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
              },
            })
            .catch(() => undefined);
          await prisma.notificationDeliveryAttempt
            .updateMany({
              where: { id: preCreatedAttemptId, outcome: { in: ['IN_FLIGHT', 'UNKNOWN'] } },
              data: { outcome: result.skipped ? 'SKIPPED' : 'ACCEPTED' },
            })
            .catch(() => undefined);
        }
        logger.error('notification.attempt_ledger_failed_after_provider_acceptance', {
          notificationId: candidate.id,
          providerMessageId: result.providerMessageId,
          error: safeError(persistenceError),
        });
      }
      if (committed.count === 0) {
        const current = await prisma.notification.findUnique({
          where: { id: candidate.id },
          select: { status: true },
        });
        if (current && ['SENT', 'DELIVERED', 'FAILED'].includes(current.status)) {
          return { success: true, claimed: true };
        }
        return { success: false, claimed: false };
      }
      await recordFanoutTerminal(candidate.fanoutId, result.skipped ? 'skipped' : 'completed');
      try {
        await reconcileNotificationProviderFeedback(candidate.id);
      } catch {
        logger.warn('notification.feedback_post_send_deferred', { notificationId: candidate.id });
      }
      return { success: true, claimed: true };
    }

    const errorMessage = safeError(result.error || 'Provider delivery failed');
    lastFailureResult = {
      error: errorMessage,
      statusCode: result.statusCode,
      errorCode: result.errorCode,
    };

    // Circuit breaker is open during dispatch
    if (circuitOpen) {
      const settled = await finishAttempt({
        notificationId: candidate.id,
        ordinal,
        outcome: 'NOT_DISPATCHED',
        startedAt,
        attemptId: preCreatedAttemptId,
        provider: currentProvider,
        errorMessage,
      });
      if (!settled) return { success: false, claimed: true, error: errorMessage };
      if (!isLastProviderInRoute) {
        logger.warn('notification.email_failover_on_circuit_open', {
          notificationId: candidate.id,
          provider: currentProvider,
          nextProvider: route[routeIndex + 1],
        });
        continue;
      }
      const retryAt = new Date(
        Date.now() + notificationRetryDelayMs(Math.max(1, candidate.attempts + 1))
      );
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: { in: ['PENDING', 'UNKNOWN'] },
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          status: 'PENDING',
          attempts: candidate.attempts,
          failedAt: null,
          errorMsg: errorMessage,
          nextAttemptAt: retryAt,
          lastAttemptAt: null,
        },
      });
      return { success: false, claimed: true, error: errorMessage };
    }

    // Announcement delivery deferred (not due yet)
    if (
      result.errorCode === 'ANNOUNCEMENT_NOT_DUE' &&
      typeof result.retryAfterMs === 'number' &&
      Number.isFinite(result.retryAfterMs) &&
      result.retryAfterMs > 0
    ) {
      const retryAt = new Date(Date.now() + Math.max(result.retryAfterMs, 1_000));
      const settled = await finishAttempt({
        notificationId: candidate.id,
        ordinal,
        outcome: 'DEFERRED_NOT_DUE',
        startedAt,
        attemptId: preCreatedAttemptId,
        provider: (result as { selectedProvider?: string }).selectedProvider || currentProvider,
        errorCode: result.errorCode,
        errorMessage,
      });
      if (!settled) return { success: false, claimed: true, error: errorMessage };
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: { in: ['PENDING', 'UNKNOWN'] },
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          status: 'PENDING',
          attempts: candidate.attempts,
          failedAt: null,
          lastAttemptAt: null,
          claimToken: null,
          claimedBy: null,
          nextAttemptAt: retryAt,
          errorMsg: `Announcement delivery deferred until ${retryAt.toISOString()}`,
        },
      });

      return { success: false, claimed: true, error: errorMessage };
    }

    // Ambiguous outcome (timeout, ECONNRESET, socket hangup) -> UNKNOWN and NEVER FAILOVER
    const isCallbackCapable =
      deliveryReconciliationCapability(channelScope as NotificationChannel, currentProvider) ===
      'CALLBACK';
    const isAmbiguous =
      circuitTimeout ||
      // A permanent failure (nothing was sent) is never ambiguous, whatever else its text says.
      (!isPermanentProviderError(errorMessage) &&
        // A provider HTTP 5xx can occur after accepting a message. Without a
        // provider receipt, retrying it (even on the same provider) risks a duplicate.
        // This applies to email AND any callback-capable provider (Voice, SMS, WhatsApp on Twilio).
        (((isEmail || isCallbackCapable) &&
          typeof result.statusCode === 'number' &&
          result.statusCode >= 500) ||
          result.errorCode === 'UNKNOWN' ||
          result.errorCode === 'ETIMEDOUT' ||
          result.errorCode === 'ECONNRESET' ||
          // A 4xx is a definitive refusal; its text (e.g. SMTP "550 User unknown") is not ambiguity.
          (!isClientRejectionStatus(result.statusCode) &&
            isAmbiguousDeliveryError(`${errorMessage} ${result.errorCode || ''}`))));

    if (isAmbiguous) {
      const reconciliationDeadline = new Date(Date.now() + UNKNOWN_RECONCILIATION_DELAY_MS);
      const ambiguousState = {
        status: 'UNKNOWN' as const,
        failedAt: null,
        reconciliationDeadline,
        errorMsg: `Ambiguous provider outcome: ${errorMessage}`,
        lastAttemptAt: null,
      };
      try {
        await prisma.$transaction(async tx => {
          await tx.notification.updateMany({
            where: {
              id: candidate.id,
              status: 'PENDING',
              lastAttemptAt: now,
              claimToken: ownershipToken,
            },
            data: ambiguousState,
          });
          if (preCreatedAttemptId) {
            await tx.notificationDeliveryAttempt.updateMany({
              where: { id: preCreatedAttemptId, outcome: 'IN_FLIGHT' },
              data: {
                outcome: 'AMBIGUOUS',
                provider: currentProvider,
                errorMessage,
                finishedAt: new Date(),
                reconciliationDeadline,
              },
            });
          } else {
            await tx.notificationDeliveryAttempt.create({
              data: {
                notificationId: candidate.id,
                ordinal,
                outcome: 'AMBIGUOUS',
                provider: currentProvider,
                errorMessage,
                startedAt,
                finishedAt: new Date(),
                reconciliationDeadline,
              },
            });
          }
        });
      } catch (persistenceError) {
        await prisma.notification.updateMany({
          where: {
            id: candidate.id,
            status: 'PENDING',
            lastAttemptAt: now,
            claimToken: ownershipToken,
          },
          data: ambiguousState,
        });
        if (preCreatedAttemptId) {
          await prisma.notificationDeliveryAttempt
            .updateMany({
              where: { id: preCreatedAttemptId, outcome: 'IN_FLIGHT' },
              data: {
                outcome: 'AMBIGUOUS',
                provider: currentProvider,
                errorMessage,
                finishedAt: new Date(),
                reconciliationDeadline,
              },
            })
            .catch(() => undefined);
        }
        logger.error('notification.ambiguous_ledger_write_failed', {
          notificationId: candidate.id,
          error: safeError(persistenceError),
        });
      }
      return { success: true, claimed: true, error: errorMessage };
    }

    // Rate limited 429
    const providerRateLimited = result.statusCode === 429;
    const providerRetryAt = providerRateLimited
      ? new Date(Date.now() + Math.max(result.retryAfterMs ?? 60_000, 1_000))
      : null;

    if (providerRetryAt) {
      await deferProviderAdmission(channelScope, currentProvider, providerRetryAt);
      const settled = await finishAttempt({
        notificationId: candidate.id,
        ordinal,
        outcome: 'RATE_LIMITED',
        startedAt,
        attemptId: preCreatedAttemptId,
        provider: (result as { selectedProvider?: string }).selectedProvider || currentProvider,
        errorCode: result.errorCode ?? (result.statusCode ? String(result.statusCode) : undefined),
        errorMessage,
      });

      if (!settled) return { success: false, claimed: true, error: errorMessage };
      const exhausted = currentDeliveryAttempt >= candidate.maxAttempts;
      if (!isLastProviderInRoute && !exhausted) {
        logger.warn('notification.email_failover_on_rate_limit', {
          notificationId: candidate.id,
          provider: currentProvider,
          nextProvider: nextProvider,
        });
        continue;
      }

      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: { in: ['PENDING', 'UNKNOWN'] },
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          status: 'PENDING',
          attempts: currentDeliveryAttempt,
          failedAt: null,
          lastAttemptAt: null,
          nextAttemptAt: providerRetryAt,
          errorMsg: `Provider rate-limited delivery until ${providerRetryAt.toISOString()}`,
        },
      });
      return { success: false, claimed: true, error: errorMessage };
    }

    // Permanent failure
    // A generic webhook 4xx (deleted Discord hook, bad payload) will not heal on
    // retry; 408 and 429 remain transient.
    const webhookClientError =
      payload.kind === 'WEBHOOK' &&
      typeof result.statusCode === 'number' &&
      result.statusCode >= 400 &&
      result.statusCode < 500 &&
      result.statusCode !== 408 &&
      result.statusCode !== 429;
    const permanent = webhookClientError || isPermanentProviderError(errorMessage);
    const exhausted = currentDeliveryAttempt >= candidate.maxAttempts;
    const safeFailover = isEmail && isSafeEmailFailoverCondition(result);
    const canFailover = safeFailover && !isLastProviderInRoute && !exhausted;

    const settled = await finishAttempt({
      notificationId: candidate.id,
      ordinal,
      outcome: permanent || (exhausted && !canFailover) ? 'PERMANENT_FAILURE' : 'RETRYABLE_FAILURE',
      startedAt,
      attemptId: preCreatedAttemptId,
      provider: (result as { selectedProvider?: string }).selectedProvider || currentProvider,
      errorMessage,
      errorCode: result.errorCode,
    });

    if (!settled) return { success: false, claimed: true, error: errorMessage };
    if (permanent) {
      await prisma.notification.updateMany({
        where: {
          id: candidate.id,
          status: { in: ['PENDING', 'UNKNOWN'] },
          lastAttemptAt: now,
          claimToken: ownershipToken,
        },
        data: {
          status: 'FAILED',
          failedAt: new Date(),
          errorMsg: errorMessage,
          attempts: candidate.maxAttempts,
          lastAttemptAt: null,
          // Payload is kept so an operator can requeue after fixing the provider;
          // cleanupExpiredNotifications scrubs it once the row expires.
        },
      });
      await recordFanoutTerminal(candidate.fanoutId, 'failed');
      await failoverToNextNotificationRule(candidate);
      return { success: false, claimed: true, error: errorMessage };
    }

    if (canFailover) {
      logger.warn('notification.email_failover_on_safe_error', {
        notificationId: candidate.id,
        provider: currentProvider,
        nextProvider: nextProvider,
        error: errorMessage,
      });
      continue;
    }

    // Otherwise halt on failure
    const failedUpdate = await prisma.notification.updateMany({
      where: {
        id: candidate.id,
        status: { in: ['PENDING', 'UNKNOWN'] },
        lastAttemptAt: now,
        claimToken: ownershipToken,
      },
      data: {
        status: 'FAILED',
        failedAt: new Date(),
        errorMsg: errorMessage,
        nextAttemptAt: exhausted
          ? candidate.nextAttemptAt
          : new Date(Date.now() + notificationRetryDelayMs(currentDeliveryAttempt)),
        attempts: currentDeliveryAttempt,
        lastAttemptAt: null,
      },
    });
    if (failedUpdate.count > 0 && exhausted) {
      await recordFanoutTerminal(candidate.fanoutId, 'failed');
      await failoverToNextNotificationRule(candidate);
    }
    return { success: false, claimed: true, error: errorMessage };
  }

  // Fallback if loop ended without return
  const finalAttempts = candidate.attempts + 1;
  const isExhausted = finalAttempts >= candidate.maxAttempts;
  await prisma.notification.updateMany({
    where: {
      id: candidate.id,
      status: { in: ['PENDING', 'UNKNOWN'] },
      lastAttemptAt: now,
      claimToken: ownershipToken,
    },
    data: {
      status: 'FAILED',
      failedAt: new Date(),
      errorMsg: lastFailureResult.error,
      nextAttemptAt: isExhausted
        ? candidate.nextAttemptAt
        : new Date(Date.now() + notificationRetryDelayMs(finalAttempts)),
      attempts: finalAttempts,
      lastAttemptAt: null,
    },
  });
  return { success: false, claimed: true, error: lastFailureResult.error };
}

/**
 * Resolves due ambiguous attempts with a single compare-and-set decision.
 * Callback-capable providers remain UNKNOWN while their receipt is outstanding;
 * idempotent push delivery is returned to the normal queue without spending a
 * second attempt budget. Unsupported providers remain visible for operator action.
 */
export async function reconcileUnknownNotifications(
  now: Date = new Date(),
  limit = 100
): Promise<{ retried: number; awaitingCallback: number; unsupported: number }> {
  const rows = await prisma.notification.findMany({
    where: { status: 'UNKNOWN', reconciliationDeadline: { lte: now } },
    orderBy: { reconciliationDeadline: 'asc' },
    take: Math.max(1, Math.min(limit, 500)),
    select: {
      id: true,
      createdAt: true,
      expiresAt: true,
      channel: true,
      attempts: true,
      providerMessageId: true,
      deliveryAttempts: {
        orderBy: { ordinal: 'desc' },
        take: 1,
        select: { provider: true },
      },
    },
  });
  let retried = 0;
  let awaitingCallback = 0;
  let unsupported = 0;
  for (const row of rows) {
    const expiry =
      row.expiresAt ?? new Date(row.createdAt.getTime() + NOTIFICATION_FRESHNESS_TTL_MS.BULK);
    if (expiry <= now) {
      // Past its freshness window nothing can resend it: settle as FAILED so it is
      // counted and visible, and scrub the payload (may hold webhook secrets).
      const updated = await prisma.notification.updateMany({
        where: { id: row.id, status: 'UNKNOWN', reconciliationDeadline: { lte: now } },
        data: {
          status: 'FAILED',
          failedAt: now,
          reconciliationDeadline: null,
          errorMsg: 'Delivery was never confirmed before the notification expired.',
          payloadEncrypted: null,
        },
      });
      unsupported += updated.count;
      continue;
    }
    const capability = deliveryReconciliationCapability(
      row.channel,
      row.deliveryAttempts?.[0]?.provider
    );
    if (
      capability === 'CALLBACK' &&
      row.providerMessageId &&
      row.createdAt.getTime() <= now.getTime() - UNKNOWN_CALLBACK_MAX_AGE_MS
    ) {
      const updated = await prisma.notification.updateMany({
        where: { id: row.id, status: 'UNKNOWN', reconciliationDeadline: { lte: now } },
        data: {
          // Revisit once more at expiry to settle the row; an operator may requeue before then.
          reconciliationDeadline: expiry,
          errorMsg: 'Provider receipt did not arrive; operator reconciliation is required.',
        },
      });
      unsupported += updated.count;
      continue;
    }
    if (capability === 'IDEMPOTENT_RETRY') {
      const updated = await prisma.notification.updateMany({
        where: { id: row.id, status: 'UNKNOWN', reconciliationDeadline: { lte: now } },
        data: {
          status: 'PENDING',
          attempts: Math.max(0, row.attempts - 1),
          nextAttemptAt: now,
          reconciliationDeadline: null,
          errorMsg: 'Ambiguous attempt cleared for idempotent reconciliation retry.',
        },
      });
      retried += updated.count;
      continue;
    }
    const nextReview = new Date(now.getTime() + UNKNOWN_RECONCILIATION_DELAY_MS);
    const updated = await prisma.notification.updateMany({
      where: { id: row.id, status: 'UNKNOWN', reconciliationDeadline: { lte: now } },
      data: {
        reconciliationDeadline: nextReview,
        errorMsg:
          capability === 'CALLBACK' && row.providerMessageId
            ? 'Awaiting provider delivery receipt for ambiguous attempt.'
            : 'Ambiguous delivery requires operator reconciliation or fallback channel.',
      },
    });
    if (capability === 'CALLBACK' && row.providerMessageId) awaitingCallback += updated.count;
    else unsupported += updated.count;
  }
  if (unsupported > 0) {
    logger.warn('notification.reconciliation_operator_action_required', { count: unsupported });
  }
  return { retried, awaitingCallback, unsupported };
}

const ALL_NOTIFICATION_TRAFFIC_CLASSES: readonly NotificationTrafficClass[] = [
  'CRITICAL',
  'TRANSACTIONAL',
  'PUBLIC_INCIDENT',
  'BULK',
];

export async function processCentralNotificationQueue(
  options: {
    trafficClasses?: readonly NotificationTrafficClass[];
    batchSize?: number;
    concurrency?: number;
  } = {}
): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
}> {
  const now = new Date();
  await recoverAbandonedNotificationDispatches(now, UNKNOWN_RECONCILIATION_DELAY_MS);
  await reconcileUnknownNotifications(now);
  await cleanupExpiredNotifications(now);
  try {
    const { reconcileStaleVoiceCalls } = await import('./voice/reconciliation');
    await reconcileStaleVoiceCalls(now);
  } catch {
    // Non-blocking voice call status reconciliation
  }
  const { isBulkNotificationDeliveryPaused } = await import('./notification-capacity-control');
  const bulkPaused = await isBulkNotificationDeliveryPaused();
  const requestedTrafficClasses = options.trafficClasses?.length
    ? Array.from(new Set(options.trafficClasses))
    : [...ALL_NOTIFICATION_TRAFFIC_CLASSES];
  const trafficClasses = bulkPaused
    ? requestedTrafficClasses.filter(value => value !== 'PUBLIC_INCIDENT' && value !== 'BULK')
    : requestedTrafficClasses;
  if (trafficClasses.length === 0) return { processed: 0, succeeded: 0, failed: 0 };

  const trafficFilter = Prisma.sql`AND "trafficClass" IN (${Prisma.join(
    trafficClasses.map(value => Prisma.sql`${value}::"NotificationTrafficClass"`)
  )})`;
  const batchSize = Math.max(1, Math.min(options.batchSize ?? SYSTEM_NOTIFICATION_BATCH_SIZE, 500));
  const concurrency = Math.max(
    1,
    Math.min(options.concurrency ?? SYSTEM_NOTIFICATION_CONCURRENCY, 100)
  );
  const claimToken = crypto.randomUUID();
  const claimedBy = process.env.OPSKNIGHT_WORKER_ID?.slice(0, 128) || 'integrated-worker';
  const candidates = await prisma.$queryRaw<Array<{ id: string; claimToken: string }>>(Prisma.sql`
    WITH ranked AS MATERIALIZED (
        SELECT "id", "trafficClass", "priority", "nextAttemptAt", "createdAt",
          ROW_NUMBER() OVER (PARTITION BY "trafficClass", "tenantKey" ORDER BY "priority", "nextAttemptAt", "createdAt") AS tenant_rank
        FROM "Notification"
    WHERE "payloadEncrypted" IS NOT NULL
      AND "attempts" < "maxAttempts"
      AND "scheduledAt" <= ${now}
      AND "nextAttemptAt" <= ${now}
      ${trafficFilter}
      AND NOT EXISTS (
        SELECT 1 FROM "NotificationDeliveryAttempt" attempt
        WHERE attempt."notificationId" = "Notification".id
          AND attempt.outcome IN (${Prisma.join(UNFINISHED_DISPATCH_OUTCOMES)}) AND attempt."finishedAt" IS NULL
      )
      AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
      AND (
        "status" = 'FAILED'::"NotificationStatus"
        OR (
          "status" = 'PENDING'::"NotificationStatus"
          AND ("lastAttemptAt" IS NULL OR ${notificationClaimDeadlineSql()} < ${now})
        )
      )
    ), candidates AS (
      SELECT notification."id"
      FROM "Notification" notification
      JOIN ranked ON ranked."id" = notification."id"
    ORDER BY CASE WHEN ranked.tenant_rank <= ${Math.max(1, Math.ceil(batchSize / 10))} THEN 0 ELSE 1 END,
    GREATEST(
      CASE ranked."trafficClass"
        WHEN 'CRITICAL' THEN ${NOTIFICATION_AGING_FLOOR.CRITICAL}
        WHEN 'TRANSACTIONAL' THEN ${NOTIFICATION_AGING_FLOOR.TRANSACTIONAL}
        WHEN 'PUBLIC_INCIDENT' THEN ${NOTIFICATION_AGING_FLOOR.PUBLIC_INCIDENT}
        ELSE ${NOTIFICATION_AGING_FLOOR.BULK}
      END,
      ranked."priority" - FLOOR(EXTRACT(EPOCH FROM (${now} - ranked."createdAt")) / 300)
    ) ASC, ranked."nextAttemptAt" ASC, ranked."createdAt" ASC
    FOR UPDATE OF notification SKIP LOCKED
    LIMIT ${batchSize}
    )
    UPDATE "Notification" AS notification
    SET "status" = 'PENDING'::"NotificationStatus", "lastAttemptAt" = ${now},
      "claimToken" = ${claimToken}, "claimedBy" = ${claimedBy}, "errorMsg" = NULL,
      "claimHeartbeatAt" = CASE WHEN notification."trafficClass" IN ('CRITICAL'::"NotificationTrafficClass", 'TRANSACTIONAL'::"NotificationTrafficClass") THEN ${now} ELSE NULL END
    FROM candidates
    WHERE notification."id" = candidates."id"
      -- The materialized ranking can become stale before the row lock is acquired.
      -- Recheck the durable row so a completed inline delivery cannot be revived.
      AND notification."payloadEncrypted" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "NotificationDeliveryAttempt" attempt
        WHERE attempt."notificationId" = notification.id
          AND attempt.outcome IN (${Prisma.join(UNFINISHED_DISPATCH_OUTCOMES)}) AND attempt."finishedAt" IS NULL
      )
      AND notification."attempts" < notification."maxAttempts"
      AND notification."scheduledAt" <= ${now}
      AND notification."nextAttemptAt" <= ${now}
      AND (notification."expiresAt" IS NULL OR notification."expiresAt" > ${now})
      AND (
        notification."status" = 'FAILED'::"NotificationStatus"
        OR (
          notification."status" = 'PENDING'::"NotificationStatus"
          AND (notification."lastAttemptAt" IS NULL OR ${notificationClaimDeadlineSql('notification')} < ${now})
        )
      )
    RETURNING notification."id", notification."claimToken"
  `);

  let succeeded = 0;
  let failed = 0;
  const stopHeartbeat = startNotificationClaimHeartbeat(candidates, now);
  try {
    for (let index = 0; index < candidates.length; index += concurrency) {
      const batch = candidates.slice(index, index + concurrency);
      const results = await Promise.allSettled(
        batch.map(item =>
          deliverCentralNotification(item.id, { claimToken: item.claimToken, claimedAt: now })
        )
      );
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value.claimed && result.value.success)
          succeeded++;
        else if (
          result.status === 'rejected' ||
          (result.status === 'fulfilled' && result.value.claimed)
        )
          failed++;
      }
    }
  } finally {
    stopHeartbeat();
  }
  // Receipt maintenance runs after dispatch and never changes its success accounting.
  try {
    await reconcileNotificationProviderFeedback(undefined, now);
  } catch {
    logger.warn('notification.feedback_queue_replay_deferred');
  }
  try {
    await cleanNotificationProviderFeedback(now);
  } catch {
    logger.warn('notification.feedback_retention_deferred');
  }
  return { processed: succeeded + failed, succeeded, failed };
}

export async function getNextCentralNotificationAt(
  now: Date = new Date(),
  options: { trafficClasses?: readonly NotificationTrafficClass[] } = {}
): Promise<Date | null> {
  const { isBulkNotificationDeliveryPaused } = await import('./notification-capacity-control');
  const bulkPaused = await isBulkNotificationDeliveryPaused();
  const requestedTrafficClasses = options.trafficClasses?.length
    ? Array.from(new Set(options.trafficClasses))
    : [...ALL_NOTIFICATION_TRAFFIC_CLASSES];
  const trafficClasses = bulkPaused
    ? requestedTrafficClasses.filter(value => value !== 'PUBLIC_INCIDENT' && value !== 'BULK')
    : requestedTrafficClasses;
  if (trafficClasses.length === 0) return null;
  const expiredNotification = await prisma.notification.findFirst({
    where: {
      payloadEncrypted: { not: null },
      expiresAt: { lte: now },
      status: { in: ['PENDING', 'FAILED'] },
      trafficClass: { in: trafficClasses },
      OR: [{ status: 'FAILED' }, { status: 'PENDING', ...notificationClaimAvailable(now) }],
    },
    select: { id: true },
  });
  if (expiredNotification) return now;

  const unknown = await prisma.notification.findFirst({
    where: {
      status: 'UNKNOWN',
      reconciliationDeadline: { not: null },
      trafficClass: { in: trafficClasses },
    },
    orderBy: { reconciliationDeadline: 'asc' },
    select: { reconciliationDeadline: true },
  });

  const trafficFilter = Prisma.sql`AND "trafficClass" IN (${Prisma.join(
    trafficClasses.map(value => Prisma.sql`${value}::"NotificationTrafficClass"`)
  )})`;

  const rows = await prisma.$queryRaw<Array<{ nextEligibleAt: Date }>>(Prisma.sql`
    SELECT GREATEST(
      "scheduledAt",
      "nextAttemptAt",
      CASE
        WHEN "status" = 'PENDING'::"NotificationStatus" AND "lastAttemptAt" IS NOT NULL
          THEN ${notificationClaimDeadlineSql()}
        ELSE "nextAttemptAt"
      END
    ) AS "nextEligibleAt"
    FROM "Notification"
    WHERE "payloadEncrypted" IS NOT NULL
      AND "attempts" < "maxAttempts"
      AND "status" IN ('PENDING'::"NotificationStatus", 'FAILED'::"NotificationStatus")
      ${trafficFilter}
      AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
    ORDER BY "nextEligibleAt" ASC
    LIMIT 1
  `);
  const deliveryAt = rows[0]?.nextEligibleAt ?? null;
  const reconciliationAt = unknown?.reconciliationDeadline ?? null;
  if (!deliveryAt) return reconciliationAt;
  if (!reconciliationAt) return deliveryAt;
  return deliveryAt <= reconciliationAt ? deliveryAt : reconciliationAt;
}

export async function requeueCentralNotification(
  notificationId: string,
  /** Runs in the same transaction as the requeue, only when the requeue succeeded. */
  inTx?: (tx: Prisma.TransactionClient) => Promise<void>,
  /**
   * Runs first inside the requeue transaction. A requeue that loses its compare-and-set rolls
   * back, so nothing this writes outlives a requeue that did not happen.
   */
  beforeWrite?: (tx: Prisma.TransactionClient) => Promise<void>
): Promise<boolean> {
  const probe = await prisma.notification.findUnique({
    where: { id: notificationId },
    select: { channel: true },
  });
  if (probe?.channel === 'MICROSOFT_TEAMS') {
    const { requeueMicrosoftTeamsNotification } = await import('./microsoft-teams/delivery');
    return requeueMicrosoftTeamsNotification(notificationId, inTx, beforeWrite);
  }

  const notification = await prisma.notification.findFirst({
    where: {
      id: notificationId,
      payloadEncrypted: { not: null },
      // UNKNOWN is requeueable by an operator who accepts the duplicate risk.
      status: { in: ['FAILED', 'UNKNOWN'] },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { attempts: true, maxAttempts: true, status: true },
  });
  if (!notification || notification.attempts >= 20) return false;
  const maxAttempts = Math.min(20, Math.max(notification.maxAttempts, notification.attempts + 1));
  const notRequeued = new Error('Notification is no longer retryable');
  return prisma
    .$transaction(async tx => {
      if (beforeWrite) await beforeWrite(tx);
      const updated = await tx.notification.updateMany({
        where: {
          id: notificationId,
          payloadEncrypted: { not: null },
          status: notification.status,
          attempts: notification.attempts,
          maxAttempts: notification.maxAttempts,
        },
        data: {
          status: 'PENDING',
          maxAttempts,
          reconciliationDeadline: null,
          failedAt: null,
          errorMsg: null,
          lastAttemptAt: null,
          nextAttemptAt: new Date(),
        },
      });
      if (updated.count === 0) throw notRequeued;
      if (inTx) await inTx(tx);
      return true;
    })
    .catch(error => {
      if (error === notRequeued) return false;
      throw error;
    });
}

/** Why a failed or unknown row cannot be requeued when its message content is gone, or null. */
export async function notificationRetryBlockedReason(
  notificationId: string
): Promise<string | null> {
  const row = await prisma.notification.findUnique({
    where: { id: notificationId },
    select: { channel: true, payloadEncrypted: true, expiresAt: true },
  });
  // Teams rows are requeued from their external operation, not from a stored payload.
  if (!row || row.channel === 'MICROSOFT_TEAMS') return null;
  const expired = row.expiresAt !== null && row.expiresAt <= new Date();
  return row.payloadEncrypted === null || expired
    ? 'This notification can no longer be retried: its message content was removed after the retention period.'
    : null;
}

export async function cancelCentralNotification(
  notificationId: string,
  reason: string
): Promise<boolean> {
  const updated = await prisma.notification.updateMany({
    where: {
      id: notificationId,
      payloadEncrypted: { not: null },
      status: { in: ['PENDING', 'FAILED'] },
    },
    data: {
      status: 'SKIPPED',
      errorMsg: reason.slice(0, MAX_ERROR_LENGTH),
      lastAttemptAt: null,
      payloadEncrypted: null,
    },
  });
  return updated.count > 0;
}

export const CENTRAL_NOTIFICATION_LIMITS = Object.freeze({
  batchSize: SYSTEM_NOTIFICATION_BATCH_SIZE,
  concurrency: SYSTEM_NOTIFICATION_CONCURRENCY,
  claimTimeoutMs: CLAIM_TIMEOUT_MS,
});

/**
 * One-click unsubscribe headers (RFC 2369 + RFC 8058). Gmail and Yahoo require them for
 * bulk senders and show a native "Unsubscribe" control when present.
 */
export function listUnsubscribeHeaders(
  url: string | undefined
): Record<string, string> | undefined {
  if (!url || !/^https:\/\//i.test(url)) return undefined;
  return {
    'List-Unsubscribe': `<${url}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}
