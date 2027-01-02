import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import prisma from '@/lib/prisma';
import { APP_VERSION, DEPLOYMENT_ID } from '@/lib/version';
import { getJobWorkerStatus } from '@/lib/job-worker';
import {
  getOpsKnightProcessRole,
  getRuntimeResponsibilities,
  shouldRunIngestionConsumer,
  isDedicatedHttpRole,
} from '@/lib/runtime-role';
import { getIngestionWorkerHealth } from '@/lib/ingestion/worker-health';
import { logger } from '@/lib/logger';

import v8 from 'v8';

// Process identity is diagnostic only. Clients must use DEPLOYMENT_ID when
// deciding whether the application build changed across an HA replica set.
const SERVER_INSTANCE_ID = Date.now().toString();

type CachedReadinessPayload = {
  expiresAt: number;
  checks: Record<
    string,
    {
      status: 'healthy' | 'unhealthy' | 'disabled' | 'degraded';
      latency?: number;
      error?: string;
      expected?: boolean;
    }
  >;
  overallStatus: 'healthy' | 'degraded' | 'unhealthy';
  statusCode: number;
};

let readinessCache: CachedReadinessPayload | null = null;

function isAuthorizedDiagnosticsCaller(request: NextRequest): boolean {
  const configuredToken = process.env.PROMETHEUS_SCRAPE_TOKEN?.trim();
  if (!configuredToken) return false;
  const authHeader = request.headers.get('authorization')?.trim() ?? '';
  if (!/^Bearer\s+/i.test(authHeader)) return false;
  const provided = authHeader.replace(/^Bearer\s+/i, '').trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(configuredToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getReadinessCacheTtlMs(): number {
  const raw = process.env.HEALTH_READINESS_CACHE_MS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return process.env.NODE_ENV === 'test' ? 0 : 3_000;
}

/**
 * Health check endpoint
 * Returns the health status of the application and its dependencies
 *
 * GET /api/health
 */
export async function GET(request: NextRequest) {
  const mode = request.nextUrl.searchParams.get('mode') || 'liveness';
  const showDiagnostics = isAuthorizedDiagnosticsCaller(request);
  const cacheTtlMs = mode === 'readiness' ? getReadinessCacheTtlMs() : 0;

  if (
    mode === 'readiness' &&
    cacheTtlMs > 0 &&
    readinessCache &&
    Date.now() < readinessCache.expiresAt
  ) {
    const cachedBody = {
      status: readinessCache.overallStatus,
      mode,
      timestamp: new Date().toISOString(),
      checks: readinessCache.checks,
      ...(showDiagnostics
        ? {
            uptime: Math.round(process.uptime()),
            version: APP_VERSION,
            deploymentId: DEPLOYMENT_ID,
            environment: process.env.NODE_ENV || 'development',
            instanceId: SERVER_INSTANCE_ID,
          }
        : {}),
    };
    const cachedHeaders = new Headers();
    cachedHeaders.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    cachedHeaders.set('Pragma', 'no-cache');
    cachedHeaders.set('Expires', '0');
    return NextResponse.json(cachedBody, {
      status: readinessCache.statusCode,
      headers: cachedHeaders,
    });
  }
  // All readiness probes share one budget below the 5-second Helm timeout.
  // Do not start further database calls when a probe has exhausted the budget.
  const deadline = Date.now() + 4_000;
  async function probe<T>(run: () => PromiseLike<T>): Promise<T> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Readiness deadline exceeded');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Readiness deadline exceeded')), remaining);
      });
      return await Promise.race([run(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
  const responsibilities =
    mode === 'readiness' ? getRuntimeResponsibilities(getOpsKnightProcessRole()) : null;
  const ingestionRequired = shouldRunIngestionConsumer(getOpsKnightProcessRole());
  const checks: Record<
    string,
    {
      status: 'healthy' | 'unhealthy' | 'disabled' | 'degraded';
      latency?: number;
      error?: string;
      expected?: boolean;
    }
  > = {};

  if (mode === 'readiness') {
    try {
      const dbStartTime = Date.now();
      await probe(() => prisma.$queryRaw`SELECT 1`);
      const dbLatency = Date.now() - dbStartTime;

      checks.database = {
        status: 'healthy',
        latency: dbLatency,
      };
    } catch (_) {
      checks.database = {
        status: 'unhealthy',
        error: 'Database connection failed',
      };
    }

    if (checks.database.status !== 'healthy') {
      checks.notificationControlPlane = { status: 'unhealthy', error: 'Database unavailable' };
    } else
      try {
        const certStartTime = Date.now();
        await probe(() =>
          import('@/lib/provider-admission').then(m => m.certifyNotificationControlPlane())
        );
        checks.notificationControlPlane = {
          status: 'healthy',
          latency: Date.now() - certStartTime,
        };
      } catch (certError) {
        logger.error('health.notification_control_plane_unhealthy', {
          error: certError instanceof Error ? certError.message : String(certError),
        });
        checks.notificationControlPlane = {
          status: 'unhealthy',
          error: 'Notification control plane unavailable',
        };
      }

    const schedulerExpected = Boolean(
      responsibilities?.startScheduler && process.env.ENABLE_INTERNAL_CRON !== 'false'
    );
    if (!schedulerExpected) {
      checks.scheduler = { status: 'disabled', expected: false };
    } else if (checks.database.status !== 'healthy') {
      checks.scheduler = { status: 'unhealthy', error: 'Database unavailable' };
    } else {
      try {
        const schedulerStartTime = Date.now();
        const maximumCadenceSeconds = Math.max(
          30,
          Number(process.env.SCHEDULER_HEALTH_MAX_INTERVAL_SECONDS ?? 120)
        );
        const [schedulerState] = await probe(
          () => prisma.$queryRaw<Array<{ secondsSinceSuccess: number | null }>>`
          SELECT EXTRACT(EPOCH FROM (NOW() - "lastSuccessAt"))::double precision AS "secondsSinceSuccess"
          FROM "cron_scheduler_state"
          WHERE "id" = 'singleton'
          LIMIT 1
        `
        );
        const stale =
          !schedulerState ||
          schedulerState.secondsSinceSuccess === null ||
          schedulerState.secondsSinceSuccess > maximumCadenceSeconds * 5;
        checks.scheduler = {
          status: stale ? 'unhealthy' : 'healthy',
          latency: Date.now() - schedulerStartTime,
          ...(stale ? { error: 'Scheduler state is missing or stale' } : {}),
        };
      } catch (_) {
        checks.scheduler = { status: 'unhealthy', error: 'Scheduler state query failed' };
      }
    }

    if (ingestionRequired) {
      const ingestion = getIngestionWorkerHealth();
      const healthy =
        ingestion.running &&
        !ingestion.faulted &&
        ingestion.lastSuccessAt !== null &&
        Date.now() - ingestion.lastSuccessAt <= 60000;
      checks.ingestionWorker = {
        status: !healthy ? 'unhealthy' : ingestion.retentionFaulted ? 'degraded' : 'healthy',
        expected: true,
        ...(!healthy
          ? { error: 'Required ingestion consumer has no recent successful cycle' }
          : ingestion.retentionFaulted
            ? { error: 'Ingestion retention maintenance needs attention' }
            : {}),
      };
    }
    if (responsibilities?.startJobWorker) {
      const worker = getJobWorkerStatus();
      const nowMs = Date.now();
      const idlePollMs = worker.config?.idlePollMs ?? 5_000;
      const startupGraceMs = Math.max(30_000, idlePollMs * 5);
      const staleAfterMs = Math.max(60_000, idlePollMs * 10);
      const withinStartupGrace =
        worker.startedAt !== null && nowMs - worker.startedAt.getTime() <= startupGraceMs;
      const secondsSinceSuccess = worker.lastSuccessAt
        ? Math.max(0, (nowMs - worker.lastSuccessAt.getTime()) / 1000)
        : null;
      const recentSuccess =
        (worker.lastSuccessAt !== null && nowMs - worker.lastSuccessAt.getTime() <= staleAfterMs) ||
        withinStartupGrace;
      const healthy = worker.running && recentSuccess;
      checks.worker = {
        status: healthy ? 'healthy' : 'unhealthy',
        latency: secondsSinceSuccess ?? undefined,
        ...(healthy
          ? {}
          : {
              error: worker.running
                ? 'Required local worker has no recent successful cycle'
                : 'Required local worker is not running',
            }),
      };
    }
  }

  if (mode === 'readiness') {
    // Advisory subsystem: reported as healthy, degraded or disabled, never unhealthy.
    try {
      const { getIntelligenceHealthCheck } = await probe(
        () => import('@/lib/intelligence/metrics')
      );
      checks.intelligence = getIntelligenceHealthCheck();
    } catch {
      checks.intelligence = { status: 'degraded', error: 'Intelligence status unavailable' };
    }
  }

  try {
    const memUsage = process.memoryUsage();
    const heapStats = typeof v8.getHeapStatistics === 'function' ? v8.getHeapStatistics() : null;
    const heapUsedPercent = heapStats
      ? (heapStats.used_heap_size / heapStats.heap_size_limit) * 100
      : (memUsage.heapUsed / memUsage.heapTotal) * 100;

    checks.memory = {
      status: heapUsedPercent > 92 ? 'unhealthy' : 'healthy',
      latency: Math.round(memUsage.heapUsed / 1024 / 1024),
    };
  } catch (_) {
    checks.memory = {
      status: 'unhealthy',
      error: 'Memory check failed',
    };
  }

  // Memory is diagnostic and intelligence is an optional advisory lane: both are reported, but neither
  // decides whether this replica is ready (a paused intelligence lane must not look like an app problem).
  const readinessChecks =
    mode === 'readiness'
      ? Object.entries(checks)
          .filter(([key]) => key !== 'memory' && key !== 'intelligence')
          .map(([, value]) => value)
      : Object.values(checks);
  const allHealthy =
    readinessChecks.length === 0
      ? true
      : readinessChecks.every(check => check.status === 'healthy');
  const allReady = readinessChecks.every(
    check =>
      check.status === 'healthy' || check.status === 'disabled' || check.status === 'degraded'
  );

  const schedulerRequired = Boolean(
    responsibilities?.startScheduler && process.env.ENABLE_INTERNAL_CRON !== 'false'
  );
  const workerRequired = Boolean(responsibilities?.startJobWorker);
  const controlPlaneRequired =
    process.env.NOTIFICATION_CONTROL_PLANE_STRICT === 'true' &&
    (isDedicatedHttpRole(getOpsKnightProcessRole()) || getOpsKnightProcessRole() === 'integrated');

  const criticalFailure =
    mode === 'readiness'
      ? checks.database?.status === 'unhealthy' ||
        (workerRequired && checks.worker?.status === 'unhealthy') ||
        (ingestionRequired && checks.ingestionWorker?.status === 'unhealthy') ||
        (schedulerRequired && checks.scheduler?.status === 'unhealthy') ||
        (controlPlaneRequired && checks.notificationControlPlane?.status === 'unhealthy')
      : readinessChecks.some(check => check.status === 'unhealthy');

  const anyDegraded =
    readinessChecks.some(check => check.status === 'degraded') ||
    checks.notificationControlPlane?.status === 'unhealthy';
  const overallStatus = criticalFailure
    ? 'unhealthy'
    : anyDegraded
      ? 'degraded'
      : allReady || allHealthy
        ? 'healthy'
        : 'degraded';

  const statusCode =
    mode === 'readiness'
      ? overallStatus === 'healthy'
        ? 200
        : overallStatus === 'degraded'
          ? 200
          : 503
      : 200;

  if (mode === 'readiness' && cacheTtlMs > 0) {
    readinessCache = {
      expiresAt: Date.now() + cacheTtlMs,
      checks,
      overallStatus,
      statusCode,
    };
  }

  const response = {
    status: overallStatus,
    mode,
    timestamp: new Date().toISOString(),
    checks,
    ...(showDiagnostics
      ? {
          uptime: Math.round(process.uptime()),
          version: APP_VERSION,
          deploymentId: DEPLOYMENT_ID,
          environment: process.env.NODE_ENV || 'development',
          instanceId: SERVER_INSTANCE_ID,
        }
      : {}),
  };

  const headers = new Headers();
  headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  headers.set('Pragma', 'no-cache');
  headers.set('Expires', '0');

  return NextResponse.json(response, { status: statusCode, headers });
}
