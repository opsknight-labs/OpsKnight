import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ConnectorAdapter,
  ResolvedConnection,
} from '@/lib/intelligence/connectors/adapters/types';
import type { Recipe } from '@/lib/intelligence/auto-investigation/recipes';
const state = vi.hoisted(() => ({
  bindings: [] as unknown[],
  changes: [] as unknown[],
  lanes: new Map<string, unknown>(),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    telemetryReadCache: {
      findFirst: vi.fn(async () => null),
      upsert: vi.fn(async () => ({})),
      deleteMany: vi.fn(async () => ({})),
    },
    telemetryBinding: {
      findMany: vi.fn(async () => state.bindings),
      update: vi.fn(async () => ({})),
    },
    observabilityConnection: { findMany: vi.fn(async () => []) },
    changeEvent: { findMany: vi.fn(async () => state.changes) },
    squireChannelBackoff: { findMany: vi.fn(async () => []), upsert: vi.fn(async () => ({})) },
    metricAnomaly: { findMany: vi.fn(async () => []) },
    serviceMetricTemplate: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock('@/lib/intelligence/connectors/service', () => ({
  contextFor: (
    connection: ResolvedConnection,
    options: { fetch?: typeof fetch; signal?: AbortSignal } = {}
  ) => ({ connection, fetch: options.fetch ?? fetch, signal: options.signal }),
  loadConnectionForLane: async (id: string) => state.lanes.get(id),
}));
import {
  collectEvidence,
  evidenceBrief,
  resetEvidenceCache,
  type EvidenceRequest,
} from '@/lib/intelligence/auto-investigation/evidence';
import { summarizeSeries, summarizeTraces } from '@/lib/intelligence/connectors/normalize';
import { ConnectorError } from '@/lib/intelligence/connectors/http';
import { renderSummary } from '@/lib/intelligence/auto-investigation/synthesize';
const request: EvidenceRequest = {
  incidentId: 'incident',
  serviceId: 'checkout',
  teamId: 'team',
  openedAt: new Date('2026-12-01T10:00:00Z'),
  now: new Date('2026-12-01T10:10:00Z'),
  resolution: { service: 'checkout', env: 'prod', entity: null, source: null },
  options: {
    signals: ['changes', 'traces', 'logs', 'golden'],
    baseline: false,
    lookbackMinutes: 30,
  },
};
function bind(
  id: string,
  kind: ResolvedConnection['kind'],
  recipes: Recipe[] | null = null,
  selector = {}
) {
  state.bindings.push({
    id,
    connectionId: id,
    source: 'MANUAL',
    selector,
    recipes,
    environment: 'prod',
  });
  state.lanes.set(id, {
    enabled: true,
    allowedTeamIds: ['team'],
    connection: {
      id,
      name: id,
      kind,
      baseUrl: 'https://github.com',
      org: 'acme',
      project: null,
      region: null,
      timeoutMs: 100,
      credential: { secret: 'fixture' },
      allowPrivateNetwork: false,
    },
  });
}
const ci: ConnectorAdapter = {
  test: async () => {},
  pipelines: async () => {
    throw new ConnectorError('HTTP_ERROR', 'denied', 403);
  },
};

beforeEach(async () => {
  state.bindings = [];
  state.changes = [];
  state.lanes.clear();
  await resetEvidenceCache();
});
describe('incident journey fixtures through the worker collector', () => {
  it('queries around the reported alert onset when ingestion is delayed', async () => {
    const pack = await collectEvidence(
      {
        ...request,
        leadAlert: { payload: { custom_details: { startsAt: '2026-12-01T08:00:00Z' } } },
      },
      { admit: async () => true }
    );
    expect(pack.window.start).toBe('2026-12-01T07:30:00.000Z');
    expect(pack.openedAt).toBe('2026-12-01T08:00:00.000Z');
  });

  it('reports onset outside the bounded window instead of implying it was investigated', async () => {
    const pack = await collectEvidence(
      {
        ...request,
        leadAlert: { payload: { custom_details: { startsAt: '2026-11-01T08:00:00Z' } } },
      },
      { admit: async () => true }
    );
    expect(pack.missing.some(gap => gap.detail.includes('outside the provider'))).toBe(true);
  });

  it('does not let a future alert timestamp move the investigation window', async () => {
    const pack = await collectEvidence(
      {
        ...request,
        leadAlert: { payload: { custom_details: { startsAt: '2026-12-31T08:00:00Z' } } },
      },
      { admit: async () => true }
    );
    expect(pack.openedAt).toBe(request.openedAt.toISOString());
    expect(pack.missing.some(gap => gap.detail.includes('in the future'))).toBe(true);
  });

  it('keeps APM cache entries separate across environments on the same connection', async () => {
    bind('apm', 'DATADOG', [
      {
        id: 'kpis',
        label: 'KPIs',
        capability: 'apm',
        signal: 'golden',
        view: 'kpis',
        baseline: false,
      },
    ]);
    (state.bindings[0] as { environment: string }).environment = '';
    const apm = vi.fn<NonNullable<ConnectorAdapter['apm']>>(async (_context, query) => ({
      summary: { spans: 100, error_pct: query.environment === 'prod' ? 10 : 1 },
    }));
    for (const env of ['prod', 'staging', 'prod']) {
      await collectEvidence(
        { ...request, resolution: { ...request.resolution, env } },
        {
          admit: async () => true,
          adapters: { DATADOG: { test: async () => {}, apm } },
        }
      );
    }
    expect(apm.mock.calls.map(call => call[1].environment)).toEqual(['prod', 'staging']);
  });
  it.each([false, true])(
    'attributes distributed trace identity only to the mapped service (checkout failure: %s)',
    async checkoutFails => {
      bind('trace', 'TEMPO');
      const traceId = 'b'.repeat(32);
      const pack = await collectEvidence(
        { ...request, referenceTraceId: traceId },
        {
          admit: async () => true,
          adapters: {
            TEMPO: {
              test: async () => {},
              traces: async () =>
                summarizeTraces({ start: request.openedAt, end: request.now }, [
                  {
                    traceId,
                    spanId: 'root',
                    service: 'gateway',
                    name: 'proxy',
                    startMs: request.openedAt.getTime(),
                    durationMs: 10,
                    error: true,
                    environment: 'prod',
                    revision: 'gateway-sha',
                    workload: 'gateway-pod',
                  },
                  {
                    traceId,
                    spanId: 'child',
                    parentId: 'root',
                    service: 'checkout',
                    name: 'pay',
                    startMs: request.openedAt.getTime(),
                    durationMs: 5,
                    error: checkoutFails,
                    environment: 'prod',
                    revision: 'checkout-sha',
                    workload: 'checkout-pod',
                  },
                ]),
            },
          },
        }
      );
      expect(pack.sections.find(section => section.signal === 'traces')?.identity).toMatchObject({
        service: 'checkout',
        revision: 'checkout-sha',
        workload: 'checkout-pod',
        failedOperation: checkoutFails,
      });
    }
  );
  it('reports every failed repository read as an error and retains mixed coverage', async () => {
    bind('ci', 'GITHUB_ACTIONS');
    state.changes = ['api', 'web'].map(repo => ({
      serviceId: 'checkout',
      summary: repo,
      kind: 'DEPLOY',
      occurredAt: request.openedAt,
      url: `https://github.com/acme/${repo}/commit/abcdef1`,
      version: 'abcdef1',
      labels: { environment: 'prod' },
    }));
    let pack = await collectEvidence(request, {
      adapters: { GITHUB_ACTIONS: ci },
      admit: async () => true,
    });
    expect(pack.sections.find(section => section.recipeId === 'ci-runs')?.status).toBe('error');
    expect(evidenceBrief(pack)).toContain('could not be read');
    await resetEvidenceCache();
    pack = await collectEvidence(request, {
      adapters: {
        GITHUB_ACTIONS: {
          ...ci,
          pipelines: async (_context, query) => {
            if (query.repository.endsWith('web'))
              throw new ConnectorError('HTTP_ERROR', 'denied', 403);
            return {
              provider: 'github_actions',
              repository: query.repository,
              runs: [
                {
                  id: '42',
                  name: 'build',
                  branch: 'main',
                  sha: 'abcdef1',
                  event: 'push',
                  status: 'completed',
                  conclusion: 'failure',
                  startedAt: request.openedAt.toISOString(),
                  updatedAt: request.now.toISOString(),
                  url: 'https://github.com/acme/api/actions/runs/42',
                },
              ],
            };
          },
        },
      },
      admit: async () => true,
    });
    expect(pack.sections.find(section => section.recipeId === 'ci-runs')).toMatchObject({
      status: 'ok',
      coverage: 'partial',
    });
    expect(evidenceBrief(pack)).toContain('1 runs in the window, 1 failed');
    expect(evidenceBrief(pack)).toContain('partial coverage');
    expect(evidenceBrief(pack)).toContain('could not be read');
  });
  it('distinguishes successful empty CI scans from failed reads', async () => {
    bind('ci', 'GITHUB_ACTIONS', null, { entity: 'acme/api' });
    const pack = await collectEvidence(request, {
      adapters: {
        GITHUB_ACTIONS: {
          ...ci,
          pipelines: async () => ({ provider: 'github_actions', repository: 'acme/api', runs: [] }),
        },
      },
      admit: async () => true,
    });
    expect(pack.sections.find(section => section.recipeId === 'ci-runs')).toMatchObject({
      status: 'empty',
    });
  });
  it('preserves healthy evidence while another connector rate limits', async () => {
    bind('logs', 'LOKI');
    bind('trace', 'TEMPO');
    const pack = await collectEvidence(request, {
      admit: async () => true,
      adapters: {
        LOKI: {
          test: async () => {},
          logs: async () => ({
            kind: 'logs',
            query: 'fixture',
            window: { start: request.openedAt.toISOString(), end: request.now.toISOString() },
            matched: 1,
            lines: [{ at: request.now.toISOString(), text: 'upstream unavailable' }],
            truncated: false,
          }),
        },
        TEMPO: {
          test: async () => {},
          traces: async () => {
            throw new ConnectorError('HTTP_ERROR', 'rate limit', 429, { retryAfterMs: 30000 });
          },
        },
      },
    });
    expect(
      pack.sections.some(section => section.connection?.id === 'logs' && section.status === 'ok')
    ).toBe(true);
    expect(evidenceBrief(pack)).toContain('HTTP_429');
  });
  it('retrieves the alert exact trace and names its failing span', async () => {
    bind('trace', 'TEMPO');
    const traces = vi.fn<NonNullable<ConnectorAdapter['traces']>>(async (_context, query) => ({
      kind: 'traces' as const,
      window: { start: request.openedAt.toISOString(), end: request.now.toISOString() },
      traces: [
        {
          traceId: query.traceId ?? 'a'.repeat(32),
          rootService: 'checkout',
          rootName: 'POST /pay',
          startedAt: request.openedAt.toISOString(),
          durationMs: 5,
          spanCount: 1,
          errorCount: 1,
          services: ['checkout'],
          spans: [
            { depth: 0, service: 'checkout', name: 'charge-card', durationMs: 5, error: true },
          ],
          truncated: false,
        },
      ],
      truncated: false,
    }));
    const pack = await collectEvidence(
      { ...request, referenceTraceId: 'a'.repeat(32) },
      { admit: async () => true, adapters: { TEMPO: { test: async () => {}, traces } } }
    );
    expect(traces.mock.calls[0][1].traceId).toBe('a'.repeat(32));
    expect(evidenceBrief(pack)).toContain('charge-card');
  });
  it('shows a failed Argo resource and its timing against incident onset', async () => {
    bind('argo', 'ARGOCD');
    const pack = await collectEvidence(request, {
      admit: async () => true,
      adapters: {
        ARGOCD: {
          test: async () => {},
          deployments: async () => ({
            sync: { status: 'OutOfSync', revision: 'bad' },
            health: { status: 'Degraded' },
            lastOperation: { phase: 'Failed', startedAt: '2026-12-01T09:59:00Z' },
            resources: {
              unhealthy: [
                { kind: 'Deployment', name: 'checkout', message: 'ProgressDeadlineExceeded' },
              ],
            },
          }),
        },
      },
    });
    expect(evidenceBrief(pack)).toContain('Deployment/checkout');
    expect(evidenceBrief(pack)).toContain('before incident onset');
  });
  it('never reads a connection restricted to another team or a mismatched environment selector', async () => {
    bind('private', 'TEMPO');
    bind('wrong-env', 'TEMPO', null, { env: 'staging' });
    (state.bindings.at(-1) as { environment: string }).environment = '';
    (state.lanes.get('private') as { allowedTeamIds: string[] }).allowedTeamIds = ['other-team'];
    const traces = vi.fn();
    const pack = await collectEvidence(request, {
      admit: async () => true,
      adapters: { TEMPO: { test: async () => {}, traces } },
    });
    expect(traces).not.toHaveBeenCalled();
    expect(pack.missing.map(gap => gap.reason)).toContain('NOT_ALLOWED');
    expect(pack.sections.some(section => section.reason === 'ENVIRONMENT_MISMATCH')).toBe(true);
  });
  it('a failed read cannot support a rendered cause', async () => {
    bind('trace', 'TEMPO');
    const pack = await collectEvidence(request, {
      admit: async () => true,
      adapters: {
        TEMPO: {
          test: async () => {},
          traces: async () => {
            throw new ConnectorError('TIMEOUT', 'timeout');
          },
        },
      },
    });
    const index = pack.sections.findIndex(section => section.status === 'error');
    const rendered = renderSummary(
      {
        headline: 'Incomplete',
        hypotheses: [
          {
            title: 'Healthy',
            explanation: 'nothing unusual',
            confidence: 0.99,
            evidence: [`s${index + 1}`],
          },
        ],
        nextChecks: [],
        inconclusive: false,
      },
      pack
    );
    expect(rendered.inconclusive).toBe(true);
    expect(rendered.answer).not.toContain('**Healthy**');
  });
  it('bounds actual vendor calls per connection while retaining useful evidence', async () => {
    const recipes = Array.from({ length: 20 }, (_, index): Recipe => ({
      id: `metric-${index}`,
      label: `metric ${index}`,
      capability: 'metrics',
      signal: 'golden',
      query: `metric_${index}`,
      baseline: false,
    }));
    bind('metrics', 'PROMETHEUS', recipes);
    const fetch = vi.fn(async () => Response.json({}));
    const pack = await collectEvidence(request, {
      fetch,
      admit: async () => true,
      adapters: {
        PROMETHEUS: {
          test: async () => {},
          metrics: async (context, query) => {
            await context.fetch(`https://vendor.example.com/${query.query}`);
            return summarizeSeries(query.query, query.window, [
              { labels: {}, points: [[request.now.getTime(), 1]] },
            ]);
          },
        },
      },
    });
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(12);
    expect(pack.sections.some(section => section.status === 'ok')).toBe(true);
    expect(pack.sections.some(section => section.reason === 'BUDGET_LIMIT')).toBe(true);
    expect(evidenceBrief(pack)).toContain('call or time limits');
  });

  it('an exact Azure build alert returns that build and failed task without claiming deployment', async () => {
    bind('azure', 'AZURE_DEVOPS');
    const lane = state.lanes.get('azure') as { connection: ResolvedConnection };
    lane.connection.baseUrl = 'https://dev.azure.com/acme';
    lane.connection.project = 'checkout';
    const azurePipelines = vi.fn<NonNullable<ConnectorAdapter['azurePipelines']>>(async () => ({
      runs: [
        {
          id: 42,
          result: 'failed',
          commit: 'abcdef1',
          url: 'https://dev.azure.com/acme/checkout/_build/results?buildId=42',
        },
      ],
      failure: { records: [{ name: 'Run unit tests' }], logTail: ['payment assertion failed'] },
    }));
    const pack = await collectEvidence(
      {
        ...request,
        leadAlert: {
          payload: {
            custom_details: {
              resource: {
                id: 42,
                url: 'https://dev.azure.com/acme/checkout/_apis/build/builds/42',
              },
            },
          },
        },
      },
      {
        admit: async () => true,
        adapters: { AZURE_DEVOPS: { test: async () => {}, azurePipelines } },
      }
    );
    expect(azurePipelines.mock.calls[0][1]).toMatchObject({ project: 'checkout', buildId: 42 });
    expect(evidenceBrief(pack)).toContain('run unit tests');
    expect(evidenceBrief(pack)).toContain('payment assertion failed');
    expect(evidenceBrief(pack)).toContain('does not verify deployment');
  });
});
