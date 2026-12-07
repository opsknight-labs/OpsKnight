import { transformUptimeKumaToEvent } from '@/lib/integrations/uptime-kuma';
import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import {
  DEFAULT_POLICY_DEFINITION,
  INTELLIGENCE_SETTINGS_DEFAULTS,
} from '@/lib/intelligence/contract';
import { breakers, invalidateGatewayCache } from '@/lib/intelligence/ai/gateway';
import { updateAiRouting } from '@/lib/intelligence/ai/routing-settings';
import { getAiSettings, saveAiProvider, updateAiSettings } from '@/lib/intelligence/ai/settings';
import { publishPolicyVersion } from '@/lib/intelligence/settings/service';
import { updateSquireServicePolicy } from '@/lib/intelligence/memory/settings';
import {
  proactiveSubject,
  runProactiveJob,
  scanProactiveWork,
} from '@/lib/intelligence/memory/proactive';
import { resolveUserActor } from '@/lib/authorization-actors';
import { getProactiveNotesForActor } from '@/lib/intelligence/memory/proactive-view';
import {
  savePolicy,
  resetAutoInvestigationCache,
} from '@/lib/intelligence/auto-investigation/policy';
import { runAutoInvestigation } from '@/lib/intelligence/auto-investigation/run';
import { scanAutoInvestigations } from '@/lib/intelligence/auto-investigation/scan';
import { resetEvidenceCache } from '@/lib/intelligence/auto-investigation/evidence';
import { simulatePolicy } from '@/lib/intelligence/auto-investigation/simulate';
import { saveBinding } from '@/lib/intelligence/auto-investigation/bindings';
import {
  canRequestInvestigationRerun,
  requestAutoInvestigationRerun,
} from '@/lib/intelligence/auto-investigation/rerun';
import { WORK_KINDS } from '@/lib/intelligence/jobs/work-queue';
import type { ConnectorAdapter } from '@/lib/intelligence/connectors/adapters';
import { ConnectorError } from '@/lib/intelligence/connectors/http';
import { summarizeSeries } from '@/lib/intelligence/connectors/normalize';
import { decrypt } from '@/lib/encryption';
import { startFakeModel, type FakeServer } from '../../helpers/fake-model-server';
import {
  createTestIncident,
  createTestService,
  createTestTeam,
  createTestUser,
  resetDatabase,
  testPrisma as db,
} from '../../helpers/test-db';

type Body = { messages?: Array<{ role: string; content: unknown }> };

let model: FakeServer;
beforeAll(async () => {
  model = await startFakeModel();
});
afterAll(async () => {
  await model.close();
});

beforeEach(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'))
    throw new Error('Dedicated test DB required');
  await resetDatabase();
  model.requests.length = 0;
  model.script = [];
  invalidateGatewayCache();
  resetAutoInvestigationCache();
  resetEvidenceCache();
});

const budget = { maxDbMs: 5_000 };
const MIN = 60_000;
const past = (ms: number) => new Date(Date.now() - ms);
const allText = (body: Body) =>
  (body.messages ?? [])
    .map(message =>
      typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '')
    )
    .join('\n');

/** A Datadog stand-in: error counts four times last week's, so the pack shows a delta. */
const reads: string[] = [];
const fakeDatadog: ConnectorAdapter = {
  async test() {},
  // Raw points too, so the pack can compare before and after the incident opened.
  async series(_context, query) {
    reads.push(query.query);
    const lastWeek = query.window.end.getTime() < Date.now() - 86_400_000;
    const onset = Date.now() - 5 * MIN;
    const start = query.window.start.getTime();
    return [
      {
        labels: { metric: 'trace.http.request.errors' },
        points: Array.from({ length: 12 }, (_, i) => {
          const at = start + i * 5 * MIN;
          return [at, lastWeek ? 5 : at >= onset ? 40 : 5 + (i % 2)] as [number, number];
        }),
      },
    ];
  },
  async metrics(_context, query) {
    reads.push(query.query);
    const lastWeek = query.window.end.getTime() < Date.now() - 86_400_000;
    const value = lastWeek ? 5 : 20;
    return summarizeSeries(query.query, query.window, [
      {
        labels: { metric: 'trace.http.request.errors' },
        points: [
          [query.window.start.getTime(), value],
          [query.window.end.getTime(), value],
        ],
      },
    ]);
  },
  async logs(_context, query) {
    reads.push(query.query);
    return {
      kind: 'logs',
      query: query.query,
      window: { start: query.window.start.toISOString(), end: query.window.end.toISOString() },
      matched: 2,
      lines: [
        { at: null, text: 'Timeout calling payments after 3000 ms' },
        { at: null, text: 'Timeout calling payments after 3100 ms' },
      ],
      truncated: false,
    };
  },
};
const deps = { adapters: { DATADOG: fakeDatadog }, admit: async () => true };
const run = (incidentId: string, generation = 1) =>
  runAutoInvestigation({ subjectKey: incidentId, generation }, budget, undefined, deps);
const runAutoInvestigationWith = (
  incidentId: string,
  with_: Parameters<typeof runAutoInvestigation>[3]
) => runAutoInvestigation({ subjectKey: incidentId, generation: 1 }, budget, undefined, with_);

async function setup(options: { ai?: boolean; investigationMode?: boolean } = {}) {
  reads.length = 0;
  const admin = await createTestUser({ role: 'ADMIN' });
  const audit = { actorId: admin.id, source: 'UI' as const };
  await publishPolicyVersion(
    {},
    { mode: 'SUGGEST', definition: DEFAULT_POLICY_DEFINITION, expectedHeadVersion: 0 },
    audit
  );
  await db.intelligenceSettings.create({
    data: { id: 'default', ...INTELLIGENCE_SETTINGS_DEFAULTS, enabled: true },
  });
  if (options.ai) {
    await updateAiSettings(
      {
        enabled: true,
        squireEnabled: true,
        squireName: 'Pip',
        allowExternalFallback: false,
        requestsPerMinutePerUser: 200,
        dailyTokenBudget: 1_000_000,
        maxOutputTokens: 512,
        requestTimeoutMs: 10_000,
        allowedDataRegions: [],
        expectedRevision: 0,
      },
      audit
    );
    const provider = await saveAiProvider(
      null,
      {
        name: 'Local',
        kind: 'OPENAI_COMPATIBLE',
        model: 'm',
        baseUrl: model.url,
        apiKey: 'k',
        enabled: true,
        isExternal: false,
        maxDataClass: 'PERSONAL',
        allowPrivateNetwork: true,
        priority: 1,
      },
      audit
    );
    breakers.recordSuccess(provider.id);
    await updateAiRouting(
      {
        squireInvestigationEnabled: options.investigationMode ?? true,
        capabilityRouting: {},
        expectedRevision: (await getAiSettings()).revision,
      },
      audit
    );
    invalidateGatewayCache();
  }
  const team = await createTestTeam('Checkout team');
  const service = await createTestService('Checkout', team.id);
  const member = await createTestUser({ role: 'USER' });
  await db.teamMember.create({ data: { userId: member.id, teamId: team.id, role: 'MEMBER' } });
  const alert = (incidentId: string) =>
    db.alert.create({
      data: {
        serviceId: service.id,
        incidentId,
        severity: 'critical',
        labels: { 'labels.env': 'prod' },
        payload: {
          summary: 'Checkout errors',
          source: 'Datadog',
          severity: 'critical',
          custom_details: { tags: 'service:checkout,env:prod' },
        },
      },
    });
  const high = await createTestIncident('Checkout 500s', service.id, {
    teamId: team.id,
    urgency: 'HIGH',
    createdAt: past(5 * MIN),
  });
  const low = await createTestIncident('Checkout slow', service.id, {
    teamId: team.id,
    urgency: 'LOW',
    createdAt: past(5 * MIN),
  });
  await Promise.all([alert(high.id), alert(low.id)]);
  await db.changeEvent.create({
    data: {
      serviceId: service.id,
      source: 'ci',
      kind: 'DEPLOY',
      summary: 'Checkout release 42',
      occurredAt: past(10 * MIN),
    },
  });
  const connection = await db.observabilityConnection.create({
    data: { name: 'Datadog', kind: 'DATADOG', baseUrl: 'https://api.datadoghq.com', enabled: true },
  });
  return { admin, audit, team, service, member, high, low, connection };
}

const policy = (
  audit: { actorId: string; source: 'UI' },
  mode: 'OFF' | 'SHADOW' | 'ON',
  rules: unknown[],
  expectedRevision = 0,
  scopeKey = 'WORKSPACE'
) =>
  savePolicy(
    {
      scopeKey,
      mode,
      inheritParent: true,
      definition: { rules },
      expectedRevision,
      // Most tests start ON directly; the promotion gate has its own test.
      skipShadowCheck: true,
    },
    audit
  );

const rule = (id: string, match: unknown, action: Record<string, unknown>) => ({
  id,
  label: id,
  match,
  action: { startDelaySeconds: 0, ...action },
});

/** Section ids are positions in the pack ([s3]): look them up by label in the request the model got. */
const refOf = (label: string) => {
  const text = allText(model.requests.at(-1)!.body as Body);
  const at = text.indexOf(`${label} [s`);
  return at < 0 ? 'none' : (/^\[(s\d+)\]/.exec(text.slice(at + label.length + 1))?.[1] ?? 'none');
};

function scriptSummary() {
  model.script = {
    shift: () => ({
      content: JSON.stringify({
        headline: 'Request errors quadrupled; logs show payment timeouts.',
        hypotheses: [
          {
            title: 'Payment dependency timeouts',
            explanation: 'Request errors rose 300% against last week; logs show payment timeouts.',
            confidence: 0.75,
            evidence: [refOf('Request errors (Datadog)'), refOf('Error logs (Datadog)')],
          },
        ],
        nextChecks: ['Verify the failing payment dependency'],
        inconclusive: false,
      }),
    }),
    length: 0,
  } as unknown as FakeServer['script'];
}

function scriptInvestigation() {
  model.script = {
    shift: () => {
      const text = allText(model.requests.at(-1)!.body as Body);
      if (text.includes('You are planning an incident investigation'))
        return { content: JSON.stringify({ thought: 'Enough', calls: [], done: true }) };
      const handle = /(?<=- )E\d+(?=:)/.exec(text.split('Evidence:')[0])?.[0];
      return {
        content: JSON.stringify({
          summary: 'The payment timeouts follow release 42.',
          hypotheses: [
            {
              title: 'Release 42 introduced payment timeouts',
              explanation: 'Evidence shows the error spike after the deploy.',
              confidence: 0.7,
              support: 'supported',
              evidence: handle ? [handle] : [],
            },
          ],
          nextChecks: ['Roll back'],
        }),
      };
    },
    length: 0,
  } as unknown as FakeServer['script'];
}

describe('squire auto-investigation', () => {
  it('does nothing until a policy is configured', async () => {
    const { high } = await setup();
    expect(await scanAutoInvestigations(budget)).toBe(0);
    expect(await run(high.id)).toBe('skipped');
    expect(
      await db.autoInvestigationDecision.findFirst({ where: { incidentId: high.id } })
    ).toMatchObject({
      outcome: 'NO_POLICY',
      depth: 'NONE',
    });
  });

  it('in shadow mode records what would run and its estimate, and runs nothing', async () => {
    const { audit, high, low } = await setup({ ai: true });
    await policy(audit, 'SHADOW', [
      rule('high', { urgency: { in: ['HIGH'] } }, { depth: 'INVESTIGATE' }),
      rule('low', { urgency: { in: ['LOW'] } }, { depth: 'EVIDENCE' }),
    ]);
    expect(await scanAutoInvestigations(budget)).toBe(2);
    expect(await run(high.id)).toBe('shadow');
    expect(await run(low.id)).toBe('shadow');
    const decisions = await db.autoInvestigationDecision.findMany({ orderBy: { depth: 'asc' } });
    expect(decisions.map(d => [d.ruleId, d.mode, d.depth])).toEqual([
      ['low', 'SHADOW', 'EVIDENCE'],
      ['high', 'SHADOW', 'INVESTIGATE'],
    ]);
    expect(decisions.find(d => d.ruleId === 'high')!.estimatedCostMicros).toBeGreaterThan(0);
    expect(await db.squireProactiveNote.count()).toBe(0);
    expect(model.requests).toHaveLength(0);
    // A second pass finds nothing new.
    await db.intelligenceWorkItem.deleteMany();
    expect(await scanAutoInvestigations(budget)).toBe(0);
  });

  it('gathers deterministic evidence with no model, from the alert’s service when nothing is bound', async () => {
    const { audit, high, member } = await setup();
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    expect(await run(high.id)).toBe('ran');
    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'EVIDENCE' } },
    });
    const pack = note.content as {
      resolution: { service: string; env: string };
      sections: Array<{
        recipeId: string;
        binding: string;
        metric?: { deltaPct: number };
        summary: string;
      }>;
    };
    expect(pack.resolution).toMatchObject({ service: 'checkout', env: 'prod' });
    expect(reads).toContain('sum:trace.http.request.errors{service:checkout,env:prod}.as_count()');
    const errors = pack.sections.find(section => section.recipeId === 'errors')!;
    expect(errors).toMatchObject({ binding: 'INFERRED' });
    expect(errors.metric!.deltaPct).toBeGreaterThan(100);
    expect(pack.sections.find(section => section.recipeId === 'changes')!.summary).toContain(
      'release 42'
    );
    expect(pack.sections.find(section => section.recipeId === 'error-logs')!.summary).toContain(
      '2× timeout calling payments'
    );
    expect(model.requests).toHaveLength(0);
    expect(
      await db.autoInvestigationDecision.findFirstOrThrow({ where: { incidentId: high.id } })
    ).toMatchObject({ outcome: 'DONE', ranDepth: 'EVIDENCE', costMicros: 0 });
    // The team member sees the pack on the incident page.
    const notes = await getProactiveNotesForActor(high.id, (await resolveUserActor(member.id))!);
    expect(notes?.autoInvestigation?.evidence?.sections.length).toBeGreaterThan(0);
  });

  it('reads every connected tool for a generic alert, including the deployed code from GitHub', async () => {
    const { audit, service } = await setup();
    // A generic Events API alert: no vendor source, so nothing points at a tool by itself.
    const generic = await createTestIncident('Checkout 503s', service.id, {
      teamId: (await db.service.findUniqueOrThrow({ where: { id: service.id } })).teamId,
      urgency: 'HIGH',
      createdAt: past(5 * MIN),
    });
    await db.alert.create({
      data: {
        serviceId: service.id,
        incidentId: generic.id,
        severity: 'critical',
        payload: { summary: 'checkout 503s', source: 'events-api', severity: 'critical' },
      },
    });
    await db.changeEvent.create({
      data: {
        serviceId: service.id,
        source: 'github',
        kind: 'DEPLOY',
        summary: 'GitHub deploy acme/checkout to prod success at 04909f0d',
        version: '04909f0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b',
        labels: { repository: 'acme/checkout' },
        url: 'https://github.com/acme/checkout/actions/runs/1',
        occurredAt: past(8 * MIN),
      },
    });
    // A workspace-wide change (no service) is listed but never points GitHub at its repository.
    await db.changeEvent.create({
      data: {
        source: 'webhook',
        kind: 'DEPLOY',
        summary: 'Unrelated deploy',
        url: 'https://github.com/acme/payroll-private/commit/1111111111111111111111111111111111111111',
        occurredAt: past(7 * MIN),
      },
    });
    // An unmapped change from a multi-service integration is not workspace-wide either.
    const integration = await db.integration.create({
      data: { name: 'Deploys', key: 'deploys-unmapped-key', serviceId: service.id },
    });
    await db.changeEvent.create({
      data: {
        source: 'webhook',
        kind: 'DEPLOY',
        summary: 'Another team deploy',
        unmappedIntegrationId: integration.id,
        url: 'https://github.com/acme/billing/commit/3333333333333333333333333333333333333333',
        occurredAt: past(7 * MIN),
      },
    });
    // Another service's change in another org: excluded by the connection's org allowlist too.
    await db.changeEvent.create({
      data: {
        serviceId: service.id,
        source: 'webhook',
        kind: 'DEPLOY',
        summary: 'Fork deploy',
        url: 'https://github.com/evil/fork/commit/2222222222222222222222222222222222222222',
        occurredAt: past(6 * MIN),
      },
    });
    await db.observabilityConnection.create({
      data: {
        name: 'GitHub',
        kind: 'GITHUB',
        baseUrl: 'https://api.github.com',
        org: 'acme',
        enabled: true,
      },
    });
    const diffs: string[] = [];
    const fakeGitHub: ConnectorAdapter = {
      async test() {},
      async diff(_context, ref) {
        diffs.push(ref.url);
        return {
          kind: 'diff',
          provider: 'github',
          ref: ref.id.slice(0, 12),
          title: 'Retry payments with a shorter timeout',
          url: ref.url,
          filesChanged: 2,
          additions: 40,
          deletions: 3,
          files: [
            { path: 'src/payments/client.ts', status: 'modified', additions: 38, deletions: 3 },
            { path: 'src/payments/config.ts', status: 'modified', additions: 2, deletions: 0 },
          ],
          patch: 'SECRET PATCH TEXT',
          truncated: false,
        };
      },
    };
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await runAutoInvestigationWith(generic.id, {
      ...deps,
      adapters: { DATADOG: fakeDatadog, GITHUB: fakeGitHub },
    });
    const pack = (
      await db.squireProactiveNote.findUniqueOrThrow({
        where: { incidentId_kind: { incidentId: generic.id, kind: 'EVIDENCE' } },
      })
    ).content as {
      sections: Array<{ recipeId: string; status: string; summary: string; connection: unknown }>;
    };
    // Datadog was read with the OpsKnight service's own name although the alert named no tool.
    expect(reads.some(query => query.includes('service:checkout'))).toBe(true);
    expect(diffs).toEqual([
      'https://github.com/acme/checkout/commit/04909f0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b',
    ]);
    const code = pack.sections.find(section => section.recipeId === 'code-changes');
    expect(code).toMatchObject({ status: 'ok' });
    expect(code!.summary).toContain('src/payments/client.ts');
    expect(JSON.stringify(pack)).not.toContain('SECRET PATCH TEXT');
    expect(JSON.stringify(pack)).not.toContain('Another team deploy');
  });

  it('a CI alert reads its own commit and CI only, and says when the token may not read the run', async () => {
    const { audit, service } = await setup();
    const incident = await createTestIncident('Workflow failed: Tests', service.id, {
      teamId: (await db.service.findUniqueOrThrow({ where: { id: service.id } })).teamId,
      urgency: 'HIGH',
      createdAt: past(5 * MIN),
    });
    await db.alert.create({
      data: {
        serviceId: service.id,
        incidentId: incident.id,
        severity: 'critical',
        payload: {
          summary: 'Workflow failed: Tests',
          custom_details: {
            repository: {
              full_name: 'acme/checkout',
              html_url: 'https://github.com/acme/checkout',
            },
            workflow_run: {
              id: 7,
              name: 'Tests',
              conclusion: 'failure',
              head_sha: '847891daa5cb1111111111111111111111111111',
            },
          },
        },
      },
    });
    await db.observabilityConnection.create({
      data: {
        name: 'Actions',
        kind: 'GITHUB_ACTIONS',
        baseUrl: 'https://api.github.com',
        org: 'acme',
        enabled: true,
      },
    });
    await db.observabilityConnection.create({
      data: {
        name: 'GitHub',
        kind: 'GITHUB',
        baseUrl: 'https://api.github.com',
        org: 'acme',
        enabled: true,
      },
    });
    const diffs: string[] = [];
    const fakeGitHub: ConnectorAdapter = {
      async test() {},
      async diff(_context, ref) {
        diffs.push(ref.url);
        return {
          kind: 'diff',
          provider: 'github',
          ref: ref.id.slice(0, 12),
          title: 'Retry payments',
          url: ref.url,
          filesChanged: 1,
          additions: 3,
          deletions: 1,
          files: [
            { path: 'src/payments/client.ts', status: 'modified', additions: 3, deletions: 1 },
          ],
          patch: '',
          truncated: false,
        };
      },
    };
    const fakeActions: ConnectorAdapter = {
      async test() {},
      async pipelines() {
        // Staging: a fine-grained token without "Actions: read" showed only "Read failed (HTTP_ERROR)".
        throw new ConnectorError('HTTP_ERROR', 'The connection answered with status 403', 403);
      },
    };
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await runAutoInvestigationWith(incident.id, {
      ...deps,
      adapters: { DATADOG: fakeDatadog, GITHUB: fakeGitHub, GITHUB_ACTIONS: fakeActions },
    });
    // The commit the alert names is read, and the service's telemetry (Datadog here) is not: it is a CI failure.
    expect(diffs).toEqual([
      'https://github.com/acme/checkout/commit/847891daa5cb1111111111111111111111111111',
    ]);
    expect(reads).toEqual([]);
    const pack = (
      await db.squireProactiveNote.findUniqueOrThrow({
        where: { incidentId_kind: { incidentId: incident.id, kind: 'EVIDENCE' } },
      })
    ).content as { sections: Array<{ recipeId: string; status: string; reason?: string }> };
    expect(pack.sections.find(section => section.recipeId === 'ci-runs')).toMatchObject({
      status: 'error',
      reason: 'HTTP_403',
    });
  });

  it('a diff the token may not read shows the backend status, not a status-less error', async () => {
    const { audit, service } = await setup();
    const incident = await createTestIncident('Workflow failed: Tests', service.id, {
      teamId: (await db.service.findUniqueOrThrow({ where: { id: service.id } })).teamId,
      urgency: 'HIGH',
      createdAt: past(5 * MIN),
    });
    await db.alert.create({
      data: {
        serviceId: service.id,
        incidentId: incident.id,
        severity: 'critical',
        payload: {
          summary: 'Workflow failed: Tests',
          custom_details: {
            repository: {
              full_name: 'acme/checkout',
              html_url: 'https://github.com/acme/checkout',
            },
            workflow_run: { id: 7, name: 'Tests', conclusion: 'failure', head_sha: 'a'.repeat(40) },
          },
        },
      },
    });
    await db.observabilityConnection.create({
      data: {
        name: 'GitHub',
        kind: 'GITHUB',
        baseUrl: 'https://api.github.com',
        org: 'acme',
        enabled: true,
      },
    });
    const fakeGitHub: ConnectorAdapter = {
      async test() {},
      async diff() {
        throw new ConnectorError('HTTP_ERROR', 'The connection answered with status 401', 401);
      },
    };
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await runAutoInvestigationWith(incident.id, { ...deps, adapters: { GITHUB: fakeGitHub } });
    const pack = (
      await db.squireProactiveNote.findUniqueOrThrow({
        where: { incidentId_kind: { incidentId: incident.id, kind: 'EVIDENCE' } },
      })
    ).content as {
      sections: Array<{ connection: { name: string } | null; status: string; reason?: string }>;
    };
    expect(pack.sections.find(section => section.connection?.name === 'GitHub')).toMatchObject({
      status: 'error',
      reason: 'HTTP_401',
    });
  });

  it('queues a signed webhook through the notification control plane, never chat text from logs', async () => {
    const { audit, high } = await setup();
    await policy(audit, 'ON', [
      rule(
        'all',
        {},
        {
          depth: 'EVIDENCE',
          delivery: { targets: ['WEBHOOK'], webhookUrl: 'https://hooks.example.com/squire' },
        }
      ),
    ]);
    await run(high.id);
    const queued = await db.notification.findFirstOrThrow({
      where: { incidentId: high.id, channel: 'WEBHOOK' },
    });
    expect(queued).toMatchObject({
      sourceType: 'SQUIRE_AUTO_INVESTIGATION',
      templateKey: 'squire-auto-investigation',
    });
    // The queued payload is encrypted at rest, like every other notification.
    const payload = await decrypt(queued.payloadEncrypted!);
    expect(payload).toContain('squire.auto_investigation');
    expect(payload).toMatch(/\+[\d.]+% vs last week/);
    expect(payload).not.toContain('timeout calling payments');
  });

  it('Scout: shows what fired, reads the alert metric and retries under the alert’s service name', async () => {
    const { audit, service } = await setup();
    const scoutReads: string[] = [];
    const fakeScout: ConnectorAdapter = {
      async test() {},
      // Nothing recorded under the bound name; the alert's own service has the traffic.
      async apm(_context, query) {
        scoutReads.push(`apm:${query.service}`);
        const lastWeek = query.window.end.getTime() < Date.now() - 86_400_000;
        return {
          kind: 'apm',
          view: 'kpis',
          summary:
            query.service === 'tradingapi'
              ? {
                  spans: 9000,
                  errors: lastWeek ? 9 : 1100,
                  error_pct: lastWeek ? 0.1 : 12.2,
                  p95_ms: 640,
                }
              : { spans: 0, errors: 0, error_pct: 0, p95_ms: 0 },
        };
      },
      async metrics(_context, query) {
        scoutReads.push(`metrics:${query.query}`);
        const lastWeek = query.window.end.getTime() < Date.now() - 86_400_000;
        return summarizeSeries(query.query, query.window, [
          {
            labels: {},
            points: [
              [query.window.start.getTime(), lastWeek ? 2 : 80],
              [query.window.end.getTime(), lastWeek ? 2 : 80],
            ],
          },
        ]);
      },
    };
    const binding = await db.observabilityConnection.create({
      data: {
        name: 'scout',
        kind: 'BASE14_SCOUT',
        baseUrl: 'https://api.base14.io',
        org: 'acme',
        enabled: true,
      },
    });
    await saveBinding(
      {
        serviceId: service.id,
        connectionId: binding.id,
        selector: { service: 'fastmatch-taker-quote' },
        expectedRevision: 0,
      },
      audit
    );
    const incident = await createTestIncident('TradingAPI errors', service.id, {
      urgency: 'HIGH',
      createdAt: past(5 * MIN),
    });
    await db.alert.create({
      data: {
        serviceId: service.id,
        incidentId: incident.id,
        severity: 'warning',
        labels: { 'labels.service': 'tradingapi', 'labels.env': 'prod' },
        payload: {
          summary: '[TradingAPI] More than 50 HTTP errors in the last 5 minutes.',
          source: 'base14 Scout',
          severity: 'warning',
          custom_details: {
            startsAt: new Date(Date.now() - 6 * MIN).toISOString(),
            annotations: {
              condition:
                'axi.tradingapi.internal_server_errors over * was > 50.0 in total during the last 5m.',
            },
          },
        },
      },
    });
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    expect(
      await runAutoInvestigationWith(incident.id, {
        adapters: { DATADOG: fakeDatadog, BASE14_SCOUT: fakeScout },
        admit: async () => true,
      })
    ).toBe('ran');
    const pack = (
      await db.squireProactiveNote.findUniqueOrThrow({
        where: { incidentId_kind: { incidentId: incident.id, kind: 'EVIDENCE' } },
      })
    ).content as {
      openedAt: string;
      sections: Array<{
        recipeId: string;
        label: string;
        status: string;
        summary: string;
        metric?: { deltaPct: number };
      }>;
    };
    expect(pack.openedAt).toBeTruthy();
    expect(pack.sections[0]).toMatchObject({ recipeId: 'alert', label: 'What fired' });
    expect(pack.sections[0].summary).toContain(
      'Condition: axi.tradingapi.internal_server_errors over *'
    );
    // KPIs: zero spans under the bound name is not data; the alert's service name is tried next.
    expect(scoutReads).toEqual(
      expect.arrayContaining(['apm:fastmatch-taker-quote', 'apm:tradingapi'])
    );
    const kpis = pack.sections.find(section => section.recipeId === 'kpis')!;
    expect(kpis).toMatchObject({ status: 'ok', label: 'Service KPIs (base14 Scout) · tradingapi' });
    expect(kpis.summary).toContain('error rate 12.2% (week ago 0.1%');
    // The alert's own metric, with the week-ago comparison.
    expect(scoutReads).toContain(
      'metrics:service=fastmatch-taker-quote metric=axi.tradingapi.internal_server_errors'
    );
    const own = pack.sections.find(section => section.recipeId === 'alert-query')!;
    expect(own.status).toBe('ok');
    expect(own.metric!.deltaPct).toBeGreaterThan(1000);
  });

  it('uses an explicit binding and its selector over the alert’s own names', async () => {
    const { audit, high, service, connection } = await setup();
    await saveBinding(
      {
        serviceId: service.id,
        connectionId: connection.id,
        environment: 'prod',
        selector: { service: 'checkout-api', env: 'production' },
        expectedRevision: 0,
      },
      audit
    );
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await run(high.id);
    expect(reads).toContain(
      'sum:trace.http.request.errors{service:checkout-api,env:production}.as_count()'
    );
  });

  it('pins saved-section follow-ups to the evidence generation the planner read', async () => {
    const { audit, high, member } = await setup();
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await run(high.id);
    const actor = (await resolveUserActor(member.id))!;
    const { buildSquireTools } = await import('@/lib/intelligence/squire/tools');
    const tool = buildSquireTools(actor, { personal: true, evidence: true }).find(
      t => t.name === 'get_telemetry_evidence'
    )!;
    const overview = (await tool.execute!({ id: high.id })) as {
      generatedAt: string;
      sections: unknown[];
    };
    expect(overview.sections.length).toBeGreaterThan(0);
    const detail = (await tool.execute!({
      id: high.id,
      section: 1,
      generatedAt: overview.generatedAt,
    })) as { sections: Array<{ ref: string }> };
    expect(detail.sections[0].ref).toBe('s1');
    const stale = (await tool.execute!({
      id: high.id,
      section: 1,
      generatedAt: '2001-01-01T00:00:00.000Z',
    })) as { error: string };
    expect(stale.error).toContain('current evidence overview');
    const missing = (await tool.execute!({ id: high.id, section: 1 })) as { error: string };
    expect(missing.error).toContain('current evidence overview');
  });

  it('summarises the pack in one model call and stores it with the rule that ran', async () => {
    const { audit, high } = await setup({ ai: true });
    await policy(audit, 'ON', [rule('all', {}, { depth: 'SUMMARY', delivery: { targets: [] } })]);
    scriptSummary();
    expect(await run(high.id)).toBe('ran');
    expect(model.requests).toHaveLength(1);
    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'INVESTIGATION' } },
    });
    const content = note.content as { answer: string; auto: { depth: string; ruleId: string } };
    expect(content.answer).toContain('Payment dependency timeouts** — confidence 69%');
    expect(content.auto).toMatchObject({ depth: 'SUMMARY', ruleId: 'all' });
    const decision = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: high.id },
    });
    expect(decision).toMatchObject({ outcome: 'DONE', ranDepth: 'SUMMARY' });
    expect(decision.costMicros).not.toBeNull();
  });

  it('grounds a full investigation in the particular log section the model cited', async () => {
    const { audit, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule('all', {}, { depth: 'INVESTIGATE', delivery: { targets: [] } }),
    ]);
    model.script = {
      shift: () => {
        const text = allText(model.requests.at(-1)!.body as Body);
        if (text.includes('You are planning an incident investigation'))
          return { content: JSON.stringify({ thought: 'Enough', calls: [], done: true }) };
        const handle = /"label":"Error logs \(Datadog\)"[\s\S]*?"evidenceHandle":"([^"]+)"/.exec(
          text
        )?.[1];
        return {
          content: JSON.stringify({
            summary: 'An unsupported headline must not bypass verification.',
            hypotheses: [
              {
                title: 'Payment dependency timeout',
                explanation: 'Logs report dependency timeouts.',
                confidence: 0.9,
                support: 'validated',
                evidence: handle ? [handle] : [],
              },
            ],
            nextChecks: ['Inspect the same request trace'],
          }),
        };
      },
      length: 0,
    } as unknown as FakeServer['script'];
    expect(await run(high.id)).toBe('ran');
    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'INVESTIGATION' } },
    });
    const answer = (note.content as { answer: string }).answer;
    expect(answer).toContain('Payment dependency timeout** — confidence 69%');
    expect(answer).toContain('scoped interpretation; cause unverified');
    expect(answer).not.toContain('validated by system state');
    expect(answer).not.toContain('An unsupported headline');
  });

  it('investigates with the evidence pack as a first read', async () => {
    const { audit, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule('all', {}, { depth: 'INVESTIGATE', delivery: { targets: [] } }),
    ]);
    scriptInvestigation();
    expect(await run(high.id)).toBe('ran');
    const prompts = model.requests.map(request => allText(request.body as Body)).join('\n');
    expect(prompts).toContain('get_telemetry_evidence');
    // Structured identities, units and aggregate baselines survive the bounded handoff.
    expect(prompts).toContain('Request errors (Datadog)');
    expect(prompts).toContain('baselineMean');
    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'INVESTIGATION' } },
    });
    expect((note.content as { auto: { depth: string } }).auto.depth).toBe('INVESTIGATE');
  });

  it('falls back to evidence only when AI is off, or the rule’s money budget is spent', async () => {
    const { audit, high, low } = await setup();
    await policy(audit, 'ON', [rule('all', {}, { depth: 'SUMMARY' })]);
    await run(high.id);
    expect(
      await db.autoInvestigationDecision.findFirstOrThrow({ where: { incidentId: high.id } })
    ).toMatchObject({ ranDepth: 'EVIDENCE', outcome: 'DONE:AI_OFF' });

    await updateAiSettings(
      {
        enabled: true,
        squireEnabled: true,
        squireName: 'Pip',
        allowExternalFallback: false,
        requestsPerMinutePerUser: 200,
        dailyTokenBudget: 1_000_000,
        maxOutputTokens: 512,
        requestTimeoutMs: 10_000,
        allowedDataRegions: [],
        expectedRevision: (await getAiSettings()).revision,
      },
      audit
    );
    await policy(audit, 'ON', [rule('all', {}, { depth: 'SUMMARY', budget: { dailyUsd: 0 } })], 1);
    await run(low.id);
    expect(
      await db.autoInvestigationDecision.findFirstOrThrow({ where: { incidentId: low.id } })
    ).toMatchObject({ ranDepth: 'EVIDENCE', outcome: 'DONE:BUDGET' });
    expect(model.requests).toHaveLength(0);
  });

  it('waits out the start delay instead of running early', async () => {
    const { audit, high } = await setup();
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE', startDelaySeconds: 3_600 })]);
    expect(await scanAutoInvestigations(budget)).toBe(2);
    const item = await db.intelligenceWorkItem.findFirstOrThrow({ where: { subjectKey: high.id } });
    expect(await run(high.id, item.generation)).toBe('waiting');
    const deferred = await db.intelligenceWorkItem.findFirstOrThrow({
      where: { subjectKey: high.id },
    });
    expect(deferred.scheduledAt.getTime()).toBeGreaterThan(Date.now() + 50 * MIN);
    // The scan never pulls a deferred item forward.
    await scanAutoInvestigations(budget);
    expect(
      (await db.intelligenceWorkItem.findFirstOrThrow({ where: { subjectKey: high.id } }))
        .scheduledAt
    ).toEqual(deferred.scheduledAt);
  });

  it('re-evaluates when urgency is raised and runs the deeper rule once', async () => {
    const { audit, low } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule('high', { urgency: { in: ['HIGH'] } }, { depth: 'SUMMARY', delivery: { targets: [] } }),
      rule('rest', {}, { depth: 'EVIDENCE' }),
    ]);
    await run(low.id);
    await db.incident.update({ where: { id: low.id }, data: { urgency: 'HIGH' } });
    await db.intelligenceWorkItem.deleteMany();
    expect(await scanAutoInvestigations(budget)).toBe(2);
    scriptSummary();
    expect(await run(low.id, 2)).toBe('ran');
    const decisions = await db.autoInvestigationDecision.findMany({
      where: { incidentId: low.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(decisions.map(d => [d.trigger, d.ruleId, d.ranDepth])).toEqual([
      ['CREATED', 'rest', 'EVIDENCE'],
      ['URGENCY_RAISED', 'high', 'SUMMARY'],
    ]);
    // Nothing new: only a live re-assessment could follow, and it waits out the rule's debounce.
    expect(await run(low.id, 3)).toBe('waiting');
    expect(await db.autoInvestigationDecision.count({ where: { incidentId: low.id } })).toBe(2);
  });

  it('skips storm children unless a rule opts in', async () => {
    const { audit, high, low } = await setup();
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await db.incidentRelationship.create({
      data: {
        sourceIncidentId: low.id,
        targetIncidentId: high.id,
        type: 'PARENT_CHILD',
        origin: 'RULE',
        decision: 'ACCEPTED',
        score: 1,
        evidence: {},
        engineVersion: 'test',
      },
    });
    expect(await run(low.id)).toBe('skipped');
    expect(
      await db.autoInvestigationDecision.findFirstOrThrow({ where: { incidentId: low.id } })
    ).toMatchObject({ outcome: 'NO_MATCH' });
  });

  it('lets the old per-service switch step aside where an ON policy governs', async () => {
    const { audit, admin, service } = await setup({ ai: true });
    await updateSquireServicePolicy(
      service.id,
      {
        briefingEnabled: false,
        nudgeAfterMinutes: null,
        postmortemDraftEnabled: false,
        investigationEnabled: true,
        expectedRevision: 0,
      },
      admin.id
    );
    expect(await scanProactiveWork(budget)).toBeGreaterThan(0);
    await db.intelligenceWorkItem.deleteMany();
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    expect(await scanProactiveWork(budget)).toBe(0);
  });

  it('turns the old per-service switch off, audited, once the workspace setting covers everything', async () => {
    const { audit, admin, service } = await setup();
    await updateSquireServicePolicy(
      service.id,
      {
        briefingEnabled: false,
        nudgeAfterMinutes: null,
        postmortemDraftEnabled: false,
        investigationEnabled: true,
        expectedRevision: 0,
      },
      admin.id
    );
    const { countLegacyInvestigationSwitches, retireLegacyInvestigationSwitches } =
      await import('@/lib/intelligence/auto-investigation/policy');
    expect(await countLegacyInvestigationSwitches()).toBe(1);
    expect(await retireLegacyInvestigationSwitches(audit)).toBe(1);
    expect(await countLegacyInvestigationSwitches()).toBe(0);
    expect(
      await db.auditLog.count({
        where: { action: 'intelligence.auto_investigation.legacy_switch.retired' },
      })
    ).toBe(1);
    expect(await retireLegacyInvestigationSwitches(audit)).toBe(0);
  });

  it('hands an incident no ON rule matched back to the old per-service switch', async () => {
    const { audit, admin, service, high } = await setup({ ai: true });
    await updateSquireServicePolicy(
      service.id,
      {
        briefingEnabled: false,
        nudgeAfterMinutes: null,
        postmortemDraftEnabled: false,
        investigationEnabled: true,
        expectedRevision: 0,
      },
      admin.id
    );
    await policy(audit, 'ON', [rule('low', { urgency: { in: ['LOW'] } }, { depth: 'EVIDENCE' })]);
    // Until the auto lane has decided, the switch waits so the incident is never investigated twice.
    expect(await scanProactiveWork(budget)).toBe(0);
    expect(await run(high.id)).toBe('skipped');
    expect(await scanProactiveWork(budget)).toBe(1);
  });

  it('stops live re-assessments once the policy is off or the rule’s budget is spent', async () => {
    const { audit, high } = await setup({ ai: true });
    const live = {
      depth: 'SUMMARY',
      delivery: { targets: [] },
      reassess: { mode: 'INTERVAL', debounceMinutes: 10 },
    };
    await policy(audit, 'ON', [rule('all', {}, live)]);
    scriptSummary();
    expect(await run(high.id)).toBe('ran');
    const age = () =>
      db.squireProactiveNote.update({
        where: { incidentId_kind: { incidentId: high.id, kind: 'INVESTIGATION' } },
        data: { updatedAt: new Date(Date.now() - 60 * MIN) },
      });
    await age();
    await policy(audit, 'SHADOW', [rule('all', {}, live)], 1);
    expect(await run(high.id, 2)).toBe('skipped');
    await policy(audit, 'ON', [rule('all', {}, { ...live, budget: { dailyUsd: 0 } })], 2);
    await age();
    expect(await run(high.id, 3)).toBe('skipped');
    expect(model.requests).toHaveLength(1);
    expect(await db.autoInvestigationDecision.count({ where: { incidentId: high.id } })).toBe(1);
  });

  it('still fully investigates an incident no team owns, reading workspace-wide', async () => {
    const { audit, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule(
        'all',
        {},
        {
          depth: 'INVESTIGATE',
          delivery: { targets: [] },
          reassess: { mode: 'INTERVAL', debounceMinutes: 10 },
        }
      ),
    ]);
    scriptInvestigation();
    expect(await run(high.id)).toBe('ran');
    // Neither the incident nor its service has a team: no team scope could read it, so it reads workspace-wide.
    const { serviceId } = await db.incident.update({
      where: { id: high.id },
      data: { teamId: null },
      select: { serviceId: true },
    });
    await db.service.update({ where: { id: serviceId }, data: { teamId: null } });
    await db.squireProactiveNote.update({
      where: { incidentId_kind: { incidentId: high.id, kind: 'INVESTIGATION' } },
      data: { updatedAt: new Date(Date.now() - 60 * MIN) },
    });
    scriptInvestigation();
    expect(await run(high.id, 2)).toBe('ran');
    const decisions = await db.autoInvestigationDecision.findMany({
      where: { incidentId: high.id },
      orderBy: { createdAt: 'asc' },
      select: { trigger: true, outcome: true, ranDepth: true },
    });
    expect(decisions.map(d => [d.trigger, d.outcome, d.ranDepth])).toEqual([
      ['CREATED', 'DONE', 'INVESTIGATE'],
      ['NEW_SIGNAL', 'DONE', 'INVESTIGATE'],
    ]);
    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'INVESTIGATION' } },
    });
    const content = note.content as { revision: number; answer: string; readScope: string };
    expect(content.revision).toBe(2);
    expect(content.readScope).toBe('WORKSPACE');
    // A real multi-step run over the incident's reads, not the brief.
    expect(content.answer).not.toContain('The payment timeouts follow release 42.');
    expect(content.answer).toContain('Cause not established');
    expect(content.answer).toContain('### Observed evidence');
    expect(content.answer).toMatch(/Investigated in \d+ steps? with [1-9]\d* reads/);
  });

  it('simulates a candidate policy over recent incidents with an estimate', async () => {
    const { high } = await setup();
    const result = await simulatePolicy({
      scopeKey: 'WORKSPACE',
      mode: 'SHADOW',
      definition: {
        rules: [
          rule('high', { urgency: { in: ['HIGH'] } }, { depth: 'INVESTIGATE' }),
          rule('low', { urgency: { in: ['LOW'] } }, { depth: 'EVIDENCE' }),
        ],
      },
      days: 1,
    });
    expect(result.incidents).toBe(2);
    expect(result.rules.map(r => [r.ruleId, r.matched])).toEqual([
      ['high', 1],
      ['low', 1],
    ]);
    expect(result.estimatedUsd).toBeGreaterThan(0);
    expect(high).toBeTruthy();
  });

  it('refuses a stale revision and audits every policy change', async () => {
    const { audit } = await setup();
    await policy(audit, 'SHADOW', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await expect(policy(audit, 'ON', [], 0)).rejects.toThrow();
    const audits = await db.auditLog.count({
      where: { action: 'intelligence.auto_investigation.policy.updated' },
    });
    expect(audits).toBe(1);
  });

  it('turns a scope on directly, with no shadow run first, and keeps every revision', async () => {
    const { audit } = await setup();
    const save = (mode: 'SHADOW' | 'ON', expectedRevision: number) =>
      savePolicy(
        {
          scopeKey: 'WORKSPACE',
          mode,
          inheritParent: true,
          definition: { rules: [rule('all', {}, { depth: 'EVIDENCE' })] },
          expectedRevision,
        },
        audit
      );
    await save('SHADOW', 0);
    const on = await save('ON', 1);
    expect(on.mode).toBe('ON');
    const { listPolicyVersions, rollbackPolicy } =
      await import('@/lib/intelligence/auto-investigation/policy');
    expect((await listPolicyVersions('WORKSPACE')).map(v => [v.revision, v.mode])).toEqual([
      [2, 'ON'],
      [1, 'SHADOW'],
    ]);
    const restored = await rollbackPolicy('WORKSPACE', 1, 2, audit);
    expect(restored).toMatchObject({ revision: 3, mode: 'SHADOW' });
  });

  it('compares the minutes before and after onset and scores the change', async () => {
    const { audit, high } = await setup();
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await run(high.id);
    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'EVIDENCE' } },
    });
    const errors = (
      note.content as { sections: Array<{ recipeId: string; metric?: Record<string, number> }> }
    ).sections.find(section => section.recipeId === 'errors')!;
    expect(errors.metric!.onsetDeltaPct).toBeGreaterThan(300);
    expect(errors.metric!.anomalyScore).toBeGreaterThan(3);
  });

  it('reuses a recent conclusion for the same alert fingerprint and identical evidence', async () => {
    const { audit, high, low } = await setup({ ai: true });
    await db.alert.updateMany({ data: { fingerprintHash: 'fp-checkout' } });
    await db.incident.update({ where: { id: low.id }, data: { urgency: 'HIGH' } });
    await policy(audit, 'ON', [rule('all', {}, { depth: 'SUMMARY', delivery: { targets: [] } })]);
    scriptSummary();
    await run(high.id);
    const calls = model.requests.length;
    expect(await run(low.id)).toBe('ran');
    expect(model.requests).toHaveLength(calls);
    expect(
      await db.autoInvestigationDecision.findFirstOrThrow({ where: { incidentId: low.id } })
    ).toMatchObject({ outcome: 'REUSED', linkedIncidentId: high.id, costMicros: 0 });
  });

  it('caps spend for a whole scope, not just per rule', async () => {
    const { audit, high } = await setup({ ai: true });
    await savePolicy(
      {
        scopeKey: 'WORKSPACE',
        mode: 'ON',
        inheritParent: true,
        definition: {
          rules: [rule('all', {}, { depth: 'SUMMARY', delivery: { targets: [] } })],
          budget: { dailyUsd: 0 },
        },
        expectedRevision: 0,
        skipShadowCheck: true,
      },
      audit
    );
    await run(high.id);
    expect(
      await db.autoInvestigationDecision.findFirstOrThrow({ where: { incidentId: high.id } })
    ).toMatchObject({ ranDepth: 'EVIDENCE', outcome: 'DONE:BUDGET_WORKSPACE' });
    expect(model.requests).toHaveLength(0);
  });

  it('delivers to a chat channel, email and linked Jira issues through durable queues', async () => {
    const { audit, admin, high, service } = await setup();
    await db.jiraConfig.create({
      data: {
        baseUrl: 'https://jira.example.test',
        userEmail: 'bot@example.test',
        apiTokenEncrypted: 'sealed',
        enabled: true,
        updatedBy: admin.id,
      },
    });
    await db.jiraServiceMapping.create({
      data: {
        serviceId: service.id,
        projectKey: 'OPS',
        incidentIssueType: 'Incident',
        actionItemIssueType: 'Task',
      },
    });
    await db.externalIssueLink.create({
      data: {
        provider: 'JIRA',
        incidentId: high.id,
        externalId: '10001',
        externalKey: 'OPS-1',
        externalUrl: 'https://jira.example.com/browse/OPS-1',
      },
    });
    await policy(audit, 'ON', [
      rule(
        'all',
        {},
        {
          depth: 'EVIDENCE',
          delivery: {
            targets: ['CHANNEL', 'EMAIL', 'JIRA'],
            channel: { provider: 'SLACK', channel: '#ops' },
            emails: ['oncall@example.com'],
            template: '{{title}}: {{signals}}',
          },
        }
      ),
    ]);
    await run(high.id);
    const notifications = await db.notification.findMany({
      where: { incidentId: high.id, sourceType: 'SQUIRE_AUTO_INVESTIGATION' },
      select: { channel: true },
    });
    expect(notifications.map(row => row.channel).sort()).toEqual(['EMAIL', 'SLACK']);
    const jira = await db.externalOperation.findFirstOrThrow({
      where: { incidentId: high.id, operation: 'ADD_COMMENT' },
    });
    expect(JSON.stringify(jira.requestPayload)).toContain('Checkout 500s');
    expect(JSON.stringify(jira.requestPayload)).not.toContain('timeout calling payments');
  });

  it('records answer feedback without changing telemetry mapping confidence', async () => {
    const { audit, high, member, service, connection } = await setup();
    const binding = await saveBinding(
      {
        serviceId: service.id,
        connectionId: connection.id,
        selector: { service: 'checkout' },
        expectedRevision: 0,
      },
      audit
    );
    await db.telemetryBinding.update({ where: { id: binding.id }, data: { confidence: 0.5 } });
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await run(high.id);
    const { recordAutoInvestigationFeedback } =
      await import('@/lib/intelligence/auto-investigation/feedback');
    await recordAutoInvestigationFeedback((await resolveUserActor(member.id))!, high.id, 'HELPFUL');
    expect(
      (await db.telemetryBinding.findUniqueOrThrow({ where: { id: binding.id } })).confidence
    ).toBe(0.5);
    const { autoInvestigationQuality } =
      await import('@/lib/intelligence/auto-investigation/quality');
    const quality = await autoInvestigationQuality({ days: 1 });
    expect(quality).toMatchObject({ runs: 1, rated: 1, helpfulRate: 1 });
    expect(quality.timeToEvidenceP50).not.toBeNull();
  });

  it('storm: model-backed runs stay under the workspace cap and the rest still get evidence', async () => {
    const { audit, service, team } = await setup({ ai: true });
    await savePolicy(
      {
        scopeKey: 'WORKSPACE',
        mode: 'ON',
        inheritParent: true,
        definition: {
          rules: [rule('all', {}, { depth: 'SUMMARY', delivery: { targets: [] } })],
          stormCap: { maxRuns: 3, windowMinutes: 10 },
        },
        expectedRevision: 0,
        skipShadowCheck: true,
      },
      audit
    );
    scriptSummary();
    const storm = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        createTestIncident(`Storm ${index}`, service.id, {
          teamId: team.id,
          urgency: 'HIGH',
          createdAt: past(2 * MIN),
        })
      )
    );
    for (const incident of storm) expect(await run(incident.id)).toBe('ran');
    const decisions = await db.autoInvestigationDecision.findMany({
      where: { incidentId: { in: storm.map(incident => incident.id) } },
      select: { ranDepth: true, outcome: true },
    });
    expect(decisions.filter(d => d.ranDepth === 'SUMMARY')).toHaveLength(3);
    expect(decisions.filter(d => d.outcome === 'DONE:STORM_CAP')).toHaveLength(9);
    expect(decisions.every(d => !d.outcome.startsWith('FAILED'))).toBe(true);
  });

  it('names the disabled connection in Not read when a bound connection is disabled', async () => {
    const { audit, high, service } = await setup();
    const disabled = await db.observabilityConnection.create({
      data: {
        name: 'E2E Prometheus',
        kind: 'PROMETHEUS',
        baseUrl: 'https://prom.example.test',
        enabled: false,
      },
    });
    await db.telemetryBinding.create({
      data: {
        serviceId: service.id,
        connectionId: disabled.id,
        selector: { matchers: 'job="checkout"' },
      },
    });
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE' })]);
    await run(high.id);
    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'EVIDENCE' } },
    });
    const missing = (note.content as { missing: Array<{ reason: string; detail: string }> })
      .missing;
    expect(missing).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'CONNECTION_DISABLED',
          detail: expect.stringContaining(`E2E Prometheus (${disabled.id}) is disabled`),
        }),
      ])
    );
  });

  it('never reuses INVESTIGATION_UNAVAILABLE outcomes', async () => {
    const { audit, service, high, low, connection } = await setup({ ai: true });
    await db.alert.updateMany({ data: { fingerprintHash: 'fp-unavailable' } });
    await db.incident.update({ where: { id: low.id }, data: { urgency: 'HIGH' } });
    await saveBinding(
      {
        serviceId: service.id,
        connectionId: connection.id,
        selector: { service: 'checkout' },
        expectedRevision: 0,
      },
      audit
    );
    await policy(audit, 'ON', [
      rule('all', {}, { depth: 'INVESTIGATE', delivery: { targets: [] } }),
    ]);

    // First run fails in deep investigation (model returns malformed/error -> unavailable -> summary fallback).
    model.script = {
      shift: () => ({ status: 500, content: '{"error":"upstream"}' }),
      length: 0,
    } as unknown as FakeServer['script'];
    await run(high.id);
    const firstDecision = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: high.id },
    });
    expect(firstDecision.outcome).toContain('INVESTIGATION_UNAVAILABLE');

    // Second incident with same fingerprint must NOT reuse that unavailable run (and never record REUSED:INVESTIGATION_UNAVAILABLE).
    scriptInvestigation();
    await run(low.id);
    const secondDecision = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: low.id },
    });
    expect(secondDecision.outcome).toBe('DONE');
    expect(secondDecision.outcome).not.toBe('REUSED:INVESTIGATION_UNAVAILABLE');
    expect(secondDecision.linkedIncidentId).toBeNull();
  });

  it('invalidates reuse on binding updates and supports force re-runs', async () => {
    const { audit, service, team, high, low, connection } = await setup({ ai: true });
    await db.alert.updateMany({ data: { fingerprintHash: 'fp-binding-invalidate' } });
    await saveBinding(
      {
        serviceId: service.id,
        connectionId: connection.id,
        selector: { service: 'checkout' },
        expectedRevision: 0,
      },
      audit
    );
    await policy(audit, 'ON', [
      rule('all', {}, { depth: 'INVESTIGATE', delivery: { targets: [] } }),
    ]);

    scriptInvestigation();
    await run(high.id);

    // Update the binding so earlier conclusions become stale, then verify a second incident runs fresh instead of reusing `high`.
    await db.telemetryBinding.updateMany({
      where: { serviceId: service.id },
      data: { selector: { service: 'checkout-v2' } },
    });
    await db.incident.update({ where: { id: low.id }, data: { urgency: 'HIGH' } });
    const third = await createTestIncident('Checkout 500s #3', service.id, {
      teamId: team.id,
      urgency: 'HIGH',
      createdAt: past(1 * MIN),
    });
    await db.alert.create({
      data: {
        serviceId: service.id,
        incidentId: third.id,
        severity: 'critical',
        fingerprintHash: 'fp-binding-invalidate',
        labels: { 'labels.env': 'prod' },
        payload: { summary: 'Checkout errors', source: 'Datadog', severity: 'critical' },
      },
    });
    scriptInvestigation();
    await run(third.id);
    const thirdDecision = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: third.id },
    });
    expect(thirdDecision.outcome).toBe('DONE');
    expect(thirdDecision.linkedIncidentId).toBeNull();

    // Explicit forced re-run on the first incident bypasses classification skip and runs cleanly.
    scriptInvestigation();
    const rerunOutcome = await runAutoInvestigation(
      { subjectKey: high.id, generation: 99, force: true },
      budget,
      undefined,
      deps
    );
    expect(rerunOutcome).toBe('ran');
    const rerunDecisions = await db.autoInvestigationDecision.findMany({
      where: { incidentId: high.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(rerunDecisions[0].outcome).toBe('DONE');
  });

  it('routes legacy-switch re-runs to SQUIRE_PROACTIVE and rejects unconfigured policies', async () => {
    const { admin, service, team, high } = await setup({ ai: true });
    const actor = { id: admin.id, role: 'ADMIN', status: 'ACTIVE', teamIds: [team.id] } as never;

    // Neither AutoInvestigationPolicy nor legacy investigationEnabled is configured -> withheld + 409 ('off').
    expect(await canRequestInvestigationRerun(high.id)).toBe(false);
    expect(await requestAutoInvestigationRerun(actor, high.id)).toBe('off');
    expect(await db.intelligenceWorkItem.count({ where: { subjectKey: high.id } })).toBe(0);

    // Enable only legacy SquireServicePolicy.investigationEnabled -> routes to SQUIRE_PROACTIVE with force=true.
    await db.squireServicePolicy.create({
      data: { serviceId: service.id, investigationEnabled: true },
    });
    expect(await canRequestInvestigationRerun(high.id)).toBe(true);
    expect(await requestAutoInvestigationRerun(actor, high.id)).toBe('requested');

    const subjectKey = proactiveSubject('INVESTIGATION', high.id);
    const legacyItem = await db.intelligenceWorkItem.findUnique({
      where: { kind_subjectKey: { kind: WORK_KINDS.SQUIRE_PROACTIVE, subjectKey } },
    });
    expect(legacyItem?.force).toBe(true);
    expect(
      await db.intelligenceWorkItem.findUnique({
        where: { kind_subjectKey: { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: high.id } },
      })
    ).toBeNull();

    // Execute the forced legacy worker pass (creates revision 1, then forced revision 2 inside debounce).
    scriptInvestigation();
    expect(
      await runProactiveJob(subjectKey, legacyItem!.generation, budget, undefined, { force: true })
    ).toBe('written');
    scriptInvestigation();
    expect(
      await runProactiveJob(subjectKey, legacyItem!.generation + 1, budget, undefined, {
        force: true,
      })
    ).toBe('written');

    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'INVESTIGATION' } },
    });
    expect((note.content as { revision?: number }).revision).toBe(2);
  });

  it('excludes disabled rules before the reassessment scan limit so active candidates are never starved', async () => {
    const { audit, service, team, high, low } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule(
        'stale-disabled',
        { services: { in: [service.id] } },
        {
          depth: 'SUMMARY',
          reassess: { mode: 'ON_SIGNAL', debounceMinutes: 5, maxPerDay: 4 },
        }
      ),
      rule(
        'live-active',
        { services: { in: [service.id] } },
        {
          depth: 'SUMMARY',
          reassess: { mode: 'ON_SIGNAL', debounceMinutes: 5, maxPerDay: 4 },
        }
      ),
    ]);

    const past20m = past(20 * MIN);
    const past10m = past(10 * MIN);
    // Mark setup incidents as already decided so `missed` / `changed` don't enqueue them.
    await db.autoInvestigationDecision.createMany({
      data: [
        {
          incidentId: high.id,
          mode: 'ON',
          trigger: 'CREATED',
          depth: 'NONE',
          urgency: 'HIGH',
          facts: {},
          serviceId: service.id,
          teamId: team.id,
          outcome: 'NONE',
          completedAt: past20m,
        },
        {
          incidentId: low.id,
          mode: 'ON',
          trigger: 'CREATED',
          depth: 'NONE',
          urgency: 'LOW',
          facts: {},
          serviceId: service.id,
          teamId: team.id,
          outcome: 'NONE',
          completedAt: past20m,
        },
      ],
    });

    const staleIds: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const inc = await createTestIncident(`Stale disabled ${i}`, service.id, {
        teamId: team.id,
        urgency: 'HIGH',
        createdAt: past(30 * MIN),
      });
      staleIds.push(inc.id);
      await db.autoInvestigationDecision.create({
        data: {
          incidentId: inc.id,
          scopeKey: 'WORKSPACE',
          ruleId: 'stale-disabled',
          mode: 'ON',
          trigger: 'CREATED',
          depth: 'SUMMARY',
          ranDepth: 'SUMMARY',
          urgency: 'HIGH',
          facts: {},
          serviceId: service.id,
          teamId: team.id,
          outcome: 'DONE',
          completedAt: past20m,
        },
      });
      await db.squireProactiveNote.create({
        data: {
          incidentId: inc.id,
          kind: 'INVESTIGATION',
          generation: 1,
          mode: 'AI',
          createdAt: past20m,
          content: {
            v: 1,
            answer: 'Old',
            partial: false,
            teamId: team.id,
            sources: [{ kind: 'incident', id: inc.id }],
            citations: [],
            assessedAt: past20m.toISOString(),
            revision: 1,
            auto: {
              decisionId: `dec-stale-${i}`,
              ruleId: 'stale-disabled',
              scopeKey: 'WORKSPACE',
              depth: 'SUMMARY',
              action: {
                depth: 'SUMMARY',
                startDelaySeconds: 0,
                onlyIfStillOpen: true,
                dedupWindowMinutes: 0,
                reassess: { mode: 'ON_SIGNAL', debounceMinutes: 5, maxPerDay: 4 },
              },
            },
          },
        },
      });
      await db.alert.create({
        data: {
          serviceId: service.id,
          incidentId: inc.id,
          severity: 'error',
          createdAt: past(5 * MIN),
          payload: { summary: 'new alert' },
        },
      });
    }
    await db.$executeRaw`
      UPDATE "SquireProactiveNote"
      SET "updatedAt" = ${past20m}
      WHERE "incidentId" = ANY(${staleIds}::text[])
    `;

    const active = await createTestIncident('Active candidate', service.id, {
      teamId: team.id,
      urgency: 'HIGH',
      createdAt: past(30 * MIN),
    });
    await db.autoInvestigationDecision.create({
      data: {
        incidentId: active.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'live-active',
        mode: 'ON',
        trigger: 'CREATED',
        depth: 'SUMMARY',
        ranDepth: 'SUMMARY',
        urgency: 'HIGH',
        facts: {},
        serviceId: service.id,
        teamId: team.id,
        outcome: 'DONE',
        completedAt: past10m,
      },
    });
    await db.squireProactiveNote.create({
      data: {
        incidentId: active.id,
        kind: 'INVESTIGATION',
        generation: 1,
        mode: 'AI',
        createdAt: past10m,
        content: {
          v: 1,
          answer: 'Old active',
          partial: false,
          teamId: team.id,
          sources: [{ kind: 'incident', id: active.id }],
          citations: [],
          assessedAt: past10m.toISOString(),
          revision: 1,
          auto: {
            decisionId: 'dec-active',
            ruleId: 'live-active',
            scopeKey: 'WORKSPACE',
            depth: 'SUMMARY',
            action: {
              depth: 'SUMMARY',
              startDelaySeconds: 0,
              onlyIfStillOpen: true,
              dedupWindowMinutes: 0,
              reassess: { mode: 'ON_SIGNAL', debounceMinutes: 5, maxPerDay: 4 },
            },
          },
        },
      },
    });
    await db.$executeRaw`
      UPDATE "SquireProactiveNote"
      SET "updatedAt" = ${past10m}
      WHERE "incidentId" = ${active.id}
    `;
    await db.alert.create({
      data: {
        serviceId: service.id,
        incidentId: active.id,
        severity: 'error',
        createdAt: past(2 * MIN),
        payload: { summary: 'fresh signal' },
      },
    });

    // Disable `stale-disabled` on the live policy while keeping `live-active` enabled.
    await policy(
      audit,
      'ON',
      [
        {
          ...rule(
            'stale-disabled',
            { services: { in: [service.id] } },
            {
              depth: 'SUMMARY',
              reassess: { mode: 'ON_SIGNAL', debounceMinutes: 5, maxPerDay: 4 },
            }
          ),
          enabled: false,
        },
        rule(
          'live-active',
          { services: { in: [service.id] } },
          {
            depth: 'SUMMARY',
            reassess: { mode: 'ON_SIGNAL', debounceMinutes: 5, maxPerDay: 4 },
          }
        ),
      ],
      1
    );

    await scanAutoInvestigations(budget);
    const queued = await db.intelligenceWorkItem.findMany({
      where: { kind: WORK_KINDS.AUTO_INVESTIGATION },
      select: { subjectKey: true },
    });
    expect(queued.map(q => q.subjectKey)).toContain(active.id);
    expect(queued.filter(q => q.subjectKey !== active.id)).toEqual([]);
  });

  it('preserves evidence while waiting on a running parent and recovers the child when the parent fails', async () => {
    const { audit, service, team, high, low } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule(
        'corr',
        { services: { in: [service.id] }, storm: { in: ['NONE', 'PARENT', 'CHILD'] } },
        { depth: 'SUMMARY', dedupWindowMinutes: 60 }
      ),
    ]);
    await db.incidentRelationship.create({
      data: {
        sourceIncidentId: low.id,
        targetIncidentId: high.id,
        type: 'PARENT_CHILD',
        origin: 'RULE',
        decision: 'ACCEPTED',
        score: 0.9,
        evidence: { automatic: true },
        engineVersion: 'test',
      },
    });

    const runningParent = await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        mode: 'ON',
        trigger: 'CREATED',
        depth: 'SUMMARY',
        ranDepth: 'SUMMARY',
        urgency: 'HIGH',
        facts: {},
        serviceId: service.id,
        teamId: team.id,
        outcome: 'RUNNING',
        completedAt: null,
      },
    });

    expect(await run(low.id)).toBe('waiting');
    const waitingDecision = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: low.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(waitingDecision.outcome).toBe('WAITING_LINKED');
    expect(waitingDecision.linkedIncidentId).toBe(high.id);
    expect(
      await db.squireProactiveNote.findUnique({
        where: { incidentId_kind: { incidentId: low.id, kind: 'EVIDENCE' } },
      })
    ).not.toBeNull();

    // Parent fails -> periodic scan recovers child -> child generates its own brief.
    await db.autoInvestigationDecision.update({
      where: { id: runningParent.id },
      data: { outcome: 'FAILED', completedAt: new Date() },
    });
    await scanAutoInvestigations(budget);
    const queued = await db.intelligenceWorkItem.findMany({
      where: { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: low.id },
    });
    expect(queued.length).toBe(1);

    scriptSummary();
    expect(await run(low.id)).toBe('ran');
    const recoveredDecision = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: low.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(recoveredDecision.outcome).toBe('DONE');
    expect(
      await db.squireProactiveNote.findUnique({
        where: { incidentId_kind: { incidentId: low.id, kind: 'INVESTIGATION' } },
      })
    ).not.toBeNull();
  });

  it('enforces admission slot and money caps atomically under concurrent workers', async () => {
    const { audit, service, team } = await setup({ ai: true });
    await savePolicy(
      {
        scopeKey: 'WORKSPACE',
        mode: 'ON',
        inheritParent: true,
        definition: {
          stormCap: { windowMinutes: 10, maxRuns: 5 },
          rules: [
            rule(
              'capped',
              { services: { in: [service.id] } },
              {
                depth: 'SUMMARY',
                budget: { dailyUsd: 0.08, onExhaustion: 'SKIP' },
              }
            ),
          ],
        },
        expectedRevision: 0,
        skipShadowCheck: true,
      },
      audit
    );

    const incA = await createTestIncident('Concurrent A', service.id, {
      teamId: team.id,
      urgency: 'HIGH',
      createdAt: past(2 * MIN),
    });
    const incB = await createTestIncident('Concurrent B', service.id, {
      teamId: team.id,
      urgency: 'HIGH',
      createdAt: past(2 * MIN),
    });
    await db.alert.createMany({
      data: [
        {
          serviceId: service.id,
          incidentId: incA.id,
          severity: 'critical',
          payload: { summary: 'A', source: 'Datadog', severity: 'critical' },
        },
        {
          serviceId: service.id,
          incidentId: incB.id,
          severity: 'critical',
          payload: { summary: 'B', source: 'Datadog', severity: 'critical' },
        },
      ],
    });

    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const barrierDeps = {
      ...deps,
      beforeReserveLock: async () => {
        arrived += 1;
        if (arrived === 2) release();
        await gate;
      },
    };

    scriptSummary();
    await Promise.all([
      runAutoInvestigation({ subjectKey: incA.id, generation: 1 }, budget, undefined, {
        ...barrierDeps,
        now: () => new Date(),
      }),
      runAutoInvestigation({ subjectKey: incB.id, generation: 1 }, budget, undefined, {
        ...barrierDeps,
        now: () => new Date(),
      }),
    ]);

    const decisions = await db.autoInvestigationDecision.findMany({
      where: { incidentId: { in: [incA.id, incB.id] } },
    });
    const admittedToModel = decisions.filter(
      d =>
        d.outcome === 'DONE' &&
        d.ranDepth &&
        ['SUMMARY', 'INVESTIGATE', 'ESCALATING'].includes(d.ranDepth)
    );
    expect(admittedToModel.length, JSON.stringify(decisions)).toBe(1);
    expect(decisions.some(d => d.outcome === 'BUDGET_SKIPPED')).toBe(true);

    // Also test stormCap at 1 remaining slot with ample money budget -> 1 DONE + 1 DONE:STORM_CAP.
    await savePolicy(
      {
        scopeKey: 'WORKSPACE',
        mode: 'ON',
        inheritParent: true,
        definition: {
          stormCap: { windowMinutes: 10, maxRuns: 2 },
          rules: [
            rule(
              'capped',
              { services: { in: [service.id] } },
              {
                depth: 'SUMMARY',
                budget: { dailyUsd: 5, onExhaustion: 'SKIP' },
              }
            ),
          ],
        },
        expectedRevision: 1,
        skipShadowCheck: true,
      },
      audit
    );
    const incC = await createTestIncident('Concurrent C', service.id, {
      teamId: team.id,
      urgency: 'HIGH',
      createdAt: past(MIN),
    });
    const incD = await createTestIncident('Concurrent D', service.id, {
      teamId: team.id,
      urgency: 'HIGH',
      createdAt: past(MIN),
    });
    await db.alert.createMany({
      data: [
        {
          serviceId: service.id,
          incidentId: incC.id,
          severity: 'critical',
          payload: { summary: 'C', source: 'Datadog', severity: 'critical' },
        },
        {
          serviceId: service.id,
          incidentId: incD.id,
          severity: 'critical',
          payload: { summary: 'D', source: 'Datadog', severity: 'critical' },
        },
      ],
    });
    arrived = 0;
    let release2!: () => void;
    const gate2 = new Promise<void>(resolve => {
      release2 = resolve;
    });
    const barrierDeps2 = {
      ...deps,
      beforeReserveLock: async () => {
        arrived += 1;
        if (arrived === 2) release2();
        await gate2;
      },
    };
    scriptSummary();
    await Promise.all([
      runAutoInvestigation({ subjectKey: incC.id, generation: 1 }, budget, undefined, {
        ...barrierDeps2,
        now: () => new Date(),
      }),
      runAutoInvestigation({ subjectKey: incD.id, generation: 1 }, budget, undefined, {
        ...barrierDeps2,
        now: () => new Date(),
      }),
    ]);
    const stormDecisions = await db.autoInvestigationDecision.findMany({
      where: { incidentId: { in: [incC.id, incD.id] } },
    });
    expect(
      stormDecisions.filter(
        d => d.outcome === 'DONE' && d.ranDepth && ['SUMMARY', 'INVESTIGATE'].includes(d.ranDepth)
      ).length,
      JSON.stringify(stormDecisions)
    ).toBe(1);
    expect(stormDecisions.some(d => d.outcome === 'DONE:STORM_CAP')).toBe(true);
  });

  it('queues retry scans for failed brief handoffs and delivers only failed targets without repeating model work', async () => {
    const { audit, service, team, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule(
        'handoff-retry',
        { services: { in: [service.id] } },
        {
          depth: 'SUMMARY',
          delivery: {
            targets: ['EMAIL'],
            emails: ['oncall@example.com'],
          },
        }
      ),
    ]);

    await db.squireProactiveNote.create({
      data: {
        incidentId: high.id,
        kind: 'INVESTIGATION',
        generation: 1,
        mode: 'AI',
        content: {
          v: 1,
          answer: '1. **Database lock** — confidence 80%',
          partial: false,
          teamId: team.id,
          sources: [{ kind: 'incident', id: high.id }],
          citations: [],
          revision: 1,
        },
      },
    });
    const dec = await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'handoff-retry',
        mode: 'ON',
        trigger: 'CREATED',
        depth: 'SUMMARY',
        ranDepth: 'SUMMARY',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: team.id,
        outcome: 'DONE',
        completedAt: past(2 * MIN),
        facts: {
          delivery: {
            outcome: 'failed',
            hasFailed: true,
            pendingDispatch: false,
            attempts: 1,
            nextRetryAt: past(60_000).toISOString(),
            revision: 1,
            destinations: [
              {
                target: 'EMAIL',
                idempotencyKey: `squire-auto-investigation:${high.id}:1:email`,
                status: 'failed',
                error: 'TransientError',
                attempts: 1,
                updatedAt: past(2 * MIN).toISOString(),
              },
            ],
          },
        },
      },
    });

    await scanAutoInvestigations(budget);
    const queued = await db.intelligenceWorkItem.findUnique({
      where: { kind_subjectKey: { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: high.id } },
    });
    expect(queued).not.toBeNull();

    // Retry delivery on unchanged incident without making any LLM requests.
    expect(await run(high.id)).toBe('skipped');
    expect(model.requests.length).toBe(0);
    const updated = await db.autoInvestigationDecision.findUniqueOrThrow({ where: { id: dec.id } });
    const receipt = (
      updated.facts as {
        delivery?: {
          hasFailed?: boolean;
          destinations?: Array<{ status: string; attempts: number }>;
        };
      }
    ).delivery;
    expect(receipt?.hasFailed).toBe(false);
    expect(receipt?.destinations?.[0]?.status).toBe('queued');
    expect(receipt?.destinations?.[0]?.attempts).toBe(2);
  });

  it('preserves team-less incidents and honors service-inherited team OFF policies during reassessment scans', async () => {
    const { audit } = await setup({ ai: true });
    const teamOff = await createTestTeam('Team Off Reassess');
    const teamlessSvc = await createTestService('Teamless Reassess Svc');
    const inheritedOffSvc = await db.service.create({
      data: { name: 'Inherited Team Off Svc', teamId: teamOff.id },
    });

    await savePolicy(
      {
        scopeKey: 'WORKSPACE',
        mode: 'ON',
        inheritParent: true,
        definition: {
          rules: [
            rule(
              'ws-reassess',
              {},
              {
                depth: 'SUMMARY',
                reassess: { mode: 'ON_SIGNAL', debounceMinutes: 5, maxPerDay: 4 },
              }
            ),
          ],
        },
        expectedRevision: 0,
        skipShadowCheck: true,
      },
      audit
    );
    await savePolicy(
      {
        scopeKey: `TEAM:${teamOff.id}`,
        mode: 'OFF',
        inheritParent: false,
        definition: { rules: [] },
        expectedRevision: 0,
      },
      audit
    );

    const past20m = past(20 * MIN);
    const teamlessInc = await createTestIncident('Teamless open', teamlessSvc.id, {
      urgency: 'HIGH',
      createdAt: past(30 * MIN),
    });
    const inheritedOffInc = await createTestIncident('Inherited team off', inheritedOffSvc.id, {
      urgency: 'HIGH',
      createdAt: past(30 * MIN),
    });

    for (const [inc, svcId, svcTeamId] of [
      [teamlessInc, teamlessSvc.id, null],
      [inheritedOffInc, inheritedOffSvc.id, teamOff.id],
    ] as const) {
      await db.autoInvestigationDecision.create({
        data: {
          incidentId: inc.id,
          scopeKey: 'WORKSPACE',
          ruleId: 'ws-reassess',
          mode: 'ON',
          trigger: 'CREATED',
          depth: 'SUMMARY',
          ranDepth: 'SUMMARY',
          urgency: 'HIGH',
          facts: {},
          serviceId: svcId,
          teamId: svcTeamId,
          outcome: 'DONE',
          completedAt: past20m,
        },
      });
      await db.squireProactiveNote.create({
        data: {
          incidentId: inc.id,
          kind: 'INVESTIGATION',
          generation: 1,
          mode: 'AI',
          createdAt: past20m,
          content: {
            v: 1,
            answer: 'Initial',
            partial: false,
            sources: [{ kind: 'incident', id: inc.id }],
            citations: [],
            assessedAt: past20m.toISOString(),
            revision: 1,
            auto: {
              decisionId: `dec-${inc.id}`,
              ruleId: 'ws-reassess',
              scopeKey: 'WORKSPACE',
              depth: 'SUMMARY',
              action: {
                depth: 'SUMMARY',
                startDelaySeconds: 0,
                onlyIfStillOpen: true,
                dedupWindowMinutes: 0,
                reassess: { mode: 'ON_SIGNAL', debounceMinutes: 5, maxPerDay: 4 },
              },
            },
          },
        },
      });
      await db.$executeRaw`
        UPDATE "SquireProactiveNote" SET "updatedAt" = ${past20m} WHERE "incidentId" = ${inc.id}
      `;
      await db.alert.create({
        data: {
          serviceId: svcId,
          incidentId: inc.id,
          severity: 'error',
          createdAt: past(5 * MIN),
          payload: { summary: 'new alert' },
        },
      });
    }

    await scanAutoInvestigations(budget);

    const teamlessWork = await db.intelligenceWorkItem.findUnique({
      where: {
        kind_subjectKey: { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: teamlessInc.id },
      },
    });
    const inheritedOffWork = await db.intelligenceWorkItem.findUnique({
      where: {
        kind_subjectKey: {
          kind: WORK_KINDS.AUTO_INVESTIGATION,
          subjectKey: inheritedOffInc.id,
        },
      },
    });
    expect(teamlessWork).not.toBeNull();
    expect(inheritedOffWork).toBeNull();
  });

  it('does not retry failed delivery when the governing rule is disabled, deleted, or its policy is turned OFF', async () => {
    const { audit, service, team, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      {
        ...rule(
          'disabled-retry-rule',
          { services: { in: [service.id] } },
          {
            depth: 'SUMMARY',
            delivery: {
              targets: ['EMAIL'],
              emails: ['oncall@example.com'],
            },
          }
        ),
        enabled: false,
      },
    ]);

    await db.squireProactiveNote.create({
      data: {
        incidentId: high.id,
        kind: 'INVESTIGATION',
        generation: 1,
        mode: 'AI',
        content: {
          v: 1,
          answer: '1. **Database lock** — confidence 80%',
          partial: false,
          teamId: team.id,
          sources: [{ kind: 'incident', id: high.id }],
          citations: [],
          revision: 1,
          auto: {
            decisionId: 'dec-frozen',
            ruleId: 'disabled-retry-rule',
            scopeKey: 'WORKSPACE',
            depth: 'SUMMARY',
            action: {
              depth: 'SUMMARY',
              startDelaySeconds: 0,
              onlyIfStillOpen: true,
              dedupWindowMinutes: 0,
              delivery: {
                targets: ['EMAIL'],
                emails: ['frozen@example.com'],
              },
              reassess: { mode: 'OFF', debounceMinutes: 30, maxPerDay: 4 },
            },
          },
        },
      },
    });

    const dec = await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'disabled-retry-rule',
        mode: 'ON',
        trigger: 'CREATED',
        depth: 'SUMMARY',
        ranDepth: 'SUMMARY',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: team.id,
        outcome: 'DONE',
        completedAt: past(2 * MIN),
        facts: {
          delivery: {
            outcome: 'failed',
            hasFailed: true,
            pendingDispatch: false,
            attempts: 1,
            nextRetryAt: past(60_000).toISOString(),
            revision: 1,
            destinations: [
              {
                target: 'EMAIL',
                idempotencyKey: `squire-auto-investigation:${high.id}:1:email`,
                status: 'failed',
                error: 'TransientError',
                attempts: 1,
                updatedAt: past(2 * MIN).toISOString(),
              },
            ],
          },
        },
      },
    });

    const beforeNotifs = await db.notification.count({ where: { incidentId: high.id } });
    expect(await run(high.id)).toBe('skipped');
    const afterNotifs = await db.notification.count({ where: { incidentId: high.id } });
    expect(afterNotifs).toBe(beforeNotifs);

    const updated = await db.autoInvestigationDecision.findUniqueOrThrow({ where: { id: dec.id } });
    const receipt = (
      updated.facts as {
        delivery?: {
          hasFailed?: boolean;
          pendingDispatch?: boolean;
          destinations?: Array<{ status: string; reason?: string; attempts: number }>;
        };
      }
    ).delivery;
    expect(receipt?.hasFailed).toBe(false);
    expect(receipt?.pendingDispatch).toBe(false);
    expect(receipt?.destinations?.[0]?.status).toBe('suppressed');
    expect(receipt?.destinations?.[0]?.reason).toBe('policy_disabled');
    expect(receipt?.destinations?.[0]?.attempts).toBe(1);

    await scanAutoInvestigations(budget);
    const reQueued = await db.intelligenceWorkItem.findUnique({
      where: { kind_subjectKey: { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: high.id } },
    });
    expect(reQueued).toBeNull();
  });

  it('queues and executes delivery retries for EVIDENCE_ONLY fallback decisions without repeating model work', async () => {
    const { audit, service, team, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule(
        'evidence-only-retry',
        { services: { in: [service.id] } },
        {
          depth: 'SUMMARY',
          delivery: {
            targets: ['EMAIL'],
            emails: ['oncall@example.com'],
          },
        }
      ),
    ]);

    await db.squireProactiveNote.create({
      data: {
        incidentId: high.id,
        kind: 'EVIDENCE',
        generation: 1,
        mode: 'BASIC',
        content: {
          v: 1,
          generatedAt: past(2 * MIN).toISOString(),
          window: {
            start: past(20 * MIN).toISOString(),
            end: past(2 * MIN).toISOString(),
          },
          baselineWindow: null,
          resolution: {
            service: service.name,
            env: null,
            entity: null,
            source: null,
          },
          sections: [
            {
              recipeId: 'errors',
              signal: 'errors',
              label: 'Error rate',
              connection: { id: 'conn-1', name: 'Prometheus', kind: 'PROMETHEUS' },
              binding: 'MANUAL',
              status: 'ok',
              metric: { mean: 0.42, last: 0.55, max: 0.9, deltaPct: 120 },
              summary: 'Errors spiked 120% over baseline',
            },
          ],
          missing: [],
          digest: 'digest-evidence-only',
        },
      },
    });
    const dec = await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'evidence-only-retry',
        mode: 'ON',
        trigger: 'CREATED',
        depth: 'SUMMARY',
        ranDepth: 'EVIDENCE',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: team.id,
        outcome: 'EVIDENCE_ONLY',
        completedAt: past(2 * MIN),
        facts: {
          delivery: {
            outcome: 'failed',
            hasFailed: true,
            pendingDispatch: false,
            attempts: 1,
            nextRetryAt: past(60_000).toISOString(),
            revision: 1,
            destinations: [
              {
                target: 'EMAIL',
                idempotencyKey: `squire-auto-investigation:${high.id}:1:email`,
                status: 'failed',
                error: 'TransientError',
                attempts: 1,
                updatedAt: past(2 * MIN).toISOString(),
              },
            ],
          },
        },
      },
    });

    await scanAutoInvestigations(budget);
    const queued = await db.intelligenceWorkItem.findUnique({
      where: { kind_subjectKey: { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: high.id } },
    });
    expect(queued).not.toBeNull();

    expect(await run(high.id)).toBe('skipped');
    expect(model.requests.length).toBe(0);
    const updated = await db.autoInvestigationDecision.findUniqueOrThrow({ where: { id: dec.id } });
    const receipt = (
      updated.facts as {
        delivery?: {
          outcome?: string;
          hasFailed?: boolean;
          destinations?: Array<{ status: string; reason?: string; attempts: number }>;
        };
      }
    ).delivery;
    expect(receipt?.hasFailed, JSON.stringify(receipt)).toBe(false);
    expect(receipt?.destinations?.[0]?.status, JSON.stringify(receipt)).toBe('queued');
    expect(receipt?.destinations?.[0]?.attempts, JSON.stringify(receipt)).toBe(2);
  });

  it('honors forced reruns even after urgency was lowered (CHANGED classification)', async () => {
    const { audit, service, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule('all-open', { services: { in: [service.id] } }, { depth: 'SUMMARY' }),
    ]);

    scriptSummary();
    expect(await run(high.id)).toBe('ran');

    // Lower urgency so classificationTrigger yields 'CHANGED'.
    await db.incident.update({
      where: { id: high.id },
      data: { urgency: 'LOW' },
    });

    scriptSummary();
    const rerunOutcome = await runAutoInvestigation(
      { subjectKey: high.id, generation: 2, force: true },
      budget,
      undefined,
      deps
    );
    expect(rerunOutcome).toBe('ran');
    const latest = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: high.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(latest.outcome).toBe('DONE');
    expect(latest.urgency).toBe('LOW');
  });

  it('preserves and retries failed deliveries across urgency lowering (CHANGED / BASELINE)', async () => {
    const { audit, service, team, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule(
        'baseline-retry-rule',
        { services: { in: [service.id] } },
        {
          depth: 'SUMMARY',
          delivery: { targets: ['EMAIL'], emails: ['oncall@example.com'] },
        }
      ),
    ]);

    await db.squireProactiveNote.create({
      data: {
        incidentId: high.id,
        kind: 'INVESTIGATION',
        generation: 1,
        mode: 'AI',
        content: {
          v: 1,
          answer: '1. **Database lock** — confidence 80%',
          partial: false,
          teamId: team.id,
          sources: [{ kind: 'incident', id: high.id }],
          citations: [],
          revision: 1,
        },
      },
    });
    const dec = await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'baseline-retry-rule',
        mode: 'ON',
        trigger: 'CREATED',
        depth: 'SUMMARY',
        ranDepth: 'SUMMARY',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: team.id,
        outcome: 'DONE',
        createdAt: past(3 * MIN),
        completedAt: past(3 * MIN),
        facts: {
          delivery: {
            outcome: 'failed',
            hasFailed: true,
            pendingDispatch: false,
            attempts: 1,
            nextRetryAt: new Date(Date.now() + 10 * MIN).toISOString(),
            revision: 1,
            destinations: [
              {
                target: 'EMAIL',
                idempotencyKey: `squire-auto-investigation:${high.id}:1:email`,
                status: 'failed',
                error: 'TransientError',
                attempts: 1,
                updatedAt: past(3 * MIN).toISOString(),
              },
            ],
          },
        },
      },
    });

    // Lower urgency before retry time matures -> BASELINE decision is recorded.
    await db.incident.update({ where: { id: high.id }, data: { urgency: 'LOW' } });
    expect(await run(high.id)).toBe('skipped');
    const baseline = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: high.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(baseline.outcome).toBe('BASELINE');

    // Once retry window opens, scanAutoInvestigations still finds dec under BASELINE and retries it.
    await db.autoInvestigationDecision.update({
      where: { id: dec.id },
      data: {
        facts: {
          delivery: {
            outcome: 'failed',
            hasFailed: true,
            pendingDispatch: false,
            attempts: 1,
            nextRetryAt: past(60_000).toISOString(),
            revision: 1,
            destinations: [
              {
                target: 'EMAIL',
                idempotencyKey: `squire-auto-investigation:${high.id}:1:email`,
                status: 'failed',
                error: 'TransientError',
                attempts: 1,
                updatedAt: past(3 * MIN).toISOString(),
              },
            ],
          },
        },
      },
    });

    await scanAutoInvestigations(budget);
    const queued = await db.intelligenceWorkItem.findUnique({
      where: { kind_subjectKey: { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: high.id } },
    });
    expect(queued).not.toBeNull();

    expect(await run(high.id)).toBe('skipped');
    const updatedDec = await db.autoInvestigationDecision.findUniqueOrThrow({
      where: { id: dec.id },
    });
    const receipt = (
      updatedDec.facts as {
        delivery?: {
          hasFailed?: boolean;
          destinations?: Array<{ status: string; attempts: number }>;
        };
      }
    ).delivery;
    expect(receipt?.hasFailed).toBe(false);
    expect(receipt?.destinations?.[0]?.status).toBe('queued');
    expect(receipt?.destinations?.[0]?.attempts).toBe(2);
  });

  it('does not leak an older investigation note answer when retrying an EVIDENCE_ONLY fallback decision', async () => {
    const { audit, service, team, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule(
        'isolated-evidence-retry',
        { services: { in: [service.id] } },
        {
          depth: 'SUMMARY',
          delivery: { targets: ['EMAIL'], emails: ['oncall@example.com'] },
          reassess: { mode: 'OFF', debounceMinutes: 30, maxPerDay: 4 },
        }
      ),
    ]);

    const decOld = await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'isolated-evidence-retry',
        mode: 'ON',
        trigger: 'CREATED',
        depth: 'SUMMARY',
        ranDepth: 'SUMMARY',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: team.id,
        outcome: 'DONE',
        createdAt: past(10 * MIN),
        completedAt: past(10 * MIN),
        facts: {},
      },
    });
    await db.squireProactiveNote.create({
      data: {
        incidentId: high.id,
        kind: 'INVESTIGATION',
        generation: 1,
        mode: 'AI',
        content: {
          v: 1,
          answer: '1. **Stale unrelated hypothesis** — confidence 95%',
          partial: false,
          teamId: team.id,
          sources: [{ kind: 'incident', id: high.id }],
          citations: [],
          revision: 1,
          auto: {
            decisionId: decOld.id,
            ruleId: 'isolated-evidence-retry',
            scopeKey: 'WORKSPACE',
            depth: 'SUMMARY',
            action: {
              depth: 'SUMMARY',
              startDelaySeconds: 0,
              onlyIfStillOpen: true,
              dedupWindowMinutes: 0,
              reassess: { mode: 'OFF', debounceMinutes: 30, maxPerDay: 4 },
            },
          },
        },
      },
    });
    await db.squireProactiveNote.create({
      data: {
        incidentId: high.id,
        kind: 'EVIDENCE',
        generation: 2,
        mode: 'BASIC',
        content: {
          v: 1,
          generatedAt: past(2 * MIN).toISOString(),
          window: {
            start: past(20 * MIN).toISOString(),
            end: past(2 * MIN).toISOString(),
          },
          baselineWindow: null,
          resolution: {
            service: service.name,
            env: null,
            entity: null,
            source: null,
          },
          sections: [
            {
              recipeId: 'errors',
              signal: 'errors',
              label: 'Error rate',
              connection: { id: 'conn-1', name: 'Prometheus', kind: 'PROMETHEUS' },
              binding: 'MANUAL',
              status: 'ok',
              metric: { mean: 0.77, last: 0.85, max: 0.99, deltaPct: 240 },
              summary: 'Fresh error rate surge',
            },
          ],
          missing: [],
          digest: 'digest-fresh-evidence',
        },
      },
    });
    const decFallback = await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'isolated-evidence-retry',
        mode: 'ON',
        trigger: 'URGENCY_RAISED',
        depth: 'SUMMARY',
        ranDepth: 'EVIDENCE',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: team.id,
        outcome: 'EVIDENCE_ONLY',
        createdAt: past(2 * MIN),
        completedAt: past(2 * MIN),
        facts: {
          delivery: {
            outcome: 'failed',
            hasFailed: true,
            pendingDispatch: false,
            attempts: 1,
            nextRetryAt: past(60_000).toISOString(),
            revision: 1,
            destinations: [
              {
                target: 'EMAIL',
                idempotencyKey: `squire-auto-investigation:${high.id}:1:email`,
                status: 'failed',
                error: 'TransientError',
                attempts: 1,
                updatedAt: past(2 * MIN).toISOString(),
              },
            ],
          },
        },
      },
    });

    expect(await run(high.id)).toBe('skipped');
    const updated = await db.autoInvestigationDecision.findUniqueOrThrow({
      where: { id: decFallback.id },
    });
    const receipt = (
      updated.facts as {
        delivery?: {
          hasFailed?: boolean;
          destinations?: Array<{ status: string; attempts: number }>;
        };
      }
    ).delivery;
    expect(receipt?.hasFailed).toBe(false);
    expect(receipt?.destinations?.[0]?.status).toBe('queued');
    expect(receipt?.destinations?.[0]?.attempts).toBe(2);

    const sentNotif = await db.notification.findFirstOrThrow({
      where: { incidentId: high.id, channel: 'EMAIL' },
      orderBy: { createdAt: 'desc' },
    });
    const decryptedPayload = await decrypt(sentNotif.payloadEncrypted!);
    expect(sentNotif.message).toContain('Squire evidence:');
    expect(decryptedPayload).not.toContain('Stale unrelated hypothesis');
    expect(decryptedPayload).toContain('Error rate');
  });

  it('keeps failed or deferred deliveries discoverable and retryable after intervening NOT_MATERIAL or NO_RESULT reassessments', async () => {
    const { audit, service, team, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule(
        'reassess-resilient-retry',
        { services: { in: [service.id] } },
        {
          depth: 'SUMMARY',
          delivery: { targets: ['EMAIL'], content: 'SUMMARY', emails: ['oncall@example.com'] },
          reassess: { mode: 'OFF', debounceMinutes: 30, maxPerDay: 4 },
        }
      ),
    ]);

    const decDeliver = await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'reassess-resilient-retry',
        mode: 'ON',
        trigger: 'CREATED',
        depth: 'SUMMARY',
        ranDepth: 'SUMMARY',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: team.id,
        outcome: 'DONE',
        createdAt: past(10 * MIN),
        completedAt: past(10 * MIN),
        facts: {
          deliverySnapshot: {
            answer: '1. **Database lock** — confidence 80%',
            pack: {
              v: 1,
              generatedAt: past(10 * MIN).toISOString(),
              window: { start: past(25 * MIN).toISOString(), end: past(10 * MIN).toISOString() },
              baselineWindow: null,
              resolution: { service: service.name, env: null, entity: null, source: null },
              sections: [
                {
                  recipeId: 'errors',
                  signal: 'errors',
                  label: 'Original Error rate',
                  connection: { id: 'conn-1', name: 'Prometheus', kind: 'PROMETHEUS' },
                  binding: 'MANUAL',
                  status: 'ok',
                  metric: { mean: 0.42, last: 0.55, max: 0.9, deltaPct: 120 },
                  summary: 'Original spike',
                },
              ],
              missing: [],
              digest: 'digest-orig-pack',
            },
          },
          delivery: {
            outcome: 'rate_limited',
            hasFailed: true,
            pendingDispatch: false,
            attempts: 1,
            nextRetryAt: past(60_000).toISOString(),
            revision: 1,
            destinations: [
              {
                target: 'EMAIL',
                idempotencyKey: `squire-auto-investigation:${high.id}:1:email`,
                status: 'failed',
                reason: 'rate_limited',
                attempts: 1,
                updatedAt: past(10 * MIN).toISOString(),
              },
            ],
          },
        },
      },
    });
    // Intervening reassessment overwrites the EVIDENCE note before failing/no-op.
    await db.squireProactiveNote.create({
      data: {
        incidentId: high.id,
        kind: 'EVIDENCE',
        generation: 2,
        mode: 'BASIC',
        content: {
          v: 1,
          generatedAt: past(2 * MIN).toISOString(),
          window: { start: past(20 * MIN).toISOString(), end: past(2 * MIN).toISOString() },
          baselineWindow: null,
          resolution: { service: service.name, env: null, entity: null, source: null },
          sections: [
            {
              recipeId: 'golden',
              signal: 'golden',
              label: 'Newer CPU saturation',
              connection: { id: 'conn-1', name: 'Prometheus', kind: 'PROMETHEUS' },
              binding: 'MANUAL',
              status: 'ok',
              metric: { mean: 0.99, last: 0.99, max: 1.0, deltaPct: 990 },
              summary: 'Newer spike from overwritten reassessment note',
            },
          ],
          missing: [],
          digest: 'digest-overwritten-pack',
        },
      },
    });
    await db.squireProactiveNote.create({
      data: {
        incidentId: high.id,
        kind: 'INVESTIGATION',
        generation: 1,
        mode: 'AI',
        content: {
          v: 1,
          answer: '1. **Database lock** — confidence 80%',
          partial: false,
          teamId: team.id,
          sources: [{ kind: 'incident', id: high.id }],
          citations: [],
          revision: 1,
          auto: {
            decisionId: decDeliver.id,
            ruleId: 'reassess-resilient-retry',
            scopeKey: 'WORKSPACE',
            depth: 'SUMMARY',
            action: {
              depth: 'SUMMARY',
              startDelaySeconds: 0,
              onlyIfStillOpen: true,
              dedupWindowMinutes: 0,
              reassess: { mode: 'OFF', debounceMinutes: 30, maxPerDay: 4 },
            },
          },
        },
      },
    });

    // Intervening non-delivering reassessment outcomes (NOT_MATERIAL, NO_RESULT) must not shadow decDeliver.
    await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'reassess-resilient-retry',
        mode: 'ON',
        trigger: 'LIVE_SIGNAL',
        depth: 'SUMMARY',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: team.id,
        outcome: 'NOT_MATERIAL',
        createdAt: past(5 * MIN),
        completedAt: past(5 * MIN),
        facts: {},
      },
    });
    await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'reassess-resilient-retry',
        mode: 'ON',
        trigger: 'LIVE_INTERVAL',
        depth: 'SUMMARY',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: team.id,
        outcome: 'NO_RESULT:INVESTIGATION_UNAVAILABLE',
        createdAt: past(2 * MIN),
        completedAt: past(2 * MIN),
        facts: {},
      },
    });

    await scanAutoInvestigations(budget);
    const queued = await db.intelligenceWorkItem.findUnique({
      where: { kind_subjectKey: { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: high.id } },
    });
    expect(queued).not.toBeNull();

    expect(await run(high.id)).toBe('skipped');
    const retried = await db.autoInvestigationDecision.findUniqueOrThrow({
      where: { id: decDeliver.id },
    });
    const retriedFacts = retried.facts as {
      deliverySnapshot?: unknown;
      delivery?: {
        hasFailed?: boolean;
        destinations?: Array<{ status: string; attempts: number }>;
      };
    };
    const receipt = retriedFacts.delivery;
    expect(receipt?.hasFailed).toBe(false);
    expect(receipt?.destinations?.[0]?.status).toBe('queued');
    expect(receipt?.destinations?.[0]?.attempts).toBe(2);
    expect(retriedFacts.deliverySnapshot).toBeUndefined();

    const sentNotif = await db.notification.findFirstOrThrow({
      where: { incidentId: high.id, channel: 'EMAIL' },
      orderBy: { createdAt: 'desc' },
    });
    const decryptedPayload = await decrypt(sentNotif.payloadEncrypted!);
    expect(decryptedPayload).toContain('Original Error rate');
    expect(decryptedPayload).not.toContain('Newer CPU saturation');
  });

  it('gives an evidence-only run and subsequent revision-1 conclusion distinct deliveries and supersedes older failed handoffs', async () => {
    const { audit, service, low } = await setup({ ai: true });
    scriptSummary();

    await policy(audit, 'ON', [
      rule(
        'evid-then-concl',
        { services: { in: [service.id] } },
        {
          depth: 'EVIDENCE',
          startDelaySeconds: 0,
          delivery: { targets: ['EMAIL'], emails: ['oncall@example.com'] },
          reassess: { mode: 'OFF', debounceMinutes: 30, maxPerDay: 4 },
        }
      ),
    ]);

    expect(await run(low.id)).toBe('ran');
    const firstDec = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: low.id },
      orderBy: { createdAt: 'desc' },
    });
    // Simulate a still-failed/pending delivery on the evidence-only run (revision 1) before escalation.
    const failedEvidFacts = {
      ...(firstDec.facts as Record<string, unknown>),
      delivery: {
        decisionId: firstDec.id,
        outcome: 'failed',
        hasFailed: true,
        pendingDispatch: false,
        attempts: 1,
        nextRetryAt: new Date(Date.now() + 10 * MIN).toISOString(),
        revision: 1,
        destinations: [
          {
            target: 'EMAIL',
            idempotencyKey: `squire-auto-investigation:${low.id}:${firstDec.id}:email:evid`,
            status: 'failed',
            error: 'TransientError',
            attempts: 1,
            updatedAt: new Date().toISOString(),
          },
        ],
      },
    };
    await db.autoInvestigationDecision.update({
      where: { id: firstDec.id },
      data: { facts: failedEvidFacts as never },
    });

    const beforeCount = await db.notification.count({
      where: { incidentId: low.id, channel: 'EMAIL' },
    });
    expect(beforeCount).toBe(1);

    // Upgrade rule to SUMMARY and raise incident urgency -> first AI conclusion ALSO has revision 1!
    await policy(
      audit,
      'ON',
      [
        rule(
          'evid-then-concl',
          { services: { in: [service.id] } },
          {
            depth: 'SUMMARY',
            startDelaySeconds: 0,
            delivery: { targets: ['EMAIL'], emails: ['oncall@example.com'] },
            reassess: { mode: 'OFF', debounceMinutes: 30, maxPerDay: 4 },
          }
        ),
      ],
      1
    );
    await db.incident.update({ where: { id: low.id }, data: { urgency: 'HIGH' } });

    expect(await run(low.id)).toBe('ran');
    const decisions = await db.autoInvestigationDecision.findMany({
      where: { incidentId: low.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(decisions).toHaveLength(2);
    const conclusionDec = decisions[0]!;
    const oldEvidenceDec = decisions[1]!;

    // Both briefs created separate Notification rows despite sharing revision 1, and old pending delivery was superseded.
    const afterCount = await db.notification.count({
      where: { incidentId: low.id, channel: 'EMAIL' },
    });
    expect(afterCount).toBe(2);

    const oldReceipt = (
      oldEvidenceDec.facts as {
        delivery?: {
          hasFailed?: boolean;
          pendingDispatch?: boolean;
          destinations?: Array<{ status: string; reason?: string }>;
        };
      }
    ).delivery;
    expect(oldReceipt?.hasFailed).toBe(false);
    expect(oldReceipt?.pendingDispatch).toBe(false);
    expect(oldReceipt?.destinations?.[0]).toEqual(
      expect.objectContaining({ status: 'suppressed', reason: 'superseded' })
    );
    expect(conclusionDec.outcome).toBe('DONE');
  });

  it('recovers receipt writes after enqueue without creating duplicate notifications', async () => {
    const { audit, service, high } = await setup({ ai: true });
    scriptSummary();

    await policy(audit, 'ON', [
      rule(
        'receipt-write-fail-recovery',
        { services: { in: [service.id] } },
        {
          depth: 'SUMMARY',
          startDelaySeconds: 0,
          delivery: { targets: ['EMAIL'], emails: ['oncall@example.com'] },
          reassess: { mode: 'OFF', debounceMinutes: 30, maxPerDay: 4 },
        }
      ),
    ]);

    // Let completion atomic write persist initialDelivery (pendingDispatch: true), then fail the post-delivery receipt write once.
    const { default: appPrisma } = await import('@/lib/prisma');
    const originalUpdate = appPrisma.autoInvestigationDecision.update.bind(
      appPrisma.autoInvestigationDecision
    );
    let failedOnce = false;
    const spy = vi.spyOn(appPrisma.autoInvestigationDecision, 'update').mockImplementation(((args: {
      data?: { facts?: { delivery?: { pendingDispatch?: boolean } } };
    }) => {
      if (!failedOnce && args?.data?.facts?.delivery?.pendingDispatch === false) {
        failedOnce = true;
        return Promise.reject(new Error('SimulatedReceiptWriteTimeout')) as never;
      }
      return originalUpdate(args as never) as never;
    }) as never);

    try {
      expect(await run(high.id)).toBe('ran');
    } finally {
      spy.mockRestore();
    }
    expect(failedOnce).toBe(true);

    // Downstream Notification was ALREADY persisted before receipt update failed.
    expect(await db.notification.count({ where: { incidentId: high.id, channel: 'EMAIL' } })).toBe(
      1
    );
    const stranded = await db.autoInvestigationDecision.findFirstOrThrow({
      where: { incidentId: high.id },
      orderBy: { createdAt: 'desc' },
    });
    const strandedReceipt = (
      stranded.facts as { delivery?: { pendingDispatch?: boolean; nextRetryAt?: string } }
    ).delivery;
    expect(strandedReceipt?.pendingDispatch).toBe(true);

    // Backdate retry time so scanAutoInvestigations picks up the stranded receipt.
    await db.autoInvestigationDecision.update({
      where: { id: stranded.id },
      data: {
        facts: {
          ...(stranded.facts as Record<string, unknown>),
          delivery: { ...strandedReceipt, nextRetryAt: past(60_000).toISOString() },
        } as never,
      },
    });

    await scanAutoInvestigations(budget);
    const queued = await db.intelligenceWorkItem.findUnique({
      where: { kind_subjectKey: { kind: WORK_KINDS.AUTO_INVESTIGATION, subjectKey: high.id } },
    });
    expect(queued).not.toBeNull();

    expect(await run(high.id)).toBe('skipped');
    // Still ONLY ONE notification created across crash recovery!
    expect(await db.notification.count({ where: { incidentId: high.id, channel: 'EMAIL' } })).toBe(
      1
    );
    const healed = await db.autoInvestigationDecision.findUniqueOrThrow({
      where: { id: stranded.id },
    });
    const healedReceipt = (
      healed.facts as {
        delivery?: {
          pendingDispatch?: boolean;
          hasFailed?: boolean;
          destinations?: Array<{ status: string; attempts: number }>;
        };
      }
    ).delivery;
    expect(healedReceipt?.pendingDispatch).toBe(false);
    expect(healedReceipt?.hasFailed).toBe(false);
    expect(healedReceipt?.destinations?.[0]?.attempts).toBe(1);
    expect(['queued', 'delivered']).toContain(healedReceipt?.destinations?.[0]?.status);
  });

  it('suppresses retry instead of sending an old brief when the configured destination changes to a new recipient', async () => {
    const { audit, service, high } = await setup({ ai: true });
    await policy(audit, 'ON', [
      rule(
        'edited-email-rule',
        { services: { in: [service.id] } },
        {
          depth: 'SUMMARY',
          startDelaySeconds: 0,
          delivery: { targets: ['EMAIL'], emails: ['new-team@example.com'] },
          reassess: { mode: 'OFF', debounceMinutes: 30, maxPerDay: 4 },
        }
      ),
    ]);

    const { destinationEndpointDigest, destinationEmailHashes, destinationKey } =
      await import('@/lib/intelligence/auto-investigation/deliver');
    const originalPlan = {
      targets: ['EMAIL'] as const,
      content: 'VERDICT' as const,
      updates: 'EDIT_IN_PLACE' as const,
      minConfidence: 0,
      suppressInconclusive: false,
      suppressIfResolved: true,
      maxPostsPerHour: 6,
      emails: ['orig-team@example.com'],
    };
    const dec = await db.autoInvestigationDecision.create({
      data: {
        incidentId: high.id,
        scopeKey: 'WORKSPACE',
        ruleId: 'edited-email-rule',
        mode: 'ON',
        trigger: 'CREATED',
        depth: 'SUMMARY',
        ranDepth: 'SUMMARY',
        urgency: 'HIGH',
        serviceId: service.id,
        teamId: high.teamId,
        outcome: 'DONE',
        createdAt: past(5 * MIN),
        completedAt: past(5 * MIN),
        facts: {},
      },
    });
    const digest = destinationEndpointDigest('EMAIL', originalPlan as never);
    await db.autoInvestigationDecision.update({
      where: { id: dec.id },
      data: {
        facts: {
          deliverySnapshot: { answer: '1. **Bad deploy** — confidence 90%', pack: null },
          delivery: {
            decisionId: dec.id,
            outcome: 'failed',
            hasFailed: true,
            pendingDispatch: false,
            attempts: 1,
            nextRetryAt: past(60_000).toISOString(),
            revision: 1,
            destinations: [
              {
                target: 'EMAIL',
                idempotencyKey: destinationKey(high.id, dec.id, 'EMAIL', digest),
                endpointDigest: digest,
                emailHashes: destinationEmailHashes(originalPlan as never),
                status: 'failed',
                error: 'TransientError',
                attempts: 1,
                updatedAt: past(5 * MIN).toISOString(),
              },
            ],
          },
        } as never,
      },
    });

    await scanAutoInvestigations(budget);
    expect(await run(high.id)).toBe('skipped');

    expect(await db.notification.count({ where: { incidentId: high.id, channel: 'EMAIL' } })).toBe(
      0
    );
    const updated = await db.autoInvestigationDecision.findUniqueOrThrow({ where: { id: dec.id } });
    const receipt = (
      updated.facts as {
        delivery?: {
          hasFailed?: boolean;
          destinations?: Array<{ status: string; reason?: string }>;
        };
      }
    ).delivery;
    expect(receipt?.hasFailed).toBe(false);
    expect(receipt?.destinations?.[0]).toEqual(
      expect.objectContaining({ status: 'suppressed', reason: 'destination_changed' })
    );
  });
  it('investigates a Kuma check with explicit service/environment tags and keeps the checker observation separate', async () => {
    const { audit, high, service } = await setup();
    await db.alert.deleteMany({ where: { incidentId: high.id } });
    const event = transformUptimeKumaToEvent({
      heartbeat: {
        status: 0,
        monitorID: 42,
        msg: 'Request failed with status code 503',
        time: new Date().toISOString(),
        ping: 4000,
      },
      monitor: {
        id: 42,
        name: 'Public checkout health',
        type: 'http',
        url: 'https://checkout.example.com/health?token=private',
        tags: [
          { name: 'service', value: 'checkout-api' },
          { name: 'env', value: 'prod' },
        ],
      },
    } as Parameters<typeof transformUptimeKumaToEvent>[0])!;
    await db.alert.create({
      data: {
        incidentId: high.id,
        serviceId: service.id,
        severity: 'critical',
        labels: {},
        payload: event.payload as unknown as Prisma.InputJsonValue,
      },
    });
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE', delivery: { targets: [] } })]);
    expect(await run(high.id)).toBe('ran');
    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'EVIDENCE' } },
    });
    expect(note.content).toMatchObject({
      resolution: { source: 'UPTIME_KUMA', service: 'checkout-api', env: 'prod', entity: '42' },
    });
    const pack = note.content as {
      sections: Array<{ recipeId: string; summary: string; link?: string }>;
    };
    const check = pack.sections.find(section => section.recipeId === 'uptime-check')!;
    expect(check.summary).toContain('Reported HTTP status: 503');
    expect(check.summary).toContain('not a verified application root cause');
    expect(check.link).toBe('https://checkout.example.com/health');
    expect(reads).toContain(
      'sum:trace.http.request.errors{service:checkout-api,env:prod}.as_count()'
    );
  });

  it('a sparse Kuma notification uses the routed catalog service and reports omitted environment and monitor fields', async () => {
    const { audit, high, service } = await setup();
    await db.alert.deleteMany({ where: { incidentId: high.id } });
    const event = transformUptimeKumaToEvent({
      text: '[Public checkout health] [Down] timeout of 48000ms exceeded',
    })!;
    await db.alert.create({
      data: {
        incidentId: high.id,
        serviceId: service.id,
        severity: 'critical',
        labels: {},
        payload: event.payload as unknown as Prisma.InputJsonValue,
      },
    });
    await policy(audit, 'ON', [rule('all', {}, { depth: 'EVIDENCE', delivery: { targets: [] } })]);
    expect(await run(high.id)).toBe('ran');
    const note = await db.squireProactiveNote.findUniqueOrThrow({
      where: { incidentId_kind: { incidentId: high.id, kind: 'EVIDENCE' } },
    });
    expect(note.content).toMatchObject({
      resolution: {
        source: 'UPTIME_KUMA',
        service: expect.stringMatching(/^checkout(?:-|$)/),
        env: null,
      },
    });
    const pack = note.content as {
      sections: Array<{ recipeId: string; summary: string; scopeVerified?: boolean }>;
    };
    expect(pack.sections.find(section => section.recipeId === 'uptime-check')?.summary).toContain(
      'environment, telemetry service mapping'
    );
    expect(pack.sections.find(section => section.recipeId === 'errors')?.scopeVerified).toBe(false);
    expect(reads.some(query => query.includes('Public checkout health'))).toBe(false);
  });
});
