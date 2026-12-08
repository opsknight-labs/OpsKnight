import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { generateAllDailyRollups, generateDailyRollup } from '@/lib/metric-rollup';

const mockState = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([{ acquired: true }]),
    incident: { findMany: vi.fn().mockResolvedValue([]) },
    incidentEvent: { groupBy: vi.fn().mockResolvedValue([]) },
    alert: { count: vi.fn().mockResolvedValue(0) },
    incidentMetricRollup: {
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({ id: 'rollup-1' }),
      create: vi.fn().mockResolvedValue({ id: 'rollup-1' }),
    },
    incidentMetricRollupByPriority: {
      upsert: vi.fn().mockResolvedValue({}),
    },
  };
  return {
    tx,
    transactionImpl: vi.fn(),
    findFirst: vi.fn().mockResolvedValue(null),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    serviceFindMany: vi.fn().mockResolvedValue([]),
  };
});

vi.mock('@/lib/prisma', () => ({
  default: {
    $transaction: (...args: unknown[]) => mockState.transactionImpl(...args),
    incidentMetricRollup: {
      findFirst: (...args: unknown[]) => mockState.findFirst(...args),
      deleteMany: (...args: unknown[]) => mockState.deleteMany(...args),
    },
    service: {
      findMany: (...args: unknown[]) => mockState.serviceFindMany(...args),
    },
  },
}));

vi.mock('@/lib/retention-policy', () => ({
  getRetentionPolicy: vi.fn().mockResolvedValue({
    incidentRetentionDays: 730,
    alertRetentionDays: 365,
    logRetentionDays: 90,
    metricsRetentionDays: 365,
    realTimeWindowDays: 90,
    businessHoursTimeZone: 'UTC',
  }),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('metric-rollup contention resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    let inFlight = 0;
    let maxInFlight = 0;
    mockState.transactionImpl.mockImplementation(
      async (fn: (tx: typeof mockState.tx) => Promise<void>) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise(resolve => setTimeout(resolve, 10));
        try {
          return await fn(mockState.tx);
        } finally {
          inFlight -= 1;
        }
      }
    );
    (mockState as unknown as { getMaxInFlight?: () => number }).getMaxInFlight = () => maxInFlight;
  });

  it('retries Serializable write conflicts automatically in generateDailyRollup', async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError(
      'Transaction failed due to a write conflict or a deadlock. Please retry your transaction',
      { code: 'P2034', clientVersion: '7.3.0' }
    );
    let attempts = 0;
    mockState.transactionImpl.mockImplementation(
      async (fn: (tx: typeof mockState.tx) => Promise<void>) => {
        attempts += 1;
        if (attempts < 3) throw conflict;
        return fn(mockState.tx);
      }
    );

    const yesterday = new Date(Date.now() - 86_400_000);
    await expect(generateDailyRollup(yesterday, 'svc-1')).resolves.toBeUndefined();
    expect(attempts).toBe(3);
  });

  it('runs generateAllDailyRollups per-service writes serially by default to avoid ROLLUP_WRITE contention', async () => {
    mockState.serviceFindMany.mockResolvedValue([
      { id: 'svc-1' },
      { id: 'svc-2' },
      { id: 'svc-3' },
      { id: 'svc-4' },
    ]);

    const yesterday = new Date(Date.now() - 86_400_000);
    const result = await generateAllDailyRollups(yesterday);

    expect(result).toMatchObject({ services: 4, successes: 4, failures: 0 });
    expect((mockState as unknown as { getMaxInFlight: () => number }).getMaxInFlight()).toBe(1);
  });
});
