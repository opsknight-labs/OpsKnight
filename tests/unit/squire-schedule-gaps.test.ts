import { beforeEach, describe, expect, it, vi } from 'vitest';

const loadScheduleInsightInput = vi.fn();
const loadScheduleLoad = vi.fn();
const getActiveOnCallShifts = vi.fn();

const db = {
  onCallSchedule: { findMany: vi.fn() },
  escalationRule: { findMany: vi.fn() },
  service: { findMany: vi.fn() },
  user: { findUnique: vi.fn() },
};

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ default: db }));
vi.mock('@/lib/authorization-filters', () => ({
  actionItemReadWhere: () => ({}),
  incidentReadWhere: () => ({}),
  postmortemReadWhere: () => ({}),
  runbookReadWhere: () => ({}),
  scheduleReadWhere: () => ({}),
  serviceReadWhere: () => ({}),
}));
vi.mock('@/lib/oncall-shifts', () => ({
  getActiveOnCallShifts: (...args: unknown[]) => getActiveOnCallShifts(...args),
}));
vi.mock('@/lib/oncall-load/store', () => ({
  loadScheduleInsightInput: (...args: unknown[]) => loadScheduleInsightInput(...args),
  loadScheduleLoad: (...args: unknown[]) => loadScheduleLoad(...args),
}));

const { answerBasicReadDetailed, resetBasicReadCaches } =
  await import('@/lib/intelligence/squire/basic/reads');

const actor = { id: 'u1', status: 'ACTIVE', role: 'ADMIN', teamIds: [] } as never;

beforeEach(() => {
  resetBasicReadCaches();
  db.onCallSchedule.findMany.mockReset().mockResolvedValue([
    { id: 'sc1', name: 'Primary On-Call', updatedAt: new Date() },
  ]);
  db.escalationRule.findMany.mockReset().mockResolvedValue([]);
  db.service.findMany.mockReset().mockResolvedValue([]);
  db.user.findUnique.mockReset().mockResolvedValue({ timeZone: 'UTC' });
  loadScheduleInsightInput.mockReset().mockResolvedValue({
    gapDays: ['2026-12-10', '2026-12-11'],
    samePersonHours: [],
    rotation: { above: 0 },
  });
  loadScheduleLoad.mockReset().mockResolvedValue({
    rotationSize: 2,
    rotation: { fairnessIndex: 0.62 },
    people: [
      { name: 'Alice', pages: 10 },
      { name: 'Bob', pages: 2 },
    ],
  });
  getActiveOnCallShifts.mockReset().mockResolvedValue([]);
});

describe('Squire basic schedule gap and load answers (0 tokens)', () => {
  it('answers "Are there gaps in coverage this week?" using scheduleId with next gap date', async () => {
    const res = await answerBasicReadDetailed(
      'ON_CALL',
      actor,
      'Are there gaps in coverage this week?',
      null,
      undefined,
      { scheduleId: 'sc1' }
    );
    expect(res?.text).toContain('Primary On-Call');
    expect(res?.text).toContain('Gaps on 2 of the next 14 days (first: 2026-12-10)');
    expect(res?.text).toContain('/schedules/sc1?tab=overrides');
  });

  it('includes fairness and busiest responder when load is requested', async () => {
    const res = await answerBasicReadDetailed(
      'ON_CALL',
      actor,
      'Are there gaps and who has the heaviest load on this schedule?',
      null,
      undefined,
      { scheduleId: 'sc1' }
    );
    expect(res?.text).toContain('28d busiest: Alice (10 pages)');
    expect(res?.text).toContain('fairness 0.62');
  });

  it('preserves future-coverage hint for non-gap "next 3 days" queries', async () => {
    const res = await answerBasicReadDetailed(
      'ON_CALL',
      actor,
      'who is on call for the next 3 days',
      null,
      undefined,
      {}
    );
    expect(res?.text).toContain('For future coverage');
  });

  it('filters coverage keywords before resolving named services', async () => {
    db.service.findMany.mockResolvedValue([
      {
        id: 'svc1',
        name: 'Checkout API',
        status: 'OPERATIONAL',
        updatedAt: new Date(),
        description: null,
        targetAckMinutes: 5,
        targetResolveMinutes: 60,
        escalationPolicyId: 'pol1',
        team: { name: 'Payments' },
      },
    ]);
    db.escalationRule.findMany.mockResolvedValue([{ targetScheduleId: 'sc1' }]);

    const res = await answerBasicReadDetailed(
      'ON_CALL',
      actor,
      'Are there coverage gaps for Checkout API?',
      null,
      undefined,
      {}
    );

    const queryArg = JSON.stringify(db.service.findMany.mock.calls[0]?.[0] ?? {});
    expect(queryArg).toContain('checkout');
    expect(queryArg).toContain('api');
    expect(queryArg).not.toContain('gaps');
    expect(res?.text).toContain('Schedule coverage check for Checkout API');
    expect(res?.text).toContain('Gaps on 2 of the next 14 days');
  });
});
