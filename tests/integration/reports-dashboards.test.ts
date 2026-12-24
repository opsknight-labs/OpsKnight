import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const enqueued = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const failures = vi.hoisted(() => ({ next: 0 }));
vi.mock('@/lib/notification-control-plane', async importOriginal => ({
  ...(await importOriginal<object>()),
  enqueueCentralNotification: vi.fn(async (input: Record<string, unknown>) => {
    if (failures.next > 0) {
      failures.next -= 1;
      throw new Error('queue unavailable');
    }
    enqueued.push(input);
    return { id: `n${enqueued.length}` };
  }),
}));

const ai = vi.hoisted(() => ({
  on: false,
  calls: [] as Array<{ actorId: string; facts: string }>,
}));
vi.mock('@/lib/intelligence/helpers/on-demand', async importOriginal => ({
  ...(await importOriginal<object>()),
  opsHelpersOn: async () => ai.on,
}));
vi.mock('@/lib/intelligence/helpers/dashboard-summary', async importOriginal => ({
  ...(await importOriginal<object>()),
  scheduleSummary: vi.fn(async (actor: { id: string }, facts: string) => {
    ai.calls.push({ actorId: actor.id, facts });
    return 'Incidents held steady this period.';
  }),
}));

import type { AuthorizationActor } from '@/lib/authorization-policy';
import { createAnalyticsContext, getAnalyticsSection, parseAnalyticsParams } from '@/lib/analytics';
import { resetAnalyticsCacheForTests } from '@/lib/analytics/cache';
import { createDashboard, getDashboard, saveDashboard } from '@/lib/reports/dashboards';
import { resolveWidgets } from '@/lib/reports/resolve';
import { runDueSchedules, upsertSchedule } from '@/lib/reports/schedules';
import {
  createShareLink,
  resolveSharedDashboard,
  revokeShareLink,
  setShareLinksEnabled,
} from '@/lib/reports/share-links';
import {
  createTestService,
  createTestTeam,
  createTestUser,
  resetDatabase,
  testPrisma,
} from '../helpers/test-db';

const describeIfRealDB =
  process.env.VITEST_USE_REAL_DB === '1' || process.env.CI ? describe : describe.skip;

const MIN = 60_000;
const HOUR = 60 * MIN;

const actorOf = (
  user: { id: string; role: string },
  teamIds: string[] = []
): AuthorizationActor => ({
  id: user.id,
  role: user.role as AuthorizationActor['role'],
  status: 'ACTIVE',
  teamIds,
});

async function seedIncidents(serviceId: string, count: number, ackMinutes = 2) {
  const now = Date.now();
  await testPrisma.incident.createMany({
    data: Array.from({ length: count }, (_, index) => ({
      title: `incident ${index}`,
      serviceId,
      status: 'RESOLVED' as const,
      urgency: 'HIGH' as const,
      createdAt: new Date(now - (index + 1) * HOUR),
      acknowledgedAt: new Date(now - (index + 1) * HOUR + ackMinutes * MIN),
      resolvedAt: new Date(now - (index + 1) * HOUR + 30 * MIN),
    })),
  });
}

const widget = (id: string, metricKey: string, extra: Record<string, unknown> = {}) => ({
  id,
  metricKey,
  title: null,
  position: { x: 0, y: 0, w: 3, h: 2 },
  config: {},
  ...extra,
});

describeIfRealDB('report dashboards (database)', { timeout: 90_000 }, () => {
  beforeEach(async () => {
    await resetDatabase();
    resetAnalyticsCacheForTests();
    enqueued.length = 0;
  }, 60_000);

  afterAll(async () => {
    await testPrisma.$disconnect();
  });

  it('shows exactly the Reports overview numbers for the same filters', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const service = await createTestService('parity');
    await seedIncidents(service.id, 9);
    const actor = actorOf(admin);
    const results = await resolveWidgets(actor, 'range=7d', [
      widget('a', 'incidents'),
      widget('b', 'mttaP50'),
      widget('c', 'ackSla'),
      widget('d', 'serviceTable'),
    ]);
    const kpis = await getAnalyticsSection(
      await createAnalyticsContext(actor, parseAnalyticsParams({ range: '7d' })),
      'kpis'
    );
    const value = (id: string) => {
      // eslint-disable-next-line security/detect-object-injection -- test widget ids
      const result = results[id];
      return result.ok && result.data.kind === 'number' ? result.data.value : undefined;
    };
    expect(value('a')).toBe(kpis.current.incidents);
    expect(value('a')).toBe(9);
    expect(value('b')).toBe(kpis.current.mttaP50);
    expect(value('c')).toBe(kpis.current.ackSla);
    const table = results.d;
    expect(table.ok && table.data.kind === 'table' && table.data.rows[0]?.cells.incidents).toBe(9);
  });

  it('scopes every widget to what the viewer may read, and gates workspace-wide metrics', async () => {
    const teamA = await createTestTeam('a');
    const teamB = await createTestTeam('b');
    const serviceA = await createTestService('svc-a', teamA.id);
    const serviceB = await createTestService('svc-b', teamB.id);
    await seedIncidents(serviceA.id, 3);
    await seedIncidents(serviceB.id, 5);
    const member = await createTestUser({ role: 'USER' });
    await testPrisma.teamMember.create({ data: { userId: member.id, teamId: teamA.id } });
    const admin = await createTestUser({ role: 'ADMIN' });

    const scoped = await resolveWidgets(actorOf(member, [teamA.id]), 'range=7d', [
      widget('n', 'incidents'),
      widget('m', 'mcpCalls'),
    ]);
    const all = await resolveWidgets(actorOf(admin), 'range=7d', [widget('n', 'incidents')]);
    expect(scoped.n.ok && scoped.n.data.kind === 'number' && scoped.n.data.value).toBe(3);
    expect(all.n.ok && all.n.data.kind === 'number' && all.n.data.value).toBe(8);
    expect(scoped.m).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('filters by business service through its member services', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const member = await createTestService('member');
    const other = await createTestService('other');
    await seedIncidents(member.id, 4);
    await seedIncidents(other.id, 6);
    const business = await testPrisma.businessService.create({
      data: { name: `checkout-${Date.now()}`, members: { create: [{ serviceId: member.id }] } },
    });
    const results = await resolveWidgets(actorOf(admin), `range=7d&bs=${business.id}`, [
      widget('n', 'incidents'),
    ]);
    expect(results.n.ok && results.n.data.kind === 'number' && results.n.data.value).toBe(4);
  });

  it('refuses a save based on an old revision instead of overwriting', async () => {
    const owner = await createTestUser({ role: 'USER' });
    const actor = actorOf(owner);
    const { id } = await createDashboard(actor, { name: 'Ops', widgets: [] });
    const loaded = (await getDashboard(actor, id))!;
    const fields = {
      name: 'Ops',
      widgets: [
        { metricKey: 'incidents', title: null, position: { x: 0, y: 0, w: 3, h: 2 }, config: {} },
      ],
    };
    const first = await saveDashboard(actor, id, fields, loaded.revision);
    expect(first.revision).toBeGreaterThan(loaded.revision);
    await expect(saveDashboard(actor, id, fields, loaded.revision)).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    // Another person can read a shared dashboard but never change it.
    const stranger = await createTestUser({ role: 'USER' });
    await expect(saveDashboard(actorOf(stranger), id, fields, null)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
  });

  it('serves a public link as its creator, without private widgets, until revoked or turned off', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const service = await createTestService('wall');
    await seedIncidents(service.id, 2);
    const actor = actorOf(admin);
    const { id } = await createDashboard(actor, {
      name: 'Wallboard',
      widgets: [
        { metricKey: 'incidents', title: null, position: { x: 0, y: 0, w: 3, h: 2 }, config: {} },
        {
          metricKey: 'responderLoad',
          title: null,
          position: { x: 3, y: 0, w: 9, h: 4 },
          config: {},
        },
        { metricKey: 'mcpCalls', title: null, position: { x: 0, y: 4, w: 3, h: 2 }, config: {} },
      ],
    });

    await expect(createShareLink(actor, id, 7)).rejects.toMatchObject({
      code: 'RESOURCE_CONFLICT',
    });
    await setShareLinksEnabled(actor, true);
    const link = await createShareLink(actor, id, 7);
    const shared = await resolveSharedDashboard(link.token);
    expect(shared?.widgets.map(item => item.metricKey)).toEqual(['incidents']);
    expect(shared?.hidden).toBe(2);
    expect(await resolveSharedDashboard(`${link.token}x`)).toBeNull();

    await revokeShareLink(actor, link.id);
    expect(await resolveSharedDashboard(link.token)).toBeNull();

    const second = await createShareLink(actor, id, 7);
    await setShareLinksEnabled(actor, false);
    expect(await resolveSharedDashboard(second.token)).toBeNull();
  });

  it('emails each recipient their own numbers and skips people who cannot open the dashboard', async () => {
    const owner = await createTestUser({ role: 'ADMIN', email: `owner-${Date.now()}@example.com` });
    const outsider = await createTestUser({
      role: 'USER',
      email: `outsider-${Date.now()}@example.com`,
    });
    const service = await createTestService('sched');
    await seedIncidents(service.id, 3);
    const actor = actorOf(owner);
    const { id } = await createDashboard(actor, {
      name: 'Weekly',
      widgets: [
        { metricKey: 'incidents', title: null, position: { x: 0, y: 0, w: 3, h: 2 }, config: {} },
      ],
    });
    const schedule = await upsertSchedule(actor, id, null, {
      cadence: 'DAILY',
      hour: 8,
      timeZone: 'UTC',
      recipientUserIds: [owner.id, outsider.id],
    });
    await testPrisma.reportSchedule.update({
      where: { id: schedule.id },
      data: { nextRunAt: new Date(Date.now() - MIN) },
    });

    const first = await runDueSchedules(new Date());
    expect(first).toMatchObject({ ran: 1, sent: 1, skipped: 1, failed: 0 });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({ recipientId: owner.id, channel: 'EMAIL' });
    expect(String((enqueued[0].payload as { html: string }).html)).toContain('Weekly');

    // The run was claimed: running again immediately sends nothing.
    expect(await runDueSchedules(new Date())).toMatchObject({ ran: 0 });
    const row = await testPrisma.reportSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(row.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(row.lastStatus).toBe('SENT');
  });

  it('adds the opt-in AI summary from each recipient’s own numbers, only while AI helpers are on', async () => {
    const owner = await createTestUser({ role: 'ADMIN', email: `ai-${Date.now()}@example.com` });
    const actor = actorOf(owner);
    const { id } = await createDashboard(actor, {
      name: 'AI weekly',
      widgets: [
        { metricKey: 'incidents', title: null, position: { x: 0, y: 0, w: 3, h: 2 }, config: {} },
      ],
    });
    const schedule = await upsertSchedule(actor, id, null, {
      cadence: 'DAILY',
      hour: 8,
      timeZone: 'UTC',
      recipientUserIds: [owner.id],
      aiSummary: true,
    });
    const due = () =>
      testPrisma.reportSchedule.update({
        where: { id: schedule.id },
        data: { nextRunAt: new Date(Date.now() - MIN), pendingRunAt: null },
      });

    ai.on = true;
    ai.calls.length = 0;
    await due();
    await runDueSchedules(new Date());
    const html = String((enqueued.at(-1)?.payload as { html: string }).html);
    expect(html).toContain('AI summary');
    expect(html).toContain('Incidents held steady this period.');
    // Written as the recipient, from the numbers in that recipient's email.
    expect(ai.calls).toEqual([{ actorId: owner.id, facts: expect.stringContaining('AI weekly') }]);

    ai.on = false;
    ai.calls.length = 0;
    await due();
    await runDueSchedules(new Date(Date.now() + 2 * MIN));
    expect(String((enqueued.at(-1)?.payload as { html: string }).html)).not.toContain('AI summary');
    expect(ai.calls).toHaveLength(0);
  });

  it('retries a failed run for the same slot, without a new delivery key', async () => {
    const owner = await createTestUser({ role: 'ADMIN', email: `retry-${Date.now()}@example.com` });
    const actor = actorOf(owner);
    const { id } = await createDashboard(actor, {
      name: 'Retry',
      widgets: [
        { metricKey: 'incidents', title: null, position: { x: 0, y: 0, w: 3, h: 2 }, config: {} },
      ],
    });
    const schedule = await upsertSchedule(actor, id, null, {
      cadence: 'DAILY',
      hour: 8,
      timeZone: 'UTC',
      recipientUserIds: [owner.id],
    });
    const slot = new Date(Date.now() - MIN);
    await testPrisma.reportSchedule.update({
      where: { id: schedule.id },
      data: { nextRunAt: slot },
    });

    failures.next = 1;
    const now = new Date();
    expect(await runDueSchedules(now)).toMatchObject({ failed: 1 });
    const failed = await testPrisma.reportSchedule.findUniqueOrThrow({
      where: { id: schedule.id },
    });
    expect(failed).toMatchObject({ lastStatus: 'FAILED', failedAttempts: 1, pendingRunAt: slot });
    expect(failed.nextRunAt.getTime()).toBe(now.getTime() + 10 * MIN);

    expect(await runDueSchedules(new Date(now.getTime() + 11 * MIN))).toMatchObject({ sent: 1 });
    expect(enqueued.at(-1)?.eventKey).toBe(
      `report-schedule:${schedule.id}:${slot.toISOString()}:${owner.id}`
    );
    const done = await testPrisma.reportSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(done).toMatchObject({ lastStatus: 'SENT', failedAttempts: 0, pendingRunAt: null });
  });

  it('migrates pre-catalog dashboards onto catalog keys and the 12-column grid', async () => {
    const owner = await createTestUser({ role: 'USER' });
    const legacy = await testPrisma.dashboard.create({
      data: {
        name: 'Old',
        userId: owner.id,
        layout: { columns: 4, rowHeight: 120 },
        config: { timeRange: 30, refreshInterval: 60 },
        widgets: {
          create: [
            {
              widgetType: 'metric',
              metricKey: 'unassignedActive',
              title: 'Unassigned incidents',
              position: { x: 1, y: 0, w: 1, h: 1 },
              config: {},
            },
            {
              widgetType: 'gauge',
              metricKey: 'ackCompliance',
              position: { x: 2, y: 0, w: 1, h: 1 },
              config: { targetSla: 90 },
            },
            {
              widgetType: 'chart',
              metricKey: 'trendSeries',
              position: { x: 0, y: 1, w: 2, h: 2 },
              config: { chartType: 'mttaVsMttr' },
            },
          ],
        },
      },
    });
    // The test database already contains the snapshot table. Exercise the data
    // portion of the upgrade before the original catalog migration.
    const preserve = readFileSync(
      'prisma/migrations/20261216095900_preserve_legacy_report_metrics/migration.sql',
      'utf8'
    );
    const sql = (
      preserve.slice(preserve.indexOf('INSERT INTO')) +
      '\n' +
      readFileSync('prisma/migrations/20261216100000_report_catalog_widgets/migration.sql', 'utf8')
    )
      .replace(/^--.*$/gm, '')
      .split(/;\s*\n/)
      .map(statement => statement.trim())
      .filter(Boolean);
    await testPrisma.$transaction(async tx => {
      for (const statement of sql) await tx.$executeRawUnsafe(statement);
    });

    const dashboard = (await getDashboard(actorOf(owner), legacy.id))!;
    expect(dashboard.filters).toBe('');
    expect(dashboard.showMigrationNotice).toBe(true);
    const byKey = Object.fromEntries(dashboard.widgets.map(item => [item.metricKey, item]));
    expect(byKey.openNow).toBeUndefined();
    expect(byKey.note.config.text).toContain('unassignedActive');
    expect(byKey.note.title).toBe('Metric needs review');
    const saved = await testPrisma.dashboardMigrationSnapshot.findUniqueOrThrow({
      where: { dashboardId: legacy.id },
    });
    expect(saved.original).toMatchObject({
      config: { timeRange: 30, refreshInterval: 60 },
      widgets: expect.arrayContaining([
        expect.objectContaining({
          metricKey: 'unassignedActive',
          title: 'Unassigned incidents',
        }),
      ]),
    });
    expect(byKey.ackSla.config).toMatchObject({ viz: 'gauge', target: 90 });
    expect(byKey.responseTimes.config).toMatchObject({ viz: 'line' });
    expect(byKey.responseTimes.position.w).toBe(6);
    const stored = await testPrisma.dashboard.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(stored.config).toMatchObject({ metricsVersion: 2 });
  });
});
