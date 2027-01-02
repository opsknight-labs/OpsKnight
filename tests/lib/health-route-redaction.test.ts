import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { queryRaw, schedulerFindUnique, intelligenceCheck, controlPlane } = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  schedulerFindUnique: vi.fn(),
  intelligenceCheck: vi.fn(),
  controlPlane: vi.fn(),
}));

vi.mock('@/lib/provider-admission', () => ({ certifyNotificationControlPlane: controlPlane }));

vi.mock('@/lib/intelligence/metrics', () => ({ getIntelligenceHealthCheck: intelligenceCheck }));

vi.mock('@/lib/prisma', () => ({
  default: {
    $queryRaw: queryRaw,
    cronSchedulerState: { findUnique: schedulerFindUnique },
  },
}));

import { GET } from '@/app/api/health/route';
import { updateIngestionWorkerHealth } from '@/lib/ingestion/worker-health';

describe('public readiness response', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPSKNIGHT_PROCESS_ROLE = 'web';
    process.env.OPSKNIGHT_INGESTION_MODE = 'sync';
    updateIngestionWorkerHealth({
      running: false,
      faulted: false,
      retentionFaulted: false,
      lastSuccessAt: null,
    });
    queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    intelligenceCheck.mockReturnValue({ status: 'disabled' });
    controlPlane.mockRejectedValue(new Error('unavailable in unit tests'));
  });

  it('reports a paused intelligence lane without degrading an otherwise healthy replica', async () => {
    process.env.OPSKNIGHT_PROCESS_ROLE = 'http';
    controlPlane.mockResolvedValue(undefined);
    intelligenceCheck.mockReturnValue({ status: 'degraded', error: 'Paused to protect paging' });
    const response = await GET(new NextRequest('http://localhost/api/health?mode=readiness'));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.checks.intelligence.status).toBe('degraded');
    expect(body.status).toBe('healthy');
  });

  it('requires a live ingestion consumer only on its configured role', async () => {
    process.env.OPSKNIGHT_PROCESS_ROLE = 'ingestion-worker';
    process.env.OPSKNIGHT_INGESTION_MODE = 'postgres';
    const request = () => new NextRequest('http://localhost/api/health?mode=readiness');
    expect((await GET(request())).status).toBe(503);
    updateIngestionWorkerHealth({ running: true, faulted: false, lastSuccessAt: Date.now() });
    expect((await GET(request())).status).toBe(200);
    updateIngestionWorkerHealth({ faulted: true });
    expect((await GET(request())).status).toBe(503);
    updateIngestionWorkerHealth({ faulted: false, lastSuccessAt: Date.now() - 61000 });
    expect((await GET(request())).status).toBe(503);
    process.env.OPSKNIGHT_PROCESS_ROLE = 'web';
    expect((await GET(request())).status).toBe(503);
    updateIngestionWorkerHealth({ lastSuccessAt: Date.now() });
    expect((await GET(request())).status).toBe(200);
  });

  it('allows explicit HTTP-only readiness without starting an ingestion fallback', async () => {
    process.env.OPSKNIGHT_PROCESS_ROLE = 'http';
    process.env.OPSKNIGHT_INGESTION_MODE = 'postgres';
    const response = await GET(new NextRequest('http://localhost/api/health?mode=readiness'));
    expect(response.status).toBe(200);
    expect((await response.json()).checks.ingestionWorker).toBeUndefined();
  });

  it('reports failed ingestion maintenance as degraded while consumption remains live', async () => {
    process.env.OPSKNIGHT_PROCESS_ROLE = 'ingestion-worker';
    process.env.OPSKNIGHT_INGESTION_MODE = 'postgres';
    updateIngestionWorkerHealth({
      running: true,
      faulted: false,
      retentionFaulted: true,
      lastSuccessAt: Date.now(),
    });
    const response = await GET(new NextRequest('http://localhost/api/health?mode=readiness'));
    expect(response.status).toBe(200);
    expect((await response.json()).checks.ingestionWorker.status).toBe('degraded');
  });

  it('does not expose the persisted scheduler error', async () => {
    schedulerFindUnique.mockResolvedValue({
      lastRunAt: new Date(),
      lastError: 'postgresql://secret-user:secret-password@internal-db/provider-token',
    });

    const response = await GET(new NextRequest('http://localhost/api/health?mode=readiness'));
    const body = await response.json();

    expect(body.checks.scheduler).toEqual({ status: 'disabled', expected: false });
    expect(JSON.stringify(body)).not.toContain('secret-password');
    expect(response.status).toBe(200);
  });

  it('bounds a stalled database and skips dependent checks', async () => {
    vi.useFakeTimers();
    try {
      queryRaw.mockReturnValueOnce(new Promise(() => {}));
      const response = GET(new NextRequest('http://localhost/api/health?mode=readiness'));
      await vi.advanceTimersByTimeAsync(4000);
      expect((await response).status).toBe(503);
      expect(controlPlane).not.toHaveBeenCalled();
      expect(queryRaw).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not expose database connection errors', async () => {
    queryRaw.mockRejectedValue(
      new Error('connect failed for postgresql://secret-user:secret-password@internal-db')
    );
    schedulerFindUnique.mockResolvedValue({ lastRunAt: new Date(), lastError: null });

    const response = await GET(new NextRequest('http://localhost/api/health?mode=readiness'));
    const body = await response.json();

    expect(body.checks.database.error).toBe('Database connection failed');
    expect(JSON.stringify(body)).not.toContain('secret-password');
    expect(response.status).toBe(503);
  });

  it('fails readiness when a required background worker is unhealthy', async () => {
    process.env.OPSKNIGHT_PROCESS_ROLE = 'worker';
    schedulerFindUnique.mockResolvedValue({ lastRunAt: new Date(), lastError: null });

    const response = await GET(new NextRequest('http://localhost/api/health?mode=readiness'));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.status).toBe('unhealthy');
    expect(body.checks.worker.status).toBe('unhealthy');
  });

  it('fails readiness (503) when scheduler is unhealthy for scheduler role', async () => {
    process.env.OPSKNIGHT_PROCESS_ROLE = 'scheduler';
    queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('cron_scheduler_state')) {
        // Return stale scheduler state (>600s since success)
        return [{ secondsSinceSuccess: 9999 }];
      }
      return [{ '?column?': 1 }];
    });

    const response = await GET(new NextRequest('http://localhost/api/health?mode=readiness'));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.status).toBe('unhealthy');
    expect(body.checks.scheduler.status).toBe('unhealthy');
    expect(body.checks.scheduler.error).toBe('Scheduler state is missing or stale');
  });

  it('fails readiness (503) when notification control plane is strict and unhealthy', async () => {
    process.env.OPSKNIGHT_PROCESS_ROLE = 'web';
    process.env.NOTIFICATION_CONTROL_PLANE_STRICT = 'true';

    const response = await GET(new NextRequest('http://localhost/api/health?mode=readiness'));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.status).toBe('unhealthy');
    expect(body.checks.notificationControlPlane.status).toBe('unhealthy');
    delete process.env.NOTIFICATION_CONTROL_PLANE_STRICT;
  });
});
