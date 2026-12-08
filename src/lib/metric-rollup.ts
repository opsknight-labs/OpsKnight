// import 'server-only';
import type { Prisma } from '@prisma/client';
import { logger } from './logger';
import { getRetentionPolicy } from './retention-policy';
import {
  DEFAULT_BUSINESS_HOURS_START,
  DEFAULT_BUSINESS_HOURS_END,
  isIncidentAfterHours,
} from './business-hours';
import { incidentEventWhereFor } from './incident-event-classifier';
import { acquireAdvisoryLock, LOCK_KEYS } from './db-locks';
import { isRetryableTransactionError, TRANSACTION_MAX_ATTEMPTS } from './db-utils';
import { resolveFrozenSlaTarget } from './metrics/domain/sla-target';
import { capturedOrEffectiveElapsedMs, effectiveElapsedMs } from './metrics/domain/sla-clock';
import { AUTO_RESOLVE_WINDOW_MINUTES } from './notification-noise/report';

/**
 * Metric Rollup Service
 *
 * Generates and queries pre-aggregated metrics for historical data.
 * This enables fast queries on large datasets without loading all records.
 *
 * Rollup Strategy:
 * - Daily rollups: Generated for each day, per-service and global
 * - Weekly rollups: Generated from daily rollups
 * - Monthly rollups: Generated from daily rollups
 */

const ROLLUP_RETRY_DELAYS_MS = [50, 150, 300, 600];

const ROLLUP_PAGE_SIZE = 1000;
const ROLLUP_INCIDENT_SELECT = {
  id: true,
  status: true,
  urgency: true,
  priority: true,
  createdAt: true,
  acknowledgedAt: true,
  resolvedAt: true,
  resolutionKind: true,
  updatedAt: true,
  slaPausedMs: true,
  slaPauseStartedAt: true,
  slaAckElapsedMs: true,
  slaFirstAcknowledgedAt: true,
  slaResolveElapsedMs: true,
  slaAckTargetMs: true,
  slaResolveTargetMs: true,
  slaTargetSource: true,
  slaTargetCapturedAt: true,
  slaPauses: { select: { startedAt: true, endedAt: true } },
  serviceId: true,
  service: {
    select: {
      targetAckMinutes: true,
      targetResolveMinutes: true,
    },
  },
} satisfies Prisma.IncidentSelect;

async function* readRollupIncidentPages(
  tx: Prisma.TransactionClient,
  where: Prisma.IncidentWhereInput
) {
  let afterId: string | undefined;
  while (true) {
    const page = await tx.incident.findMany({
      where: afterId ? { AND: [where, { id: { gt: afterId } }] } : where,
      orderBy: { id: 'asc' },
      take: ROLLUP_PAGE_SIZE,
      select: ROLLUP_INCIDENT_SELECT,
    });
    if (!page.length) return;
    yield page;
    afterId = page[page.length - 1].id;
    if (page.length < ROLLUP_PAGE_SIZE) return;
  }
}

export interface RollupData {
  date: Date;
  granularity: 'daily' | 'weekly' | 'monthly';
  serviceId: string | null;
  teamId: string | null;

  // Counts
  totalIncidents: number;
  openIncidents: number;
  acknowledgedIncidents: number;
  resolvedIncidents: number;
  highUrgencyIncidents: number;
  mediumUrgencyIncidents: number;
  lowUrgencyIncidents: number;

  // SLA Metrics
  mttaSum: bigint;
  mttaCount: number;
  mttrSum: bigint;
  mttrCount: number;

  // SLA Compliance
  ackSlaMet: number;
  ackSlaBreached: number;
  ackSlaNotRequired: number;
  autoResolvedBeforeAck: number;
  manualResolvedWithoutAck: number;
  sourceRecoveryAfterAckDeadline: number;
  resolveSlaMet: number;
  resolveSlaBreached: number;

  // Events
  escalationCount: number;
  escalationEventCount: number;
  escalatedIncidentCount: number;
  reopenCount: number;
  reopenEventCount: number;
  reopenedIncidentCount: number;
  autoResolveCount: number;
  autoResolveEventCount: number;
  autoResolvedIncidentCount: number;
  alertCount: number;

  // After Hours
  afterHoursCount: number;
}

/**
 * Generates daily rollups for a specific date
 * Should be called by a scheduled job (e.g., daily at 1 AM)
 */
export async function generateDailyRollup(
  date: Date,
  serviceId?: string,
  teamId?: string
): Promise<void> {
  const { default: prisma } = await import('./prisma');

  // Validate date is not in future
  const now = new Date();
  if (date > now) {
    throw new Error(`Cannot generate rollup for future date: ${date.toISOString()}`);
  }

  // Validate date is not too old (beyond retention)
  const { getRetentionPolicy } = await import('./retention-policy');
  const policy = await getRetentionPolicy();
  const oldestAllowed = new Date();
  oldestAllowed.setDate(oldestAllowed.getDate() - policy.metricsRetentionDays);

  if (date < oldestAllowed) {
    logger.warn(
      '[MetricRollup] Date is beyond retention period, will generate but may be cleaned up soon',
      {
        date: date.toISOString(),
        retentionDays: policy.metricsRetentionDays,
      }
    );
  }

  // Set date boundaries (start of day to start of next day in UTC)
  const dayStart = new Date(date);
  dayStart.setUTCHours(0, 0, 0, 0);
  const nextDayStart = new Date(dayStart);
  nextDayStart.setUTCDate(nextDayStart.getUTCDate() + 1);

  // Idempotency check: Skip if rollup already exists (unless force regeneration)
  const existingRollup = await prisma.incidentMetricRollup.findFirst({
    where: {
      date: dayStart,
      serviceId: serviceId || null,
      teamId: teamId || null,
      granularity: 'daily',
    },
  });

  if (existingRollup) {
    logger.debug('[MetricRollup] Rollup already exists, updating...', {
      date: dayStart.toISOString(),
      serviceId,
      teamId,
    });
  }

  // Build where clause using exclusive upper bound to prevent microsecond drops
  const whereClause: Prisma.IncidentWhereInput = {
    createdAt: { gte: dayStart, lt: nextDayStart },
  };
  if (serviceId) whereClause.serviceId = serviceId;
  if (teamId) whereClause.teamId = teamId;

  // Resolve the tenant business-hours TZ once per rollup so all
  // incidents in this day are classified consistently — and so this
  // path agrees with the live SQL path which reads the same setting.
  const policyForTz = await getRetentionPolicy();
  const businessHoursTimeZone = policyForTz.businessHoursTimeZone;

  try {
    // Retry Serializable conflicts/deadlocks (e.g., concurrent live incident updates or callers
    // passing concurrency > 1 while contending on ROLLUP_WRITE) before failing the day.
    const maxAttempts = Math.max(1, TRANSACTION_MAX_ATTEMPTS);
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        // Use transaction for atomic rollup generation. The advisory lock
        // serializes against `cleanupOldRollups` so cleanup can't delete a
        // row mid-write — see src/lib/db-locks.ts for the lock contract.
        await prisma.$transaction(
          async tx => {
            await acquireAdvisoryLock(tx, LOCK_KEYS.ROLLUP_WRITE);
            // Date-window cardinality varies from empty days to large backfills.
            // A generic prepared plan can sort the entire day's history for every
            // keyset page instead of seeking the ID cursor. Replan only this
            // transaction using its actual bounds; SET LOCAL cannot leak through
            // the pool into ingestion or later transactions.
            await tx.$executeRaw`SET LOCAL plan_cache_mode = force_custom_plan`;
            // Stream a fixed Serializable snapshot instead of retaining the whole day.
            // Calculate metrics
            let totalIncidents = 0;
            let openIncidents = 0;
            let acknowledgedIncidents = 0;
            let resolvedIncidents = 0;
            let highUrgencyIncidents = 0;
            let mediumUrgencyIncidents = 0;
            let lowUrgencyIncidents = 0;
            let p1Incidents = 0;
            let p2Incidents = 0;
            let p3Incidents = 0;
            let p4Incidents = 0;
            let p5Incidents = 0;
            let mttaSum = BigInt(0);
            let mttaCount = 0;
            let mttrSum = BigInt(0);
            let mttrCount = 0;
            let ackSlaMet = 0;
            let ackSlaBreached = 0;
            let ackSlaNotRequired = 0;
            let autoResolvedBeforeAck = 0;
            let manualResolvedWithoutAck = 0;
            let sourceRecoveryAfterAckDeadline = 0;
            let resolveSlaMet = 0;
            let resolveSlaBreached = 0;
            let afterHoursCount = 0;
            let escalationEventCount = 0,
              escalatedIncidentCount = 0;
            let reopenEventCount = 0,
              reopenedIncidentCount = 0;
            let autoResolveEventCount = 0,
              autoResolvedIncidentCount = 0;

            // Per-priority sums for the IncidentMetricRollupByPriority side
            // table. Accumulated alongside the aggregate sums so a single
            // pass over `incidents` populates both. Empty (all zeros) means
            // no incidents matched that priority — we still write the row
            // so readers can distinguish "no priority data" from "no
            // priority-N incidents this day".
            type PrioritySums = {
              incidents: number;
              mttaSum: bigint;
              mttaCount: number;
              mttrSum: bigint;
              mttrCount: number;
              ackSlaMet: number;
              ackSlaBreached: number;
              ackSlaNotRequired: number;
              autoResolvedBeforeAck: number;
              manualResolvedWithoutAck: number;
              sourceRecoveryAfterAckDeadline: number;
              resolveSlaMet: number;
              resolveSlaBreached: number;
            };
            const emptyPrioritySums = (): PrioritySums => ({
              incidents: 0,
              mttaSum: BigInt(0),
              mttaCount: 0,
              mttrSum: BigInt(0),
              mttrCount: 0,
              ackSlaMet: 0,
              ackSlaBreached: 0,
              ackSlaNotRequired: 0,
              autoResolvedBeforeAck: 0,
              manualResolvedWithoutAck: 0,
              sourceRecoveryAfterAckDeadline: 0,
              resolveSlaMet: 0,
              resolveSlaBreached: 0,
            });
            const perPriority: Record<'P1' | 'P2' | 'P3' | 'P4' | 'P5', PrioritySums> = {
              P1: emptyPrioritySums(),
              P2: emptyPrioritySums(),
              P3: emptyPrioritySums(),
              P4: emptyPrioritySums(),
              P5: emptyPrioritySums(),
            };
            const priorityKeyOf = (
              raw: string | null | undefined
            ): keyof typeof perPriority | null => {
              if (!raw) return null;
              const s = raw.toUpperCase().trim();
              const m = s.match(/^P?([1-5])$/);
              return m ? (`P${m[1]}` as keyof typeof perPriority) : null;
            };

            const getPrioritySums = (bucket: keyof typeof perPriority | null) => {
              switch (bucket) {
                case 'P1':
                  return perPriority.P1;
                case 'P2':
                  return perPriority.P2;
                case 'P3':
                  return perPriority.P3;
                case 'P4':
                  return perPriority.P4;
                case 'P5':
                  return perPriority.P5;
                default:
                  return null;
              }
            };

            for await (const incidents of readRollupIncidentPages(tx, whereClause)) {
              totalIncidents += incidents.length;
              for (const incident of incidents) {
                // Status counts
                switch (incident.status) {
                  case 'OPEN':
                    openIncidents++;
                    break;
                  case 'ACKNOWLEDGED':
                    acknowledgedIncidents++;
                    break;
                  case 'RESOLVED':
                    resolvedIncidents++;
                    break;
                }

                // Urgency counts
                switch (incident.urgency) {
                  case 'HIGH':
                    highUrgencyIncidents++;
                    break;
                  case 'MEDIUM':
                    mediumUrgencyIncidents++;
                    break;
                  case 'LOW':
                    lowUrgencyIncidents++;
                    break;
                }

                // Priority bucket (normalized to canonical "P1".."P5" or null
                // for unprioritized incidents).
                const priorityBucket = priorityKeyOf(incident.priority);
                if (priorityBucket === 'P1') p1Incidents++;
                else if (priorityBucket === 'P2') p2Incidents++;
                else if (priorityBucket === 'P3') p3Incidents++;
                else if (priorityBucket === 'P4') p4Incidents++;
                else if (priorityBucket === 'P5') p5Incidents++;
                const priorityRecord = getPrioritySums(priorityBucket);
                if (priorityRecord) {
                  priorityRecord.incidents++;
                }

                const resolvedTime =
                  incident.resolvedAt ??
                  (incident.status === 'RESOLVED' ? incident.updatedAt : null);
                const target = resolveFrozenSlaTarget({
                  ackTargetMs: incident.slaAckTargetMs,
                  resolveTargetMs: incident.slaResolveTargetMs,
                  source: incident.slaTargetSource,
                  capturedAt: incident.slaTargetCapturedAt,
                });
                const elapsedAt = (evaluationAt: Date) =>
                  effectiveElapsedMs({
                    startedAt: incident.createdAt,
                    evaluationAt,
                    pauses: incident.slaPauses,
                  });
                const ackElapsedAt = (evaluationAt: Date) =>
                  capturedOrEffectiveElapsedMs({
                    capturedElapsedMs: incident.slaAckElapsedMs,
                    startedAt: incident.createdAt,
                    evaluationAt,
                    pauses: incident.slaPauses,
                  });
                const resolveElapsedAt = (evaluationAt: Date) =>
                  capturedOrEffectiveElapsedMs({
                    capturedElapsedMs: incident.slaResolveElapsedMs,
                    startedAt: incident.createdAt,
                    evaluationAt,
                    pauses: incident.slaPauses,
                  });

                // MTTA calculation
                if (incident.acknowledgedAt || incident.slaAckElapsedMs !== null) {
                  const mtta = ackElapsedAt(incident.acknowledgedAt ?? incident.createdAt);
                  if (mtta >= 0) {
                    mttaSum += BigInt(mtta);
                    mttaCount++;

                    const ackMet = target ? mtta <= target.ackTargetMs : null;
                    if (ackMet === true) ackSlaMet++;
                    else if (ackMet === false) ackSlaBreached++;

                    if (priorityRecord) {
                      priorityRecord.mttaSum += BigInt(mtta);
                      priorityRecord.mttaCount++;
                      if (ackMet === true) priorityRecord.ackSlaMet++;
                      else if (ackMet === false) priorityRecord.ackSlaBreached++;
                    }
                  }
                } else if (target && incident.status === 'RESOLVED' && resolvedTime) {
                  const recoveryElapsed = resolveElapsedAt(resolvedTime);
                  const timelySourceRecovery =
                    incident.resolutionKind === 'SOURCE_RECOVERY' &&
                    recoveryElapsed <= target.ackTargetMs;
                  if (timelySourceRecovery) {
                    ackSlaNotRequired++;
                    autoResolvedBeforeAck++;
                    if (priorityRecord) {
                      priorityRecord.ackSlaNotRequired++;
                      priorityRecord.autoResolvedBeforeAck++;
                    }
                  } else {
                    ackSlaBreached++;
                    if (incident.resolutionKind === 'SOURCE_RECOVERY') {
                      sourceRecoveryAfterAckDeadline++;
                      if (priorityRecord) priorityRecord.sourceRecoveryAfterAckDeadline++;
                    } else {
                      manualResolvedWithoutAck++;
                      if (priorityRecord) priorityRecord.manualResolvedWithoutAck++;
                    }
                    if (priorityRecord) priorityRecord.ackSlaBreached++;
                  }
                } else if (target && incident.status !== 'RESOLVED') {
                  const snapshotTime = Math.min(Date.now(), nextDayStart.getTime());
                  const elapsed = elapsedAt(new Date(snapshotTime));
                  if (elapsed > target.ackTargetMs) {
                    ackSlaBreached++;
                    if (priorityRecord) priorityRecord.ackSlaBreached++;
                  }
                }

                // MTTR calculation
                if (incident.status === 'RESOLVED' && resolvedTime) {
                  const mttr = resolveElapsedAt(resolvedTime);
                  if (mttr >= 0) {
                    mttrSum += BigInt(mttr);
                    mttrCount++;

                    const resolveMet = target ? mttr <= target.resolveTargetMs : null;
                    if (resolveMet === true) resolveSlaMet++;
                    else if (resolveMet === false) resolveSlaBreached++;

                    if (priorityRecord) {
                      priorityRecord.mttrSum += BigInt(mttr);
                      priorityRecord.mttrCount++;
                      if (resolveMet === true) priorityRecord.resolveSlaMet++;
                      else if (resolveMet === false) priorityRecord.resolveSlaBreached++;
                    }
                  }
                } else if (target && incident.status !== 'RESOLVED') {
                  const snapshotTime = Math.min(Date.now(), nextDayStart.getTime());
                  const elapsed = elapsedAt(new Date(snapshotTime));
                  if (elapsed > target.resolveTargetMs) {
                    resolveSlaBreached++;
                    if (priorityRecord) priorityRecord.resolveSlaBreached++;
                  }
                }

                // After-hours classification.
                //
                // Uses the tenant-configured `businessHoursTimeZone` (defaults
                // to UTC) so this matches the live aggregate path
                // (`calculateDbAggregateMetrics`) and the in-memory classifier
                // in `sla-server.ts`. All three paths must agree on the same
                // incident's classification or rollup/live numbers diverge.
                if (
                  isIncidentAfterHours(
                    incident.createdAt,
                    businessHoursTimeZone,
                    DEFAULT_BUSINESS_HOURS_START,
                    DEFAULT_BUSINESS_HOURS_END
                  )
                ) {
                  afterHoursCount++;
                }
              }

              // The typed/legacy classifier and lifetime event semantics stay the
              // same. Group in PostgreSQL so event storms do not create unbounded
              // JS arrays; each incident belongs to exactly one keyset page.
              const incidentIds = incidents.map(incident => incident.id);
              const [escalations, reopens, autoResolves] = await Promise.all(
                (['ESCALATED', 'REOPENED', 'AUTO_RESOLVED'] as const).map(kind =>
                  tx.incidentEvent.groupBy({
                    by: ['incidentId'],
                    where: { incidentId: { in: incidentIds }, ...incidentEventWhereFor(kind) },
                    _count: { _all: true },
                  })
                )
              );
              escalationEventCount += escalations.reduce((sum, row) => sum + row._count._all, 0);
              escalatedIncidentCount += escalations.length;
              reopenEventCount += reopens.reduce((sum, row) => sum + row._count._all, 0);
              reopenedIncidentCount += reopens.length;
              autoResolveEventCount += autoResolves.reduce((sum, row) => sum + row._count._all, 0);
              autoResolvedIncidentCount += autoResolves.length;
            }
            // Preserve the established alert scope independently of paging.
            const alertCount = totalIncidents
              ? await tx.alert.count({
                  where: {
                    createdAt: { gte: dayStart, lt: nextDayStart },
                    ...(serviceId ? { serviceId } : {}),
                  },
                })
              : 0;
            // Compatibility aliases retain their historic event-throughput meaning.
            const escalationCount = escalationEventCount;
            const reopenCount = reopenEventCount;
            const autoResolveCount = autoResolveEventCount;

            // Upsert the rollup - use a unique approach since composite key has nullable fields
            const existingRollup = await tx.incidentMetricRollup.findFirst({
              where: {
                date: dayStart,
                granularity: 'daily',
                serviceId: serviceId ?? null,
                teamId: teamId ?? null,
              },
            });

            let rollupId: string;
            if (existingRollup) {
              rollupId = existingRollup.id;
              await tx.incidentMetricRollup.update({
                where: { id: existingRollup.id },
                data: {
                  totalIncidents,
                  openIncidents,
                  acknowledgedIncidents,
                  resolvedIncidents,
                  highUrgencyIncidents,
                  mediumUrgencyIncidents,
                  lowUrgencyIncidents,
                  p1Incidents,
                  p2Incidents,
                  p3Incidents,
                  p4Incidents,
                  p5Incidents,
                  mttaSum,
                  mttaCount,
                  mttrSum,
                  mttrCount,
                  ackSlaMet,
                  ackSlaBreached,
                  ackSlaNotRequired,
                  autoResolvedBeforeAck,
                  manualResolvedWithoutAck,
                  sourceRecoveryAfterAckDeadline,
                  resolveSlaMet,
                  resolveSlaBreached,
                  escalationCount,
                  escalationEventCount,
                  escalatedIncidentCount,
                  reopenCount,
                  reopenEventCount,
                  reopenedIncidentCount,
                  autoResolveCount,
                  autoResolveEventCount,
                  autoResolvedIncidentCount,
                  alertCount,
                  afterHoursCount,
                },
              });
            } else {
              const created = await tx.incidentMetricRollup.create({
                data: {
                  date: dayStart,
                  granularity: 'daily',
                  serviceId: serviceId ?? null,
                  teamId: teamId ?? null,
                  totalIncidents,
                  openIncidents,
                  acknowledgedIncidents,
                  resolvedIncidents,
                  highUrgencyIncidents,
                  mediumUrgencyIncidents,
                  lowUrgencyIncidents,
                  p1Incidents,
                  p2Incidents,
                  p3Incidents,
                  p4Incidents,
                  p5Incidents,
                  mttaSum,
                  mttaCount,
                  mttrSum,
                  mttrCount,
                  ackSlaMet,
                  ackSlaBreached,
                  ackSlaNotRequired,
                  autoResolvedBeforeAck,
                  manualResolvedWithoutAck,
                  sourceRecoveryAfterAckDeadline,
                  resolveSlaMet,
                  resolveSlaBreached,
                  escalationCount,
                  escalationEventCount,
                  escalatedIncidentCount,
                  reopenCount,
                  reopenEventCount,
                  reopenedIncidentCount,
                  autoResolveCount,
                  autoResolveEventCount,
                  autoResolvedIncidentCount,
                  alertCount,
                  afterHoursCount,
                },
              });
              rollupId = created.id;
            }

            // Upsert the per-priority side rows. One row per P1..P5 bucket.
            // Always writing all 5 rows (even all-zero) lets readers
            // distinguish "no priority data for this rollup yet" (no rows)
            // from "no incidents in this priority on this day" (row with
            // zeros). Tolerates the side table not existing (e.g., pre-
            // migration) by wrapping in try/catch — readers fall back to
            // aggregate-only when per-priority rows aren't found.
            try {
              for (const priority of ['P1', 'P2', 'P3', 'P4', 'P5'] as const) {
                const sums = getPrioritySums(priority)!;
                await tx.incidentMetricRollupByPriority.upsert({
                  where: { rollupId_priority: { rollupId, priority } },
                  create: {
                    rollupId,
                    priority,
                    incidents: sums.incidents,
                    mttaSum: sums.mttaSum,
                    mttaCount: sums.mttaCount,
                    mttrSum: sums.mttrSum,
                    mttrCount: sums.mttrCount,
                    ackSlaMet: sums.ackSlaMet,
                    ackSlaBreached: sums.ackSlaBreached,
                    ackSlaNotRequired: sums.ackSlaNotRequired,
                    autoResolvedBeforeAck: sums.autoResolvedBeforeAck,
                    manualResolvedWithoutAck: sums.manualResolvedWithoutAck,
                    sourceRecoveryAfterAckDeadline: sums.sourceRecoveryAfterAckDeadline,
                    resolveSlaMet: sums.resolveSlaMet,
                    resolveSlaBreached: sums.resolveSlaBreached,
                  },
                  update: {
                    incidents: sums.incidents,
                    mttaSum: sums.mttaSum,
                    mttaCount: sums.mttaCount,
                    mttrSum: sums.mttrSum,
                    mttrCount: sums.mttrCount,
                    ackSlaMet: sums.ackSlaMet,
                    ackSlaBreached: sums.ackSlaBreached,
                    ackSlaNotRequired: sums.ackSlaNotRequired,
                    autoResolvedBeforeAck: sums.autoResolvedBeforeAck,
                    manualResolvedWithoutAck: sums.manualResolvedWithoutAck,
                    sourceRecoveryAfterAckDeadline: sums.sourceRecoveryAfterAckDeadline,
                    resolveSlaMet: sums.resolveSlaMet,
                    resolveSlaBreached: sums.resolveSlaBreached,
                  },
                });
              }
            } catch (perPriorityErr) {
              // Pre-migration deploy (side table doesn't exist yet) — log
              // and continue. The main rollup is already written; readers
              // fall back to aggregate-only lifecycle in that case.
              logger.warn(
                '[MetricRollup] Per-priority rollup write failed (likely pre-migration); skipping',
                {
                  error:
                    perPriorityErr instanceof Error
                      ? perPriorityErr.message
                      : String(perPriorityErr),
                  date: dayStart.toISOString(),
                  rollupId,
                }
              );
            }

            logger.info('[MetricRollup] Daily rollup generated', {
              date: dayStart.toISOString(),
              serviceId,
              teamId,
              totalIncidents,
            });
          },
          {
            maxWait: 10000,
            timeout: 30000, // 30 second timeout for large datasets
            isolationLevel: 'Serializable' as const, // Prevent concurrent conflicts
          }
        );
        return;
      } catch (txError) {
        if (attempt < maxAttempts - 1 && isRetryableTransactionError(txError)) {
          const baseDelay =
            ROLLUP_RETRY_DELAYS_MS[Math.min(attempt, ROLLUP_RETRY_DELAYS_MS.length - 1)];
          await new Promise(resolve => setTimeout(resolve, baseDelay + Math.random() * baseDelay));
          continue;
        }
        throw txError;
      }
    }
  } catch (error) {
    logger.error('[MetricRollup] Failed to generate daily rollup', {
      error,
      date,
      serviceId,
      teamId,
    });
    throw error;
  }
}

/**
 * Generates rollups for all services for a given date.
 *
 * Concurrency defaults to 1 because `generateDailyRollup` acquires the global
 * `LOCK_KEYS.ROLLUP_WRITE` advisory lock inside a `Serializable` transaction;
 * running multiple workers simultaneously would open overlapping snapshots before
 * acquiring the lock and cause PostgreSQL serialization conflicts. The global row
 * is the completeness marker and is removed after a partial run so gap detection
 * retries the day instead of reporting it complete.
 *
 * Failure handling: each per-service rollup is wrapped so one
 * service failing doesn't abort the others. Aggregate success/failure
 * counts are logged at the end.
 */
export async function generateAllDailyRollups(
  date: Date,
  options: { concurrency?: number } = {}
): Promise<{ services: number; successes: number; failures: number; durationMs: number }> {
  const { default: prisma } = await import('./prisma');
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 1, 16));
  const started = Date.now();

  // Global rollup first (no service/team filter).
  await generateDailyRollup(date);

  const services = await prisma.service.findMany({
    select: { id: true },
  });

  let successes = 0;
  let failures = 0;

  // Simple async pool: keep at most `concurrency` rollups in flight.
  const queue = [...services];
  const workers: Promise<void>[] = [];
  const runWorker = async () => {
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      try {
        await generateDailyRollup(date, next.id);
        successes++;
      } catch (err) {
        failures++;
        logger.warn('[MetricRollup] Per-service rollup failed; continuing', {
          date: date.toISOString(),
          serviceId: next.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  };
  for (let i = 0; i < concurrency; i++) {
    workers.push(runWorker());
  }
  await Promise.all(workers);

  if (failures > 0) {
    await prisma.incidentMetricRollup.deleteMany({
      where: {
        date: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())),
        granularity: 'daily',
        serviceId: null,
        teamId: null,
      },
    });
  }

  const durationMs = Date.now() - started;
  logger.info('[MetricRollup] All daily rollups generated', {
    date: date.toISOString(),
    serviceCount: services.length,
    successes,
    failures,
    durationMs,
    concurrency,
  });

  return { services: services.length, successes, failures, durationMs };
}

/**
 * Compute rollup coverage statistics for the configured retention
 * window. Used by `/api/admin/rollups/health` to answer "do we have
 * usable rollup data for the analytics page's >90-day queries?"
 */
export async function getRollupCoverage(): Promise<{
  oldestRollupDate: string | null;
  newestRollupDate: string | null;
  daysCovered: number;
  daysExpected: number;
  coveragePercent: number;
  globalRollupCount: number;
  totalRollupCount: number;
  retentionDays: number;
}> {
  const { default: prisma } = await import('./prisma');
  const { getRetentionPolicy } = await import('./retention-policy');
  const policy = await getRetentionPolicy();

  const now = new Date();
  const yesterday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 0, 0, 0, 0)
  );
  const oldestNeeded = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - policy.metricsRetentionDays,
      0,
      0,
      0,
      0
    )
  );

  const [oldestRow, newestRow, globalCount, totalCount, globalDays, services, serviceRollups] =
    await Promise.all([
      prisma.incidentMetricRollup.findFirst({
        where: { granularity: 'daily' },
        orderBy: { date: 'asc' },
        select: { date: true },
      }),
      prisma.incidentMetricRollup.findFirst({
        where: { granularity: 'daily' },
        orderBy: { date: 'desc' },
        select: { date: true },
      }),
      prisma.incidentMetricRollup.count({
        where: { granularity: 'daily', serviceId: null, teamId: null },
      }),
      prisma.incidentMetricRollup.count({ where: { granularity: 'daily' } }),
      prisma.incidentMetricRollup.findMany({
        where: {
          granularity: 'daily',
          serviceId: null,
          teamId: null,
          date: { gte: oldestNeeded, lte: yesterday },
        },
        select: { date: true },
      }),
      prisma.service.findMany({ select: { id: true, createdAt: true } }),
      prisma.incidentMetricRollup.findMany({
        where: {
          granularity: 'daily',
          serviceId: { not: null },
          teamId: null,
          date: { gte: oldestNeeded, lte: yesterday },
        },
        select: { date: true, serviceId: true },
      }),
    ]);

  const daysExpected = policy.metricsRetentionDays;
  const serviceRollupKeys = new Set(
    serviceRollups.flatMap(row =>
      row.serviceId ? [`${row.date.toISOString().split('T')[0]}:${row.serviceId}`] : []
    )
  );
  const daysCovered = globalDays.filter(row => {
    const dayKey = row.date.toISOString().split('T')[0];
    const dayEnd = new Date(row.date.getTime() + 86_400_000);
    return services
      .filter(service => service.createdAt < dayEnd)
      .every(service => serviceRollupKeys.has(`${dayKey}:${service.id}`));
  }).length;
  const coveragePercent = daysExpected > 0 ? (daysCovered / daysExpected) * 100 : 0;

  return {
    oldestRollupDate: oldestRow?.date.toISOString().split('T')[0] ?? null,
    newestRollupDate: newestRow?.date.toISOString().split('T')[0] ?? null,
    daysCovered,
    daysExpected,
    coveragePercent: Math.round(coveragePercent * 100) / 100,
    globalRollupCount: globalCount,
    totalRollupCount: totalCount,
    retentionDays: policy.metricsRetentionDays,
  };
}

/**
 * Invalidate (delete) rollups in a date range, optionally scoped to a
 * single service. Used by the admin endpoint when a rollup-gen bug
 * is fixed and historical rollups need to be regenerated.
 *
 * Wrapped in the same advisory lock as cleanup/generation so we can't
 * delete a row mid-write.
 */
export async function invalidateRollups(
  startDate: Date,
  endDate: Date,
  serviceId?: string
): Promise<number> {
  const { default: prisma } = await import('./prisma');
  const { acquireAdvisoryLock, LOCK_KEYS } = await import('./db-locks');
  const start = new Date(startDate);
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(endDate);
  end.setUTCHours(23, 59, 59, 999);

  const deleted = await prisma.$transaction(async tx => {
    await acquireAdvisoryLock(tx, LOCK_KEYS.ROLLUP_WRITE);
    const result = await tx.incidentMetricRollup.deleteMany({
      where: {
        date: { gte: start, lte: end },
        ...(serviceId ? { serviceId } : {}),
      },
    });
    return result.count;
  });

  logger.info('[MetricRollup] Invalidated rollups', {
    start: start.toISOString(),
    end: end.toISOString(),
    serviceId,
    count: deleted,
  });

  return deleted;
}

/**
 * Backfill rollups for a date range
 * Useful for initial setup or recovery
 *
 * Returns the per-service rollups that failed (the all-services path isolates them, so one bad
 * service does not stop the rest); a single-service backfill throws instead.
 */
export async function backfillRollups(
  startDate: Date,
  endDate: Date,
  serviceId?: string
): Promise<{ days: number; failures: number; failedDays: string[] }> {
  const current = new Date(startDate);
  current.setUTCHours(0, 0, 0, 0);

  const end = new Date(endDate);
  end.setUTCHours(23, 59, 59, 999);

  let count = 0;
  let failures = 0;
  const failedDays: string[] = [];
  while (current <= end) {
    if (serviceId) {
      await generateDailyRollup(current, serviceId);
    } else {
      const result = await generateAllDailyRollups(current);
      if (result.failures > 0) {
        failures += result.failures;
        failedDays.push(current.toISOString().split('T')[0]);
      }
    }
    current.setUTCDate(current.getUTCDate() + 1);
    count++;
  }

  logger.info('[MetricRollup] Backfill completed', {
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
    daysProcessed: count,
    failures,
  });
  return { days: count, failures, failedDays };
}

/**
 * Queries rollup data for a date range
 * Returns aggregated metrics from pre-computed rollups
 */
export async function queryRollupMetrics(
  startDate: Date,
  endDate: Date,
  options: {
    serviceId?: string;
    teamId?: string;
    granularity?: 'daily' | 'weekly' | 'monthly';
  } = {}
): Promise<{
  totalIncidents: number;
  resolvedIncidents: number;
  avgMtta: number | null;
  avgMttr: number | null;
  ackCompliance: number | null;
  resolveCompliance: number | null;
  afterHoursRate: number;
  rollupCount: number;
}> {
  const { default: prisma } = await import('./prisma');

  const granularity = options.granularity || 'daily';

  const normalizedStart = new Date(startDate);
  normalizedStart.setUTCHours(0, 0, 0, 0);
  const normalizedEnd = new Date(endDate);
  normalizedEnd.setUTCHours(23, 59, 59, 999);

  const rollups = await prisma.incidentMetricRollup.findMany({
    where: {
      date: { gte: normalizedStart, lte: normalizedEnd },
      granularity,
      serviceId: options.serviceId || null,
      teamId: options.teamId || null,
    },
    select: {
      totalIncidents: true,
      resolvedIncidents: true,
      mttaSum: true,
      mttaCount: true,
      mttrSum: true,
      mttrCount: true,
      ackSlaMet: true,
      ackSlaBreached: true,
      resolveSlaMet: true,
      resolveSlaBreached: true,
      afterHoursCount: true,
    },
  });

  if (rollups.length === 0) {
    return {
      totalIncidents: 0,
      resolvedIncidents: 0,
      avgMtta: null,
      avgMttr: null,
      ackCompliance: null,
      resolveCompliance: null,
      afterHoursRate: 0,
      rollupCount: 0,
    };
  }

  // Aggregate rollups
  let totalIncidents = 0;
  let resolvedIncidents = 0;
  let mttaSum = BigInt(0);
  let mttaCount = 0;
  let mttrSum = BigInt(0);
  let mttrCount = 0;
  let ackSlaMet = 0;
  let ackSlaBreached = 0;
  let resolveSlaMet = 0;
  let resolveSlaBreached = 0;
  let afterHoursCount = 0;

  for (const rollup of rollups) {
    totalIncidents += rollup.totalIncidents;
    resolvedIncidents += rollup.resolvedIncidents;
    mttaSum += rollup.mttaSum;
    mttaCount += rollup.mttaCount;
    mttrSum += rollup.mttrSum;
    mttrCount += rollup.mttrCount;
    ackSlaMet += rollup.ackSlaMet;
    ackSlaBreached += rollup.ackSlaBreached;
    resolveSlaMet += rollup.resolveSlaMet;
    resolveSlaBreached += rollup.resolveSlaBreached;
    afterHoursCount += rollup.afterHoursCount;
  }

  const avgMtta = mttaCount > 0 ? Number(mttaSum) / mttaCount / 60000 : null; // Convert to minutes
  const avgMttr = mttrCount > 0 ? Number(mttrSum) / mttrCount / 60000 : null;

  const totalAckEvaluated = ackSlaMet + ackSlaBreached;
  const ackCompliance = totalAckEvaluated > 0 ? (ackSlaMet / totalAckEvaluated) * 100 : null;

  const totalResolveEvaluated = resolveSlaMet + resolveSlaBreached;
  const resolveCompliance =
    totalResolveEvaluated > 0 ? (resolveSlaMet / totalResolveEvaluated) * 100 : null;

  const afterHoursRate = totalIncidents > 0 ? (afterHoursCount / totalIncidents) * 100 : 0;

  return {
    totalIncidents,
    resolvedIncidents,
    avgMtta,
    avgMttr,
    ackCompliance,
    resolveCompliance,
    afterHoursRate,
    rollupCount: rollups.length,
  };
}

/**
 * Cleanup old rollups beyond retention period.
 *
 * Wraps the delete in a transaction that holds
 * `LOCK_KEYS.ROLLUP_WRITE`. This serializes against `generateDailyRollup`
 * which acquires the same lock — so cleanup can't delete a rollup row
 * that a concurrent rollup-generation transaction is in the middle of
 * upserting.
 */
export async function cleanupOldRollups(cutoffDateOverride?: Date): Promise<number> {
  const { default: prisma } = await import('./prisma');
  const policy = await getRetentionPolicy();

  let cutoffDate: Date;
  if (cutoffDateOverride instanceof Date && !isNaN(cutoffDateOverride.getTime())) {
    cutoffDate = cutoffDateOverride;
  } else {
    cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - policy.metricsRetentionDays);
  }

  const deletedCount = await prisma.$transaction(
    async tx => {
      await acquireAdvisoryLock(tx, LOCK_KEYS.ROLLUP_WRITE);
      if (tx.incidentMetricRollupByPriority?.deleteMany) {
        await tx.incidentMetricRollupByPriority.deleteMany({
          where: { rollup: { date: { lt: cutoffDate } } },
        });
      }
      const result = await tx.incidentMetricRollup.deleteMany({
        where: { date: { lt: cutoffDate } },
      });
      return result.count;
    },
    {
      maxWait: 10000,
      timeout: 30000,
    }
  );

  logger.info('[MetricRollup] Cleanup completed', {
    deletedCount,
    cutoffDate: cutoffDate.toISOString(),
  });

  return deletedCount;
}

// ---------------------------------------------------------------------------------------------------
// Operations rollups (Workstream J). Daily aggregates the operations insights read, so no insight ever
// scans raw Notification, RunbookExecution or automation decision history. Stored in the generic
// MetricRollup table: `name` is the rollup, `bucket` the UTC day, `subjectKey` what the row is about,
// `tags` the remaining dimensions. `serviceId` is left null on purpose: incident enrichment reads
// MetricRollup by service as monitoring context and must not pick these rows up.
// ---------------------------------------------------------------------------------------------------

type PrismaNamespace = typeof import('@prisma/client').Prisma;

export const OPS_ROLLUPS = {
  /** subjectKey = user id. tags { hour: 0-23 in the user's time zone, weekend }. count = pages, sum = incidents. */
  pagesPerUserHour: 'ops.pages.user_hour',
  /**
   * subjectKey = escalation policy id. tags { step (0-based), outcome, reason, hour, ackWithinMin }.
   * count = attempts, sum = seconds to acknowledge (ACKED rows only).
   * outcome: ACKED | TIMED_OUT (a later step was paged first) | UNANSWERED | SKIPPED | FAILED | SCHEDULED.
   * reason = skip reason; hour = local hour of the page in the first paged person's time zone (UTC if none);
   * ackWithinMin = smallest of 1,2,3,5,10,15,20,30,45,60,120 minutes the acknowledgement came within (null above).
   */
  escalationStepOutcome: 'ops.escalation.step_outcome',
  /** subjectKey = runbook id. tags { status }. count = finished executions, sum = total run time in ms. */
  runbookOutcome: 'ops.runbook.outcome',
  /**
   * subjectKey = runbook id. tags { status (SUCCEEDED | FAILED | TIMED_OUT), onIncident, fixMinutes,
   * durationBucket }. count = finished runs. fixMinutes is set when the run succeeded and its incident resolved
   * after the run started and at most a day after it finished: whole minutes from finish to resolution (0 when
   * it resolved during the run). A reader counts runs with fixMinutes <= its fix window, so the window can
   * change without a recompute. durationBucket = floor(4 * log2(seconds)), a histogram with about 19%
   * resolution for the median (RUNBOOK_DURATION_BUCKETS_PER_DOUBLING). Computed a day late
   * (OPS_ROLLUP_LAG_DAYS), once every resolution inside a day is in.
   */
  runbookRun: 'ops.runbook.run',
  /**
   * subjectKey = runbook id. tags { stepKey, name, status (SUCCEEDED | FAILED), retried (more than one
   * attempt), errorCode (of the failure, or of the failed attempt before a retry) }. count = step runs.
   */
  runbookStepOutcome: 'ops.runbook.step_outcome',
  /**
   * subjectKey = automation version id. tags { serviceId, ruleId (null = no route rule matched), ruleName, mode }.
   * count = decisions, sum = decisions that fell back.
   */
  automationRuleMatch: 'ops.automation.rule_match',
  /**
   * Personal noise (slice J6). A page is one incident that notified a person on the day (however many
   * channels), at the local hour of its first notification that day. subjectKey = user id.
   * tags { serviceId, hour, autoResolved }. count = pages, sum = pages the person acted on.
   */
  pagesPerUserService: 'ops.pages.user_service',
  /** The same pages summed per service. subjectKey = service id. tags { autoResolved }. count = pages, sum = acted. */
  pagesPerService: 'ops.pages.service',
} as const;
export type OpsRollupName = (typeof OPS_ROLLUPS)[keyof typeof OPS_ROLLUPS];

type OpsRollupSourceRow = {
  subjectKey: string;
  count: number;
  sum: number;
  tags: Prisma.JsonObject;
};
type OpsRollupSource = (sql: PrismaNamespace['sql'], dayStart: Date, dayEnd: Date) => Prisma.Sql;

/**
 * One row per person and incident paged on the day, through idx_notification_created_cursor, then the
 * incident by primary key. Acted on: acknowledged through the page itself (Notification.ackedAt), or as
 * the incident's assignee after the page.
 */
// `length(incidentId) > 0` rather than `IS NOT NULL`: same rows, but it keeps the planner off
// Notification_incidentId_idx (which reads every incident page ever sent) and on the day-range index.
const noisePagesSql = (sql: PrismaNamespace['sql'], dayStart: Date, dayEnd: Date) => sql`
  WITH p AS (
    SELECT n."userId", n."incidentId", min(n."createdAt") AS "firstAt",
      bool_or(n."ackedAt" IS NOT NULL) AS "direct"
    FROM "Notification" n
    WHERE n."createdAt" >= ${dayStart} AND n."createdAt" < ${dayEnd}
      AND n."category" = 'INCIDENT' AND length(n."incidentId") > 0
      AND n."eventType" IN ('incident-triggered', 'triggered') AND n."status" <> 'SKIPPED'
    GROUP BY n."userId", n."incidentId"
  ), page AS (
    SELECT p."userId", i."serviceId", p."firstAt",
      (p."direct" OR coalesce(i."assigneeId" = p."userId" AND i."acknowledgedAt" >= p."firstAt", false)) AS "acted",
      coalesce(i."resolutionKind"::text IN ('SOURCE_RECOVERY', 'AUTOMATION', 'AUTO_TIMEOUT')
        AND i."resolvedAt" <= i."createdAt" + make_interval(mins => ${AUTO_RESOLVE_WINDOW_MINUTES}::int), false)
        AS "autoResolved"
    FROM p JOIN "Incident" i ON i."id" = p."incidentId"
  )`;

/**
 * The one statement that computes a rollup for one UTC day. Each is driven by an index on the day range
 * (asserted by the query-plan tests) and returns one row per group, never one per source row.
 */
export const OPS_ROLLUP_SOURCES: Partial<Record<OpsRollupName, OpsRollupSource>> = {
  // idx_notification_created_cursor ("createdAt", "id"). An unknown time zone is read as UTC.
  [OPS_ROLLUPS.pagesPerUserHour]: (sql, dayStart, dayEnd) => sql`
    SELECT page."userId" AS "subjectKey", count(*)::int AS "count",
      count(DISTINCT page."incidentId")::float AS "sum",
      jsonb_build_object('hour', page."hour", 'weekend', page."weekend") AS "tags"
    FROM (
      SELECT n."userId", n."incidentId",
        extract(hour FROM (n."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE coalesce(zone."name", 'UTC'))::int AS "hour",
        extract(isodow FROM (n."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE coalesce(zone."name", 'UTC')) >= 6 AS "weekend"
      FROM "Notification" n
      JOIN "User" u ON u."id" = n."userId"
      LEFT JOIN pg_timezone_names zone ON zone."name" = u."timeZone"
      WHERE n."createdAt" >= ${dayStart} AND n."createdAt" < ${dayEnd}
        AND n."category" = 'INCIDENT' AND length(n."incidentId") > 0
    ) page
    GROUP BY page."userId", page."hour", page."weekend"`,
  // idx_escalation_step_attempt_created ("createdAt"); the next step and the incident by primary key.
  // Acknowledgement is attributed to the last step paged before it, within the same escalation generation.
  [OPS_ROLLUPS.escalationStepOutcome]: (sql, dayStart, dayEnd) => sql`
    SELECT step."policyId" AS "subjectKey", count(*)::int AS "count",
      coalesce(sum(step."ackSeconds") FILTER (WHERE step."outcome" = 'ACKED'), 0)::float AS "sum",
      jsonb_build_object('step', step."stepIndex", 'outcome', step."outcome", 'reason', step."skipReason",
        'hour', step."hour", 'ackWithinMin', step."ackWithinMin") AS "tags"
    FROM (
      SELECT judged.*,
        (SELECT min(b) FROM unnest(ARRAY[1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 120]) b
          WHERE judged."outcome" = 'ACKED' AND judged."ackSeconds" <= b * 60) AS "ackWithinMin"
      FROM (
        SELECT a."policyId", a."stepIndex", a."skipReason",
          CASE
            WHEN a."outcome" <> 'NOTIFIED' THEN a."outcome"
            WHEN i."escalationGeneration" = a."generation" AND i."acknowledgedAt" >= a."notifiedAt"
              AND (nxt."at" IS NULL OR i."acknowledgedAt" < nxt."at") THEN 'ACKED'
            WHEN nxt."at" IS NOT NULL THEN 'TIMED_OUT'
            ELSE 'UNANSWERED'
          END AS "outcome",
          extract(epoch FROM (i."acknowledgedAt" - a."notifiedAt")) AS "ackSeconds",
          extract(hour FROM (coalesce(a."notifiedAt", a."createdAt") AT TIME ZONE 'UTC')
            AT TIME ZONE coalesce(zone."name", 'UTC'))::int AS "hour"
        FROM "EscalationStepAttempt" a
        JOIN "Incident" i ON i."id" = a."incidentId"
        LEFT JOIN LATERAL (
          SELECT min(n."notifiedAt") AS "at" FROM "EscalationStepAttempt" n
          WHERE n."incidentId" = a."incidentId" AND n."generation" = a."generation"
            AND n."stepIndex" > a."stepIndex" AND n."notifiedAt" IS NOT NULL
        ) nxt ON true
        LEFT JOIN "User" u ON u."id" = a."resolvedUserIds"[1]
        LEFT JOIN pg_timezone_names zone ON zone."name" = u."timeZone"
        WHERE a."createdAt" >= ${dayStart} AND a."createdAt" < ${dayEnd} AND a."policyId" IS NOT NULL
      ) judged
    ) step
    GROUP BY step."policyId", step."stepIndex", step."outcome", step."skipReason", step."hour",
      step."ackWithinMin"`,
  // idx_runbook_execution_completed ("completedAt").
  [OPS_ROLLUPS.runbookOutcome]: (sql, dayStart, dayEnd) => sql`
    SELECT e."runbookId" AS "subjectKey", count(*)::int AS "count",
      coalesce(sum(extract(epoch FROM (e."completedAt" - e."startedAt")) * 1000)
        FILTER (WHERE e."startedAt" IS NOT NULL), 0)::float AS "sum",
      jsonb_build_object('status', e."status"::text) AS "tags"
    FROM "RunbookExecution" e
    WHERE e."completedAt" >= ${dayStart} AND e."completedAt" < ${dayEnd}
    GROUP BY e."runbookId", e."status"`,
  // idx_runbook_execution_completed, then the incident by primary key. 1440 = the largest fix window.
  [OPS_ROLLUPS.runbookRun]: (sql, dayStart, dayEnd) => sql`
    SELECT run."runbookId" AS "subjectKey", count(*)::int AS "count", 0::float AS "sum",
      jsonb_build_object('status', run."status", 'onIncident', run."onIncident",
        'fixMinutes', run."fixMinutes", 'durationBucket', run."durationBucket") AS "tags"
    FROM (
      SELECT e."runbookId", e."status"::text AS "status", e."incidentId" IS NOT NULL AS "onIncident",
        CASE WHEN e."status" = 'SUCCEEDED' AND i."status" = 'RESOLVED' AND e."startedAt" IS NOT NULL
            AND i."resolvedAt" >= e."startedAt"
            AND i."resolvedAt" <= e."completedAt" + make_interval(mins => 1440)
          THEN greatest(0, ceil(extract(epoch FROM (i."resolvedAt" - e."completedAt")) / 60))::int
        END AS "fixMinutes",
        CASE WHEN e."startedAt" IS NOT NULL
          THEN floor(4 * log(2, greatest(1, extract(epoch FROM (e."completedAt" - e."startedAt")))::numeric))::int
        END AS "durationBucket"
      FROM "RunbookExecution" e
      LEFT JOIN "Incident" i ON i."id" = e."incidentId"
      WHERE e."completedAt" >= ${dayStart} AND e."completedAt" < ${dayEnd}
        -- ::text keeps the planner off the (status, updatedAt) index, which is not bounded by the day.
        AND e."status"::text IN ('SUCCEEDED', 'FAILED', 'TIMED_OUT')
    ) run
    GROUP BY run."runbookId", run."status", run."onIncident", run."fixMinutes", run."durationBucket"`,
  // idx_runbook_execution_completed, then RunbookExecutionStep ("executionId") and the attempt by its
  // unique ("executionStepId", "attemptNumber").
  [OPS_ROLLUPS.runbookStepOutcome]: (sql, dayStart, dayEnd) => sql`
    SELECT step."runbookId" AS "subjectKey", count(*)::int AS "count", 0::float AS "sum",
      jsonb_build_object('stepKey', step."stepKey", 'name', max(step."name"), 'status', step."status",
        'retried', step."retried", 'errorCode', step."errorCode") AS "tags"
    FROM (
      SELECT e."runbookId", s."stepKey", left(s."name", 120) AS "name", s."status"::text AS "status",
        s."attemptCount" > 1 AS "retried",
        CASE WHEN s."status" = 'FAILED' OR s."attemptCount" > 1
          THEN left(coalesce(s."errorCode", attempt."errorCode"), 64) END AS "errorCode"
      FROM "RunbookExecution" e
      JOIN "RunbookExecutionStep" s ON s."executionId" = e."id"
      LEFT JOIN LATERAL (
        SELECT a."errorCode" FROM "RunbookStepAttempt" a
        WHERE a."executionStepId" = s."id" AND a."status" IN ('FAILED', 'TIMED_OUT')
          AND a."errorCode" IS NOT NULL
        ORDER BY a."attemptNumber" DESC LIMIT 1
      ) attempt ON true
      WHERE e."completedAt" >= ${dayStart} AND e."completedAt" < ${dayEnd}
        AND s."status" IN ('SUCCEEDED', 'FAILED')
    ) step
    GROUP BY step."runbookId", step."stepKey", step."status", step."retried", step."errorCode"`,
  // One probe of IncidentAutomationDecision ("serviceId", "createdAt") per service that has automation.
  [OPS_ROLLUPS.automationRuleMatch]: (sql, dayStart, dayEnd) => sql`
    SELECT d."versionId" AS "subjectKey", count(*)::int AS "count",
      (count(*) FILTER (WHERE d."fallbackReason" IS NOT NULL))::float AS "sum",
      jsonb_build_object('serviceId', d."serviceId", 'ruleId', d."matchedRouteRuleId",
        'ruleName', max(d."matchedRouteRuleName"), 'mode', d."mode"::text) AS "tags"
    FROM "ServiceAutomationConfig" config
    JOIN "IncidentAutomationDecision" d
      ON d."serviceId" = config."serviceId" AND d."createdAt" >= ${dayStart} AND d."createdAt" < ${dayEnd}
    WHERE d."versionId" IS NOT NULL
    GROUP BY d."versionId", d."serviceId", d."matchedRouteRuleId", d."mode"`,
  [OPS_ROLLUPS.pagesPerUserService]: (sql, dayStart, dayEnd) => sql`
    ${noisePagesSql(sql, dayStart, dayEnd)}
    SELECT local."userId" AS "subjectKey", count(*)::int AS "count",
      (count(*) FILTER (WHERE local."acted"))::float AS "sum",
      jsonb_build_object('serviceId', local."serviceId", 'hour', local."hour",
        'autoResolved', local."autoResolved") AS "tags"
    FROM (
      SELECT page.*,
        extract(hour FROM (page."firstAt" AT TIME ZONE 'UTC') AT TIME ZONE coalesce(zone."name", 'UTC'))::int AS "hour"
      FROM page
      JOIN "User" u ON u."id" = page."userId"
      LEFT JOIN pg_timezone_names zone ON zone."name" = u."timeZone"
    ) local
    GROUP BY local."userId", local."serviceId", local."hour", local."autoResolved"`,
  [OPS_ROLLUPS.pagesPerService]: (sql, dayStart, dayEnd) => sql`
    ${noisePagesSql(sql, dayStart, dayEnd)}
    SELECT page."serviceId" AS "subjectKey", count(*)::int AS "count",
      (count(*) FILTER (WHERE page."acted"))::float AS "sum",
      jsonb_build_object('autoResolved', page."autoResolved") AS "tags"
    FROM page
    GROUP BY page."serviceId", page."autoResolved"`,
};

/** Days a rollup waits after a day ends, for sources whose rows settle later (a resolution after a run). */
export const OPS_ROLLUP_LAG_DAYS: Partial<Record<OpsRollupName, number>> = {
  [OPS_ROLLUPS.runbookRun]: 1,
  // A late-evening page is acknowledged, or passed to the next step, after midnight. shortcut: a step
  // delayed by more than a day still lands as SCHEDULED; raise the lag if long delays become common.
  [OPS_ROLLUPS.escalationStepOutcome]: 1,
};

const OPS_ROLLUP_DAY_MS = 86_400_000;
const OPS_ROLLUP_WRITE_CHUNK = 1000;
const opsRollupWatermark = (name: OpsRollupName) => `${name}.watermark`;

/**
 * Makes the next `generateOpsRollups` recompute `name` over its whole lookback window, for a source whose
 * past days changed (a backfill inserted rows behind the watermark). Run it in the writer's transaction.
 */
export async function restartOpsRollup(
  tx: Pick<Prisma.TransactionClient, 'metricRollup'>,
  name: OpsRollupName
): Promise<void> {
  await tx.metricRollup.deleteMany({ where: { name: opsRollupWatermark(name) } });
}

/**
 * Brings every operations rollup up to yesterday (UTC), one day per transaction, starting after its own
 * watermark. Incremental and idempotent: a day is deleted and rewritten together with the watermark, so a
 * crash or a second scheduler can never double-count. A rollup that has never run starts `lookbackDays`
 * back; at most `maxDaysPerRun` days are computed per call. Does nothing while operations insights are off.
 */
export async function generateOpsRollups(
  now: Date = new Date(),
  options: { maxDaysPerRun?: number; lookbackDays?: number; force?: boolean } = {}
): Promise<Partial<Record<OpsRollupName, number>>> {
  const { default: prisma } = await import('./prisma');
  const { Prisma: PrismaRuntime } = await import('@prisma/client');
  if (!options.force) {
    const settings = await prisma.intelligenceSettings.findUnique({
      where: { id: 'default' },
      select: { opsInsightsEnabled: true },
    });
    if (!settings?.opsInsightsEnabled) return {};
  }
  const maxDays = Math.max(1, Math.min(options.maxDaysPerRun ?? 31, 90));
  const lookbackDays = Math.max(1, Math.min(options.lookbackDays ?? 30, 90));
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const earliest = new Date(today.getTime() - lookbackDays * OPS_ROLLUP_DAY_MS);
  const done: Partial<Record<OpsRollupName, number>> = {};

  for (const [name, source] of Object.entries(OPS_ROLLUP_SOURCES) as Array<
    [OpsRollupName, OpsRollupSource]
  >) {
    // eslint-disable-next-line security/detect-object-injection -- name is a key of the fixed rollup map
    done[name] = 0;
    for (let run = 0; run < maxDays; run += 1) {
      const advanced = await prisma.$transaction(
        async tx => {
          await acquireAdvisoryLock(tx, LOCK_KEYS.ROLLUP_WRITE);
          const watermark = await tx.metricRollup.findFirst({
            where: { name: opsRollupWatermark(name) },
            select: { id: true, bucket: true },
          });
          const next = watermark
            ? new Date(watermark.bucket.getTime() + OPS_ROLLUP_DAY_MS)
            : earliest;
          const day = next < earliest ? earliest : next;
          // Only complete days are rolled up, and settled ones for a lagging source.
          // eslint-disable-next-line security/detect-object-injection -- name is a key of the fixed rollup map
          const lagDays = OPS_ROLLUP_LAG_DAYS[name] ?? 0;
          if (day.getTime() >= today.getTime() - lagDays * OPS_ROLLUP_DAY_MS) return false;
          const rows = await tx.$queryRaw<OpsRollupSourceRow[]>(
            source(PrismaRuntime.sql, day, new Date(day.getTime() + OPS_ROLLUP_DAY_MS))
          );
          await tx.metricRollup.deleteMany({ where: { name, bucket: day } });
          for (let start = 0; start < rows.length; start += OPS_ROLLUP_WRITE_CHUNK) {
            await tx.metricRollup.createMany({
              data: rows.slice(start, start + OPS_ROLLUP_WRITE_CHUNK).map(row => ({
                name,
                bucket: day,
                subjectKey: row.subjectKey,
                count: row.count,
                sum: row.sum,
                tags: row.tags,
              })),
            });
          }
          if (watermark) {
            await tx.metricRollup.update({ where: { id: watermark.id }, data: { bucket: day } });
          } else {
            await tx.metricRollup.create({
              data: { name: opsRollupWatermark(name), bucket: day, count: 0, sum: 0 },
            });
          }
          return true;
        },
        { maxWait: 10000, timeout: 30000 }
      );
      if (!advanced) break;
      // eslint-disable-next-line security/detect-object-injection -- name is a key of the fixed rollup map
      done[name] = (done[name] ?? 0) + 1;
    }
  }

  // Operations rollups follow the metrics retention; the generic table has no other cleaner.
  const policy = await getRetentionPolicy();
  await prisma.metricRollup.deleteMany({
    where: {
      name: { in: Object.values(OPS_ROLLUPS) },
      bucket: { lt: new Date(today.getTime() - policy.metricsRetentionDays * OPS_ROLLUP_DAY_MS) },
    },
  });
  return done;
}

export interface OpsRollupPoint {
  bucket: Date;
  subjectKey: string | null;
  count: number;
  sum: number;
  tags: Prisma.JsonValue;
}

/**
 * Reads one operations rollup over a date range, optionally for one subject (or a bounded list), on
 * idx_metric_rollup_subject ("name", "subjectKey", "bucket"). Bounded: at most `limit` rows (default 2000).
 */
export async function queryOpsRollup(
  name: OpsRollupName,
  range: {
    from: Date;
    to: Date;
    subjectKey?: string;
    subjectKeys?: readonly string[];
    limit?: number;
  },
  client?: Prisma.TransactionClient
): Promise<OpsRollupPoint[]> {
  const db = client ?? (await import('./prisma')).default;
  return db.metricRollup.findMany({
    where: {
      name,
      ...(range.subjectKey === undefined ? {} : { subjectKey: range.subjectKey }),
      ...(range.subjectKeys === undefined ? {} : { subjectKey: { in: [...range.subjectKeys] } }),
      bucket: { gte: range.from, lt: range.to },
    },
    orderBy: [{ bucket: 'asc' }, { id: 'asc' }],
    take: Math.max(1, Math.min(range.limit ?? 2000, 10_000)),
    select: { bucket: true, subjectKey: true, count: true, sum: true, tags: true },
  });
}
