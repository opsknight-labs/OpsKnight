import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/prisma', () => ({
  default: {
    telemetryReadCache: {
      findFirst: vi.fn(async () => null),
      upsert: vi.fn(async () => ({})),
      deleteMany: vi.fn(async () => ({})),
    },
  },
}));
import {
  readMetric,
  resetEvidenceCache,
  gapLines,
  diverseSections,
  type EvidenceSection,
} from '@/lib/intelligence/auto-investigation/evidence';
import { renderSummary } from '@/lib/intelligence/auto-investigation/synthesize';
import { capabilityStatus } from '@/lib/intelligence/auto-investigation/readiness';
import { correlationLines } from '@/lib/intelligence/auto-investigation/correlate';
import { alertContext } from '@/lib/intelligence/auto-investigation/alert-context';
import { DEFAULT_RECIPES } from '@/lib/intelligence/auto-investigation/recipes';
import { sentryAdapter } from '@/lib/intelligence/connectors/adapters/sentry';
import type {
  AdapterContext,
  ConnectorAdapter,
} from '@/lib/intelligence/connectors/adapters/types';
import type { RawSeries } from '@/lib/intelligence/connectors/normalize';
const window = { start: new Date('2026-12-01T10:00:00Z'), end: new Date('2026-12-01T10:10:00Z') };
const context: AdapterContext = {
  connection: {
    id: 'fixture',
    name: 'fixture',
    kind: 'AZURE_MONITOR',
    baseUrl: 'https://sentry.io',
    org: 'acme',
    project: 'checkout',
    region: null,
    allowPrivateNetwork: false,
    timeoutMs: 2000,
    credential: { secret: 'fixture' },
  },
  fetch: async () => Response.json([]),
};
const section = (id: string, over: Partial<EvidenceSection> = {}): EvidenceSection => ({
  recipeId: id,
  signal: 'changes',
  label: id,
  connection: { id, name: id, kind: 'GITHUB_ACTIONS' },
  binding: 'MANUAL',
  status: 'ok',
  summary: 'fixture observation',
  scopeVerified: true,
  identity: { service: 'checkout', environment: 'prod' },
  ...over,
});
beforeEach(async () => resetEvidenceCache());
describe('Azure incident counts', () => {
  const at = window.start.getTime();
  const series: RawSeries[] = [
    {
      labels: { column: 'requests' },
      points: [
        [at, 100],
        [at + 300000, 900],
      ],
    },
    {
      labels: { column: 'failed' },
      points: [
        [at, 5],
        [at + 300000, 5],
      ],
    },
  ];
  const read = (raw: RawSeries[], metricColumn: string, denominatorColumn?: string) =>
    readMetric(
      { test: async () => {}, series: async () => raw } satisfies ConnectorAdapter,
      context,
      'fixture',
      window,
      'fixture',
      window.start,
      { metricColumn, denominatorColumn }
    );
  it('reports 1,000 requests, 10 failures and the weighted 1% rate separately', async () => {
    expect((await read(series, 'requests'))?.mean).toBe(1000);
    expect((await read(series, 'failed'))?.mean).toBe(10);
    expect((await read(series, 'failed', 'requests'))?.mean).toBe(1);
    expect(
      DEFAULT_RECIPES.AZURE_MONITOR?.filter(recipe => recipe.metricColumn).map(
        recipe => recipe.unit
      )
    ).toEqual(['requests', 'failures', '%']);
  });
  it.each([0, undefined])('does not manufacture a rate from denominator %s', async denominator => {
    const raw = [
      series[1],
      ...(denominator === undefined
        ? []
        : [
            {
              labels: { column: 'requests' },
              points: [
                [at, denominator],
                [at + 300000, denominator],
              ] as Array<[number, number]>,
            },
          ]),
    ];
    expect(await read(raw, 'failed', 'requests')).toBeNull();
  });
  it('rejects an incomplete timestamp alignment', async () => {
    expect(
      await read(
        [series[1], { labels: { column: 'requests' }, points: [[at, 100]] }],
        'failed',
        'requests'
      )
    ).toBeNull();
  });
});
describe('readiness and truthful gaps', () => {
  it.each([
    ['HTTP_403', 'Permission denied'],
    ['HTTP_429', 'Rate limited'],
    ['TIMEOUT', 'Timed out'],
    ['UNSUPPORTED', 'Unsupported'],
  ] as const)('shows %s independently', (reason, label) =>
    expect(capabilityStatus({ status: 'error', reason })).toBe(label)
  );
  it('distinguishes an empty successful query from identity-only readiness', () => {
    expect(capabilityStatus({ status: 'empty' })).toBe('No matching data');
    expect(capabilityStatus({ status: 'skipped', reason: 'UNRESOLVED' })).toBe('Not verified');
  });
  it('does not hide errors on an inferred connection', () => {
    const lines = gapLines([
      section('ci', {
        status: 'error',
        binding: 'INFERRED',
        reason: 'HTTP_403',
        summary: 'repository access denied',
      }),
    ]);
    expect(lines.join()).toContain('error (HTTP_403)');
    expect(lines.join()).not.toContain('nothing for this service');
  });
  it('does not schedule unimplemented Grafana Tempo proxy reads', () =>
    expect(DEFAULT_RECIPES.GRAFANA?.some(recipe => recipe.capability === 'traces')).toBe(false));
  it('reserves a deploy or trace when metrics fill the pack', () => {
    const metrics = Array.from({ length: 45 }, (_, i) => section(`m${i}`, { signal: 'golden' }));
    const result = diverseSections(
      [...metrics, section('deploy'), section('trace', { signal: 'traces' })],
      40
    );
    expect(result.map(section => section.recipeId)).toEqual(
      expect.arrayContaining(['deploy', 'trace'])
    );
  });
});
describe('Sentry incident scope', () => {
  it('uses exact organization, project, environment and time without promoting lifetime counts', async () => {
    let seen: URL | undefined;
    const result = await sentryAdapter.errors!(
      {
        ...context,
        fetch: async url => {
          seen = new URL(url);
          return Response.json([
            {
              id: '1',
              title: 'old busy issue',
              count: '100000',
              filtered: { count: '2' },
              permalink: 'https://sentry.io/issues/1/',
            },
          ]);
        },
      },
      { window, environment: 'prod' }
    );
    expect(seen?.pathname).toBe('/api/0/organizations/acme/issues/');
    expect(seen?.searchParams.get('project')).toBe('checkout');
    expect(seen?.searchParams.get('environment')).toBe('prod');
    expect(seen?.searchParams.get('start')).toBe(window.start.toISOString());
    expect(seen?.searchParams.get('end')).toBe(window.end.toISOString());
    expect(seen?.searchParams.has('statsPeriod')).toBe(false);
    expect(result.issues[0]).toMatchObject({
      events: 2,
      lifetimeEvents: 100000,
      link: 'https://sentry.io/issues/1/',
    });
  });
});
describe('correlation confidence', () => {
  it('retains exact trace IDs from alerts and rejects malformed IDs', () => {
    const alert = (id: string) =>
      alertContext({ payload: { custom_details: { labels: { trace_id: id } } } });
    expect(alert('a'.repeat(32)).traceId).toBe('a'.repeat(32));
    expect(alert('../secret').traceId).toBeUndefined();
  });
  it('recognizes a matching deployed SHA with source links', () => {
    const lines = correlationLines({
      sections: [
        section('build', {
          identity: { service: 'checkout', environment: 'prod', commit: 'abc' },
          link: 'https://github.com/a/b/actions/runs/1',
        }),
        section('argo', {
          identity: { service: 'checkout', environment: 'prod', revision: 'abc', deployed: true },
        }),
      ],
    });
    expect(lines.join()).toContain('matches the commit');
    expect(lines.join()).toContain('https://github.com/');
  });
  it('surfaces a build that never deployed as contradictory evidence', () => {
    const lines = correlationLines({
      sections: [
        section('build', { identity: { service: 'checkout', environment: 'prod', commit: 'bad' } }),
        section('argo', {
          identity: { service: 'checkout', environment: 'prod', revision: 'good', deployed: true },
        }),
      ],
    });
    expect(lines.join()).toContain('Contradiction');
    expect(lines.join()).not.toContain('matches the commit');
  });
  it('never joins the same name across environments', () => {
    const lines = correlationLines({
      sections: [
        section('build', {
          identity: { service: 'checkout', environment: 'staging', commit: 'abc' },
        }),
        section('argo', {
          identity: { service: 'checkout', environment: 'prod', revision: 'abc', deployed: true },
        }),
      ],
    });
    expect(lines.join()).toContain('different environments');
    expect(lines.join()).not.toContain('matches the commit');
  });
  it('does not compare deployment revisions across different services', () => {
    const lines = correlationLines({
      sections: [
        section('build', {
          identity: { service: 'checkout', environment: 'prod', commit: 'abc' },
        }),
        section('argo', {
          identity: { service: 'catalog', environment: 'prod', revision: 'def', deployed: true },
        }),
      ],
    });
    expect(lines.join()).not.toContain('Contradiction');
    expect(lines.join()).not.toContain('matches the commit');
  });
  it('a commit near onset remains a lead until deployment and the failing operation are verified', () => {
    const base = {
      v: 1 as const,
      generatedAt: window.end.toISOString(),
      window: { start: window.start.toISOString(), end: window.end.toISOString() },
      baselineWindow: null,
      resolution: { service: 'checkout', env: 'prod', entity: null, source: null },
      sections: [
        section('commit', {
          identity: { service: 'checkout', environment: 'prod', commit: 'abc' },
        }),
      ],
      missing: [],
      digest: 'fixture',
    };
    const summary = {
      headline: 'Deployment lead',
      hypotheses: [
        {
          title: 'Error spike',
          explanation: 'Commit near onset',
          confidence: 0.95,
          evidence: ['s1'],
        },
      ],
      nextChecks: [],
      inconclusive: false,
    };
    expect(renderSummary(summary, base)).toMatchObject({ topConfidence: 0.39, inconclusive: true });
    base.sections.push(
      section('argo', {
        identity: { service: 'checkout', environment: 'prod', revision: 'abc', deployed: true },
      })
    );
    base.sections.push(
      section('trace', {
        signal: 'traces',
        identity: {
          service: 'checkout',
          environment: 'prod',
          revision: 'abc',
          failedOperation: true,
        },
      })
    );
    expect(
      renderSummary(
        { ...summary, hypotheses: [{ ...summary.hypotheses[0], evidence: ['s1', 's2', 's3'] }] },
        base
      )
    ).toMatchObject({ topConfidence: 0.69, inconclusive: false });
    base.sections[2].scopeVerified = false;
    expect(
      renderSummary(
        { ...summary, hypotheses: [{ ...summary.hypotheses[0], evidence: ['s1', 's2', 's3'] }] },
        base
      )
    ).toMatchObject({ topConfidence: 0.39, inconclusive: true });
  });
  it('does not promote an issue whose observations are all outside the incident window', async () => {
    const result = await sentryAdapter.errors!(
      {
        ...context,
        fetch: async () =>
          Response.json([
            {
              id: 'old',
              title: 'Old busy issue',
              count: '100000',
              firstSeen: '2020-01-01T00:00:00Z',
              lastSeen: '2020-01-02T00:00:00Z',
            },
          ]),
      },
      { window }
    );
    expect(result.issues).toHaveLength(0);
  });
});
