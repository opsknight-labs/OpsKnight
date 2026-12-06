import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  jobCount: vi.fn(),
  notificationCount: vi.fn(),
  incidentCount: vi.fn(async (_args: unknown) => 0),
  queryRaw: vi.fn(async (_strings: TemplateStringsArray) => []),
}));

// Every other query the health report makes answers "nothing there": those checks are not under test.
vi.mock('@/lib/prisma', () => {
  const model = new Proxy(
    {},
    {
      get: (_target, method) =>
        method === 'count'
          ? async () => 0
          : method === 'findMany'
            ? async () => []
            : async () => null,
    }
  );
  const base: Record<string, unknown> = {
    $queryRaw: m.queryRaw,
    $executeRaw: async () => 0,
    backgroundJob: {
      count: m.jobCount,
      findMany: async () => [],
      findFirst: async () => null,
    },
    notification: { count: m.notificationCount, findMany: async () => [] },
    incident: { count: m.incidentCount, findMany: async () => [] },
    notificationProvider: {
      findMany: async () => [{ provider: 'EMAIL', enabled: true, config: { host: 'smtp' } }],
    },
  };
  return {
    default: new Proxy(base, {
      get: (target, name) => Reflect.get(target, name) ?? model,
    }),
  };
});

import {
  calculateOperationalScore,
  JOB_FAILURES_UNHEALTHY_PER_HOUR,
  NOTIFICATIONS_STUCK_UNHEALTHY,
  NOTIFICATION_FAILURE_RATE_DEGRADED,
  ESCALATION_OVERDUE_GRACE_MS,
  CHECK_ORDER,
  backgroundJobsStatus,
  collectAdminHealth,
  notificationsStatus,
  resetAdminHealthCacheForTests,
} from '@/lib/admin-health';

describe('backgroundJobsStatus', () => {
  const quiet = { staleProcessing: 0, failedLastHour: 0, overdue: 0 };

  it('is healthy with nothing failing, late or stuck', () => {
    expect(backgroundJobsStatus(quiet)).toBe('healthy');
  });

  it('degrades, not unhealthy, for a single transient failure', () => {
    expect(backgroundJobsStatus({ ...quiet, failedLastHour: 1 })).toBe('degraded');
  });

  it('turns unhealthy exactly at the failure-rate threshold', () => {
    const below = JOB_FAILURES_UNHEALTHY_PER_HOUR - 1;
    expect(backgroundJobsStatus({ ...quiet, failedLastHour: below })).toBe('degraded');
    expect(
      backgroundJobsStatus({
        ...quiet,
        failedLastHour: JOB_FAILURES_UNHEALTHY_PER_HOUR,
      })
    ).toBe('unhealthy');
  });

  it('degrades for late pending work and is unhealthy for a stuck processing job', () => {
    expect(backgroundJobsStatus({ ...quiet, overdue: 1 })).toBe('degraded');
    expect(backgroundJobsStatus({ ...quiet, staleProcessing: 1 })).toBe('unhealthy');
  });
});

describe('notificationsStatus', () => {
  const quiet = {
    incompleteProviders: 0,
    stuck: 0,
    failedLastHour: 0,
    failed24h: 0,
    total24h: 200,
  };

  it('degrades, not unhealthy, for one notification that is late', () => {
    expect(notificationsStatus({ ...quiet, stuck: 1 })).toBe('degraded');
  });

  it('turns unhealthy exactly at the stuck-notification threshold', () => {
    expect(
      notificationsStatus({
        ...quiet,
        stuck: NOTIFICATIONS_STUCK_UNHEALTHY - 1,
      })
    ).toBe('degraded');
    expect(notificationsStatus({ ...quiet, stuck: NOTIFICATIONS_STUCK_UNHEALTHY })).toBe(
      'unhealthy'
    );
  });

  it('keeps an enabled provider without configuration unhealthy, and failures degraded', () => {
    expect(notificationsStatus({ ...quiet, incompleteProviders: 1 })).toBe('unhealthy');
    expect(notificationsStatus({ ...quiet, failedLastHour: 1, failed24h: 1 })).toBe('degraded');
    expect(notificationsStatus(quiet)).toBe('healthy');
  });

  it('does not stay amber all day for one old failure, but does for a high failure rate', () => {
    // One bad phone number 20 hours ago is not an ongoing delivery problem.
    expect(notificationsStatus({ ...quiet, failed24h: 1 })).toBe('healthy');
    expect(
      notificationsStatus({
        ...quiet,
        failed24h: quiet.total24h * NOTIFICATION_FAILURE_RATE_DEGRADED,
      })
    ).toBe('degraded');
  });
});

describe('what the health report counts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAdminHealthCacheForTests();
    m.jobCount.mockResolvedValue(0);
    m.notificationCount.mockResolvedValue(0);
  });

  it('counts only jobs more than 5 minutes late as overdue, and failures in the last hour', async () => {
    await collectAdminHealth({ force: true });

    const wheres = m.jobCount.mock.calls.map(([args]) => args.where);
    const overdue = wheres.find(w => w.status === 'PENDING' && w.scheduledAt);
    // failedAt, matching the history ribbon; updatedAt moves when a failed row is touched later.
    const failedRecent = wheres.filter(w => w.status === 'FAILED' && w.failedAt);
    expect(Date.now() - overdue.scheduledAt.lt.getTime()).toBeGreaterThanOrEqual(5 * 60_000 - 1000);
    expect(failedRecent).toHaveLength(2);
    const windows = failedRecent
      .map(w => Date.now() - w.failedAt.gte.getTime())
      .sort((a, b) => a - b);
    expect(windows[0]).toBeLessThanOrEqual(60 * 60_000 + 1000);
  });

  it('does not count a notification held to a later attempt time as stuck', async () => {
    await collectAdminHealth({ force: true });

    const stuck = m.notificationCount.mock.calls
      .map(([args]) => args.where)
      .find(w => w.status === 'PENDING');
    expect(stuck).toHaveProperty('nextAttemptAt');
    expect(stuck).not.toHaveProperty('createdAt');
  });
});

describe('scheduler check when the internal cron is disabled', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetAdminHealthCacheForTests();
  });

  it('reports an external scheduler as informational instead of degrading the page', async () => {
    vi.stubEnv('ENABLE_INTERNAL_CRON', 'false');
    resetAdminHealthCacheForTests();
    m.jobCount.mockResolvedValue(0);
    m.notificationCount.mockResolvedValue(0);

    const report = await collectAdminHealth({ force: true });
    const scheduler = report.checks.find(check => check.id === 'scheduler');

    expect(scheduler?.status).toBe('informational');
    expect(scheduler?.summary).toContain('External scheduler');
    expect(calculateOperationalScore(scheduler ? [scheduler] : []).overall).toBe('healthy');
  });
});

describe('database capacity query', () => {
  it('counts only active transactions and client backends, and skips backup tools', async () => {
    resetAdminHealthCacheForTests();
    m.queryRaw.mockClear();
    await collectAdminHealth({ force: true });

    const sql = m.queryRaw.mock.calls
      .map(([strings]) => strings.join('?'))
      .find(text => text.includes('longTransactions'));
    expect(sql).toBeDefined();
    const longTransactions = sql?.slice(
      sql.indexOf('WHERE datname'),
      sql.indexOf('"longTransactions"')
    );
    expect(longTransactions).toContain("state = 'active'");
    // Autovacuum and other background workers are not stuck application transactions.
    expect(longTransactions).toContain("backend_type = 'client backend'");
    expect(longTransactions).toContain("'pg_dump'");
    expect(longTransactions).toContain("'pg_basebackup'");
    expect(sql).toContain("backend_type = 'client backend'");
  });
});

describe('release check', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetAdminHealthCacheForTests();
  });

  it('asks GitHub once across forced refreshes, including after a failed lookup', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', fetchMock);
    resetAdminHealthCacheForTests();

    await collectAdminHealth({ force: true });
    await collectAdminHealth({ force: true });
    await collectAdminHealth({ force: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('report verdicts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAdminHealthCacheForTests();
    m.jobCount.mockResolvedValue(0);
    m.notificationCount.mockResolvedValue(0);
    m.queryRaw.mockImplementation(async () => []);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    resetAdminHealthCacheForTests();
  });

  it('calls a fresh, air-gapped install healthy instead of degraded', async () => {
    // A real, idle database: capacity answers and every packaged migration is applied.
    const packaged = fs
      .readdirSync(path.join(process.cwd(), 'prisma', 'migrations'), { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => ({
        migration_name: entry.name,
        started_at: new Date(),
        finished_at: new Date(),
        rolled_back_at: null,
      }));
    m.queryRaw.mockImplementation((async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes('longTransactions')) {
        return [
          {
            databaseName: 'opsknight',
            sizeBytes: '1048576',
            maxConnections: 100,
            usedConnections: 5,
            activeConnections: 1,
            longTransactions: 0,
          },
        ];
      }
      return sql.includes('_prisma_migrations') ? packaged : [];
    }) as never);
    // No release lookup, no SLA samples, no services, no rollups: nothing is wrong yet.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      })
    );
    vi.stubEnv('ENCRYPTION_KEY', 'a'.repeat(64));
    vi.stubEnv('ENABLE_INTERNAL_CRON', 'false');
    vi.stubEnv('NEXTAUTH_URL', 'https://ops.example.com');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');

    const report = await collectAdminHealth({ force: true });
    const warnings = report.checks.filter(
      check => check.required !== false && !['healthy', 'informational'].includes(check.status)
    );

    expect(warnings.map(check => `${check.id}:${check.status}`)).toEqual([]);
    expect(report.overall).toBe('healthy');
    expect(report.checks.find(check => check.id === 'version')?.status).toBe('unknown');
  });

  it('keeps every card visible and drops coverage when PostgreSQL is down', async () => {
    m.queryRaw.mockImplementation(async () => {
      throw new Error('connection refused');
    });

    const report = await collectAdminHealth({ force: true });
    const ids = report.checks.map(check => check.id);

    expect(ids).toEqual(CHECK_ORDER);
    expect(report.overall).toBe('unhealthy');
    expect(report.checks.find(check => check.id === 'jobs')?.summary).toContain('Not checked');
    expect(report.checks.find(check => check.id === 'jobs')?.blockedBy).toBe('database');
    expect(report.knownSignalPercent).toBeLessThan(50);
  });

  it('lists checks in a fixed order even though they run concurrently', async () => {
    const report = await collectAdminHealth({ force: true });
    expect(report.checks.map(check => check.id)).toEqual(CHECK_ORDER);
  });

  it('counts an escalation as overdue only after the scheduler grace period', async () => {
    await collectAdminHealth({ force: true });

    const where = (
      m.incidentCount.mock.calls[0] as unknown as [{ where: { nextEscalationAt: { lt: Date } } }]
    )[0].where;
    expect(Date.now() - where.nextEscalationAt.lt.getTime()).toBeGreaterThanOrEqual(
      ESCALATION_OVERDUE_GRACE_MS - 1000
    );
  });
});

describe('migration check', () => {
  afterEach(() => {
    m.queryRaw.mockImplementation(async () => []);
    resetAdminHealthCacheForTests();
  });

  const migrationRows = (rows: Array<Record<string, unknown>>) =>
    m.queryRaw.mockImplementation(async (strings: TemplateStringsArray) =>
      strings.join('?').includes('_prisma_migrations') ? (rows as never) : []
    );

  it('reports a migration started moments ago as being applied, not failed', async () => {
    resetAdminHealthCacheForTests();
    migrationRows([
      {
        migration_name: '20990101000000_running',
        started_at: new Date(),
        finished_at: null,
        rolled_back_at: null,
      },
    ]);
    const check = (await collectAdminHealth({ force: true })).checks.find(
      c => c.id === 'migrations'
    );
    expect(check?.status).toBe('degraded');
    expect(check?.summary).toContain('being applied');
  });

  it('still reports an old unfinished migration as failed', async () => {
    resetAdminHealthCacheForTests();
    migrationRows([
      {
        migration_name: '20200101000000_stuck',
        started_at: new Date(Date.now() - 2 * 60 * 60 * 1000),
        finished_at: null,
        rolled_back_at: null,
      },
    ]);
    const check = (await collectAdminHealth({ force: true })).checks.find(
      c => c.id === 'migrations'
    );
    expect(check?.status).toBe('unhealthy');
  });
});
