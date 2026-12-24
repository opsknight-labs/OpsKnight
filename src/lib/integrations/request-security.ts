import { ingestionDeliveries } from '@/lib/ingestion/delivery-context';
import { ingestionBodyReadTimeoutMs } from '@/lib/ingestion/request-gate';
import { createHash, randomUUID } from 'crypto';
import { InboundDeliveryStatus } from '@prisma/client';
import type { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';

export const MAX_INTEGRATION_BODY_BYTES = 1024 * 1024;
const INBOUND_DELIVERY_LEASE_MS = 5 * 60 * 1000;

export class IntegrationBodyTooLargeError extends Error {
  constructor() {
    super(`Webhook body exceeds ${MAX_INTEGRATION_BODY_BYTES} bytes`);
    this.name = 'IntegrationBodyTooLargeError';
  }
}

export async function readIntegrationBody(
  request: NextRequest,
  maxBytes = MAX_INTEGRATION_BODY_BYTES
): Promise<string> {
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new IntegrationBodyTooLargeError();
  }

  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  const timeoutMs = ingestionBodyReadTimeoutMs();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const deadline = timeoutMs
    ? new Promise<never>((_resolve, reject) => {
        abort = () => reject(new Error('Integration request body interrupted'));
        timer = setTimeout(abort, timeoutMs);
        request.signal?.addEventListener('abort', abort, { once: true });
        if (request.signal?.aborted) abort();
      })
    : undefined;
  try {
    while (true) {
      const next = reader.read();
      const { done, value } = await (deadline ? Promise.race([next, deadline]) : next);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new IntegrationBodyTooLargeError();
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    // A custom/remote stream's cancel hook need not settle promptly. Releasing
    // admission capacity must not wait for it; the body can no longer be read.
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) request.signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

function deliveryHash(integrationId: string, deliveryId?: string | null): string | null {
  const nonce = deliveryId?.trim();
  if (!nonce) return null;
  const fingerprint = createHash('sha256').update(`${integrationId}\0${nonce}`).digest('hex');
  return fingerprint;
}

export type InboundDeliveryClaim =
  | { disposition: 'CLAIMED'; id: string; leaseToken: string; attempt: number }
  | { disposition: 'COMPLETED' | 'BUSY' };

/** Atomically claim a genuine provider nonce with a fenced, expiring lease. */
export async function claimInboundDelivery(
  integrationId: string,
  provider: string,
  deliveryId?: string | null
): Promise<InboundDeliveryClaim | null> {
  if (ingestionDeliveries.getStore()?.replayOnly) return null;

  const hash = deliveryHash(integrationId, deliveryId);
  // Payload hashes are intentionally not a substitute for provider delivery
  // IDs: identical state notifications may be legitimate future events.
  if (!hash) return null;

  const now = new Date();
  const leaseToken = randomUUID();
  const leaseExpiresAt = new Date(now.getTime() + INBOUND_DELIVERY_LEASE_MS);
  // Duplicate nonces are normal during provider retries. Let the unique index
  // arbitrate ownership without logging a Prisma exception for every replay.
  const [created] = await prisma.inboundDelivery.createManyAndReturn({
    skipDuplicates: true,
    data: {
      integrationId,
      provider,
      deliveryHash: hash,
      status: InboundDeliveryStatus.PROCESSING,
      leaseToken,
      leaseExpiresAt,
    },
    select: { id: true, attempt: true },
  });
  if (created) return { disposition: 'CLAIMED', ...created, leaseToken };

  let existing = await prisma.inboundDelivery.findUnique({
    where: { integrationId_deliveryHash: { integrationId, deliveryHash: hash } },
    select: { id: true, status: true, leaseExpiresAt: true },
  });

  // If a concurrent request with the identical delivery nonce is currently being processed,
  // briefly wait for it to complete. Webhook retry storms or concurrent duplicate deliveries
  // typically resolve within 10-50ms; waiting avoids returning spurious 503 errors when
  // the delivery will complete successfully into a 200 duplicate response.
  if (
    existing &&
    existing.status === InboundDeliveryStatus.PROCESSING &&
    existing.leaseExpiresAt &&
    existing.leaseExpiresAt > now
  ) {
    const pollIntervalMs = 25;
    const maxWaitMs = 250;
    let waitedMs = 0;
    while (
      existing &&
      existing.status === InboundDeliveryStatus.PROCESSING &&
      existing.leaseExpiresAt &&
      existing.leaseExpiresAt > new Date() &&
      waitedMs < maxWaitMs
    ) {
      await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
      waitedMs += pollIntervalMs;
      existing = await prisma.inboundDelivery.findUnique({
        where: { integrationId_deliveryHash: { integrationId, deliveryHash: hash } },
        select: { id: true, status: true, leaseExpiresAt: true },
      });
    }
  }

  // Refresh the cutoff timestamp after polling so concurrent duplicate deliveries that
  // expired during polling are reclaimed rather than emitting spurious BUSY 503s.
  const postPollCutoff = new Date();

  // A row deleted after the conflict (integration delete or cleanup) proves nothing was
  // processed: answer BUSY so the sender retries, never a silent duplicate.
  if (!existing) return { disposition: 'BUSY' };
  if (existing.status === InboundDeliveryStatus.COMPLETED) {
    return { disposition: 'COMPLETED' };
  }
  if (
    existing.status === InboundDeliveryStatus.PROCESSING &&
    existing.leaseExpiresAt &&
    existing.leaseExpiresAt > postPollCutoff
  ) {
    return { disposition: 'BUSY' };
  }

  const freshLeaseExpiresAt = new Date(postPollCutoff.getTime() + INBOUND_DELIVERY_LEASE_MS);
  const claimed = await prisma.inboundDelivery.updateMany({
    where: {
      id: existing.id,
      OR: [
        { status: InboundDeliveryStatus.FAILED },
        { status: InboundDeliveryStatus.PROCESSING, leaseExpiresAt: { lte: postPollCutoff } },
      ],
    },
    data: {
      status: InboundDeliveryStatus.PROCESSING,
      attempt: { increment: 1 },
      leaseToken,
      leaseExpiresAt: freshLeaseExpiresAt,
      lastError: null,
    },
  });
  if (claimed.count === 0) return { disposition: 'BUSY' };
  const delivery = await prisma.inboundDelivery.findUnique({
    where: { id: existing.id },
    select: { attempt: true },
  });
  return { disposition: 'CLAIMED', id: existing.id, leaseToken, attempt: delivery?.attempt ?? 1 };
}

/** Complete only the lease held by this worker; stale workers cannot win. */
export async function completeInboundDelivery(
  claim: Extract<InboundDeliveryClaim, { disposition: 'CLAIMED' }>
): Promise<void> {
  const completed = await prisma.inboundDelivery.updateMany({
    where: { id: claim.id, status: InboundDeliveryStatus.PROCESSING, leaseToken: claim.leaseToken },
    data: {
      status: InboundDeliveryStatus.COMPLETED,
      completedAt: new Date(),
      leaseExpiresAt: null,
    },
  });
  if (completed.count === 0)
    throw new Error('Inbound delivery lease was superseded before completion');
}

export async function failInboundDelivery(
  claim: Extract<InboundDeliveryClaim, { disposition: 'CLAIMED' }>,
  error: unknown
): Promise<void> {
  const message =
    error instanceof Error ? error.message.slice(0, 2_000) : String(error).slice(0, 2_000);
  await prisma.inboundDelivery.updateMany({
    where: { id: claim.id, status: InboundDeliveryStatus.PROCESSING, leaseToken: claim.leaseToken },
    data: { status: InboundDeliveryStatus.FAILED, leaseExpiresAt: null, lastError: message },
  });
}
