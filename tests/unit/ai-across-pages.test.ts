import { beforeEach, describe, expect, it, vi } from 'vitest';

const phraseOnDemand = vi.fn();
let helpersOn = true;
let aiOn = true;

const db = {
  onCallSchedule: { findFirst: vi.fn() },
  escalationPolicy: { findUnique: vi.fn() },
  escalationRule: { findMany: vi.fn() },
  service: { findFirst: vi.fn(), findMany: vi.fn() },
  statusPage: { findUnique: vi.fn() },
  businessService: { findMany: vi.fn() },
  postmortem: { findMany: vi.fn() },
  actionItem: { count: vi.fn(), findMany: vi.fn() },
  inboundDelivery: { groupBy: vi.fn(), count: vi.fn() },
  alert: { groupBy: vi.fn() },
  $queryRaw: vi.fn(),
};

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ default: db }));
vi.mock('@/lib/authorization-policy', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/authorization-policy')>()),
  actorHasCapability: () => true,
}));
vi.mock('@/lib/authorization-filters', () => ({
  scheduleReadWhere: () => ({}),
  serviceReadWhere: () => ({}),
  postmortemReadWhere: () => ({}),
  actionItemReadWhere: () => ({}),
}));
vi.mock('@/lib/intelligence/helpers/on-demand', () => ({
  opsHelpersOn: async () => helpersOn,
  phraseOnDemand: (...args: unknown[]) => phraseOnDemand(...args),
  onDemandModelAvailable: async () => aiOn,
}));
let rotationSize = 2;
const COVERAGE = { gapDays: ['2026-12-05'], samePersonHours: [], rotation: { above: 1 } };
let coverage: typeof COVERAGE | null = COVERAGE;
let outcomesFail = false;
vi.mock('@/lib/oncall-load/store', () => ({
  loadScheduleLoad: async () => ({
    windowDays: 28,
    rotationSize,
    rotation: { fairnessIndex: 0.6 },
    people: [
      { name: 'Alice Example', pages: 9, nightPages: 4, weekendPages: 1, vsRotationMean: 1.8 },
      { name: 'Bob Example', pages: 1, nightPages: 0, weekendPages: 0, vsRotationMean: 0.2 },
    ],
  }),
  loadScheduleInsightInput: async () => coverage,
}));
vi.mock('@/lib/escalation/step-outcomes', () => ({
  loadPolicyStepOutcomes: async () => {
    if (outcomesFail) throw new Error('read failed');
    return {
      capped: false,
      steps: [{ step: 0, paged: 10, acked: 4, timedOut: 6, nightPaged: 0, nightTimedOut: 0 }],
    };
  },
}));
let readablePeople = new Set<string>(['alice']);
vi.mock('@/lib/intelligence/ops-insights/producers/escalation-policy', () => ({
  POLICY_STEP_TARGET_SELECT: {},
  policyStepPeople: async (_tx: unknown, steps: unknown[]) => steps.map(() => 'alice'),
}));
vi.mock('@/lib/intelligence/ops-insights/view', () => ({
  readableOpsInsightScopes: async () => readablePeople,
}));
vi.mock('@/lib/intelligence/ops-insights/producers/integration-health', () => ({
  integrationHealthSql: () => 'sql',
}));
vi.mock('@/lib/intelligence/noise-controls/kpis', () => ({
  getNoiseControlKpis: async () => ({
    alerts: 50,
    incidents: 20,
    pagesAvoided: 3,
    shadowWouldAvoid: 0,
  }),
}));
vi.mock('@/lib/intelligence/triage/alert-quality', () => ({
  ALERT_QUALITY_WINDOW_DAYS: 30,
  MIN_INCIDENTS_FOR_QUALITY: 5,
  getAlertQualityLeaderboard: (...args: unknown[]) => leaderboard(...args),
}));
const leaderboard = vi.fn(async (..._args: unknown[]) => [
  {
    serviceId: 's1',
    serviceName: 'Checkout',
    incidents: 20,
    quickResolvedRatio: 0.7,
    neverAcknowledgedRatio: 0.5,
    flappingRatio: 0,
    noiseScore: 0.6,
    flagged: true,
  },
]);

const { announcementDraftAvailable } =
  await import('@/lib/intelligence/helpers/announcement-draft');
const { explainSchedule } = await import('@/lib/intelligence/helpers/schedule-explain');
const { explainPolicy } = await import('@/lib/intelligence/helpers/policy-explain');
const { explainIntegrations } = await import('@/lib/intelligence/helpers/integration-explain');
const { postmortemThemes } = await import('@/lib/intelligence/helpers/postmortem-themes');
const { explainAlertNoise } = await import('@/lib/intelligence/helpers/alert-noise-explain');
const { draftAnnouncement, parseAnnouncementDraft } =
  await import('@/lib/intelligence/helpers/announcement-draft');

const actor = { id: 'u1', status: 'ACTIVE', role: 'ADMIN' } as never;
const factsOf = () => phraseOnDemand.mock.calls[0][1].facts as string;

beforeEach(() => {
  helpersOn = true;
  aiOn = true;
  readablePeople = new Set(['alice']);
  rotationSize = 2;
  coverage = COVERAGE;
  outcomesFail = false;
  phraseOnDemand.mockReset().mockResolvedValue('Phrased.');
  for (const model of Object.values(db))
    if (typeof model === 'object')
      for (const fn of Object.values(model)) (fn as ReturnType<typeof vi.fn>).mockReset();
  db.$queryRaw.mockReset();
});

describe('Explain this rotation', () => {
  it('shows names to the person and sends only shares to the model', async () => {
    db.onCallSchedule.findFirst.mockResolvedValue({ id: 'sc1', name: 'Primary' });
    const result = await explainSchedule(actor, 'sc1');
    expect(result?.detail).toContain('Alice Example took the most: 9 pages (90%)');
    expect(result?.detail).toContain('gaps on 1 of the next 14 days');
    expect(factsOf()).not.toMatch(/Alice|Bob/);
    expect(factsOf()).toContain('Busiest person: 90% of pages');
    expect(phraseOnDemand.mock.calls[0][1]).toMatchObject({ scope: 'user:u1' });
  });

  it('never claims gap-free coverage when coverage could not be read', async () => {
    db.onCallSchedule.findFirst.mockResolvedValue({ id: 'sc1', name: 'Primary' });
    coverage = null;
    const result = await explainSchedule(actor, 'sc1');
    expect(result?.detail).toContain('Coverage could not be checked');
    expect(result?.detail).not.toContain('No coverage gaps');
    expect(factsOf()).toContain('Coverage: unknown');
  });

  it('names nobody as busiest when some members are hidden from the viewer', async () => {
    db.onCallSchedule.findFirst.mockResolvedValue({ id: 'sc1', name: 'Primary' });
    rotationSize = 3;
    const result = await explainSchedule(actor, 'sc1');
    expect(result?.detail).toContain('the 2 of 3 members you can see');
    expect(result?.detail).toContain('across all their schedules');
    expect(result?.detail).not.toContain('took the most');
    expect(factsOf()).not.toContain('Busiest person');
  });

  it('includes actionable next-step links matching gaps and load fairness', async () => {
    db.onCallSchedule.findFirst.mockResolvedValue({ id: 'sc1', name: 'Primary' });
    const result = await explainSchedule(actor, 'sc1');
    expect(result?.links).toEqual(
      expect.arrayContaining([
        { label: 'Add override to fill coverage gap', href: '/schedules/sc1?tab=overrides' },
        { label: 'Inspect load & fairness', href: '/schedules/sc1?tab=load' },
      ])
    );
  });

  it('says nothing for an unreadable schedule or while helpers are off', async () => {
    db.onCallSchedule.findFirst.mockResolvedValue(null);
    expect(await explainSchedule(actor, 'sc1')).toBeNull();
    helpersOn = false;
    expect(await explainSchedule(actor, 'sc1')).toBeNull();
    expect(phraseOnDemand).not.toHaveBeenCalled();
  });
});

const singlePersonPolicy = {
  name: 'Default',
  repeatCount: 0,
  steps: [
    {
      stepOrder: 0,
      delayMinutes: 0,
      targetType: 'USER',
      targetUser: { name: 'Alice Example', email: 'alice@example.com' },
      targetTeam: null,
      targetSchedule: null,
    },
  ],
};

describe('Review this policy', () => {
  it('fails instead of reporting zero activity when outcomes cannot be read', async () => {
    db.escalationPolicy.findUnique.mockResolvedValue(singlePersonPolicy);
    outcomesFail = true;
    await expect(explainPolicy(actor, 'p1')).rejects.toThrow('read failed');
    expect(phraseOnDemand).not.toHaveBeenCalled();
  });

  it('hides a level’s numbers from a reader who may not see that person’s load', async () => {
    db.escalationPolicy.findUnique.mockResolvedValue(singlePersonPolicy);
    db.escalationRule.findMany.mockResolvedValue([{ id: 'r1' }]);
    readablePeople = new Set();
    const result = await explainPolicy(actor, 'p1');
    expect(result?.detail).toContain('performance not shown');
    expect(result?.detail).not.toContain('timed out 60%');
    expect(result?.detail).not.toContain('does not repeat');
    expect(factsOf()).not.toContain('60%');
  });

  it('reports level outcomes and the no-repeat risk without target names in the facts', async () => {
    db.escalationRule.findMany.mockResolvedValue([{ id: 'r1' }]);
    db.escalationPolicy.findUnique.mockResolvedValue({
      name: 'Default',
      repeatCount: 0,
      steps: [
        {
          stepOrder: 0,
          delayMinutes: 0,
          targetType: 'USER',
          targetUser: { name: 'Alice Example', email: 'alice@example.com' },
          targetTeam: null,
          targetSchedule: null,
        },
      ],
    });
    const result = await explainPolicy(actor, 'p1');
    expect(result?.detail).toContain(
      'Level 1 (first): Alice Example; paged 10×, acknowledged 40%, timed out 60%'
    );
    expect(result?.detail).toContain('Only one person is paged');
    expect(result?.detail).toContain('does not repeat');
    expect(factsOf()).not.toMatch(/Alice|alice@/);
    expect(factsOf()).toContain('targets one person');
  });
});

describe('Why no alerts?', () => {
  it('names a turned-off source and failed deliveries', async () => {
    db.service.findFirst.mockResolvedValue({
      name: 'Checkout',
      integrations: [
        { id: 'i1', name: 'Datadog', type: 'DATADOG', enabled: false },
        { id: 'i2', name: 'Grafana', type: 'GRAFANA', enabled: true },
      ],
    });
    db.$queryRaw.mockResolvedValue([
      { lastAlertAt: new Date(Date.now() - 72 * 3_600_000), last24h: 0, priorWeek: 70 },
    ]);
    db.inboundDelivery.groupBy.mockResolvedValue([{ integrationId: 'i2', _count: { _all: 4 } }]);
    db.inboundDelivery.count.mockResolvedValue(0);
    const result = await explainIntegrations(actor, 's1');
    expect(result?.detail).toContain('2 alert source(s) connected, 1 turned off');
    expect(result?.detail).toContain('Grafana (GRAFANA): 4 failed delivery(ies)');
    expect(result?.detail).toContain(
      'Last alert 3 days ago; 0 in the last 24 hours vs about 10 a day'
    );
  });

  it('says so when no source is connected', async () => {
    db.service.findFirst.mockResolvedValue({ name: 'Checkout', integrations: [] });
    db.$queryRaw.mockResolvedValue([{ lastAlertAt: null, last24h: 0, priorWeek: 0 }]);
    const result = await explainIntegrations(actor, 's1');
    expect(result?.detail).toContain('No alert source is connected');
    expect(db.inboundDelivery.groupBy).not.toHaveBeenCalled();
  });

  it('states explicitly that every source is on and nothing failed', async () => {
    db.service.findFirst.mockResolvedValue({
      name: 'Checkout',
      integrations: [{ id: 'i1', name: 'Datadog', type: 'DATADOG', enabled: true }],
    });
    db.$queryRaw.mockResolvedValue([{ lastAlertAt: new Date(), last24h: 5, priorWeek: 35 }]);
    db.inboundDelivery.groupBy
      .mockResolvedValueOnce([]) // failed in the last 24 hours
      .mockResolvedValueOnce([{ integrationId: 'i1', _count: { _all: 12 } }]); // recorded lately
    db.inboundDelivery.count.mockResolvedValue(0);
    const result = await explainIntegrations(actor, 's1');
    expect(result?.detail).toContain('1 alert source(s) connected, all turned on');
    expect(result?.detail).toContain('No delivery failed in the last 24 hours and none is waiting');
  });

  it('does not call untracked deliveries healthy', async () => {
    db.service.findFirst.mockResolvedValue({
      name: 'Checkout',
      integrations: [
        { id: 'i1', name: 'Datadog', type: 'DATADOG', enabled: true },
        { id: 'i2', name: 'Webhook', type: 'WEBHOOK', enabled: true },
      ],
    });
    db.$queryRaw.mockResolvedValue([{ lastAlertAt: null, last24h: 0, priorWeek: 0 }]);
    db.inboundDelivery.count.mockResolvedValue(0);

    db.inboundDelivery.groupBy.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    let result = await explainIntegrations(actor, 's1');
    expect(result?.detail).not.toContain('No delivery failed');
    expect(result?.detail).toContain('a failed delivery cannot be ruled out');

    db.inboundDelivery.groupBy
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ integrationId: 'i1', _count: { _all: 3 } }]);
    result = await explainIntegrations(actor, 's1');
    expect(result?.detail).toContain('recorded for only 1 of 2 turned-on source(s)');
  });
});

describe('Find recurring themes', () => {
  it('sends titles and root causes, never owners, and counts overdue items', async () => {
    db.postmortem.findMany.mockResolvedValue([
      {
        title: 'DB failover',
        rootCause: 'Connection pool exhausted',
        incident: { service: { name: 'Checkout' } },
      },
      {
        title: 'Slow checkout',
        rootCause: 'Connection pool too small',
        incident: { service: { name: 'Checkout' } },
      },
    ]);
    db.actionItem.count.mockResolvedValue(2);
    db.actionItem.findMany.mockResolvedValue([
      {
        title: 'Raise pool size',
        priority: 'HIGH',
        dueDate: new Date(Date.now() - 5 * 86_400_000),
      },
    ]);
    const result = await postmortemThemes(actor);
    expect(result?.detail).toContain(
      '2 postmortem(s) in the last 90 days you can read; most on Checkout (2)'
    );
    expect(result?.detail).toContain('2 follow-up action item(s) are overdue');
    expect(factsOf()).toContain('root cause: Connection pool exhausted');
    expect(db.actionItem.findMany.mock.calls[0][0].select).not.toHaveProperty('owner');
    // Free text can name people: only a provider cleared for Personal data may read it.
    expect(phraseOnDemand.mock.calls[0][1]).toMatchObject({ dataClass: 'PERSONAL' });
  });

  it('includes business services and summarises a long service list', async () => {
    db.statusPage.findUnique.mockResolvedValue({ name: 'Public' });
    db.service.findMany.mockResolvedValue(
      Array.from({ length: 40 }, (_, index) => ({ name: `svc-${index}` }))
    );
    db.businessService.findMany.mockResolvedValue([{ name: 'Online store' }]);
    await draftAnnouncement(actor, {
      statusPageId: 'sp1',
      type: 'INCIDENT',
      notes: 'checkout errors',
      serviceIds: Array.from({ length: 40 }, (_, index) => `s${index}`),
      businessServiceIds: ['b1'],
    });
    expect(factsOf()).toContain('Affected business services: Online store');
    expect(factsOf()).toContain('svc-29 and 10 more (40 in total)');
    expect(factsOf()).not.toContain('svc-30');
  });

  it('says nothing with no postmortems and no overdue items', async () => {
    db.postmortem.findMany.mockResolvedValue([]);
    db.actionItem.count.mockResolvedValue(0);
    db.actionItem.findMany.mockResolvedValue([]);
    expect(await postmortemThemes(actor)).toBeNull();
  });
});

describe('Why is this source noisy?', () => {
  it('explains a ranked service with its ratios and repeats', async () => {
    db.alert.groupBy.mockResolvedValue([{ dedupKey: 'disk-full', _count: { _all: 12 } }]);
    const result = await explainAlertNoise(actor, 's1');
    expect(result?.detail).toContain(
      'Checkout: last 30 days: 20 incidents, 70% closed within 5 minutes'
    );
    expect(result?.detail).toContain('disk-full (12×)');
    // Keys can come from free alert text: the person sees them, the model gets counts only.
    expect(factsOf()).not.toContain('disk-full');
    expect(factsOf()).toContain('12×');
    // Scored on its own, not looked up in the truncated top rows.
    expect(leaderboard.mock.calls[0][3]).toBe('s1');
  });

  it('refuses a service the person cannot read', async () => {
    db.service.findFirst.mockResolvedValue(null);
    expect(await explainAlertNoise(actor, 'hidden')).toBeNull();
    expect(phraseOnDemand).not.toHaveBeenCalled();
  });
});

describe('Draft an announcement', () => {
  it('parses the model answer into a title and message', () => {
    expect(parseAnnouncementDraft('Title: DB upgrade\nMessage: Checkout may be slow.')).toEqual({
      title: 'DB upgrade',
      message: 'Checkout may be slow.',
    });
    expect(parseAnnouncementDraft('Sure! Here is a draft.')).toBeNull();
  });

  it('is offered only when a model can take the request', async () => {
    expect(await announcementDraftAvailable()).toBe(true);
    aiOn = false;
    expect(await announcementDraftAvailable()).toBe(false);
  });

  it('drafts from the notes and the chosen services', async () => {
    db.statusPage.findUnique.mockResolvedValue({ name: 'Public' });
    db.service.findMany.mockResolvedValue([{ name: 'Checkout' }]);
    phraseOnDemand.mockResolvedValue(
      'Title: Maintenance\nMessage: Checkout may be slow on Sunday.'
    );
    const result = await draftAnnouncement(actor, {
      statusPageId: 'sp1',
      type: 'MAINTENANCE',
      notes: 'db upgrade sunday',
      serviceIds: ['s1'],
    });
    expect(result).toEqual({ title: 'Maintenance', message: 'Checkout may be slow on Sunday.' });
    expect(factsOf()).toContain('Affected services: Checkout');
    expect(factsOf()).toContain('Kind: scheduled maintenance');
    expect(phraseOnDemand.mock.calls[0][1]).toMatchObject({ dataClass: 'PERSONAL' });
  });
});
