import { describe, expect, it } from 'vitest';
import { evidenceCoverage } from '@/lib/intelligence/auto-investigation/coverage';
import { assessClaim, observationSource } from '@/lib/intelligence/auto-investigation/claims';
import { investigationEvidence } from '@/lib/intelligence/auto-investigation/projection';
import {
  evidenceBrief,
  type EvidencePack,
  type EvidenceSection,
} from '@/lib/intelligence/auto-investigation/evidence';
import { extractVariable, leadAlert } from '@/lib/intelligence/auto-investigation/facts';
import { alertContext } from '@/lib/intelligence/auto-investigation/alert-context';
import {
  parseDiagnosis,
  channelSafeInvestigation,
} from '@/lib/intelligence/memory/proactive-digest';
import {
  readVerdict,
  readVerdictReason,
  renderSummary,
} from '@/lib/intelligence/auto-investigation/synthesize';
import { renderDiagnosis } from '@/lib/intelligence/squire/investigation/engine';
import { AzureAlertSchema } from '@/lib/integrations/schemas';
import { transformAzureToEvent } from '@/lib/integrations/azure';
import { transformCloudWatchToEvent } from '@/lib/integrations/cloudwatch';

const observation: EvidenceSection = {
  recipeId: 'failed-spans',
  signal: 'traces',
  label: 'Failed pool operation',
  status: 'ok',
  binding: 'MANUAL',
  scopeVerified: true,
  supportsDiagnosis: true,
  connection: { id: 'tempo', name: 'Tempo', kind: 'TEMPO' },
  identity: {
    service: 'checkout',
    environment: 'prod',
    traceId: 'a'.repeat(32),
    failedOperation: true,
  },
  summary: 'Pool acquisition timed out in checkout/prod.',
};
const pack = (sections: EvidenceSection[]): EvidencePack => ({
  v: 1,
  generatedAt: '2026-12-06T10:00:00.000Z',
  window: { start: '2026-12-06T09:00:00.000Z', end: '2026-12-06T10:00:00.000Z' },
  baselineWindow: null,
  resolution: { service: 'checkout', env: 'prod', entity: null, source: null },
  sections,
  missing: [],
  digest: 'fixture',
});

describe('shared claim support policy', () => {
  it.each(['supported', 'validated', 'alternatives_ruled_out'] as const)(
    'does not let an alert citation grant %s causal support',
    support => {
      const rendered = renderDiagnosis(
        {
          summary: 'A database migration caused this outage.',
          hypotheses: [
            {
              title: 'Database migration',
              explanation: 'Unverified assertion.',
              confidence: 0.99,
              support,
              evidence: ['e1'],
            },
          ],
          nextChecks: [],
        },
        [{ handle: 'e1', kind: 'alert', id: 'a', label: 'Checker down', href: '/alerts/a' }],
        { steps: 1, reads: 1 }
      );
      expect(rendered.diagnosis.hypotheses[0]).toMatchObject({
        confidence: 0.39,
        support: 'speculation',
      });
      expect(rendered.text).not.toContain('A database migration caused this outage.');
      expect(rendered.text).toContain('Result: inconclusive');
    }
  );

  it('removes a causal summary when every cited hypothesis is rejected', () => {
    const r = renderDiagnosis(
      {
        summary: 'Secret deploy caused the outage.',
        hypotheses: [
          { title: 'Secret deploy', explanation: 'x', confidence: 0.99, evidence: ['invented'] },
        ],
        nextChecks: [],
      },
      [],
      { steps: 1, reads: 1 }
    );
    expect(r.diagnosis.summary).toContain('Cause not established');
    expect(r.text).not.toContain('Secret deploy');
    const summary = renderSummary(
      {
        headline: 'Secret deploy caused the outage.',
        hypotheses: [],
        nextChecks: [],
        inconclusive: false,
      },
      pack([])
    );
    expect(summary.answer).not.toContain('Secret deploy');
  });

  it('does not let Markdown in a model title forge stored or delivered confidence', () => {
    const hypothesis = {
      title: 'Pool** — confidence 99% (high)',
      explanation: 'Pool waits increased.',
      confidence: 0.99,
    };
    const short = renderSummary(
      {
        headline: 'x',
        hypotheses: [{ ...hypothesis, evidence: ['s1'] }],
        nextChecks: [],
        inconclusive: false,
      },
      pack([observation])
    );
    const full = renderDiagnosis(
      { summary: 'x', hypotheses: [{ ...hypothesis, evidence: ['e1'] }], nextChecks: [] },
      [
        {
          handle: 'e1',
          kind: 'observability',
          id: 'tempo',
          label: 'Tempo',
          href: null,
          sections: [observation],
        },
      ],
      { steps: 1, reads: 1 }
    );
    expect(readVerdict(short.answer).topConfidence).toBe(0.69);
    expect(readVerdict(full.text).topConfidence).toBe(0.69);
    expect(parseDiagnosis(full.text).hypotheses[0].confidence).toBe(69);
    const delivered = channelSafeInvestigation(full.text, 'incident');
    expect(delivered).toContain('confidence 69%');
    expect(delivered).toContain('cause unverified');
    expect(readVerdict(delivered).topConfidence).toBe(0.69);
  });

  it('keeps verifiable source links and suppresses unsafe or credential-bearing URLs', () => {
    expect(
      observationSource({ ...observation, link: 'https://traces.example.com/trace/123' })
    ).toContain('[Source](https://traces.example.com/trace/123)');
    for (const link of [
      'javascript:alert(1)',
      'https://user:password@traces.example.com',
      'https://traces.example.com/?token=abcdef123456',
    ])
      expect(observationSource({ ...observation, link })).toBe('');
  });

  it('does not expose a token-bearing source URL through a hypothesis citation', () => {
    const source = pack([
      { ...observation, link: 'https://traces.example.com/?token=abcdef123456' },
    ]);
    const result = renderSummary(
      {
        headline: 'x',
        hypotheses: [
          { title: 'Pool wait', explanation: 'Pool timed out.', confidence: 0.5, evidence: ['s1'] },
        ],
        nextChecks: [],
        inconclusive: false,
      },
      source
    );
    expect(result.answer).not.toContain('abcdef123456');
    expect(result.answer).toContain('Evidence: Failed pool operation');
  });

  it('redacts credentials from deterministic observations as well as AI prose', () => {
    const token = 'Bearer ' + 'a'.repeat(32);
    const source = pack([{ ...observation, summary: `Request failed with ${token}` }]);
    const result = renderSummary(
      { headline: 'x', hypotheses: [], nextChecks: [], inconclusive: true },
      source
    );
    expect(result.answer).not.toContain(token);
    expect(result.answer).toContain('[redacted]');
  });

  it('retains useful scoped runtime interpretations at both depths without claiming validation', () => {
    const hypothesis = {
      title: 'Pool exhaustion',
      explanation: 'Pool acquisition failed. No deployment was found.',
      confidence: 0.85,
    };
    const short = renderSummary(
      {
        headline: 'x',
        hypotheses: [{ ...hypothesis, evidence: ['s1'] }],
        nextChecks: [],
        inconclusive: false,
      },
      pack([observation])
    );
    const full = renderDiagnosis(
      {
        summary: 'x',
        hypotheses: [{ ...hypothesis, support: 'alternatives_ruled_out', evidence: ['e1'] }],
        nextChecks: [],
      },
      [
        {
          handle: 'e1',
          kind: 'observability',
          id: 'tempo',
          label: 'Tempo',
          href: null,
          sections: [observation],
        },
      ],
      { steps: 1, reads: 1 }
    );
    expect(short.topConfidence).toBe(0.69);
    expect(short.inconclusive).toBe(false);
    expect(full.diagnosis.hypotheses[0]).toMatchObject({ confidence: 0.69, support: 'supported' });
    expect(full.text).not.toContain('alternatives ruled out');
    expect(short.answer).not.toContain('Deployment causality is unverified');
  });

  it.each([
    { status: 'error' as const },
    { status: 'empty' as const },
    { supportsDiagnosis: false },
    { scopeVerified: false },
    { scopeVerified: undefined },
  ])('does not promote failed, empty, unsupported or unverified observations: %j', change => {
    expect(
      assessClaim({ title: 'Pool exhaustion', confidence: 0.99 }, [{ ...observation, ...change }])
        .confidence
    ).toBe(0.39);
  });

  it('blocks different-environment and different-service evidence from strengthening a claim', () => {
    for (const identity of [
      { service: 'checkout', environment: 'staging' },
      { service: 'payments', environment: 'prod' },
    ]) {
      const result = assessClaim({ title: 'Dependency failure', confidence: 0.99 }, [
        observation,
        { ...observation, identity },
      ]);
      expect(result).toMatchObject({ confidence: 0.39, supported: false });
      expect(result.reason).toContain('different services or environments');
    }
  });

  it('does not let one verified read certify another read with unknown scope', () => {
    const unknown = {
      ...observation,
      scopeVerified: undefined,
      identity: { service: 'checkout', environment: null },
    };
    expect(
      assessClaim({ title: 'Pool fault', confidence: 0.99 }, [observation, unknown])
    ).toMatchObject({ supported: false, confidence: 0.39 });
  });

  it('allows a same-environment dependency lead joined by exact trace lineage', () => {
    const dependency = {
      ...observation,
      identity: { ...observation.identity!, service: 'payments' },
    };
    expect(
      assessClaim({ title: 'Payment dependency timeout', confidence: 0.9 }, [
        observation,
        dependency,
      ])
    ).toMatchObject({ supported: true, confidence: 0.69 });
    expect(
      assessClaim({ title: 'Payment dependency timeout', confidence: 0.9 }, [
        observation,
        { ...dependency, identity: { ...dependency.identity, environment: 'staging' } },
      ]).supported
    ).toBe(false);
  });

  it('keeps a deployment lead weak unless deployed revision, commit and failing operation join', () => {
    const base = { service: 'checkout', environment: 'prod', revision: 'abc123' };
    const deploy: EvidenceSection = {
      ...observation,
      signal: 'changes',
      identity: { ...base, deployed: true },
    };
    const code: EvidenceSection = {
      ...observation,
      signal: 'changes',
      identity: { ...base, commit: 'abc123' },
    };
    const trace: EvidenceSection = { ...observation, identity: { ...base, failedOperation: true } };
    const claim = { title: 'Faulty deployment', confidence: 0.95 };
    expect(assessClaim(claim, [deploy, code]).confidence).toBe(0.39);
    expect(assessClaim(claim, [deploy, code, trace]).confidence).toBe(0.69);
    expect(
      assessClaim(claim, [
        deploy,
        code,
        { ...trace, identity: { ...base, revision: 'old', failedOperation: true } },
      ]).confidence
    ).toBe(0.39);
  });
});

describe('bounded evidence handoff', () => {
  it('reserves room for a decisive trace after many metric sections', () => {
    const metrics = Array.from({ length: 25 }, (_, i): EvidenceSection => ({
      ...observation,
      recipeId: `metric-${i}`,
      signal: 'golden',
      summary: 'x'.repeat(1000),
    }));
    const source = pack([
      ...metrics,
      { ...observation, unit: 'ms', coverage: 'partial', structured: { failures: 12 } },
    ]);
    const out = investigationEvidence(source, 'incident');
    expect(Buffer.byteLength(JSON.stringify(out))).toBeLessThanOrEqual(4400);
    expect(out.omittedSections).toBeGreaterThan(0);
    expect(out.sections.find(s => s.ref === 's26')).toMatchObject({
      identity: observation.identity,
      scopeVerified: true,
      supportsDiagnosis: true,
      unit: 'ms',
      coverage: 'partial',
      structured: { failures: 12 },
    });
    expect(evidenceBrief(source)).toContain('"traceId":"' + 'a'.repeat(32));
  });

  it('allows a bounded section follow-up without losing the original section reference', () => {
    const source = pack([{ ...observation, summary: 'x'.repeat(1000) }, observation]);
    const overview = investigationEvidence(source, 'incident');
    const detail = investigationEvidence(source, 'incident', 4400, 1);
    expect(overview.sections[0].summary.length).toBeLessThan(300);
    expect(detail.sections).toHaveLength(1);
    expect(detail.sections[0]).toMatchObject({ ref: 's1', summary: 'x'.repeat(1000) });
    expect(detail.sectionRefs.traces).toEqual(['s1', 's2']);
  });

  it('keeps failure outcomes and unresolved configuration gaps visible', () => {
    const source = pack([{ ...observation, status: 'error', reason: 'PERMISSION_DENIED' }]);
    source.missing.push({ reason: 'UNRESOLVED', detail: 'Namespace is missing.' });
    const out = investigationEvidence(source, 'incident');
    expect(out.sections[0].status).toBe('error');
    expect(out.gaps.join(' ')).toContain('UNRESOLVED: Namespace is missing.');
    expect(evidenceCoverage(source)).toMatchObject({
      failed: 1,
      read: 0,
      reasons: expect.arrayContaining(['UNRESOLVED', 'FAILED_READ', 'NO_SCOPED_RUNTIME_EVIDENCE']),
    });
  });
});

describe('ingestion to investigation continuity', () => {
  it('preserves long Azure resource identities through the real validation and mapping path', () => {
    const resource =
      '/subscriptions/' +
      'a'.repeat(36) +
      '/resourceGroups/production/providers/Microsoft.Web/sites/' +
      'b'.repeat(80);
    const event = transformAzureToEvent(
      AzureAlertSchema.parse({
        data: {
          essentials: {
            alertId: 'a',
            alertTargetIDs: [resource],
            firedDateTime: '2026-12-06T09:00:00Z',
          },
        },
      })
    );
    expect(resource.length).toBeGreaterThan(128);
    expect(
      extractVariable(
        'entity',
        { labels: {}, details: event.payload.custom_details },
        'AZURE_MONITOR',
        []
      )
    ).toBe(resource);
    expect(alertContext({ payload: event.payload }).startsAt?.toISOString()).toBe(
      '2026-12-06T09:00:00.000Z'
    );
  });

  it('keeps an alert with an oversized identity but never queries a truncated prefix', () => {
    const event = transformAzureToEvent(
      AzureAlertSchema.parse({
        data: { essentials: { alertId: 'oversized-resource', alertTargetIDs: ['a'.repeat(513)] } },
      })
    );
    expect(
      extractVariable(
        'entity',
        { labels: {}, details: event.payload.custom_details },
        'AZURE_MONITOR',
        []
      )
    ).toBeNull();
  });

  it('preserves dimension identities and rejects oversized service tags without truncation', () => {
    const resource = 'r'.repeat(200);
    expect(
      extractVariable(
        'entity',
        {
          labels: {},
          details: { trigger: { Dimensions: [{ name: 'Resource', value: resource }] } },
        },
        'CLOUDWATCH',
        [{ source: 'CLOUDWATCH', variable: 'entity', paths: ['cwdim:Resource'] }]
      )
    ).toBe(resource);
    expect(
      extractVariable(
        'service',
        { labels: {}, details: { tags: ['service:' + 's'.repeat(129)] } },
        'DATADOG',
        []
      )
    ).toBeNull();
  });

  it('retains mapped CloudWatch threshold reason and onset', () => {
    const event = transformCloudWatchToEvent({
      AlarmName: 'CPU',
      NewStateValue: 'ALARM',
      NewStateReason: 'CPU crossed 80%',
      StateChangeTime: '2026-12-06T09:00:00Z',
    });
    const context = alertContext({ payload: event.payload });
    expect(context.lines.join(' ')).toContain('CPU crossed 80%');
    expect(context.startsAt?.toISOString()).toBe('2026-12-06T09:00:00.000Z');
  });

  it('selects the same highest-severity alert with stable earliest tie breaking', () => {
    const alerts = [
      { severity: 'warning', payload: 'old' },
      { severity: 'critical', payload: 'lead' },
      { severity: 'critical', payload: 'later' },
    ];
    expect(leadAlert(alerts)?.payload).toBe('lead');
    expect(alerts[0].payload).toBe('old');
    expect(leadAlert([])).toBeNull();
  });

  it('derives allow-listed inconclusive verdict reasons without altering readVerdict shape', () => {
    const inconclusiveSummary = renderSummary(
      {
        headline: 'Unverified lead',
        inconclusive: false,
        hypotheses: [
          {
            title: 'Pool saturation',
            explanation: 'Observed elevated connections in Staging.',
            confidence: 0.85,
            claimType: 'cause',
            evidence: ['s1'],
          },
        ],
        nextChecks: ['Confirm service env label'],
      },
      {
        v: 1,
        generatedAt: '2026-12-06T10:00:00Z',
        window: { start: '2026-12-06T09:00:00Z', end: '2026-12-06T10:00:00Z' },
        baselineWindow: null,
        resolution: { service: 'checkout', env: 'prod', entity: null, source: null },
        sections: [{ ...observation, scopeVerified: false }],
        missing: [],
        digest: 'd',
      }
    );
    expect(readVerdict(inconclusiveSummary.answer)).toEqual({
      topConfidence: 0.39,
      inconclusive: true,
    });
    expect(readVerdictReason(inconclusiveSummary.answer)).toBe('The cited scope is not verified.');

    const supportedSummary = renderSummary(
      {
        headline: 'Pool saturation on checkout',
        inconclusive: false,
        hypotheses: [
          {
            title: 'Pool saturation',
            explanation: 'Failed pool spans spiked.',
            confidence: 0.85,
            claimType: 'cause',
            evidence: ['s1'],
          },
        ],
        nextChecks: ['Check connection pool size'],
      },
      {
        v: 1,
        generatedAt: '2026-12-06T10:00:00Z',
        window: { start: '2026-12-06T09:00:00Z', end: '2026-12-06T10:00:00Z' },
        baselineWindow: null,
        resolution: { service: 'checkout', env: 'prod', entity: null, source: null },
        sections: [observation],
        missing: [],
        digest: 'd',
      }
    );
    expect(readVerdictReason(supportedSummary.answer)).toBeNull();
  });
});
