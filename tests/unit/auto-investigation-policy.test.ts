import { describe, expect, it } from 'vitest';
import {
  definitionSchema,
  estimatedTokens,
  parseDefinition,
  POLICY_TEMPLATES,
  ruleSchema,
  type AutoInvestigationFacts,
} from '@/lib/intelligence/auto-investigation/contract';
import {
  classificationTrigger,
  matchesRule,
  priorityToken,
  scopeChain,
  selectRule,
  type PolicyLink,
} from '@/lib/intelligence/auto-investigation/evaluate';
import {
  buildFacts,
  extractVariable,
  inferAlertSource,
  type IncidentForFacts,
} from '@/lib/intelligence/auto-investigation/facts';
import { renderRecipe, DEFAULT_RECIPES } from '@/lib/intelligence/auto-investigation/recipes';
import { readVerdict, renderSummary } from '@/lib/intelligence/auto-investigation/synthesize';
import type { EvidencePack } from '@/lib/intelligence/auto-investigation/evidence';

const NOW = new Date('2026-12-01T10:00:00Z'); // a Tuesday

const facts = (over: Partial<AutoInvestigationFacts> = {}): AutoInvestigationFacts => ({
  incidentId: 'inc1',
  urgency: 'HIGH',
  priority: null,
  severity: 'critical',
  rawSeverity: 'P1',
  source: 'DATADOG',
  serviceId: 'svc1',
  teamId: 'team1',
  environment: 'prod',
  labels: { 'labels.env': 'prod', 'monitor.type': 'http' },
  trigger: 'CREATED',
  storm: 'NONE',
  inMaintenance: false,
  visibility: 'PUBLIC',
  ...over,
});

const link = (scopeKey: string, rules: unknown[], over: Partial<PolicyLink> = {}): PolicyLink => ({
  id: scopeKey,
  scopeKey,
  mode: 'ON',
  inheritParent: true,
  revision: 1,
  definition: parseDefinition({ rules }),
  ...over,
});

const rule = (id: string, match: unknown, depth = 'SUMMARY') => ({
  id,
  label: id,
  match,
  action: { depth },
});

describe('priority tokens', () => {
  it('normalizes P1–P5, unset and unknown strings', () => {
    expect(priorityToken('p2')).toBe('P2');
    expect(priorityToken(null)).toBe('UNSET');
    expect(priorityToken('  ')).toBe('UNSET');
    expect(priorityToken('SEV-1')).toBe('OTHER');
    expect(priorityToken('P7')).toBe('OTHER');
  });
});

describe('rule matching', () => {
  const m = (match: unknown, over: Partial<AutoInvestigationFacts> = {}) =>
    matchesRule(ruleSchema.parse(rule('r', match)).match, facts(over), NOW);

  it('matches any incident with an empty match, except the safe defaults', () => {
    expect(m({})).toBe(true);
    expect(m({}, { storm: 'CHILD' })).toBe(false);
    expect(m({}, { inMaintenance: true })).toBe(false);
    // Status-page visibility never gates investigation.
    expect(m({}, { visibility: 'PRIVATE' })).toBe(true);
    expect(m({}, { trigger: 'NEW_SIGNAL' })).toBe(false);
  });

  it('handles every urgency and priority combination, including unset and legacy values', () => {
    expect(m({ urgency: { in: ['LOW'] } })).toBe(false);
    expect(m({ urgency: { notIn: ['LOW'] } })).toBe(true);
    expect(m({ priority: { in: ['UNSET'] } })).toBe(true);
    expect(m({ priority: { in: ['P1', 'P2'] } }, { priority: 'P2' })).toBe(true);
    expect(m({ priority: { in: ['OTHER'] } }, { priority: 'SEV-1' })).toBe(true);
    expect(m({ priority: { pattern: '^SEV-[12]$' } }, { priority: 'SEV-1' })).toBe(true);
    expect(m({ priority: { pattern: '^SEV-[12]$' } }, { priority: null })).toBe(false);
    expect(
      m({ urgency: { in: ['LOW'] }, priority: { in: ['P1'] } }, { urgency: 'LOW', priority: 'P1' })
    ).toBe(true);
  });

  it('matches severity, raw severity, source, environment and labels', () => {
    expect(m({ severity: { in: ['warning'] } })).toBe(false);
    expect(m({ severity: { raw: '^p1$' } })).toBe(true);
    expect(m({ source: { in: ['UPTIME_KUMA'] } })).toBe(false);
    expect(m({ environments: { in: ['prod'] } })).toBe(true);
    expect(m({ environments: { in: ['staging'] } })).toBe(false);
    expect(m({ labels: [{ key: 'monitor.type', op: 'in', values: ['http', 'keyword'] }] })).toBe(
      true
    );
    expect(m({ labels: [{ key: 'labels.env', op: 'neq', value: 'PROD' }] })).toBe(false);
    expect(m({ labels: [{ key: 'labels.team', op: 'absent' }] })).toBe(true);
  });

  it('can opt into storm children and maintenance, and narrow by visibility explicitly', () => {
    expect(m({ storm: { in: ['CHILD'] } }, { storm: 'CHILD' })).toBe(true);
    expect(m({ maintenance: 'ONLY' }, { inMaintenance: true })).toBe(true);
    expect(m({ maintenance: 'ONLY' })).toBe(false);
    expect(m({ visibility: { in: ['PUBLIC'] } }, { visibility: 'PRIVATE' })).toBe(false);
  });

  it('applies time windows in the configured time zone, wrapping midnight', () => {
    // 10:00 UTC is 11:00 in Berlin on a Tuesday.
    expect(
      m({ time: { timezone: 'Europe/Berlin', days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' } })
    ).toBe(true);
    expect(m({ time: { timezone: 'Europe/Berlin', days: [0, 6] } })).toBe(false);
    expect(m({ time: { timezone: 'UTC', from: '22:00', to: '06:00' } })).toBe(false);
    expect(m({ time: { timezone: 'UTC', from: '22:00', to: '06:00', when: 'OUTSIDE' } })).toBe(
      true
    );
  });

  it('rejects unsafe patterns and duplicate rule ids at save time', () => {
    expect(() => ruleSchema.parse(rule('r', { priority: { pattern: '(a+)+' } }))).toThrow();
    expect(definitionSchema.safeParse({ rules: [rule('a', {}), rule('a', {})] }).success).toBe(
      false
    );
  });
});

describe('scope precedence', () => {
  it('first match wins in the most specific scope, then inherits', () => {
    const service = link('SERVICE:svc1', [
      rule('low-only', { urgency: { in: ['LOW'] } }, 'EVIDENCE'),
    ]);
    const workspace = link('WORKSPACE', [rule('all', {}, 'INVESTIGATE')]);
    const picked = selectRule([service, workspace], facts(), NOW);
    expect(picked).toMatchObject({
      kind: 'rule',
      rule: { id: 'all' },
      policy: { scopeKey: 'WORKSPACE' },
    });
    const own = selectRule([service, workspace], facts({ urgency: 'LOW' }), NOW);
    expect(own).toMatchObject({ kind: 'rule', rule: { id: 'low-only' } });
  });

  it('stops at an OFF scope and at a scope that does not inherit', () => {
    const workspace = link('WORKSPACE', [rule('all', {})]);
    expect(
      selectRule([link('TEAM:team1', [], { mode: 'OFF' }), workspace], facts(), NOW)
    ).toMatchObject({
      kind: 'none',
      reason: 'OFF',
    });
    expect(
      selectRule([link('SERVICE:svc1', [], { inheritParent: false }), workspace], facts(), NOW)
    ).toMatchObject({ kind: 'none', reason: 'NO_MATCH' });
    expect(scopeChain('svc1', 'team1')).toEqual(['SERVICE:svc1', 'TEAM:team1', 'WORKSPACE']);
    expect(scopeChain('svc1', null)).toEqual(['SERVICE:svc1', 'WORKSPACE']);
  });

  it('ships valid templates and estimates cost by depth', () => {
    for (const template of POLICY_TEMPLATES)
      expect(template.definition.rules.length).toBeGreaterThan(0);
    const parse = (depth: string) => ruleSchema.parse(rule('r', {}, depth)).action;
    expect(estimatedTokens(parse('EVIDENCE'))).toBe(0);
    expect(estimatedTokens(parse('SUMMARY'))).toBeLessThan(estimatedTokens(parse('ESCALATING')));
    expect(estimatedTokens(parse('ESCALATING'))).toBeLessThan(
      estimatedTokens(parse('INVESTIGATE')) + 8_000
    );
  });
});

describe('facts and extraction', () => {
  const incident = (alerts: IncidentForFacts['alerts']): IncidentForFacts => ({
    id: 'inc1',
    title: 'Checkout errors',
    status: 'OPEN',
    urgency: 'HIGH',
    priority: 'P2',
    serviceId: 'svc1',
    teamId: 'team1',
    visibility: 'PUBLIC',
    maintenanceWindowId: null,
    createdAt: NOW,
    resolvedAt: null,
    alerts,
    storm: 'NONE',
  });

  it('infers the alert source from the stored payload', () => {
    expect(inferAlertSource('base14 Scout')).toBe('BASE14');
    expect(inferAlertSource('AWS CloudWatch (eu-west-1)')).toBe('CLOUDWATCH');
    expect(inferAlertSource('Uptime Kuma')).toBe('UPTIME_KUMA');
    expect(inferAlertSource('Something else')).toBe('OTHER');
    expect(inferAlertSource(null)).toBeNull();
  });

  it('extracts service and environment from labels, Datadog tags and payload paths', () => {
    const grafana = buildFacts(
      incident([
        {
          severity: 'critical',
          labels: { 'labels.service_name': 'checkout', 'labels.env': 'prod' },
          payload: { source: 'base14 Scout', custom_details: {} },
        },
      ]),
      'CREATED',
      []
    );
    expect(grafana).toMatchObject({
      source: 'BASE14',
      serviceName: 'checkout',
      environment: 'prod',
    });

    const datadog = buildFacts(
      incident([
        {
          severity: 'error',
          labels: {},
          payload: {
            source: 'Datadog',
            severity: 'error',
            custom_details: { tags: 'service:payments,env:staging', alertType: 'error' },
          },
        },
      ]),
      'CREATED',
      []
    );
    expect(datadog).toMatchObject({
      source: 'DATADOG',
      serviceName: 'payments',
      environment: 'staging',
      rawSeverity: 'error',
    });

    const kuma = buildFacts(
      incident([
        {
          severity: 'critical',
          labels: { 'monitor.name': 'Shop homepage', 'monitor.id': '7' },
          payload: { source: 'Uptime Kuma', custom_details: { monitor: { id: 7 } } },
        },
      ]),
      'CREATED',
      []
    );
    expect(kuma).toMatchObject({
      source: 'UPTIME_KUMA',
      serviceName: 'Shop homepage',
      entity: '7',
    });
  });

  it('lets administrator extraction rules win over the defaults', () => {
    const value = extractVariable(
      'service',
      { labels: { 'labels.service': 'default', 'labels.app_name': 'custom' }, details: {} },
      'GRAFANA',
      [{ variable: 'service', paths: ['labels.app_name'] }]
    );
    expect(value).toBe('custom');
  });

  it('lets the highest-severity alert speak for the incident', () => {
    const built = buildFacts(
      incident([
        { severity: 'info', labels: {}, payload: { source: 'Grafana' } },
        { severity: 'critical', labels: {}, payload: { source: 'Datadog' } },
      ]),
      'CREATED',
      []
    );
    expect(built).toMatchObject({ severity: 'critical', source: 'DATADOG' });
  });
});

describe('recipes', () => {
  it('renders vendor queries from validated values only', () => {
    expect(
      renderRecipe('sum:trace.http.request.errors{{{ddTags}}}.as_count()', {
        service: 'checkout',
        env: 'prod',
        matchers: null,
        entity: null,
      })
    ).toEqual({ query: 'sum:trace.http.request.errors{service:checkout,env:prod}.as_count()' });
    expect(
      renderRecipe('min(up{{{matchers}}})', {
        service: null,
        env: null,
        matchers: 'job="checkout"',
        entity: null,
      })
    ).toEqual({ query: 'min(up{job="checkout"})' });
    // An alert-supplied value that could break out of the query is treated as missing.
    expect(
      renderRecipe('service:{{service}}', {
        service: 'x" OR 1=1',
        env: null,
        matchers: null,
        entity: null,
      })
    ).toEqual({ missing: 'service' });
    expect(
      renderRecipe('min(up{{{matchers}}})', {
        service: null,
        env: null,
        matchers: 'job="a"} or vector(1) #',
        entity: null,
      })
    ).toEqual({ missing: 'matchers' });
  });

  it("fills {{matchers}} from the alert's own job/instance and can select the service by job", () => {
    const base = { service: 'checkout.api', env: null, matchers: null, entity: null };
    // The availability read used to be skipped for want of matchers; the alert carries them.
    expect(
      renderRecipe('min(up{{{matchers}}})', {
        ...base,
        alertMatchers: 'job="api",instance="10.0.0.1:9090"',
      })
    ).toEqual({ query: 'min(up{job="api",instance="10.0.0.1:9090"})' });
    // Alert matchers never replace the service selector of the golden signals.
    expect(
      renderRecipe('rate(x{{{promSelector}}}[5m])', {
        ...base,
        alertMatchers: 'job="kubernetes-pods"',
      })
    ).toEqual({ query: 'rate(x{service_name="checkout.api"}[5m])' });
    // OTLP ingest: service.name lands in job, optionally prefixed "namespace/".
    expect(renderRecipe('rate(x{{{promSelector}}}[5m])', { ...base, serviceLabel: 'job' })).toEqual(
      {
        query: 'rate(x{job=~"(.+/)?checkout\\\\.api"}[5m])',
      }
    );
    expect(
      renderRecipe('min(up{{{matchers}}})', { ...base, alertMatchers: 'job="a"} or vector(1) #' })
    ).toEqual({ missing: 'matchers' });
  });

  it('ships defaults for the phase-one vendors', () => {
    for (const kind of [
      'BASE14_SCOUT',
      'DATADOG',
      'PROMETHEUS',
      'GRAFANA',
      'LOKI',
      'TEMPO',
    ] as const)
      // eslint-disable-next-line security/detect-object-injection -- a literal kind from the list above
      expect(DEFAULT_RECIPES[kind]?.length).toBeGreaterThan(0);
  });
});

describe('summary rendering', () => {
  const pack = {
    sections: [
      {
        recipeId: 'errors',
        label: 'Request errors (Datadog)',
        status: 'ok',
        summary: 'Request errors increased',
        signal: 'golden',
        connection: null,
        binding: 'BUILT_IN',
      },
      {
        recipeId: 'latency',
        label: 'Average latency (Datadog)',
        status: 'ok',
        summary: 'Latency increased',
        signal: 'golden',
        connection: null,
        binding: 'BUILT_IN',
      },
    ],
    missing: [],
  } as unknown as EvidencePack;

  it('keeps only hypotheses that cite the pack and reads the verdict back', () => {
    const rendered = renderSummary(
      {
        headline: 'Errors rose after the deploy.',
        hypotheses: [
          {
            title: 'Request errors',
            explanation: 'Errors up 400%.',
            confidence: 0.8,
            // Ids are positions in the pack (s1, s2, …), unique across tools.
            evidence: [`s${pack.sections.findIndex(section => section.recipeId === 'errors') + 1}`],
          },
          { title: 'Made up', explanation: 'No evidence.', confidence: 0.9, evidence: ['errors'] },
        ],
        nextChecks: ['Roll back'],
        inconclusive: false,
      },
      pack
    );
    expect(rendered.answer).toContain('1. **Request errors** — confidence 39%');
    expect(rendered.answer).not.toContain('Made up');
    expect(readVerdict(rendered.answer)).toEqual({ topConfidence: 0.39, inconclusive: true });
  });

  it('is inconclusive when nothing is supported', () => {
    const rendered = renderSummary(
      { headline: 'Unclear.', hypotheses: [], nextChecks: [], inconclusive: false },
      pack
    );
    expect(rendered.inconclusive).toBe(true);
    expect(readVerdict(rendered.answer).inconclusive).toBe(true);
  });
});

describe('what is new about an incident', () => {
  const before = (over: Record<string, unknown> = {}) => ({
    urgency: 'LOW',
    priority: 'P3',
    trigger: 'CREATED',
    outcome: 'DONE',
    createdAt: new Date(NOW.getTime() - 60_000),
    ...over,
  });
  const detect = (
    incident: { urgency: 'LOW' | 'MEDIUM' | 'HIGH'; priority: string | null },
    previous: ReturnType<typeof before> | null,
    reopened = false
  ) => classificationTrigger(incident, previous, reopened, NOW, { abandonedAfterMs: 360_000 });

  it('detects creation, reopen and raised urgency or priority, and records lowered values only', () => {
    expect(detect({ urgency: 'LOW', priority: null }, null)).toBe('CREATED');
    expect(detect({ urgency: 'LOW', priority: 'P3' }, before(), true)).toBe('REOPENED');
    expect(detect({ urgency: 'HIGH', priority: 'P3' }, before())).toBe('URGENCY_RAISED');
    expect(detect({ urgency: 'LOW', priority: 'P1' }, before())).toBe('PRIORITY_RAISED');
    // A priority set for the first time counts as raised; a legacy string ranks below P5.
    expect(detect({ urgency: 'LOW', priority: 'SEV-1' }, before({ priority: null }))).toBe(
      'PRIORITY_RAISED'
    );
    expect(detect({ urgency: 'LOW', priority: 'P4' }, before())).toBe('CHANGED');
    expect(detect({ urgency: 'LOW', priority: 'P3' }, before())).toBeNull();
  });

  it('retries a failed or abandoned run as what it was, but not one still in flight', () => {
    expect(
      detect(
        { urgency: 'LOW', priority: 'P3' },
        before({ outcome: 'FAILED', trigger: 'URGENCY_RAISED' })
      )
    ).toBe('URGENCY_RAISED');
    expect(
      detect(
        { urgency: 'LOW', priority: 'P3' },
        before({ outcome: 'RUNNING', createdAt: new Date(NOW.getTime() - 3_600_000) })
      )
    ).toBe('CREATED');
    expect(detect({ urgency: 'LOW', priority: 'P3' }, before({ outcome: 'RUNNING' }))).toBeNull();
  });
});
