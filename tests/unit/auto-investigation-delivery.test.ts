import { beforeEach, describe, expect, it, vi } from 'vitest';

const publishMock = vi.fn();
const enqueueNotificationMock = vi.fn();
const enqueueJiraMock = vi.fn();
const incidentFindUniqueMock = vi.fn();
const externalLinksFindManyMock = vi.fn();
const notificationFindUniqueMock = vi.fn();
const rateLimitMock = vi.fn();
const addOperationalMetricMock = vi.fn();

vi.mock('@/lib/chatops/squire/publish', () => ({
  publishSquireUpdate: (...args: unknown[]) => publishMock(...args),
}));
vi.mock('@/lib/notification-control-plane', () => ({
  enqueueCentralNotification: (...args: unknown[]) => enqueueNotificationMock(...args),
}));
vi.mock('@/lib/external-operations', () => ({
  enqueueJiraCommentOperations: (...args: unknown[]) => enqueueJiraMock(...args),
  jiraCommentableIncidentLinksWhere: (incidentId: string) => ({ incidentId }),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    incident: { findUnique: (...args: unknown[]) => incidentFindUniqueMock(...args) },
    externalIssueLink: { findMany: (...args: unknown[]) => externalLinksFindManyMock(...args) },
    notification: { findUnique: (...args: unknown[]) => notificationFindUniqueMock(...args) },
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (...args: unknown[]) => rateLimitMock(...args),
}));
vi.mock('@/lib/env-validation', () => ({
  getBaseUrl: () => 'https://app.example.com',
}));
vi.mock('@/lib/encryption', () => ({
  getEncryptionKey: () => '0123456789abcdef0123456789abcdef',
}));
vi.mock('@/lib/metrics/operational/registry', () => ({
  addOperationalMetric: (...args: unknown[]) => addOperationalMetricMock(...args),
}));

import {
  deliverAutoInvestigation,
  destinationEndpointDigest,
  destinationKey,
  initialDeliveryReceipt,
  suppressDisallowedDeliveryTargets,
} from '@/lib/intelligence/auto-investigation/deliver';
import { CLAIM_REASON } from '@/lib/intelligence/auto-investigation/claims';
import { deliverySchema } from '@/lib/intelligence/auto-investigation/contract';
import type { EvidencePack } from '@/lib/intelligence/auto-investigation/evidence';

/** Without an AI answer a brief is only sent when there is a metric to show. */
const emailPack = {
  v: 1,
  generatedAt: '2026-12-06T10:00:00Z',
  window: { start: '2026-12-06T09:00:00Z', end: '2026-12-06T10:00:00Z' },
  baselineWindow: null,
  resolution: { service: 'checkout', env: 'prod', entity: null, source: null },
  sections: [
    {
      recipeId: 'errors',
      signal: 'golden',
      label: 'Request errors',
      binding: 'MANUAL',
      status: 'ok',
      connection: { id: 'dd', name: 'Datadog', kind: 'DATADOG' },
      metric: { mean: 20, last: 20, max: 30, baselineMean: 5, deltaPct: 300 },
      summary: 'Errors up.',
    },
  ],
  missing: [],
  digest: 'd',
} satisfies EvidencePack;

describe('auto-investigation delivery receipts and retries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    incidentFindUniqueMock.mockResolvedValue({ status: 'OPEN' });
    rateLimitMock.mockResolvedValue({ allowed: true });
    externalLinksFindManyMock.mockResolvedValue([]);
    notificationFindUniqueMock.mockResolvedValue(null);
  });

  it('records queued, delivered, suppressed, and failed states with idempotent keys and retries only failed targets', async () => {
    const plan = deliverySchema.parse({
      targets: ['WAR_ROOM', 'JIRA', 'WEBHOOK'],
      webhookUrl: 'https://hooks.example.com/squire',
    });

    const initial = initialDeliveryReceipt(
      'inc-1',
      'dec-1',
      1,
      plan,
      new Date('2026-12-04T00:00:00Z')
    );
    expect(initial?.destinations.every(d => d.status === 'queued')).toBe(true);
    expect(initial?.pendingDispatch).toBe(true);
    expect(initial?.decisionId).toBe('dec-1');

    publishMock.mockResolvedValue('delivered');
    enqueueNotificationMock.mockRejectedValueOnce(new Error('webhook down'));

    const first = await deliverAutoInvestigation({
      incidentId: 'inc-1',
      decisionId: 'dec-1',
      title: 'Checkout 500s',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      attempt: 1,
      now: new Date('2026-12-04T00:01:00Z'),
    });

    const webhookDigest = destinationEndpointDigest('WEBHOOK', plan);
    expect(first.outcome).toBe('partial');
    expect(first.hasFailed).toBe(true);
    expect(first.nextRetryAt).not.toBeNull();
    expect(first.destinations).toEqual([
      expect.objectContaining({
        target: 'WAR_ROOM',
        status: 'delivered',
        idempotencyKey: destinationKey('inc-1', 'dec-1', 'WAR_ROOM', 'incident'),
      }),
      expect.objectContaining({
        target: 'JIRA',
        status: 'suppressed',
        reason: 'no_linked_issue',
        idempotencyKey: destinationKey('inc-1', 'dec-1', 'JIRA', 'incident'),
      }),
      expect.objectContaining({
        target: 'WEBHOOK',
        status: 'failed',
        error: 'Error',
        idempotencyKey: destinationKey('inc-1', 'dec-1', 'WEBHOOK', webhookDigest),
      }),
    ]);

    // Retry ONLY the failed target (WEBHOOK); WAR_ROOM and JIRA are preserved untouched.
    publishMock.mockClear();
    enqueueNotificationMock.mockClear();
    enqueueNotificationMock.mockResolvedValueOnce({ id: 'notif-1', created: true });
    const failedSet = new Set(
      first.destinations.filter(d => d.status === 'failed').map(d => d.target)
    );
    const second = await deliverAutoInvestigation({
      incidentId: 'inc-1',
      decisionId: 'dec-1',
      title: 'Checkout 500s',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      onlyTargets: failedSet,
      priorDestinations: first.destinations,
      attempt: 2,
      now: new Date('2026-12-04T00:03:00Z'),
    });

    expect(publishMock).not.toHaveBeenCalled();
    expect(enqueueNotificationMock).toHaveBeenCalledTimes(1);
    expect(second.outcome).toBe('delivered');
    expect(second.hasFailed).toBe(false);
    expect(second.nextRetryAt).toBeNull();
    expect(second.destinations.find(d => d.target === 'WAR_ROOM')?.status).toBe('delivered');
    expect(second.destinations.find(d => d.target === 'JIRA')?.status).toBe('suppressed');
    expect(second.destinations.find(d => d.target === 'WEBHOOK')?.status).toBe('queued');
  });

  it('marks all planned destinations suppressed when quiet hours hold delivery', async () => {
    const plan = deliverySchema.parse({
      targets: ['WAR_ROOM', 'WEBHOOK'],
      webhookUrl: 'https://hooks.example.com/squire',
      quietHours: { timezone: 'UTC', from: '00:00', to: '23:59' },
    });

    const receipt = await deliverAutoInvestigation({
      incidentId: 'inc-2',
      decisionId: 'dec-2',
      title: 'Quiet outage',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Cache miss** — confidence 80%',
      pack: null,
      revision: 1,
      now: new Date('2026-12-04T12:00:00Z'),
    });

    expect(receipt.outcome).toBe('quiet');
    expect(receipt.hasFailed).toBe(false);
    expect(
      receipt.destinations.every(d => d.status === 'suppressed' && d.reason === 'quiet_hours')
    ).toBe(true);
    expect(publishMock).not.toHaveBeenCalled();
    expect(enqueueNotificationMock).not.toHaveBeenCalled();
  });

  it('keeps rate-limited failed destinations retryable and defers until the rate-limit reset', async () => {
    const plan = deliverySchema.parse({
      targets: ['WAR_ROOM', 'WEBHOOK'],
      webhookUrl: 'https://hooks.example.com/squire',
      maxPostsPerHour: 1,
    });

    publishMock.mockResolvedValue('delivered');
    enqueueNotificationMock.mockRejectedValueOnce(new Error('webhook down'));
    const first = await deliverAutoInvestigation({
      incidentId: 'inc-rl',
      decisionId: 'dec-rl',
      title: 'Rate limited retry',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      attempt: 1,
      now: new Date('2026-12-04T00:01:00Z'),
    });
    expect(first.hasFailed).toBe(true);

    rateLimitMock.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: Date.parse('2026-12-04T01:00:00Z'),
      count: 2,
    });
    const deferred = await deliverAutoInvestigation({
      incidentId: 'inc-rl',
      decisionId: 'dec-rl',
      title: 'Rate limited retry',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      onlyTargets: new Set(['WEBHOOK']),
      priorDestinations: first.destinations,
      attempt: 2,
      now: new Date('2026-12-04T00:02:00Z'),
    });

    expect(deferred.outcome).toBe('rate_limited');
    expect(deferred.hasFailed).toBe(true);
    expect(deferred.nextRetryAt).toBe('2026-12-04T01:00:00.000Z');
    expect(deferred.destinations.find(d => d.target === 'WAR_ROOM')?.status).toBe('delivered');
    expect(deferred.destinations.find(d => d.target === 'WEBHOOK')).toEqual(
      expect.objectContaining({ status: 'failed', reason: 'rate_limited' })
    );

    rateLimitMock.mockResolvedValueOnce({
      allowed: true,
      remaining: 0,
      resetAt: Date.parse('2026-12-04T02:00:00Z'),
      count: 1,
    });
    enqueueNotificationMock.mockResolvedValueOnce({ id: 'notif-rl', created: true });
    const recovered = await deliverAutoInvestigation({
      incidentId: 'inc-rl',
      decisionId: 'dec-rl',
      title: 'Rate limited retry',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Database lock** — confidence 80%',
      pack: null,
      revision: 1,
      onlyTargets: new Set(['WEBHOOK']),
      priorDestinations: deferred.destinations,
      attempt: 3,
      now: new Date('2026-12-04T01:00:01Z'),
    });

    expect(recovered.outcome).toBe('delivered');
    expect(recovered.hasFailed).toBe(false);
    expect(recovered.nextRetryAt).toBeNull();
    expect(recovered.destinations.find(d => d.target === 'WEBHOOK')?.status).toBe('queued');
  });

  it('gives an evidence-only brief and a subsequent revision-1 conclusion distinct delivery identities', async () => {
    const plan = deliverySchema.parse({
      targets: ['WEBHOOK', 'JIRA'],
      webhookUrl: 'https://hooks.example.com/squire',
    });
    externalLinksFindManyMock.mockResolvedValue([{ externalKey: 'OPS-42' }]);
    enqueueNotificationMock.mockResolvedValue({ id: 'notif', created: true, delivered: true });

    const evidenceReceipt = await deliverAutoInvestigation({
      incidentId: 'inc-distinct',
      decisionId: 'dec-evidence',
      title: 'API latency',
      depth: 'EVIDENCE',
      plan,
      answer: null,
      pack: {
        v: 1,
        generatedAt: '2026-12-04T00:00:00Z',
        window: { start: '2026-12-03T23:30:00Z', end: '2026-12-04T00:00:00Z' },
        baselineWindow: null,
        resolution: { service: 'svc-1', env: 'prod', entity: null, source: null },
        sections: [
          {
            recipeId: 'golden',
            signal: 'golden',
            label: 'Golden signals p95 latency',
            connection: null,
            binding: 'BUILT_IN',
            status: 'ok',
            metric: { mean: 900, last: 950, max: 1100, deltaPct: 120 },
            summary: 'p95 latency spiked to 950ms (+120%).',
          },
        ],
        missing: [],
        digest: 'sha256-test-pack',
      },
      revision: 1,
    });

    const conclusionReceipt = await deliverAutoInvestigation({
      incidentId: 'inc-distinct',
      decisionId: 'dec-conclusion',
      title: 'API latency',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Connection pool saturated** — confidence 88%',
      pack: null,
      revision: 1,
    });

    expect(evidenceReceipt.decisionId).toBe('dec-evidence');
    expect(conclusionReceipt.decisionId).toBe('dec-conclusion');
    expect(evidenceReceipt.destinations.find(d => d.target === 'WEBHOOK')?.idempotencyKey).not.toBe(
      conclusionReceipt.destinations.find(d => d.target === 'WEBHOOK')?.idempotencyKey
    );
    expect(evidenceReceipt.destinations.find(d => d.target === 'JIRA')?.idempotencyKey).not.toBe(
      conclusionReceipt.destinations.find(d => d.target === 'JIRA')?.idempotencyKey
    );
    expect(enqueueNotificationMock.mock.calls[0]?.[0].eventKey).not.toBe(
      enqueueNotificationMock.mock.calls[1]?.[0].eventKey
    );
    expect(enqueueJiraMock.mock.calls[0]?.[0]?.[0]?.eventId).not.toBe(
      enqueueJiraMock.mock.calls[1]?.[0]?.[0]?.eventId
    );
    expect(conclusionReceipt.destinations.find(d => d.target === 'WEBHOOK')?.status).toBe(
      'delivered'
    );
  });

  it('never defaults an unconfirmed publish result to delivered and preserves delivered only on confirmation', async () => {
    const plan = deliverySchema.parse({
      targets: ['WAR_ROOM', 'ALERT_THREAD'],
    });
    publishMock.mockResolvedValueOnce(undefined).mockResolvedValueOnce('queued');

    const receipt = await deliverAutoInvestigation({
      incidentId: 'inc-unconfirmed',
      decisionId: 'dec-unconfirmed',
      title: 'Publish status check',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Redis timeout** — confidence 75%',
      pack: null,
      revision: 1,
    });

    expect(receipt.destinations.find(d => d.target === 'WAR_ROOM')).toEqual(
      expect.objectContaining({ status: 'failed', error: 'unconfirmed_publish_status' })
    );
    expect(receipt.destinations.find(d => d.target === 'ALERT_THREAD')).toEqual(
      expect.objectContaining({ status: 'queued' })
    );
    expect(receipt.hasFailed).toBe(true);
  });

  it('suppresses retry when Slack channel, webhook URL, or email recipient changes to a new target', async () => {
    const originalPlan = deliverySchema.parse({
      targets: ['CHANNEL', 'WEBHOOK', 'EMAIL'],
      channel: { provider: 'SLACK', channel: 'C-ORIG' },
      webhookUrl: 'https://hooks.example.com/orig',
      emails: ['orig-a@example.com', 'orig-b@example.com'],
    });

    enqueueNotificationMock.mockRejectedValue(new Error('transient'));
    const failed = await deliverAutoInvestigation({
      incidentId: 'inc-cfg',
      decisionId: 'dec-cfg',
      title: 'Config changed mid-retry',
      depth: 'SUMMARY',
      plan: originalPlan,
      answer: '1. **Bad deploy** — confidence 90%',
      pack: null,
      revision: 1,
      attempt: 1,
    });
    expect(failed.hasFailed).toBe(true);

    // Operator edits channel, webhookUrl, and replaces email orig-a with newly added new@example.com
    const editedPlan = deliverySchema.parse({
      targets: ['CHANNEL', 'WEBHOOK', 'EMAIL'],
      channel: { provider: 'SLACK', channel: 'C-NEW' },
      webhookUrl: 'https://hooks.example.com/new',
      emails: ['orig-b@example.com', 'new@example.com'],
    });

    const reconciled = suppressDisallowedDeliveryTargets(
      failed,
      editedPlan,
      'policy_disabled',
      new Date('2026-12-04T00:05:00Z')
    );
    expect(reconciled.destinations.find(d => d.target === 'CHANNEL')).toEqual(
      expect.objectContaining({ status: 'suppressed', reason: 'destination_changed' })
    );
    expect(reconciled.destinations.find(d => d.target === 'WEBHOOK')).toEqual(
      expect.objectContaining({ status: 'suppressed', reason: 'destination_changed' })
    );
    // orig-b@example.com was still originally authorized, so EMAIL stays retryable for orig-b only.
    expect(reconciled.destinations.find(d => d.target === 'EMAIL')?.status).toBe('failed');

    enqueueNotificationMock.mockClear();
    enqueueNotificationMock.mockResolvedValue({ id: 'notif-email-b', created: true });
    const retried = await deliverAutoInvestigation({
      incidentId: 'inc-cfg',
      decisionId: 'dec-cfg',
      title: 'Config changed mid-retry',
      depth: 'SUMMARY',
      plan: editedPlan,
      answer: '1. **Bad deploy** — confidence 90%',
      pack: null,
      revision: 1,
      onlyTargets: new Set(['CHANNEL', 'WEBHOOK', 'EMAIL']),
      priorDestinations: failed.destinations,
      attempt: 2,
    });

    expect(enqueueNotificationMock).toHaveBeenCalledTimes(1);
    expect(enqueueNotificationMock.mock.calls[0]?.[0].recipientAddress).toBe('orig-b@example.com');
    expect(retried.destinations.find(d => d.target === 'CHANNEL')?.reason).toBe(
      'destination_changed'
    );
    expect(retried.destinations.find(d => d.target === 'WEBHOOK')?.reason).toBe(
      'destination_changed'
    );
  });

  it('recovers existing Notification delivery truth without duplicates if worker crashed after enqueue', async () => {
    const plan = deliverySchema.parse({
      targets: ['WEBHOOK'],
      webhookUrl: 'https://hooks.example.com/squire',
    });
    const initial = initialDeliveryReceipt(
      'inc-crash',
      'dec-crash',
      1,
      plan,
      new Date('2026-12-04T00:00:00Z')
    )!;
    enqueueNotificationMock.mockResolvedValueOnce({ id: 'notif-existing', created: false });
    notificationFindUniqueMock.mockResolvedValueOnce({ status: 'DELIVERED' });

    const recovered = await deliverAutoInvestigation({
      incidentId: 'inc-crash',
      decisionId: 'dec-crash',
      title: 'Crash recovery',
      depth: 'SUMMARY',
      plan,
      answer: '1. **Disk full** — confidence 95%',
      pack: null,
      revision: 1,
      priorDestinations: initial.destinations,
      attempt: 1,
    });

    expect(recovered.destinations.find(d => d.target === 'WEBHOOK')?.status).toBe('delivered');
    expect(recovered.pendingDispatch).toBe(false);
    expect(recovered.hasFailed).toBe(false);
  });

  it.each([
    {
      run: 'no AI conclusion',
      input: { answer: null },
      shows: ['Evidence collected', 'Full investigation could not complete'],
      hides: ['Likely causes', 'Inconclusive', 'Hypotheses are', 'Reason:'],
    },
    {
      run: 'an inconclusive one',
      input: {
        answer: '**Result: inconclusive.** Not enough.',
        verdictReason: CLAIM_REASON.UNVERIFIED_SCOPE,
      },
      shows: [
        'Inconclusive',
        `Reason: ${CLAIM_REASON.UNVERIFIED_SCOPE}`,
        'Full investigation could not complete',
        'Hypotheses are',
      ],
      hides: ['Likely causes', 'Evidence collected'],
    },
    {
      run: 'a real one',
      input: { answer: '1. **Bad deploy** — confidence 90%', fellBackToBrief: false },
      shows: ['Likely causes', 'Bad deploy', 'Hypotheses are'],
      hides: ['Inconclusive', 'Evidence collected', 'Reason:', 'could not complete'],
    },
  ])('labels the email by outcome for a run with $run', async ({ input, shows, hides }) => {
    enqueueNotificationMock.mockResolvedValue({ id: 'n1', created: true });
    await deliverAutoInvestigation({
      incidentId: 'inc-email',
      decisionId: 'dec-email',
      title: 'Checkout 500s',
      depth: 'INVESTIGATE',
      plan: deliverySchema.parse({ targets: ['EMAIL'], emails: ['a@example.com'] }),
      pack: emailPack,
      revision: 1,
      fellBackToBrief: true,
      ...input,
    });
    const sent = JSON.stringify(enqueueNotificationMock.mock.calls[0]?.[0]).replace(
      /&#x27;|&apos;/g,
      "'"
    );
    for (const text of shows) expect(sent).toContain(text);
    for (const text of hides) expect(sent).not.toContain(text);
  });
});
