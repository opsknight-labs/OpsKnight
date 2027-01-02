// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { GET, clearMetricsCache } from '@/lib/metrics/scrape';
import { testPrisma as db, resetDatabase } from '../helpers/test-db';

afterEach(() => {
  vi.unstubAllEnvs();
  clearMetricsCache();
});

it.each(['legacy', 'v2', 'mixed'])(
  'combines %s queue counts and reports the oldest due job',
  async mode => {
    await resetDatabase();
    clearMetricsCache();
    vi.stubEnv('PROMETHEUS_SCRAPE_TOKEN', 'metrics-fixture');
    const jobs = [
      ...(mode === 'v2' ? [] : (['PENDING', 'PROCESSING'] as const)),
      ...(mode === 'legacy' ? [] : (['PENDING_V2', 'PROCESSING_V2'] as const)),
    ];
    await db.backgroundJob.createMany({
      data: jobs.map(status => ({
        type: 'SCHEDULED_TASK' as const,
        status,
        payload: { task: 'AUTOMATION_OBSERVE' },
        scheduledAt: new Date(Date.now() - (status === 'PENDING_V2' ? 120000 : 60000)),
      })),
    });
    const response = await GET(
      new Request('http://localhost/api/metrics', {
        headers: { Authorization: 'Bearer metrics-fixture' },
      })
    );
    expect(response.status).toBe(200);
    const body = await response.text();
    for (const phase of ['pending', 'processing']) {
      expect(body).toContain(`opsknight_jobs_${phase}{type="scheduled_task"} ${jobs.length / 2}`);
    }
    const age = body.match(
      /opsknight_jobs_oldest_pending_age_seconds\{type="scheduled_task"\} ([\d.]+)/
    );
    expect(Number(age?.[1])).toBeGreaterThanOrEqual(mode === 'legacy' ? 59 : 119);
  },
  30000
);
