import { resolveIngestionMode } from '@/lib/ingestion/mode';
import prisma from '@/lib/prisma';
import { collectIngestionQueueMetrics } from '@/lib/ingestion/metrics';
import { collectProviderFeedbackMetrics } from '@/lib/provider-feedback-metrics';
import { getAuthOptions } from '@/lib/auth';
import { getServerSession } from 'next-auth';
import { assertAdmin } from '@/lib/rbac';
import { isSessionActive } from '@/lib/session-registry';
import { withRequestContext } from '@/lib/logger';
import { timingSafeEqual } from 'crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { activeIncidentStatuses } from '@/lib/incident-status';
import { OperationalMetricSnapshot } from '@/lib/metrics/operational/registry';
import { getRunbookWorkerEvidence } from '@/lib/runbooks/worker-heartbeats';
import { CHECK_ORDER } from '@/lib/admin-health';

const HEALTH_SEVERITY: Record<string, number> = {
  healthy: 0,
  unknown: 1,
  degraded: 2,
  unhealthy: 3,
};
// Sampled continuously from module load; each scrape reports and resets the window.
const eventLoopDelay = monitorEventLoopDelay({ resolution: 20 });
eventLoopDelay.enable();

type MetricsSnapshot = {
  ingestion: Awaited<ReturnType<typeof collectIngestionQueueMetrics>> | null;
  automationJobs: {
    observations: number;
    oldestAge: number;
    rollupLag: number;
    retention: number;
  } | null;
  jobStats: Array<{ status: string; count: number }> | null;
  jobTypeStats: Array<{
    type: string;
    status: string;
    count: number;
    oldestPendingAgeSeconds: number | null;
  }> | null;
  incidentCount: number | null;
  incidentBreakdown: Array<{ status: string; urgency: string; count: number }> | null;
  incidentResponse: {
    opened: number;
    ackP50: number | null;
    ackP95: number | null;
    resolveP50: number | null;
    resolveP95: number | null;
  } | null;
  notificationOutcomes: Array<{ channel: string; status: string; count: number }> | null;
  /** undefined = could not read; null = nothing recorded yet. */
  healthSample:
    | { at: Date; overall: string; scorePercent: number; failingCheckIds: string[] }
    | null
    | undefined;
  activeUsers: number | null;
  providerFeedback: { pending: number; retried: number; quarantined: number } | null;
  notificationBacklog: { count: number; oldestAt: Date | null } | null;
  escalationBacklog: { count: number; oldestDueAt: Date | null } | null;
  rollupUpdatedAt: Date | null | undefined;
  integrationControlPlane: Array<{ kind: string; status: string; count: number }> | null;
  providerCooldowns: Array<{ provider: string; count: number }> | null;
  slaLegacyCapture: { count: number; lastSeenAt: Date | null } | null;
  slaLegacyAckMutation: { count: number; lastSeenAt: Date | null } | null;
  runbookExecutions: Array<{ status: string; count: number }> | null;
  runbookAttempts: Array<{ status: string; count: number }> | null;
  runbookAgents: Array<{ status: string; count: number }> | null;
  runbookAgentWork: { spoolDepth: number; activeAttempts: number; deadLetterDepth: number } | null;
  runbookArtifactStorage: { count: number; bytes: number } | null;
  runbookOldestPendingAt: Date | null | undefined;
  runbookCircuitsOpen: number | null;
  runbookWorkers: Awaited<ReturnType<typeof getRunbookWorkerEvidence>> | null;
  collectedAt: number;
};

let metricsCache: { expiresAt: number; value: MetricsSnapshot } | null = null;
let metricsInflight: Promise<MetricsSnapshot> | null = null;
let metricsCacheHits = 0;
let metricsCacheMisses = 0;
const DB_COLLECTOR_TIMEOUT_MS = 2_000;
const collectorInflight = new Map<string, Promise<unknown>>();

export async function collectWithTimeout<T>(
  name: string,
  timeoutMs: number,
  collect: () => Promise<T>
): Promise<T> {
  if (collectorInflight.has(name)) {
    throw new Error(`Metrics collector still running: ${name}`);
  }
  const operation = collect();
  collectorInflight.set(name, operation);
  void operation.finally(() => collectorInflight.delete(name)).catch(() => undefined);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`Metrics collector timed out: ${name}`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export function clearMetricsCache() {
  metricsCache = null;
  metricsInflight = null;
  metricsCacheHits = 0;
  metricsCacheMisses = 0;
}

async function collectMetricsCached(): Promise<MetricsSnapshot> {
  if (metricsCache && metricsCache.expiresAt > Date.now()) {
    metricsCacheHits += 1;
    return metricsCache.value;
  }
  if (metricsInflight) {
    metricsCacheHits += 1;
    return metricsInflight;
  }
  metricsCacheMisses += 1;
  metricsInflight = (async () => {
    const [
      jobs,
      jobTypes,
      incidents,
      users,
      notifications,
      escalations,
      rollup,
      controlPlane,
      cooldowns,
      slaLegacyCapture,
      slaLegacyAckMutation,
      runbookExecutions,
      runbookAttempts,
      runbookAgents,
      runbookAgentWork,
      runbookArtifactStorage,
      runbookOldestPending,
      runbookCircuitsOpen,
      providerFeedback,
      runbookWorkers,
      automationJobs,
      ingestion,
      _collaboration,
      incidentBreakdown,
      incidentResponse,
      notificationOutcomes,
      healthSample,
    ] = await Promise.allSettled([
      collectWithTimeout('jobs', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.backgroundJob.groupBy({ by: ['status'], _count: { id: true } })
      ),
      collectWithTimeout(
        'job-types',
        DB_COLLECTOR_TIMEOUT_MS,
        () => prisma.$queryRaw<
          Array<{
            type: string;
            status: string;
            count: bigint;
            oldestPendingAgeSeconds: number | null;
          }>
        >`
        SELECT "type"::text, phase AS "status", COUNT(*)::bigint AS count,
          CASE WHEN phase = 'PENDING'
            THEN EXTRACT(EPOCH FROM (NOW() - MIN("scheduledAt")))::double precision
            ELSE NULL
          END AS "oldestPendingAgeSeconds"
        FROM (
          SELECT "type", "scheduledAt", CASE WHEN "status" IN ('PENDING', 'PENDING_V2')
            THEN 'PENDING' ELSE 'PROCESSING' END AS phase
          FROM "BackgroundJob"
          WHERE "status" IN ('PENDING', 'PROCESSING', 'PENDING_V2', 'PROCESSING_V2')
        ) AS active_jobs
        GROUP BY "type", phase
      `
      ),
      collectWithTimeout('incidents', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.incident.count({ where: { status: { in: activeIncidentStatuses() } } })
      ),
      collectWithTimeout('users', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.user.count({ where: { status: 'ACTIVE' } })
      ),
      collectWithTimeout('notifications', DB_COLLECTOR_TIMEOUT_MS, async () => {
        // Backlog = waiting (PENDING), ambiguous and not yet reconciled (UNKNOWN), or failed with
        // attempts left. A FAILED row out of attempts is terminal and will never be retried.
        const value = await prisma.notification.aggregate({
          where: {
            OR: [
              { status: { in: ['PENDING', 'UNKNOWN'] } },
              { status: 'FAILED', attempts: { lt: prisma.notification.fields.maxAttempts } },
            ],
          },
          _count: { id: true },
          _min: { createdAt: true },
        });
        return { count: value._count.id, oldestAt: value._min.createdAt };
      }),
      collectWithTimeout('escalations', DB_COLLECTOR_TIMEOUT_MS, async () => {
        const value = await prisma.incident.aggregate({
          where: {
            status: 'OPEN',
            escalationStatus: 'ESCALATING',
            nextEscalationAt: { lt: new Date() },
          },
          _count: { id: true },
          _min: { nextEscalationAt: true },
        });
        return { count: value._count.id, oldestDueAt: value._min.nextEscalationAt };
      }),
      collectWithTimeout('rollup-freshness', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.incidentMetricRollup.findFirst({
          where: { granularity: 'daily' },
          orderBy: { date: 'desc' },
          select: { updatedAt: true },
        })
      ),
      collectWithTimeout(
        'integration-control-plane',
        DB_COLLECTOR_TIMEOUT_MS,
        () => prisma.$queryRaw<Array<{ kind: string; status: string; count: bigint }>>`
          SELECT 'external' AS kind, "status"::text, COUNT(*)::bigint AS count FROM "ExternalOperation" GROUP BY "status"
          UNION ALL SELECT 'chatops', "status"::text, COUNT(*)::bigint FROM "ChatOpsIntent" GROUP BY "status"
          UNION ALL SELECT 'inbound', "status"::text, COUNT(*)::bigint FROM "InboundDelivery" GROUP BY "status"
        `
      ),
      collectWithTimeout(
        'provider-cooldowns',
        DB_COLLECTOR_TIMEOUT_MS,
        () => prisma.$queryRaw<Array<{ provider: string; count: bigint }>>`
          SELECT split_part("key", ':', 1) AS provider, COUNT(*)::bigint AS count
          FROM "ProviderAdmission" WHERE "blockedUntil" > NOW() GROUP BY 1
        `
      ),
      collectWithTimeout(
        'incident-sla-legacy-capture',
        DB_COLLECTOR_TIMEOUT_MS,
        () => prisma.$queryRaw<Array<{ count: bigint; lastSeenAt: Date | null }>>`
          SELECT COALESCE(SUM("count"), 0)::bigint AS count, MAX("lastSeenAt") AS "lastSeenAt"
          FROM "IncidentSlaLegacyCapture"
        `
      ),
      collectWithTimeout(
        'incident-sla-legacy-ack-mutation',
        DB_COLLECTOR_TIMEOUT_MS,
        () => prisma.$queryRaw<Array<{ count: bigint; lastSeenAt: Date | null }>>`
          SELECT COALESCE(SUM("count"), 0)::bigint AS count, MAX("lastSeenAt") AS "lastSeenAt"
          FROM "IncidentSlaLegacyAckMutation"
        `
      ),
      collectWithTimeout('runbook-executions', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.runbookExecution.groupBy({ by: ['status'], _count: { id: true } })
      ),
      collectWithTimeout('runbook-attempts', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.runbookStepAttempt.groupBy({
          by: ['status'],
          // An UNKNOWN attempt superseded by a safe retry or resolved by an operator no longer
          // needs attention; counting it would keep the critical alert firing forever.
          where: { NOT: { status: 'UNKNOWN', executionStep: { status: { not: 'UNKNOWN' } } } },
          _count: { id: true },
        })
      ),
      collectWithTimeout('runbook-agents', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.runbookAgent.groupBy({ by: ['status'], _count: { id: true } })
      ),
      collectWithTimeout('runbook-agent-work', DB_COLLECTOR_TIMEOUT_MS, async () => {
        const result = await prisma.runbookAgent.aggregate({
          where: { status: { not: 'REVOKED' } },
          _sum: { spoolDepth: true, activeAttemptCount: true, deadLetterDepth: true },
        });
        return {
          spoolDepth: result._sum.spoolDepth ?? 0,
          deadLetterDepth: result._sum.deadLetterDepth ?? 0,
          activeAttempts: result._sum.activeAttemptCount ?? 0,
        };
      }),
      collectWithTimeout('runbook-artifact-storage', DB_COLLECTOR_TIMEOUT_MS, async () => {
        const result = await prisma.runbookArtifact.aggregate({
          _count: { id: true },
          _sum: { sizeBytes: true },
        });
        return { count: result._count.id, bytes: result._sum.sizeBytes ?? 0 };
      }),
      collectWithTimeout('runbook-oldest-pending', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.runbookStepAttempt.findFirst({
          where: { status: 'PENDING' },
          orderBy: { availableAt: 'asc' },
          select: { availableAt: true },
        })
      ),
      collectWithTimeout(
        'runbook-circuits-open',
        DB_COLLECTOR_TIMEOUT_MS,
        () => prisma.$queryRaw<Array<{ count: bigint }>>`
          SELECT COUNT(*)::bigint AS count FROM (
            SELECT "serviceId" FROM "RunbookExecution"
            WHERE "serviceId" IS NOT NULL AND "status" = 'FAILED'
              AND "completedAt" >= NOW() - INTERVAL '15 minutes'
            GROUP BY "serviceId" HAVING COUNT(*) >= 3
          ) circuits
        `
      ),
      collectWithTimeout(
        'provider-feedback',
        DB_COLLECTOR_TIMEOUT_MS,
        collectProviderFeedbackMetrics
      ),
      collectWithTimeout('runbook-workers', DB_COLLECTOR_TIMEOUT_MS, () =>
        getRunbookWorkerEvidence(new Date())
      ),
      collectWithTimeout(
        'automation-jobs',
        DB_COLLECTOR_TIMEOUT_MS,
        () => prisma.$queryRaw<
          Array<{
            observations: bigint;
            oldestAge: number;
            rollupLag: number;
            retention: bigint;
          }>
        >`
        SELECT
          COUNT(*) FILTER (WHERE payload->>'task' = 'AUTOMATION_OBSERVE')::bigint AS observations,
          COALESCE(GREATEST(0, EXTRACT(EPOCH FROM NOW() - MIN("createdAt") FILTER (WHERE payload->>'task' = 'AUTOMATION_OBSERVE'))), 0)::double precision AS "oldestAge",
          COALESCE(GREATEST(0, EXTRACT(EPOCH FROM NOW() - MIN("createdAt") FILTER (WHERE payload->>'task' = 'AUTOMATION_OBSERVE' AND payload ? 'shadow'))), 0)::double precision AS "rollupLag",
          COUNT(*) FILTER (WHERE payload->>'task' = 'AUTOMATION_RETENTION')::bigint AS retention
        FROM "BackgroundJob" WHERE type = 'SCHEDULED_TASK' AND status IN ('PENDING', 'PROCESSING', 'PENDING_V2', 'PROCESSING_V2')
      `
      ),
      resolveIngestionMode(process.env.OPSKNIGHT_INGESTION_MODE) === 'postgres'
        ? collectWithTimeout('ingestion', DB_COLLECTOR_TIMEOUT_MS, collectIngestionQueueMetrics)
        : Promise.resolve([]),
      collectWithTimeout('incident-collaboration-metrics', DB_COLLECTOR_TIMEOUT_MS, async () => {
        const { collectIncidentCollaborationMetricsFromDB } =
          await import('@/lib/incident-collaboration/meeting-metrics');
        await collectIncidentCollaborationMetricsFromDB();
        return true;
      }),
      collectWithTimeout('incident-breakdown', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.incident.groupBy({
          by: ['status', 'urgency'],
          where: { status: { in: activeIncidentStatuses() } },
          _count: { id: true },
        })
      ),
      // Response times for incidents opened in the last 24h ([createdAt] index), as quantile gauges.
      collectWithTimeout(
        'incident-response',
        DB_COLLECTOR_TIMEOUT_MS,
        () =>
          prisma.$queryRaw<
            Array<{
              opened: number;
              ackP50: number | null;
              ackP95: number | null;
              resolveP50: number | null;
              resolveP95: number | null;
            }>
          >`
        SELECT COUNT(*)::int AS opened,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ("acknowledgedAt" - "createdAt")))
            FILTER (WHERE "acknowledgedAt" IS NOT NULL)::double precision AS "ackP50",
          percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ("acknowledgedAt" - "createdAt")))
            FILTER (WHERE "acknowledgedAt" IS NOT NULL)::double precision AS "ackP95",
          percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")))
            FILTER (WHERE "resolvedAt" IS NOT NULL)::double precision AS "resolveP50",
          percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")))
            FILTER (WHERE "resolvedAt" IS NOT NULL)::double precision AS "resolveP95"
        FROM "Incident"
        WHERE "createdAt" >= NOW() - INTERVAL '24 hours'
      `
      ),
      collectWithTimeout('notification-outcomes', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.notification.groupBy({
          by: ['channel', 'status'],
          where: { createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
          _count: { id: true },
        })
      ),
      // The scheduler records one System Health verdict every 5 minutes; cheap and cluster-wide.
      collectWithTimeout('health-sample', DB_COLLECTOR_TIMEOUT_MS, () =>
        prisma.systemHealthSample.findFirst({
          orderBy: { at: 'desc' },
          select: { at: true, overall: true, scorePercent: true, failingCheckIds: true },
        })
      ),
    ]);
    const value: MetricsSnapshot = {
      ingestion: ingestion.status === 'fulfilled' ? ingestion.value : null,
      jobStats:
        jobs.status === 'fulfilled'
          ? jobs.value.map(row => ({ status: row.status, count: row._count.id }))
          : null,
      jobTypeStats:
        jobTypes.status === 'fulfilled' && Array.isArray(jobTypes.value)
          ? jobTypes.value.map(row => ({
              ...row,
              count: Number(row.count),
            }))
          : null,
      incidentCount: incidents.status === 'fulfilled' ? incidents.value : null,
      activeUsers: users.status === 'fulfilled' ? users.value : null,
      notificationBacklog: notifications.status === 'fulfilled' ? notifications.value : null,
      escalationBacklog: escalations.status === 'fulfilled' ? escalations.value : null,
      // No rollup yet (fresh install) is null, not a failed collector.
      rollupUpdatedAt:
        rollup.status === 'fulfilled' ? (rollup.value?.updatedAt ?? null) : undefined,
      incidentBreakdown:
        incidentBreakdown.status === 'fulfilled'
          ? incidentBreakdown.value.map(row => ({
              status: row.status,
              urgency: row.urgency,
              count: row._count.id,
            }))
          : null,
      incidentResponse:
        incidentResponse.status === 'fulfilled' && incidentResponse.value[0]
          ? incidentResponse.value[0]
          : null,
      notificationOutcomes:
        notificationOutcomes.status === 'fulfilled'
          ? notificationOutcomes.value.map(row => ({
              channel: row.channel,
              status: row.status,
              count: row._count.id,
            }))
          : null,
      healthSample: healthSample.status === 'fulfilled' ? healthSample.value : undefined,
      integrationControlPlane:
        controlPlane.status === 'fulfilled'
          ? controlPlane.value.map(row => ({ ...row, count: Number(row.count) }))
          : null,
      providerCooldowns:
        cooldowns.status === 'fulfilled'
          ? cooldowns.value.map(row => ({ ...row, count: Number(row.count) }))
          : null,
      slaLegacyCapture:
        slaLegacyCapture.status === 'fulfilled' && slaLegacyCapture.value[0]
          ? {
              count: Number(slaLegacyCapture.value[0].count),
              lastSeenAt: slaLegacyCapture.value[0].lastSeenAt,
            }
          : null,
      slaLegacyAckMutation:
        slaLegacyAckMutation.status === 'fulfilled' && slaLegacyAckMutation.value[0]
          ? {
              count: Number(slaLegacyAckMutation.value[0].count),
              lastSeenAt: slaLegacyAckMutation.value[0].lastSeenAt,
            }
          : null,
      runbookExecutions:
        runbookExecutions.status === 'fulfilled'
          ? runbookExecutions.value.map(row => ({ status: row.status, count: row._count.id }))
          : null,
      runbookAttempts:
        runbookAttempts.status === 'fulfilled'
          ? runbookAttempts.value.map(row => ({ status: row.status, count: row._count.id }))
          : null,
      runbookAgents:
        runbookAgents.status === 'fulfilled'
          ? runbookAgents.value.map(row => ({ status: row.status, count: row._count.id }))
          : null,
      runbookAgentWork: runbookAgentWork.status === 'fulfilled' ? runbookAgentWork.value : null,
      runbookArtifactStorage:
        runbookArtifactStorage.status === 'fulfilled' ? runbookArtifactStorage.value : null,
      runbookOldestPendingAt:
        runbookOldestPending.status === 'fulfilled'
          ? (runbookOldestPending.value?.availableAt ?? null)
          : undefined,
      runbookCircuitsOpen:
        runbookCircuitsOpen.status === 'fulfilled'
          ? Number(runbookCircuitsOpen.value[0]?.count ?? 0)
          : null,
      providerFeedback: providerFeedback.status === 'fulfilled' ? providerFeedback.value : null,
      runbookWorkers: runbookWorkers.status === 'fulfilled' ? runbookWorkers.value : null,
      collectedAt: Date.now(),
      automationJobs:
        automationJobs.status === 'fulfilled' && automationJobs.value[0]
          ? {
              ...automationJobs.value[0],
              observations: Number(automationJobs.value[0].observations),
              retention: Number(automationJobs.value[0].retention),
            }
          : null,
    };
    const degraded =
      value.ingestion === null ||
      value.automationJobs === null ||
      value.providerFeedback === null ||
      value.automationJobs === null ||
      value.jobStats === null ||
      value.jobTypeStats === null ||
      value.incidentCount === null ||
      value.activeUsers === null ||
      value.notificationBacklog === null ||
      value.escalationBacklog === null ||
      value.rollupUpdatedAt === undefined ||
      value.integrationControlPlane === null ||
      value.providerCooldowns === null ||
      value.slaLegacyCapture === null ||
      value.slaLegacyAckMutation === null ||
      value.runbookExecutions === null ||
      value.runbookAttempts === null ||
      value.runbookAgents === null ||
      value.runbookAgentWork === null ||
      value.runbookArtifactStorage === null ||
      value.runbookOldestPendingAt === undefined ||
      value.runbookCircuitsOpen === null ||
      value.runbookWorkers === null ||
      value.incidentBreakdown === null ||
      value.incidentResponse === null ||
      value.notificationOutcomes === null ||
      value.healthSample === undefined;
    // A JS timeout cannot cancel every Prisma operation. Back off degraded
    // collectors so repeated scrapes cannot create an unbounded query storm.
    metricsCache = { value, expiresAt: Date.now() + (degraded ? 60_000 : 10_000) };
    return value;
  })().finally(() => {
    metricsInflight = null;
  });
  return metricsInflight;
}

export function tokensMatch(actual: string | null, expected: string) {
  if (!actual?.startsWith('Bearer ')) return false;
  const actualBuffer = Buffer.from(actual.slice(7));
  const expectedBuffer = Buffer.from(expected);
  return (
    actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

/**
 * Operational reads (/api/metrics, /api/health/deep): the scrape token, or an administrator whose
 * account and individual session are still live, checked against the database rather than the JWT.
 */
export async function authorizeOperationalRead(req: Request): Promise<boolean> {
  const prometheusToken = process.env.PROMETHEUS_SCRAPE_TOKEN;
  if (prometheusToken && tokensMatch(req.headers.get('authorization'), prometheusToken))
    return true;
  try {
    const user = await assertAdmin();
    const session = await getServerSession(await getAuthOptions());
    const sessionId = session?.user?.sessionId || session?.sessionId;
    return Boolean(sessionId) && (await isSessionActive(user.id, sessionId!));
  } catch {
    return false;
  }
}

async function getMetrics(req: Request) {
  if (!(await authorizeOperationalRead(req))) {
    return new Response('Unauthorized', { status: 401 });
  }

  // Collect metrics
  const snapshot = await collectMetricsCached();

  const metrics = new OperationalMetricSnapshot();
  metrics.set(
    'opsknight_ingestion_enabled',
    Number(resolveIngestionMode(process.env.OPSKNIGHT_INGESTION_MODE) === 'postgres')
  );
  metrics.set(
    'opsknight_ingestion_metrics_collection_success',
    Number(snapshot.ingestion !== null)
  );
  if (snapshot.ingestion) {
    for (const status of ['PENDING', 'PROCESSING', 'DEAD'])
      metrics.set(
        'opsknight_ingestion_unfinished',
        snapshot.ingestion.find(row => row.status === status)?.count ?? 0,
        { status }
      );
    metrics.set(
      'opsknight_ingestion_oldest_unfinished_age_seconds',
      Math.max(0, ...snapshot.ingestion.map(row => row.oldestAgeSeconds))
    );
  }

  if (snapshot.automationJobs) {
    metrics.set(
      'opsknight_automation_observation_queue_depth',
      snapshot.automationJobs.observations
    );
    metrics.set(
      'opsknight_automation_observation_oldest_age_seconds',
      snapshot.automationJobs.oldestAge
    );
    metrics.set(
      'opsknight_automation_shadow_rollup_lag_seconds',
      snapshot.automationJobs.rollupLag
    );
    metrics.set('opsknight_automation_retention_pending', snapshot.automationJobs.retention);
  }
  // Intelligence is optional and advisory: its probes are best effort and never fail the scrape.
  try {
    const { collectIntelligenceMetrics } = await import('@/lib/intelligence/metrics');
    for (const sample of await collectIntelligenceMetrics())
      metrics.set(sample.name, sample.value, sample.labels ?? {});
  } catch {
    // omitted from this scrape
  }
  metrics.set('opsknight_build_info', 1, {
    version: process.env.npm_package_version ?? 'unknown',
  });
  if (snapshot.incidentCount !== null)
    metrics.set('opsknight_active_incidents', snapshot.incidentCount);
  if (snapshot.activeUsers !== null) metrics.set('opsknight_active_users', snapshot.activeUsers);
  if (snapshot.jobStats) {
    for (const row of snapshot.jobStats) {
      metrics.set('opsknight_job_queue', row.count, { status: row.status.toLowerCase() });
    }
  }
  if (snapshot.jobTypeStats) {
    for (const row of snapshot.jobTypeStats) {
      const type = row.type.toLowerCase();
      if (row.status === 'PENDING') {
        metrics.set('opsknight_jobs_pending', row.count, { type });
        if (row.oldestPendingAgeSeconds !== null) {
          metrics.set('opsknight_jobs_oldest_pending_age_seconds', row.oldestPendingAgeSeconds, {
            type,
          });
        }
      } else if (row.status === 'PROCESSING') {
        metrics.set('opsknight_jobs_processing', row.count, { type });
      }
    }
  }
  const ageSeconds = (date: Date | null) =>
    date ? Math.max(0, (Date.now() - date.getTime()) / 1000) : 0;
  if (snapshot.providerFeedback) {
    metrics.set('opsknight_provider_feedback_pending', snapshot.providerFeedback.pending);
    metrics.set('opsknight_provider_feedback_retried', snapshot.providerFeedback.retried);
    metrics.set('opsknight_provider_feedback_quarantined', snapshot.providerFeedback.quarantined);
  }
  if (snapshot.notificationBacklog) {
    metrics.set('opsknight_notifications_undelivered', snapshot.notificationBacklog.count);
    metrics.set(
      'opsknight_notifications_oldest_undelivered_age_seconds',
      ageSeconds(snapshot.notificationBacklog.oldestAt)
    );
  }
  if (snapshot.escalationBacklog) {
    metrics.set('opsknight_escalations_overdue', snapshot.escalationBacklog.count);
    metrics.set(
      'opsknight_escalation_max_lag_seconds',
      ageSeconds(snapshot.escalationBacklog.oldestDueAt)
    );
  }
  if (snapshot.rollupUpdatedAt) {
    metrics.set('opsknight_rollup_freshness_age_seconds', ageSeconds(snapshot.rollupUpdatedAt));
  }
  if (snapshot.slaLegacyCapture) {
    metrics.set('opsknight_incident_sla_legacy_captures', snapshot.slaLegacyCapture.count);
    if (snapshot.slaLegacyCapture.lastSeenAt) {
      metrics.set(
        'opsknight_incident_sla_legacy_capture_last_seen_age_seconds',
        ageSeconds(snapshot.slaLegacyCapture.lastSeenAt)
      );
    }
  }
  if (snapshot.slaLegacyAckMutation) {
    metrics.set(
      'opsknight_incident_sla_legacy_ack_mutations_total',
      snapshot.slaLegacyAckMutation.count
    );
    if (snapshot.slaLegacyAckMutation.lastSeenAt) {
      metrics.set(
        'opsknight_incident_sla_legacy_ack_mutation_last_seen_age_seconds',
        ageSeconds(snapshot.slaLegacyAckMutation.lastSeenAt)
      );
    }
  }
  for (const row of snapshot.integrationControlPlane ?? []) {
    const name =
      row.kind === 'external'
        ? 'opsknight_external_operations'
        : row.kind === 'chatops'
          ? 'opsknight_chatops_intents'
          : 'opsknight_inbound_deliveries';
    metrics.set(name, row.count, { status: row.status.toLowerCase() });
  }
  for (const row of snapshot.providerCooldowns ?? []) {
    metrics.set('opsknight_provider_cooldown', row.count > 0 ? 1 : 0, { provider: row.provider });
  }
  for (const row of snapshot.runbookExecutions ?? []) {
    metrics.set('opsknight_runbook_executions', row.count, { status: row.status.toLowerCase() });
  }
  for (const row of snapshot.runbookAttempts ?? []) {
    metrics.set('opsknight_runbook_attempts', row.count, { status: row.status.toLowerCase() });
  }
  for (const row of snapshot.runbookAgents ?? []) {
    metrics.set('opsknight_runbook_agents', row.count, { status: row.status.toLowerCase() });
  }
  if (snapshot.runbookAgentWork) {
    metrics.set('opsknight_runbook_agent_spool_depth', snapshot.runbookAgentWork.spoolDepth);
    metrics.set(
      'opsknight_runbook_agent_dead_letter_depth',
      snapshot.runbookAgentWork.deadLetterDepth
    );
    metrics.set(
      'opsknight_runbook_agent_active_attempts',
      snapshot.runbookAgentWork.activeAttempts
    );
  }
  if (snapshot.runbookArtifactStorage) {
    metrics.set('opsknight_runbook_artifacts', snapshot.runbookArtifactStorage.count);
    metrics.set('opsknight_runbook_artifact_storage_bytes', snapshot.runbookArtifactStorage.bytes);
  }
  if (snapshot.runbookOldestPendingAt !== undefined) {
    metrics.set(
      'opsknight_runbook_oldest_pending_attempt_age_seconds',
      ageSeconds(snapshot.runbookOldestPendingAt)
    );
  }
  if (snapshot.runbookCircuitsOpen !== null) {
    metrics.set('opsknight_runbook_service_circuits_open', snapshot.runbookCircuitsOpen);
  }
  for (const status of ['HEALTHY', 'DEGRADED', 'UNKNOWN'])
    metrics.set(
      'opsknight_runbook_worker_health',
      (snapshot.runbookWorkers?.status ?? 'UNKNOWN') === status ? 1 : 0,
      { status: status.toLowerCase() }
    );
  if (snapshot.runbookWorkers) {
    metrics.set('opsknight_runbook_worker_instances', snapshot.runbookWorkers.instances);
    metrics.set(
      'opsknight_runbook_worker_healthy_instances',
      snapshot.runbookWorkers.healthyInstances
    );
  }

  if (snapshot.incidentBreakdown) {
    for (const row of snapshot.incidentBreakdown)
      metrics.set('opsknight_incidents_open', row.count, {
        status: row.status.toLowerCase(),
        urgency: row.urgency.toLowerCase(),
      });
  }
  if (snapshot.incidentResponse) {
    const response = snapshot.incidentResponse;
    metrics.set('opsknight_incidents_opened_last_24h', response.opened);
    for (const [quantile, ack, resolve] of [
      ['0.5', response.ackP50, response.resolveP50],
      ['0.95', response.ackP95, response.resolveP95],
    ] as const) {
      if (ack !== null)
        metrics.set('opsknight_incident_time_to_acknowledge_seconds', ack, { quantile });
      if (resolve !== null)
        metrics.set('opsknight_incident_time_to_resolve_seconds', resolve, { quantile });
    }
  }
  if (snapshot.notificationOutcomes) {
    for (const row of snapshot.notificationOutcomes)
      metrics.set('opsknight_notifications_last_24h', row.count, {
        channel: row.channel.toLowerCase(),
        status: row.status.toLowerCase(),
      });
  }
  if (snapshot.healthSample) {
    const sample = snapshot.healthSample;
    metrics.set('opsknight_health_status', HEALTH_SEVERITY[sample.overall] ?? 1);
    metrics.set('opsknight_health_score_percent', sample.scorePercent);
    metrics.set('opsknight_health_sample_age_seconds', ageSeconds(sample.at));
    for (const check of CHECK_ORDER)
      metrics.set(
        'opsknight_health_check_failing',
        Number(sample.failingCheckIds.includes(check)),
        {
          check,
        }
      );
  }
  const memory = process.memoryUsage();
  metrics.set('opsknight_process_resident_memory_bytes', memory.rss);
  metrics.set('opsknight_process_heap_used_bytes', memory.heapUsed);
  metrics.set('opsknight_process_uptime_seconds', process.uptime());
  if (eventLoopDelay.count > 0) {
    metrics.set(
      'opsknight_process_event_loop_lag_p99_seconds',
      eventLoopDelay.percentile(99) / 1e9
    );
    eventLoopDelay.reset();
  }

  const collectionErrors =
    Number(snapshot.ingestion === null) +
    Number(snapshot.automationJobs === null) +
    Number(snapshot.incidentCount === null) +
    Number(snapshot.activeUsers === null) +
    Number(snapshot.jobStats === null) +
    Number(snapshot.jobTypeStats === null) +
    Number(snapshot.providerFeedback === null) +
    Number(snapshot.notificationBacklog === null) +
    Number(snapshot.escalationBacklog === null) +
    Number(snapshot.rollupUpdatedAt === undefined) +
    Number(snapshot.integrationControlPlane === null) +
    Number(snapshot.providerCooldowns === null) +
    Number(snapshot.slaLegacyCapture === null) +
    Number(snapshot.slaLegacyAckMutation === null) +
    Number(snapshot.runbookExecutions === null) +
    Number(snapshot.runbookAttempts === null) +
    Number(snapshot.runbookAgents === null) +
    Number(snapshot.runbookAgentWork === null) +
    Number(snapshot.runbookArtifactStorage === null) +
    Number(snapshot.runbookOldestPendingAt === undefined) +
    Number(snapshot.runbookCircuitsOpen === null) +
    Number(snapshot.runbookWorkers === null) +
    Number(snapshot.incidentBreakdown === null) +
    Number(snapshot.incidentResponse === null) +
    Number(snapshot.notificationOutcomes === null) +
    Number(snapshot.healthSample === undefined);
  metrics.set('opsknight_metrics_collection_errors', collectionErrors);
  metrics.set('opsknight_metrics_cache_hits_total', metricsCacheHits);
  metrics.set('opsknight_metrics_cache_misses_total', metricsCacheMisses);
  metrics.set('opsknight_metrics_cache_age_seconds', (Date.now() - snapshot.collectedAt) / 1000);

  return new Response(metrics.render(), {
    headers: { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' },
  });
}

export const GET = withRequestContext(getMetrics, 'api.metrics');
