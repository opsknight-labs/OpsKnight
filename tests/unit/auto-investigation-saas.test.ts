import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  definitionSchema,
  QUICK_DEFAULTS,
  quickSetupDefinition,
  readQuickSetup,
} from '@/lib/intelligence/auto-investigation/contract';
import {
  clipSummary,
  renderSummary,
  summarySchema,
} from '@/lib/intelligence/auto-investigation/synthesize';
import { DEFAULT_RECIPES, recipeSchema } from '@/lib/intelligence/auto-investigation/recipes';
import { briefCard } from '@/lib/intelligence/auto-investigation/deliver';
import { renderSlackSquireUpdate, renderTeamsSquireUpdate } from '@/lib/chatops/squire/publish';
import { squireIdentityFor } from '@/lib/chatops/squire/identity';
import type { EvidencePack } from '@/lib/intelligence/auto-investigation/evidence';

const BASE = 'https://ops.example.com';

describe('simple setup', () => {
  it('writes rules a run understands and reads them back unchanged', () => {
    const definition = definitionSchema.parse(quickSetupDefinition(QUICK_DEFAULTS, null));
    expect(definition.rules.map(rule => [rule.id, rule.action.depth])).toEqual([
      ['quick-top-priority', 'INVESTIGATE'],
      ['quick-main', 'SUMMARY'],
    ]);
    expect(definition.rules[0]!.action.delivery.targets).toEqual(['WAR_ROOM', 'ALERT_THREAD']);
    expect(definition.autoUseSuggestionsAbove).toBe(0.7);
    expect(readQuickSetup('ON', definition)).toEqual(QUICK_DEFAULTS);

    const narrow = definitionSchema.parse(
      quickSetupDefinition(
        {
          ...QUICK_DEFAULTS,
          depth: 'EVIDENCE',
          incidents: 'HIGH_URGENCY',
          investigateTopPriority: false,
          postToChat: false,
          monthlyUsd: 50,
        },
        definition
      )
    );
    expect(narrow.rules).toHaveLength(1);
    expect(narrow.budget).toEqual({ monthlyUsd: 50 });
    expect(readQuickSetup('OFF', narrow)).toMatchObject({
      enabled: false,
      depth: 'EVIDENCE',
      incidents: 'HIGH_URGENCY',
      postToChat: false,
      monthlyUsd: 50,
    });
  });

  it('keeps a daily cap and fields edited as code on its own rules', () => {
    const edited = definitionSchema.parse({
      ...quickSetupDefinition(QUICK_DEFAULTS, null),
      budget: { dailyUsd: 5, monthlyUsd: 40 },
    });
    edited.rules[1]!.action.startDelaySeconds = 120;
    edited.rules[1]!.action.delivery.template = 'Squire: {{headline}}';
    const saved = definitionSchema.parse(
      quickSetupDefinition({ ...QUICK_DEFAULTS, depth: 'EVIDENCE' }, edited)
    );
    expect(saved.budget).toEqual({ dailyUsd: 5 });
    expect(saved.rules[1]!.action).toMatchObject({
      depth: 'EVIDENCE',
      startDelaySeconds: 120,
      delivery: { template: 'Squire: {{headline}}', targets: ['WAR_ROOM', 'ALERT_THREAD'] },
    });
  });

  it('runs only for the chosen services, the P1/P2 rule included, and reads the choice back', () => {
    const setup = {
      ...QUICK_DEFAULTS,
      incidents: 'HIGH_URGENCY' as const,
      services: ['svc-a', 'svc-b'],
    };
    const definition = definitionSchema.parse(quickSetupDefinition(setup, null));
    expect(definition.rules.map(rule => rule.match)).toEqual([
      expect.objectContaining({
        services: { in: ['svc-a', 'svc-b'] },
        priority: { in: ['P1', 'P2'] },
      }),
      expect.objectContaining({ services: { in: ['svc-a', 'svc-b'] }, urgency: { in: ['HIGH'] } }),
    ]);
    expect(readQuickSetup('ON', definition)).toEqual(setup);
    // Back to all services: no service condition is left behind.
    const all = definitionSchema.parse(quickSetupDefinition(QUICK_DEFAULTS, definition));
    expect(all.rules.every(rule => rule.match.services === undefined)).toBe(true);
  });

  it('starts within half a minute, moving rules saved with the old 45s default', () => {
    const fresh = definitionSchema.parse(quickSetupDefinition(QUICK_DEFAULTS, null));
    expect(fresh.rules.map(rule => rule.action.startDelaySeconds)).toEqual([20, 20]);
    const old = definitionSchema.parse(quickSetupDefinition(QUICK_DEFAULTS, null));
    old.rules[0]!.action.startDelaySeconds = 45;
    old.rules[1]!.action.startDelaySeconds = 90;
    const saved = definitionSchema.parse(quickSetupDefinition(QUICK_DEFAULTS, old));
    expect(saved.rules.map(rule => rule.action.startDelaySeconds)).toEqual([20, 90]);
  });

  it('does not claim hand-written rules', () => {
    const custom = definitionSchema.parse({
      rules: [{ id: 'mine', label: 'Mine', match: {}, action: { depth: 'SUMMARY' } }],
    });
    expect(readQuickSetup('ON', custom)).toBeNull();
  });
});

describe('summary parsing', () => {
  it('keeps an over-long brief and clips it instead of rejecting it', () => {
    const long = summarySchema.parse({
      headline: 'h'.repeat(400),
      hypotheses: Array.from({ length: 6 }, (_, index) => ({
        title: `t${index}`.repeat(100),
        explanation: 'e'.repeat(900),
        confidence: 0.5,
        evidence: ['a'.repeat(60)],
        extra: 'dropped',
      })),
      nextChecks: Array.from({ length: 8 }, () => 'c'.repeat(300)),
      inconclusive: false,
    });
    const clipped = clipSummary(long);
    expect(clipped.headline).toHaveLength(240);
    expect(clipped.hypotheses).toHaveLength(4);
    expect(clipped.hypotheses[0]!.title.length).toBeLessThanOrEqual(160);
    expect(clipped.hypotheses[0]!.explanation).toHaveLength(600);
    expect(clipped.nextChecks).toHaveLength(5);
  });
});

describe('brief headline', () => {
  it('does not render an unsupported causal headline even when it fits the display limit', () => {
    const headline = `${'Checkout returns 503s after the deploy '.repeat(7)}or likely a dependency`;
    const { answer } = renderSummary(
      { headline, hypotheses: [], nextChecks: [], inconclusive: true },
      { ...pack, sections: [] }
    );
    expect(answer).toContain('Cause not established');
    expect(answer).not.toContain('Checkout returns 503s after the deploy');
  });
  it('does not restore an unsupported headline from a stored clipped brief', () => {
    // Staging: the stored headline was sliced at 240 characters, so it ended mid-sentence with no ellipsis.
    const headline = `Checkout 5xx error ratio is 14.2% in the last reading, above the 10% alert threshold, with p95 latency at 2.204 s, but cause not established; ${'the most likely lead is missing configmaps blocking pod volume mounts, '.repeat(2)}which needs verification`;
    const stored = clipSummary({ headline, hypotheses: [], nextChecks: [], inconclusive: true });
    const { answer } = renderSummary(stored, { ...pack, sections: [] });
    expect(answer).toContain('Cause not established');
    expect(answer).not.toContain('Checkout 5xx error ratio is 14.2%');
  });
});

describe('built-in reads for every connection kind', () => {
  it('code, CI, deploy and cluster connections have default recipes that validate', () => {
    for (const kind of [
      'GITHUB',
      'GITLAB',
      'AZURE_DEVOPS',
      'GITHUB_ACTIONS',
      'GITLAB_CI',
      'ARGOCD',
      'KUBERNETES',
    ] as const) {
      // eslint-disable-next-line security/detect-object-injection -- kind is a member of a fixed literal list
      const recipes = DEFAULT_RECIPES[kind];
      expect(recipes?.length, kind).toBeGreaterThan(0);
      for (const recipe of recipes ?? []) expect(recipeSchema.safeParse(recipe).success).toBe(true);
    }
  });
});

const pack: EvidencePack = {
  v: 1,
  generatedAt: '2026-12-01T10:00:00.000Z',
  window: { start: '2026-12-01T09:30:00.000Z', end: '2026-12-01T10:00:00.000Z' },
  baselineWindow: null,
  resolution: { service: 'checkout', env: 'prod', entity: null, source: 'DATADOG' },
  sections: [
    {
      recipeId: 'errors',
      signal: 'golden',
      label: 'Request errors (Datadog)',
      connection: { id: 'c1', name: 'datadog-prod', kind: 'DATADOG' },
      binding: 'INFERRED',
      status: 'ok',
      metric: { mean: 20, last: 22, max: 30, baselineMean: 5, deltaPct: 300 },
      summary: 'mean 20',
      link: 'https://app.datadoghq.com/apm/services/checkout',
    },
    {
      recipeId: 'error-logs',
      signal: 'logs',
      label: 'Error logs (Datadog)',
      connection: { id: 'c1', name: 'datadog-prod', kind: 'DATADOG' },
      binding: 'INFERRED',
      status: 'ok',
      summary: '12× timeout calling payments for user alice@example.com',
    },
    {
      recipeId: 'code-changes',
      signal: 'changes',
      label: 'Code changes (GitHub)',
      connection: { id: 'c2', name: 'github', kind: 'GITHUB' },
      binding: 'INFERRED',
      status: 'empty',
      summary: 'none',
    },
  ],
  missing: [],
  digest: 'd',
};

const answer = [
  '## Summary',
  'Errors quadrupled after release 42 (alice@example.com saw it).',
  '### Ranked hypotheses',
  '1. **Release 42 broke payment calls** — confidence 75% (supported by evidence)',
  '   Logs say: timeout calling payments for alice@example.com',
  '2. **Payments provider degraded** — confidence 20% (speculation)',
  '### Next checks',
  '- grep logs for alice@example.com',
].join('\n');

describe('chat brief card', () => {
  const input = {
    incidentId: 'inc_1',
    decisionId: 'decision_1',
    title: 'Checkout 500s',
    depth: 'SUMMARY' as const,
    plan: definitionSchema.parse(quickSetupDefinition(QUICK_DEFAULTS, null)).rules[1]!.action
      .delivery,
    answer,
    pack,
    revision: 1,
  };

  it('carries titles, confidence, metrics and sources, never explanation or log text', () => {
    const card = briefCard(input);
    expect(card.causes).toEqual([
      { title: 'Release 42 broke payment calls', confidence: 0.75 },
      { title: 'Payments provider degraded', confidence: 0.2 },
    ]);
    expect(card.headline).toBe('Release 42 broke payment calls');
    expect(card.signals.join(' ')).toContain('+300');
    expect(card.sources).toEqual([
      {
        label: 'datadog-prod',
        status: 'ok',
        link: 'https://app.datadoghq.com/apm/services/checkout',
      },
      { label: 'github', status: 'empty' },
    ]);
    expect(JSON.stringify(card)).not.toMatch(/alice@example\.com|timeout calling/);
    // Next checks reach chat as short steps, personal data masked.
    expect(card.nextChecks).toEqual(['grep logs for [email]']);
  });

  it('renders as a Slack card and a Teams card with the incident buttons', () => {
    const identity = squireIdentityFor('Squire', BASE);
    const update = {
      incidentId: 'inc_1',
      kind: 'INVESTIGATION' as const,
      title: 'Squire summary: Checkout 500s',
      markdown: 'fallback',
      card: briefCard(input),
    };
    const slack = renderSlackSquireUpdate(update, identity, BASE, true);
    const text = JSON.stringify(slack.blocks);
    expect(text).toContain('Release 42 broke payment calls');
    expect(text).toContain('75%');
    expect(text).toContain('Open incident');
    expect(text).toContain(`${BASE}/incidents/inc_1?insights=why`);
    expect(text).not.toContain('fallback');
    // github read nothing: the legend says what ➖ means, and only for icons shown.
    expect(text).toContain('(➖ no data)');
    expect(text).not.toContain('failed');
    expect(slack.blocks.some(block => block.type === 'header')).toBe(true);
    // A conclusion can be rated from Slack; the value is only the incident id.
    expect(text).toContain('squire_brief_helpful');
    expect(text).toContain('"value":"inc_1"');

    const evidenceOnly = renderSlackSquireUpdate(
      { ...update, card: briefCard({ ...input, answer: null }) },
      identity,
      BASE,
      true
    );
    const evidenceOnlySlackText = JSON.stringify(evidenceOnly.blocks);
    expect(evidenceOnlySlackText).not.toContain('squire_brief_helpful');
    expect(evidenceOnlySlackText).toContain('Evidence collected');
    expect(evidenceOnlySlackText).not.toContain('Inconclusive');

    const evidenceOnlyTeams = JSON.stringify(
      renderTeamsSquireUpdate(
        { ...update, card: briefCard({ ...input, answer: null }) },
        identity,
        BASE
      )
    );
    expect(evidenceOnlyTeams).toContain('Evidence collected: Evidence gathered; no AI conclusion');
    expect(evidenceOnlyTeams).not.toContain('Inconclusive:');

    const fallbackInconclusiveCard = briefCard({
      ...input,
      answer: [
        '## Summary',
        '**Result: inconclusive.** The evidence read so far does not establish a cause.',
        '### Ranked hypotheses',
        '1. **Database latency elevated** — confidence 39% (low)',
        '   The cited scope is not verified. Raw secret token=abc',
        '### Next checks',
        '- Verify prod service tag',
      ].join('\n'),
      fellBackToBrief: true,
    });
    expect(fallbackInconclusiveCard.inconclusive).toBe(true);
    expect(fallbackInconclusiveCard.verdictReason).toBe('The cited scope is not verified.');
    expect(fallbackInconclusiveCard.fellBackToBrief).toBe(true);

    const fallbackSlack = JSON.stringify(
      renderSlackSquireUpdate({ ...update, card: fallbackInconclusiveCard }, identity, BASE, true)
        .blocks
    );
    expect(fallbackSlack).toContain('Inconclusive');
    expect(fallbackSlack).toContain('The cited scope is not verified.');
    expect(fallbackSlack).toContain('Full investigation could not complete');
    expect(fallbackSlack).not.toContain('Raw secret token=abc');

    const fallbackTeams = JSON.stringify(
      renderTeamsSquireUpdate({ ...update, card: fallbackInconclusiveCard }, identity, BASE)
    );
    expect(fallbackTeams).toContain('Inconclusive: The evidence read so far does not establish');
    expect(fallbackTeams).toContain('Reason: The cited scope is not verified.');
    expect(fallbackTeams).toContain('Full investigation could not complete');

    const teams = JSON.stringify(renderTeamsSquireUpdate(update, identity, BASE));
    expect(teams).toContain('Release 42 broke payment calls');
    expect(teams).toContain('FactSet');
    expect(teams).not.toContain('fallback');
    expect(teams).toContain('(➖ no data)');
  });
});
