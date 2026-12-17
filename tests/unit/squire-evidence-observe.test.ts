import { describe, expect, it, vi } from 'vitest';

// Every source is visible: these tests are about what observe() records, not about access checks.
vi.mock('@/lib/intelligence/squire/evidence-access', () => ({
  sourceKey: (source: { kind: string; id: string }) => `${source.kind}:${source.id}`,
  readSourceStates: async (_actor: unknown, sources: Array<{ kind: string; id: string }>) =>
    new Map(sources.map(source => [`${source.kind}:${source.id}`, {}])),
}));

import { assessClaim } from '@/lib/intelligence/auto-investigation/claims';
import { investigationEvidence } from '@/lib/intelligence/auto-investigation/projection';
import type { EvidencePack } from '@/lib/intelligence/auto-investigation/evidence';
import { SquireEvidenceRegistry, type IncidentReadScope } from '@/lib/intelligence/squire/evidence';

const registry = () =>
  new SquireEvidenceRegistry({ id: 'u1', status: 'ACTIVE' } as never, 'INTERNAL');
type Observed = {
  data: unknown;
  evidence: Array<Record<string, unknown>>;
  truncated?: boolean;
  error?: string;
};

const telemetryPack = (): EvidencePack => ({
  v: 1,
  generatedAt: '2026-12-06T10:00:00Z',
  window: { start: '2026-12-06T09:00:00Z', end: '2026-12-06T10:00:00Z' },
  baselineWindow: null,
  resolution: { service: 'checkout', env: 'prod', entity: null, source: null },
  sections: [
    {
      recipeId: 'trace',
      signal: 'traces',
      label: 'Failure',
      binding: 'MANUAL',
      status: 'ok',
      scopeVerified: true,
      connection: { id: 'tempo', name: 'Tempo', kind: 'TEMPO' },
      identity: { service: 'checkout', environment: 'prod', traceId: 'a'.repeat(32) },
      summary: 'Failure observed.',
    },
  ],
  missing: [],
  digest: 'fixture',
});

describe('SquireEvidenceRegistry.observe', () => {
  it('carries only retained validated section metadata into the claim ledger', async () => {
    const evidence = registry();
    const source = telemetryPack();
    const out = (await evidence.observe(
      'get_telemetry_evidence',
      { id: 'i1' },
      investigationEvidence(source, 'i1')
    )) as Observed;
    expect(out.error).toBeUndefined();
    const handle = (out.data as { sections: Array<{ evidenceHandle: string }> }).sections[0]
      .evidenceHandle;
    expect(handle).toMatch(/^E\d+:s1:[0-9a-f]{12}$/);
    expect(evidence.entries().find(e => e.handle === handle)?.sections?.[0]).toMatchObject({
      scopeVerified: true,
      identity: { traceId: 'a'.repeat(32), environment: 'prod' },
    });
    expect(evidence.entries().find(e => e.kind === 'observability')?.sections).toBeUndefined();
    // Unrelated source reads cannot manufacture telemetry metadata merely by returning a similar field.
    await evidence.observe(
      'get_service',
      { id: 'svc' },
      { id: 'svc', name: 'Checkout', sections: source.sections }
    );
    expect(evidence.entries().find(e => e.id === 'svc')?.sections).toBeUndefined();
  });

  it('isolates a cited section from unrelated evidence and retires stale generations', async () => {
    const evidence = registry();
    const source = telemetryPack();
    source.sections.push({
      ...source.sections[0],
      recipeId: 'other',
      identity: { service: 'checkout', environment: 'staging' },
    });
    const observe = async () =>
      (await evidence.observe(
        'get_telemetry_evidence',
        { id: 'i1' },
        investigationEvidence(source, 'i1')
      )) as {
        data: { sections: Array<{ evidenceHandle: string }> };
      };
    const first = await observe();
    const handle = first.data.sections[0].evidenceHandle;
    const { renderDiagnosis } = await import('@/lib/intelligence/squire/investigation/engine');
    const diagnose = (handles: string[]) =>
      renderDiagnosis(
        {
          summary: 'x',
          hypotheses: [
            {
              title: 'Pool failure',
              explanation: 'Timeouts observed.',
              confidence: 0.9,
              evidence: handles,
            },
          ],
          nextChecks: [],
        },
        evidence.entries(),
        { steps: 1, reads: 1 }
      );
    expect(diagnose([handle]).diagnosis.hypotheses[0].confidence).toBe(0.69);
    expect(
      diagnose(first.data.sections.map(s => s.evidenceHandle)).diagnosis.hypotheses[0].confidence
    ).toBe(0.39);
    expect(diagnose(['E1']).diagnosis.hypotheses[0].confidence).toBe(0.39);
    source.generatedAt = '2026-12-06T10:01:00Z';
    const refreshed = await observe();
    expect(refreshed.data.sections[0].evidenceHandle).not.toBe(handle);
    expect(diagnose([handle]).diagnosis.hypotheses).toHaveLength(0);
    expect(evidence.notices().join(' ')).toContain('Earlier section handles are obsolete');
    expect(evidence.sources()).toHaveLength(2); // Aliases never bypass the real source/permission cap.
  });

  it('does not mint a section citation when its named connection was not verified', async () => {
    const evidence = registry();
    const source = investigationEvidence(telemetryPack(), 'i1');
    source.sections[0].connectionId = 'different-connection';
    const out = (await evidence.observe('get_telemetry_evidence', { id: 'i1' }, source)) as {
      data: { sections: Array<{ evidenceHandle?: string }> };
    };
    expect(out.data.sections[0].evidenceHandle).toBeUndefined();
    expect(evidence.entries().some(e => e.sections?.length)).toBe(false);
  });

  it('keeps section enrichment inside the observation byte budget', async () => {
    const evidence = registry();
    const source = telemetryPack();
    source.sections = Array.from({ length: 40 }, (_, i) => ({
      ...source.sections[0],
      recipeId: `trace-${i}`,
      label: '界'.repeat(100),
      summary: '界'.repeat(1000),
    }));
    const out = (await evidence.observe(
      'get_telemetry_evidence',
      { id: 'i1' },
      investigationEvidence(source, 'i1'),
      5300
    )) as { data: { sections: Array<{ evidenceHandle?: string }> } };
    expect(out.data.sections.some(s => s.evidenceHandle)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(out), 'utf8')).toBeLessThan(5300);
    expect(evidence.sources()).toHaveLength(2);
  });

  it('retires section handles as soon as a failed follow-up reports a newer pack', async () => {
    const evidence = registry();
    const source = telemetryPack();
    const out = (await evidence.observe(
      'get_telemetry_evidence',
      { id: 'i1' },
      investigationEvidence(source, 'i1')
    )) as { data: { sections: Array<{ evidenceHandle: string }> } };
    const old = out.data.sections[0].evidenceHandle;
    await evidence.observe(
      'get_telemetry_evidence',
      { id: 'i1', section: 1, generatedAt: source.generatedAt },
      { error: 'Pack changed', generatedAt: '2026-12-06T10:01:00Z' }
    );
    expect(evidence.entries().some(e => e.handle === old)).toBe(false);
    const late = (await evidence.observe(
      'get_telemetry_evidence',
      { id: 'i1' },
      investigationEvidence(source, 'i1')
    )) as { error: string };
    expect(late.error).toContain('newer evidence pack');
    expect(evidence.entries().some(e => e.sections?.length)).toBe(false);
  });

  it('does not restore an old pack that completes after a newer one', async () => {
    const evidence = registry();
    const source = telemetryPack();
    source.generatedAt = '2026-12-06T10:01:00Z';
    const newer = (await evidence.observe(
      'get_telemetry_evidence',
      { id: 'i1' },
      investigationEvidence(source, 'i1')
    )) as { data: { sections: Array<{ evidenceHandle: string }> } };
    const versions = evidence.sources().map(s => s.version);
    source.generatedAt = '2026-12-06T10:00:00Z';
    const late = (await evidence.observe(
      'get_telemetry_evidence',
      { id: 'i1' },
      investigationEvidence(source, 'i1')
    )) as { error: string };
    expect(late.error).toContain('newer evidence pack');
    expect(evidence.entries().some(e => e.handle === newer.data.sections[0].evidenceHandle)).toBe(
      true
    );
    expect(evidence.sources().map(s => s.version)).toEqual(versions);
  });

  it('enforces the source cap across concurrent visibility checks', async () => {
    const evidence = registry();
    await evidence.capture(
      Array.from({ length: 31 }, (_, i) => ({ kind: 'incident' as const, id: `i${i}`, data: {} }))
    );
    const results = await Promise.all([
      evidence.capture([{ kind: 'incident', id: 'next-a', data: {} }]),
      evidence.capture([{ kind: 'incident', id: 'next-b', data: {} }]),
    ]);
    expect(evidence.sources()).toHaveLength(32);
    expect(results.filter(result => result === null)).toHaveLength(1);
    expect(evidence.verified).toBe(false);
  });

  it('rejects a mismatched incident and never trusts a supplied section handle', async () => {
    const evidence = registry();
    const forged = investigationEvidence(telemetryPack(), 'wrong-incident');
    expect(await evidence.observe('get_telemetry_evidence', { id: 'i1' }, forged)).toMatchObject({
      error: expect.any(String),
    });
    expect(evidence.sources()).toHaveLength(0);
    const invalid = investigationEvidence(telemetryPack(), 'i1');
    const section = invalid.sections[0] as unknown as Record<string, unknown>;
    section.evidenceHandle = 'invented-handle';
    section.status = 'invalid-status';
    const out = (await registry().observe('get_telemetry_evidence', { id: 'i1' }, invalid)) as {
      data: { sections: Array<{ evidenceHandle?: string }> };
    };
    expect(out.data.sections[0].evidenceHandle).toBeUndefined();
  });

  it('discards obsolete connections without exhausting or invalidating the current source budget', async () => {
    const evidence = registry();
    const source = telemetryPack();
    source.generatedAt = '2026-12-06T10:01:00Z';
    await evidence.observe(
      'get_telemetry_evidence',
      { id: 'i1' },
      investigationEvidence(source, 'i1')
    );
    await evidence.capture(
      Array.from({ length: 30 }, (_, i) => ({
        kind: 'service' as const,
        id: `service-${i}`,
        data: {},
      }))
    );
    source.generatedAt = '2026-12-06T10:00:00Z';
    source.sections[0].connection!.id = 'old-connection';
    const late = (await evidence.observe(
      'get_telemetry_evidence',
      { id: 'i1' },
      investigationEvidence(source, 'i1')
    )) as { error: string };
    expect(late.error).toContain('newer evidence pack');
    expect(evidence.sources()).toHaveLength(32);
    expect(evidence.verified).toBe(true);
    expect(evidence.entries().filter(e => e.sections?.length)).toHaveLength(1);
  });

  it('cites a business service at its own page, not as a service', async () => {
    const evidence = registry();
    await evidence.observe(
      'get_business_service',
      {},
      { id: 'bs1', name: 'Checkout', members: [{ id: 'svc1', name: 'API' }] }
    );
    const recorded = (await evidence.observe(
      'get_business_service',
      {},
      {
        id: 'bs2',
        name: 'Storefront',
        members: [],
        supportedBy: [{ id: 'bs3', name: 'Payments' }],
        supports: [{ id: 'bs4', name: 'Retail' }],
      }
    )) as Observed;
    // Related business services are evidence too, so replay rechecks the viewer can still open them.
    expect(recorded.evidence.map(e => [e.kind, e.id])).toEqual([
      ['business_service', 'bs2'],
      ['business_service', 'bs3'],
      ['business_service', 'bs4'],
    ]);
    const cited = evidence.citations('Degraded, see /services/business/bs1 and /services/svc1.');
    expect(cited.map(c => [c.kind, c.href])).toEqual([
      ['business_service', '/services/business/bs1'],
      ['service', '/services/svc1'],
    ]);
  });

  // Every analytics tool must be known here: an unknown tool is refused as unverifiable, which hid every
  // analytics number from Squire on staging.
  it('keeps the truncated marker when the metric catalog is cut', async () => {
    const metrics = Array.from({ length: 200 }, (_, i) => ({
      id: `metric${i}`,
      label: 'x'.repeat(60),
      definition: 'y'.repeat(120),
    }));
    const out = (await registry().observe('list_report_metrics', {}, { metrics })) as Observed;
    expect(out.truncated).toBe(true);
  });

  it('passes every analytics tool through, citing the incidents behind a number', async () => {
    const { ANALYTICS_TOOL_DATA_CLASS } = await import('@/lib/intelligence/squire/tools-analytics');
    for (const tool of Object.keys(ANALYTICS_TOOL_DATA_CLASS)) {
      const evidence = registry();
      const out = (await evidence.observe(
        tool,
        {},
        {
          period: 'Last 7 days',
          numbers: [{ metric: 'Incidents', value: '42' }],
          incidents: [{ id: 'inc-1', title: 'Checkout 503s' }],
          link: '/reports?range=7d',
        }
      )) as Observed;
      expect(out.error, tool).toBeUndefined();
      expect(JSON.stringify(out.data), tool).toContain('Last 7 days');
      // Aggregates hold no record of their own; the incidents behind a number are cited and verified.
      if (tool === 'list_incidents_behind_metric') {
        expect(out.evidence.map(e => [e.kind, e.id])).toEqual([['incident', 'inc-1']]);
        expect(evidence.verified).toBe(true);
      }
    }
  });

  it.each(['listIncidents', 'listActionItems'])(
    'trims a large generic read (%s) whose rows sit under data instead of failing verification',
    async operationId => {
      const items = Array.from({ length: 60 }, (_, i) => ({
        id: `row-${i}`,
        title: 'x'.repeat(200),
      }));
      const out = (await registry().observe(
        'read_operation',
        { operationId },
        { data: { items, total: 60 } }
      )) as { data: { data: { items: unknown[]; total: number } }; error?: string };
      expect(out.error).toBeUndefined();
      expect(out.data.data.items.length).toBeGreaterThan(0);
      expect(out.data.data.items.length).toBeLessThan(60);
      expect(out.data.data.total).toBe(60);
    }
  );

  it.each([
    'get_repo_activity',
    'get_azure_pipeline_runs',
    'get_deployment_status',
    'get_apm_kpis',
    'get_service_topology',
  ])('cites the queried connection for %s', async tool => {
    const evidence = registry();
    const out = (await evidence.observe(
      tool,
      {},
      {
        connectionId: 'conn-1',
        connectionName: 'Delivery',
        kind: 'x',
      }
    )) as Observed;
    expect(out.error).toBeUndefined();
    expect(out.evidence.map(e => [e.kind, e.id])).toEqual([['observability', 'conn-1']]);
    expect(evidence.verified).toBe(true);
  });

  it('verifies an automation decision as evidence for the incident and its service', async () => {
    const evidence = registry();
    const out = (await evidence.observe(
      'get_automation_decision',
      { incidentId: 'inc-1' },
      { decision: { mode: 'LIVE' }, explanation: 'No route rule matched.', serviceId: 'svc-1' }
    )) as Observed;
    expect(out.error).toBeUndefined();
    expect(out.evidence.map(e => e.kind).sort()).toEqual(['incident', 'service']);
    expect(evidence.verified).toBe(true);
  });

  it('verifies an empty automation decision against the incident alone', async () => {
    const evidence = registry();
    const out = (await evidence.observe(
      'get_automation_decision',
      { incidentId: 'inc-1' },
      { decision: null, note: 'Automation made no decision for this incident.' }
    )) as Observed;
    expect(out.evidence.map(e => e.kind)).toEqual(['incident']);
    expect(evidence.verified).toBe(true);
  });

  it('verifies an automation rule explanation as evidence for its service', async () => {
    const evidence = registry();
    const out = (await evidence.observe(
      'explain_automation_rule',
      { serviceId: 'svc-1', ruleName: 'Critical to P1' },
      { rule: null, rules: [], note: 'No rule with that id or name in the live version.' }
    )) as Observed;
    expect(out.evidence).toEqual([expect.objectContaining({ kind: 'service', id: 'svc-1' })]);
    expect(evidence.verified).toBe(true);
  });

  it('trims an oversized list by rows and marks it truncated instead of discarding it', async () => {
    const evidence = registry();
    const rows = Array.from({ length: 20 }, (_, i) => ({
      id: `inc-${i}`,
      title: `Incident ${i} ${'x'.repeat(3_000)}`,
    }));
    const out = (await evidence.observe('search_incidents', { query: 'x' }, rows)) as Observed;
    expect(out.truncated).toBe(true);
    const kept = out.data as typeof rows;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(rows.length);
    expect(kept[0]).toEqual(rows[0]);
    expect(Buffer.byteLength(JSON.stringify(kept))).toBeLessThanOrEqual(32_768);
    expect(out.evidence).toHaveLength(kept.length);
    expect(evidence.notices().join(' ')).toMatch(/trimmed/i);
  });

  it('trims an oversized list inside an object result', async () => {
    const evidence = registry();
    const items = Array.from({ length: 20 }, (_, i) => ({
      id: `inc-${i}`,
      title: 'y'.repeat(3_000),
    }));
    const out = (await evidence.observe(
      'semantic_search_incidents',
      { query: 'y' },
      { items, coverage: { mode: 'EXACT' } }
    )) as Observed;
    expect(out.truncated).toBe(true);
    expect((out.data as { items: unknown[] }).items.length).toBeLessThan(items.length);
  });

  it('still refuses one oversized record that has no rows to trim', async () => {
    const evidence = registry();
    const out = (await evidence.observe(
      'get_incident',
      { id: 'inc-1' },
      { id: 'inc-1', description: 'z'.repeat(40_000) }
    )) as Observed;
    expect(out.error).toMatch(/could not be verified/);
  });

  it('compacts oversized alert payloads and change diffs to the investigation step budget without failing verification', async () => {
    const alertEvidence = registry();
    const alertOut = (await alertEvidence.observe(
      'get_alert_payload',
      { incidentId: 'inc-1', alertId: 'alt-1' },
      {
        id: 'alt-1',
        href: '/alerts/alt-1',
        incidentId: 'inc-1',
        title: 'High latency on checkout',
        status: 'TRIGGERED',
        severity: 'CRITICAL',
        payload: {
          summary: 'x'.repeat(2_000),
          stacktrace: 'line\n'.repeat(400),
        },
        labels: Object.fromEntries(
          Array.from({ length: 30 }, (_, i) => [`label_${i}`, `val-${i}`])
        ),
        truncated: false,
      },
      1_800
    )) as Observed;
    expect(alertOut.error).toBeUndefined();
    expect(alertEvidence.verified).toBe(true);
    expect(alertOut.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(alertOut.data))).toBeLessThanOrEqual(1_800);
    expect(alertOut.evidence.map(e => [e.kind, e.id])).toEqual([
      ['alert', 'alt-1'],
      ['incident', 'inc-1'],
    ]);

    const diffEvidence = registry();
    const files = Array.from({ length: 10 }, (_, i) => ({
      path: `src/services/checkout/handler_${i}.ts`,
      status: 'modified',
      additions: 12,
      deletions: 4,
    }));
    const diffOut = (await diffEvidence.observe(
      'get_change_diff',
      { changeId: 'chg-1' },
      {
        kind: 'diff',
        provider: 'github',
        ref: 'c19324e4edca',
        title: 'Tune checkout retries',
        url: 'https://github.com/org/repo/commit/c19324e4edca',
        connectionId: 'conn-gh',
        changeId: 'chg-1',
        filesChanged: 10,
        additions: 120,
        deletions: 40,
        files,
        patch: '+retryCount = 5\n'.repeat(200),
        truncated: false,
      },
      1_800
    )) as Observed;
    expect(diffOut.error).toBeUndefined();
    expect(diffEvidence.verified).toBe(true);
    expect(diffOut.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(diffOut.data))).toBeLessThanOrEqual(1_800);
    expect(diffOut.evidence.map(e => [e.kind, e.id]).sort()).toEqual([
      ['change', 'chg-1'],
      ['observability', 'conn-gh'],
    ]);
  });

  it('shows the model short handles and keeps uuid, digest and read time on the server', async () => {
    const evidence = registry();
    const out = (await evidence.observe(
      'get_incident',
      { id: 'inc-1' },
      { id: 'inc-1', title: 'Checkout down' }
    )) as Observed;
    const again = (await evidence.observe(
      'get_runbook',
      { id: 'rb-1' },
      { id: 'rb-1', name: 'Reset pool' }
    )) as Observed;
    expect(out.evidence).toEqual([{ handle: 'E1', kind: 'incident', id: 'inc-1' }]);
    expect(again.evidence).toEqual([{ handle: 'E2', kind: 'runbook', id: 'rb-1' }]);
    const [source] = evidence.sources();
    expect(source.handle).toMatch(/^[0-9a-f-]{36}$/);
    expect(source.version).toMatch(/^[a-f0-9]{64}$/);
    // A short handle cites the source with its full server-side provenance.
    const [citation] = evidence.citations('Pool exhaustion [evidence:E1].');
    expect(citation).toMatchObject({ kind: 'incident', id: 'inc-1', handle: source.handle });
    expect(evidence.citations('Unrelated [evidence:E9].')).toEqual([]);
    // E1 must not also match E10+.
    expect(evidence.citations('see [evidence:E12]')).toEqual([]);
  });
});

describe('evidence cap and result shape', () => {
  const incidents = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `inc-${from + index}`,
      title: `Incident ${from + index}`,
    }));

  it('past the source cap returns the data without new citations, says so once, never "unavailable"', async () => {
    const evidence = registry();
    const first = (await evidence.observe('search_incidents', {}, incidents(0, 30))) as Observed;
    expect(first.evidence).toHaveLength(30);
    const over = (await evidence.observe('search_incidents', {}, incidents(25, 10))) as Observed;
    expect(over.error).toBeUndefined();
    expect(over.data).toHaveLength(10);
    // Only the five already-held sources keep their handles.
    expect(over.evidence.map(e => e.id)).toEqual([
      'inc-25',
      'inc-26',
      'inc-27',
      'inc-28',
      'inc-29',
    ]);
    await evidence.observe('search_incidents', {}, incidents(40, 3));
    expect(evidence.notices().filter(text => text.includes('without citations'))).toHaveLength(1);
    expect(evidence.verified).toBe(false);
    expect(evidence.sources()).toHaveLength(30);
  });

  it('puts the evidence handles before the data and trims to what the model receives', async () => {
    const evidence = registry();
    const big = Array.from({ length: 30 }, (_, index) => ({
      id: `inc-${index}`,
      title: 'x'.repeat(300),
    }));
    const out = (await evidence.observe('search_incidents', {}, big)) as Observed;
    expect(Object.keys(out)).toEqual(['evidence', 'truncated', 'data']);
    expect(JSON.stringify(out.data).length).toBeLessThanOrEqual(6_000);
    // Evidence is minted only for the rows that were kept.
    expect(out.evidence).toHaveLength((out.data as unknown[]).length);
    const narrow = (await registry().observe('search_incidents', {}, big, 1_800)) as Observed;
    expect(JSON.stringify(narrow.data).length).toBeLessThanOrEqual(1_800);
  });

  it('remembers which read tool returned each source', async () => {
    const evidence = registry();
    await evidence.observe('get_service', { id: 's1' }, { id: 's1', name: 'Checkout' });
    expect(evidence.entries().find(entry => entry.id === 's1')?.tools).toEqual(['get_service']);
  });
});

describe('scoped agent observability reads', () => {
  const readWindow = { start: '2026-12-06T09:30:00.000Z', end: '2026-12-06T10:30:00.000Z' };
  const baseScope: IncidentReadScope = {
    incidentId: 'inc-scoped',
    serviceId: 'svc-checkout',
    service: 'checkout',
    alternates: ['checkout-api'],
    env: 'prod',
    since: '2026-12-06T09:00:00.000Z',
    bindings: [
      {
        connectionId: 'conn-dd',
        connectionKind: 'DATADOG',
        source: 'MANUAL',
        reviewed: false,
        environment: 'prod',
        selectorService: 'checkout',
        selectorEnv: 'prod',
        selectorEntity: null,
      },
      {
        connectionId: 'conn-prom-unreviewed',
        connectionKind: 'PROMETHEUS',
        source: 'DISCOVERED',
        reviewed: false,
        environment: 'prod',
        selectorService: 'checkout',
        selectorEnv: 'prod',
        selectorEntity: null,
      },
      {
        connectionId: 'conn-staging',
        connectionKind: 'DATADOG',
        source: 'MANUAL',
        reviewed: false,
        environment: 'staging',
        selectorService: 'checkout',
        selectorEnv: 'staging',
        selectorEntity: null,
      },
    ],
  };

  it('mints a verified EvidenceSection handle for scoped non-empty agent telemetry reads', async () => {
    const evidence = new SquireEvidenceRegistry(
      { id: 'u1', status: 'ACTIVE' } as never,
      'INTERNAL',
      baseScope
    );
    const out = (await evidence.observe(
      'query_metrics',
      { connectionId: 'conn-dd', query: 'avg:trace.http.errors{service:checkout,env:prod}' },
      {
        connectionId: 'conn-dd',
        connectionName: 'Datadog Prod',
        window: readWindow,
        series: [{ labels: { service: 'checkout' }, points: 5, first: 1, last: 25 }],
      }
    )) as Observed;

    const handle = (out.data as Record<string, unknown>).evidenceHandle as string;
    expect(handle).toMatch(/^E1:r1:[a-f0-9]{12}$/);
    // Raw observability source entry stays untouched (no sections attached directly to conn-dd).
    expect(
      evidence.entries().find(entry => entry.kind === 'observability')?.sections
    ).toBeUndefined();
    const sectionEntry = evidence.entries().find(entry => entry.handle === handle);
    expect(sectionEntry?.sections).toHaveLength(1);
    expect(sectionEntry?.sections?.[0]).toMatchObject({
      signal: 'golden',
      binding: 'MANUAL',
      scopeVerified: true,
      connection: { id: 'conn-dd', name: 'Datadog Prod', kind: 'DATADOG' },
      identity: { service: 'checkout', environment: 'prod', vendorService: 'checkout' },
    });

    const assessment = assessClaim(
      { title: 'Checkout HTTP error rate spiked', confidence: 0.9, claimType: 'cause' },
      sectionEntry!.sections!
    );
    expect(assessment).toMatchObject({ supported: true, confidence: 0.69 });
  });

  it('never mints section handles for unreviewed bindings, wrong env, unscoped queries, empty results, or forged payloads', async () => {
    const evidence = new SquireEvidenceRegistry(
      { id: 'u1', status: 'ACTIVE' } as never,
      'INTERNAL',
      baseScope
    );

    const unreviewed = (await evidence.observe(
      'query_metrics',
      { connectionId: 'conn-prom-unreviewed', query: 'rate(http_errors{service="checkout"}[5m])' },
      {
        connectionId: 'conn-prom-unreviewed',
        connectionName: 'Prom',
        window: readWindow,
        series: [{ labels: {}, points: 1 }],
        // Attempted payload forgery must be ignored and stripped.
        evidenceHandle: 'E9:r9:forged',
        scopeVerified: true,
      }
    )) as Observed;
    expect((unreviewed.data as Record<string, unknown>).evidenceHandle).toBeUndefined();
    expect(evidence.entries().some(e => Boolean(e.sections?.length))).toBe(false);

    const wrongEnv = (await evidence.observe(
      'query_metrics',
      { connectionId: 'conn-staging', query: 'avg:errors{service:checkout}' },
      {
        connectionId: 'conn-staging',
        connectionName: 'DD Staging',
        window: readWindow,
        series: [{ labels: {}, points: 2 }],
      }
    )) as Observed;
    expect((wrongEnv.data as Record<string, unknown>).evidenceHandle).toBeUndefined();

    const unscoped = (await evidence.observe(
      'search_logs',
      { connectionId: 'conn-dd', query: 'service:payments-unrelated status:error' },
      {
        connectionId: 'conn-dd',
        connectionName: 'Datadog Prod',
        window: readWindow,
        lines: [{ at: null, text: 'err' }],
      }
    )) as Observed;
    expect((unscoped.data as Record<string, unknown>).evidenceHandle).toBeUndefined();

    const empty = (await evidence.observe(
      'search_logs',
      { connectionId: 'conn-dd', query: 'service:checkout status:error' },
      { connectionId: 'conn-dd', connectionName: 'Datadog Prod', window: readWindow, lines: [] }
    )) as Observed;
    expect((empty.data as Record<string, unknown>).evidenceHandle).toBeUndefined();
    expect(evidence.entries().some(e => Boolean(e.sections?.length))).toBe(false);
  });

  const results: Record<string, Record<string, unknown>> = {
    query_metrics: { series: [{ labels: {}, points: 1 }] },
    search_logs: { lines: [{ at: null, text: 'err' }] },
    get_traces: { traces: [{ traceId: 'a' }] },
    get_error_events: { issues: [{ id: 'ERR-1' }] },
    get_k8s_state: { pods: [{ name: 'checkout-1' }] },
    get_apm_kpis: { summary: { errors: 3 } },
  };
  const verified = async (
    tool: string,
    input: Record<string, unknown>,
    window: unknown = readWindow,
    scope = baseScope
  ) => {
    const evidence = new SquireEvidenceRegistry(
      { id: 'u1', status: 'ACTIVE' } as never,
      'INTERNAL',
      scope
    );
    const out = (await evidence.observe(
      tool,
      { connectionId: 'conn-dd', ...input },
      { connectionId: 'conn-dd', connectionName: 'DD', window, ...Reflect.get(results, tool) }
    )) as Observed;
    return Boolean((out.data as Record<string, unknown>).evidenceHandle);
  };

  it.each([
    ['query_metrics', '{service="checkout",env="prod"}'],
    ['query_metrics', 'sum(rate(http_errors{service_name="checkout"}[5m])) by (le)'],
    [
      'query_metrics',
      'sum:trace.http.request.errors{service:checkout,env:prod} by {host}.as_count()',
    ],
    ['query_metrics', 'job:http_errors:rate5m{job="checkout"}'],
    ['query_metrics', 'errors{service="checkout"} / requests{service="checkout"}'],
    ['query_metrics', "SELECT count(*) FROM Transaction WHERE appName = 'checkout' TIMESERIES"],
    ['query_metrics', "AppRequests | where AppRoleName == 'checkout' | summarize count()"],
    ['search_logs', 'service:Checkout -status:info env:prod "payments or staging failed"'],
    ['search_logs', '{env="prod"} |= "error" | json | service="checkout"'],
    ['search_logs', 'service.name:"checkout-api" AND log.level:(error OR fatal)'],
    ['search_logs', 'service=checkout severity=ERROR'],
    ['get_traces', '{ resource.service.name = "checkout" && status = error }'],
    ['get_traces', 'service("checkout") { fault = true }'],
    ['get_error_events', 'is:unresolved level:error'],
  ])('verifies a %s read limited to the incident service: %s', async (tool, query) => {
    expect(await verified(tool, { query })).toBe(true);
  });

  it.each([
    ['names another service', 'query_metrics', '{service="payments",env="prod"}'],
    ['excludes the service', 'query_metrics', '{service!="checkout",env="prod"}'],
    ['excludes the service', 'search_logs', '-service:checkout env:prod status:error'],
    ['excludes the service', 'search_logs', 'NOT service:checkout status:error'],
    ['excludes the service', 'search_logs', 'status:error NOT (service:checkout)'],
    ['names another environment', 'query_metrics', '{service="checkout",env="staging"}'],
    ['names another environment', 'get_traces', 'service:checkout deployment.environment:staging'],
    ['names a similar service', 'query_metrics', '{service="checkout-worker",env="prod"}'],
    ['uses a pattern', 'query_metrics', '{service=~"checkout|payments"}'],
    ['uses a pattern', 'search_logs', 'service:checkout*'],
    ['mentions it in free text', 'search_logs', 'service:payments "call to checkout failed"'],
    ['mentions it in free text', 'search_logs', 'status:error "service:checkout failed"'],
    ['mentions it in free text', 'search_logs', 'checkout status:error'],
    ['widens with OR', 'search_logs', 'service:checkout OR status:error'],
    ['widens with OR', 'search_logs', 'service:(checkout OR payments)'],
    ['widens with OR', 'get_traces', '{ .service.name = "checkout" || status = error }'],
    ['adds an unscoped series', 'query_metrics', 'errors{service="checkout"} / errors{env="prod"}'],
    ['reads another time', 'query_metrics', 'errors{service="checkout"} offset 1w'],
    ['leaves a quote open', 'search_logs', 'service:checkout "timeout'],
    ['names another service', 'get_error_events', 'service:payments'],
    ['names another project', 'get_error_events', 'project:payments is:unresolved'],
  ])('does not verify a read that %s: %s %s', async (_reason, tool, query) => {
    expect(await verified(tool, { query })).toBe(false);
  });

  it('does not verify a read that ended before the incident window, or with no known window', async () => {
    const query = '{service="checkout",env="prod"}';
    const weekBefore = { start: '2026-11-29T09:30:00.000Z', end: '2026-11-29T10:30:00.000Z' };
    expect(await verified('query_metrics', { query }, weekBefore)).toBe(false);
    expect(await verified('query_metrics', { query }, undefined)).toBe(true);
    expect(await verified('query_metrics', { query }, null)).toBe(false);
    expect(
      await verified('query_metrics', { query }, readWindow, { ...baseScope, since: null })
    ).toBe(false);
  });

  it('needs the environment from the query when the binding does not name one', async () => {
    const scope = {
      ...baseScope,
      bindings: [{ ...baseScope.bindings[0]!, environment: null, selectorEnv: null }],
    };
    const check = (query: string) => verified('query_metrics', { query }, readWindow, scope);
    expect(await check('{service="checkout",env="prod"}')).toBe(true);
    expect(await check('{service="checkout",team="prod"}')).toBe(false);
  });

  it('matches Kubernetes reads and APM KPIs on exact names', async () => {
    const k8s = (namespace: string, labelSelector?: string) =>
      verified('get_k8s_state', { namespace, labelSelector }, null);
    expect(await k8s('checkout')).toBe(true);
    expect(await k8s('checkout-prod')).toBe(true);
    expect(await k8s('prod', 'app=checkout')).toBe(true);
    expect(await k8s('prod')).toBe(false);
    expect(await k8s('checkout-worker')).toBe(false);
    expect(await k8s('staging', 'app=checkout')).toBe(false);
    expect(await k8s('checkout', 'app=payments')).toBe(false);
    expect(await verified('get_apm_kpis', { service: 'checkout' })).toBe(true);
    expect(await verified('get_apm_kpis', { service: 'checkout-worker' })).toBe(false);
  });
});
