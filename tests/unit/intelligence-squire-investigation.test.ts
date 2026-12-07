import { describe, expect, it, vi } from 'vitest';
import type {
  AiStructuredRequest,
  AiToolDefinition,
  LanguageModelPort,
} from '@/lib/intelligence/ai/port';
import {
  INVESTIGATION_LIMITS,
  charged,
  estimateTokens,
  renderDiagnosis,
  runInvestigation,
  standardFirstReads,
  type EvidenceEntry,
  type InvestigationInput,
  type InvestigationOutcome,
} from '@/lib/intelligence/squire/investigation/engine';
import {
  diagnosticCue,
  wantsInvestigation,
} from '@/lib/intelligence/squire/investigation/classify';
import { AiGatewayError } from '@/lib/intelligence/ai/gateway';
import { outputTokensFor } from '@/lib/intelligence/ai/output-limits';
import type { SquireInvestigationStep } from '@/lib/intelligence/squire/contract';

type Plan = {
  thought: string;
  calls: Array<{ tool: string; input: string }>;
  done: boolean;
  test?: { hypothesis: string; alternative: string; expectedResult: string };
};
type Diagnosis = {
  summary: string;
  hypotheses: Array<{
    title: string;
    explanation: string;
    confidence: number;
    support?:
      | 'speculation'
      | 'pattern_match'
      | 'supported'
      | 'validated'
      | 'alternatives_ruled_out'
      | 'contradicted';
    evidence: string[];
  }>;
  nextChecks: string[];
};

/** A scripted model: each structured call takes the next object; usage is configurable per call. */
function scriptedPort(
  objects: Array<Plan | Diagnosis | Error>,
  usage: [number, number] = [100, 50]
): LanguageModelPort & { requests: AiStructuredRequest<unknown>[] } {
  const requests: AiStructuredRequest<unknown>[] = [];
  return {
    requests,
    generate: vi.fn(),
    stream: vi.fn(),
    async generateStructured<T>(request: AiStructuredRequest<T>) {
      requests.push(request as AiStructuredRequest<unknown>);
      const next = objects.shift();
      if (!next || next instanceof Error) throw next ?? new Error('script exhausted');
      const checked = request.schema.safeParse(next);
      if (!checked.success) throw new Error('invalid scripted object');
      return {
        object: checked.data,
        usage: { inputTokens: usage[0], outputTokens: usage[1] },
        served: { providerId: 'p', model: 'm', fallbackDepth: 0 },
      };
    },
  } as LanguageModelPort & { requests: AiStructuredRequest<unknown>[] };
}

/** A ledger that records one evidence entry per successful read, like the real registry. */
function harness(options: { delayMs?: number; fail?: Set<string> } = {}) {
  const entries: EvidenceEntry[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const calls: Array<{ tool: string; input: unknown }> = [];
  const tool = (name: string): AiToolDefinition => ({
    name,
    description: `Read ${name}`,
    kind: 'READ',
    inputSchema: { type: 'object' },
    execute: async input => {
      calls.push({ tool: name, input });
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(resolve => setTimeout(resolve, options.delayMs ?? 5));
      inFlight -= 1;
      if (options.fail?.has(name)) return { error: 'Not found, or you do not have access to it.' };
      const id = `${name}-${entries.length + 1}`;
      const handle = `00000000-0000-4000-8000-${String(entries.length + 1).padStart(12, '0')}`;
      entries.push({ handle, kind: 'alert', id, label: `Alert ${id}`, href: `/alerts/${id}` });
      return { data: { id }, evidence: [{ handle }] };
    },
  });
  return {
    entries,
    calls,
    get maxInFlight() {
      return maxInFlight;
    },
    tools: [
      'get_alert_payload',
      'get_recent_changes',
      'get_service',
      'get_slo_status',
      'get_telemetry_evidence',
      'list_alerts',
    ].map(tool),
  };
}

function inputFor(
  h: ReturnType<typeof harness>,
  planner: LanguageModelPort,
  diagnoser: LanguageModelPort,
  extra: Partial<InvestigationInput> = {}
): InvestigationInput {
  return {
    question: 'Why is checkout failing?',
    preamble: [{ role: 'system', content: 'rules', dataClass: 'PERSONAL' }],
    context: { actorId: 'u1', callSite: 'interactive', dataClass: 'PERSONAL' },
    dataClass: 'PERSONAL',
    planner,
    diagnoser,
    tools: h.tools,
    labels: { get_alert_payload: 'Reading the alert payload' },
    ledger: { entries: () => h.entries },
    envelope: value => `[untrusted]\n${JSON.stringify(value)}`,
    ...extra,
  };
}

async function drain(
  run: AsyncGenerator<
    { type: 'investigation'; step: SquireInvestigationStep },
    InvestigationOutcome
  >
) {
  const steps: SquireInvestigationStep[] = [];
  for (;;) {
    const next = await run.next();
    if (next.done) return { steps, outcome: next.value };
    steps.push(next.value.step);
  }
}

const call = (tool: string, input: Record<string, unknown> = { id: 'x' }) => ({
  tool,
  input: JSON.stringify(input),
});

describe('investigation loop', () => {
  it('runs planned reads in parallel (at most 4 per step) and concludes with ranked, evidence-backed hypotheses', async () => {
    const h = harness({ delayMs: 20 });
    const planner = scriptedPort([
      {
        thought: 'Check the alert, changes, service and SLOs together',
        calls: [
          call('get_alert_payload', { incidentId: 'i', alertId: 'a' }),
          call('get_recent_changes', { hours: 6 }),
          call('get_service', { id: 's' }),
          call('get_slo_status', { serviceId: 's' }),
          call('list_alerts', { id: 'i' }),
        ],
        done: false,
      },
      { thought: 'Enough', calls: [], done: true },
    ]);
    const diagnoser = scriptedPort([]);
    // The diagnosis cites the first two reads, an unknown handle, and one hypothesis with no evidence.
    const run = runInvestigation(
      inputFor(h, planner, {
        ...diagnoser,
        generateStructured: async <T>(request: AiStructuredRequest<T>) =>
          scriptedPort([
            {
              summary: 'Most likely the deploy.',
              hypotheses: [
                {
                  title: 'Pool exhausted',
                  explanation: 'Alert shows connection errors.',
                  confidence: 0.4,
                  evidence: [h.entries[0].handle],
                },
                {
                  title: 'Bad deploy',
                  explanation: 'A deploy landed 10 minutes before onset.',
                  confidence: 0.8,
                  evidence: [h.entries[1].handle, 'ffffffff-ffff-4fff-8fff-ffffffffffff'],
                },
                {
                  title: 'Cosmic rays',
                  explanation: 'No evidence.',
                  confidence: 0.9,
                  evidence: ['nope'],
                },
              ],
              nextChecks: ['Roll back the deploy in staging'],
            },
          ]).generateStructured(request),
      })
    );
    const { steps, outcome } = await drain(run);
    expect(h.calls).toHaveLength(5);
    expect(h.maxInFlight).toBe(4);
    expect(h.calls.map(c => c.tool)).toContain('list_alerts');
    expect(planner.requests[0].context.capability).toBe('CLASSIFY');
    // Running then done for step 1, then the conclusion step.
    expect(steps.map(step => `${step.index}:${step.status}`)).toEqual([
      '1:running',
      '1:done',
      '2:running',
      '2:done',
      '3:running',
      '3:done',
    ]);
    expect(outcome.partial).toBe(false);
    expect(outcome.stop).toBe('concluded');
    expect(outcome.reads).toBe(5);
    const text = outcome.answer;
    expect(text.indexOf('Pool exhausted')).toBeLessThan(text.indexOf('Bad deploy'));
    expect(text).toContain('confidence 39% (low, speculation)');
    expect(text).not.toContain('Cosmic rays');
    expect(text).toContain('1 suggested explanation was left out');
    expect(text).toContain(`(${h.entries[1].href})`);
    expect(text).not.toContain('ffffffff-ffff');
    expect(text).toContain('Roll back the deploy in staging');
  });

  it.each([undefined, INVESTIGATION_LIMITS.conclusionMs - 1])(
    'does not ask AI to diagnose failed reads even at deadline %s',
    async deadlineMs => {
      const h = harness({ fail: new Set(['get_service']) });
      const planner = scriptedPort([
        { thought: 'read', calls: [call('get_service')], done: false },
        { thought: 'done', calls: [], done: true },
      ]);
      const diagnoser = scriptedPort([]);
      const { outcome } = await drain(
        runInvestigation(inputFor(h, planner, diagnoser, { deadlineMs }))
      );
      expect(outcome).toMatchObject({ partial: true, stop: 'no_evidence', reads: 1 });
      expect(diagnoser.requests).toHaveLength(0);
      expect(outcome.answer).toContain('no usable evidence could be read');
    }
  );

  it('can inspect a saved section after reading the overview without rerunning it', async () => {
    const h = harness();
    const planner = scriptedPort([
      {
        thought: 'inspect omitted trace',
        calls: [call('get_telemetry_evidence', { id: 'i1', section: 5 })],
        done: false,
      },
      { thought: 'done', calls: [], done: true },
    ]);
    const { outcome } = await drain(
      runInvestigation(
        inputFor(h, planner, scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]), {
          firstReads: [{ tool: 'get_telemetry_evidence', input: { id: 'i1' } }],
        })
      )
    );
    expect(h.calls).toEqual([
      { tool: 'get_telemetry_evidence', input: { id: 'i1' } },
      { tool: 'get_telemetry_evidence', input: { id: 'i1', section: 5 } },
    ]);
    expect(outcome.reads).toBe(2);
  });

  it('retains a proposed discriminating test as an expectation beside its actual result', async () => {
    const h = harness();
    const planner = scriptedPort([
      {
        thought: 'check saturation',
        test: {
          hypothesis: 'Pool exhaustion',
          alternative: 'Dependency failure',
          expectedResult: 'Pool wait rises while dependency latency stays flat',
        },
        calls: [call('get_service')],
        done: false,
      },
      { thought: 'done', calls: [], done: true },
    ]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    await drain(runInvestigation(inputFor(h, planner, diagnoser)));
    const context = JSON.stringify(diagnoser.requests[0].messages);
    expect(context).toContain('Proposed test (expectation, not evidence)');
    expect(context).toContain('Dependency failure');
    expect(context).toContain('Pool wait rises');
  });

  it('deduplicates equivalent inputs with different object-key order', async () => {
    const h = harness();
    const planner = scriptedPort([
      {
        thought: 'same query twice',
        calls: [
          call('get_service', { id: 's', filters: { a: 1, b: 2 } }),
          call('get_service', { filters: { b: 2, a: 1 }, id: 's' }),
        ],
        done: false,
      },
      { thought: 'done', calls: [], done: true },
    ]);
    await drain(
      runInvestigation(
        inputFor(h, planner, scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]))
      )
    );
    expect(h.calls).toHaveLength(1);
  });

  it('names deferred reads when the deadline prevents dispatching them', async () => {
    const h = harness();
    const planner = scriptedPort([]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    const { outcome } = await drain(
      runInvestigation(
        inputFor(h, planner, diagnoser, {
          deadlineMs: INVESTIGATION_LIMITS.conclusionMs - 1,
          firstReads: [
            'get_alert_payload',
            'get_recent_changes',
            'get_service',
            'get_slo_status',
            'list_alerts',
          ].map(tool => ({ tool, input: { id: 'queued' } })),
        })
      )
    );
    expect(outcome.reads).toBe(4);
    expect(outcome.answer).toContain('### Reads not completed');
    expect(outcome.answer).toContain('list_alerts');
    expect(JSON.stringify(diagnoser.requests[0].messages)).toContain(
      'Reads not executed (not evidence)'
    );
  });

  it('does not accept done alongside unexecuted reads as a successful plan', async () => {
    const h = harness();
    const planner = scriptedPort([
      { thought: 'done but read more', calls: [call('list_alerts')], done: true },
    ]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    const { outcome } = await drain(
      runInvestigation(
        inputFor(h, planner, diagnoser, {
          firstReads: [{ tool: 'get_service', input: { id: 'x' } }],
        })
      )
    );
    expect(outcome.stop).toBe('planner_unusable');
    expect(outcome.reads).toBe(1);
    expect(outcome.answer).toContain('list_alerts');
    expect(outcome.answer).toContain('planner returned unusable output');
  });

  it('carries the discriminating test onto reads deferred to another batch', async () => {
    const h = harness();
    const planner = scriptedPort([
      {
        thought: 'compare',
        test: {
          hypothesis: 'Pool exhausted',
          alternative: 'Network timeout',
          expectedResult: 'Distinctive pool wait pattern',
        },
        calls: [
          'get_alert_payload',
          'get_recent_changes',
          'get_service',
          'get_slo_status',
          'list_alerts',
        ].map(tool => call(tool)),
        done: false,
      },
      { thought: 'done', calls: [], done: true },
    ]);
    await drain(
      runInvestigation(
        inputFor(h, planner, scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]))
      )
    );
    const context = String(planner.requests.at(-1)!.messages[1].content);
    const deferred = context.slice(context.indexOf('[step 2] list_alerts'));
    expect(deferred).toContain('Distinctive pool wait pattern');
    expect(deferred).toContain('expectation, not evidence');
  });

  it('pins only the newest overview so refreshes cannot defeat the context bound', async () => {
    const h = harness();
    let reads = 0;
    const planner = scriptedPort([
      ...Array.from({ length: 9 }, (_, i) => ({
        thought: 'refresh',
        calls: [call('get_telemetry_evidence', { id: 'i1', generatedAt: String(i) })],
        done: false,
      })),
      { thought: 'done', calls: [], done: true },
    ]);
    await drain(
      runInvestigation(
        inputFor(h, planner, scriptedPort([]), {
          tools: [
            {
              name: 'get_telemetry_evidence',
              description: 'pack',
              kind: 'READ',
              inputSchema: { type: 'object' },
              execute: async () => ({ data: 'x'.repeat(5400) + ` PACK-${reads++}` }),
            },
          ],
        })
      )
    );
    const context = String(planner.requests.at(-1)!.messages[1].content);
    expect(context.length).toBeLessThan(INVESTIGATION_LIMITS.contextChars + 1000);
    expect(context).toContain('PACK-8');
    expect(context).not.toContain('PACK-0');
  });

  it('does not show obsolete pack contents when responses arrive out of generation order', async () => {
    const h = harness();
    const planner = scriptedPort([
      {
        thought: 'read versions',
        calls: [
          call('get_telemetry_evidence', { id: 'i1', generatedAt: '2026-12-06T10:01:00Z' }),
          call('get_telemetry_evidence', { id: 'i1', generatedAt: '2026-12-06T10:00:00Z' }),
        ],
        done: false,
      },
      { thought: 'done', calls: [], done: true },
    ]);
    await drain(
      runInvestigation(
        inputFor(h, planner, scriptedPort([]), {
          tools: [
            {
              name: 'get_telemetry_evidence',
              description: 'pack',
              kind: 'READ',
              inputSchema: { type: 'object' },
              execute: async input => {
                const generation = (input as { generatedAt: string }).generatedAt;
                return {
                  data: {
                    generatedAt: generation,
                    summary: generation.endsWith('01:00Z')
                      ? 'CURRENT-CONTENTS'
                      : 'OBSOLETE-CONTENTS',
                  },
                };
              },
            },
          ],
        })
      )
    );
    const context = String(planner.requests.at(-1)!.messages[1].content);
    expect(context).toContain('CURRENT-CONTENTS');
    expect(context).not.toContain('OBSOLETE-CONTENTS');
    expect(context).toContain('obsolete evidence generation');
  });

  it('uses the DIAGNOSE capability for the conclusion and passes evidence handles to it', async () => {
    const h = harness();
    const planner = scriptedPort([
      { thought: 'read', calls: [call('get_service')], done: false },
      { thought: 'done', calls: [], done: true },
    ]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    const { outcome } = await drain(runInvestigation(inputFor(h, planner, diagnoser)));
    expect(diagnoser.requests[0].context.capability).toBe('DIAGNOSE');
    const prompt = diagnoser.requests[0].messages.at(-1)!.content;
    expect(prompt).toContain(h.entries[0].handle);
    expect(prompt).toContain('[untrusted]');
    expect(outcome.answer).toContain('No hypothesis was supported by evidence');
  });

  it('stops at the step limit and still concludes from the evidence read', async () => {
    const h = harness({ delayMs: 0 });
    const plans: Plan[] = Array.from({ length: 40 }, (_, i) => ({
      thought: `step ${i + 1}`,
      calls: [call('get_service', { id: `s${i}` })],
      done: false,
    }));
    const planner = scriptedPort(plans, [10, 10]);
    const diagnoser = scriptedPort([
      {
        summary: 'Checkout errors follow the deploy.',
        hypotheses: [],
        nextChecks: ['Roll back the deploy'],
      },
    ]);
    const { steps, outcome } = await drain(
      runInvestigation(inputFor(h, planner, diagnoser, { maxSteps: 50 }))
    );
    // A caller's limit is capped at the settings bound.
    expect(planner.requests).toHaveLength(INVESTIGATION_LIMITS.maxStepsCap);
    const planned = steps.filter(step => step.title !== 'Weighing the evidence');
    expect(new Set(planned.map(step => step.index)).size).toBe(30);
    expect(diagnoser.requests).toHaveLength(1);
    expect(outcome).toMatchObject({ partial: false, stop: 'steps', reads: 30 });
    expect(outcome.answer).toContain('Planning stopped because the step limit was reached');
    expect(outcome.answer).toContain('investigation steps');
  });

  it('uses the default step limit when the caller sets none', async () => {
    const h = harness({ delayMs: 0 });
    const plans: Plan[] = Array.from({ length: 40 }, (_, i) => ({
      thought: `step ${i + 1}`,
      calls: [call('get_service', { id: `s${i}` })],
      done: false,
    }));
    const planner = scriptedPort(plans, [10, 10]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    await drain(runInvestigation(inputFor(h, planner, diagnoser)));
    expect(planner.requests).toHaveLength(INVESTIGATION_LIMITS.maxSteps);
  });

  it('returns a partial answer when the step limit is reached and the conclusion fails', async () => {
    const h = harness({ delayMs: 0 });
    const plans: Plan[] = Array.from({ length: 5 }, (_, i) => ({
      thought: `step ${i + 1}`,
      calls: [call('get_service', { id: `s${i}` })],
      done: false,
    }));
    const { outcome } = await drain(
      runInvestigation(
        inputFor(h, scriptedPort(plans, [10, 10]), scriptedPort([new Error('bad output')]), {
          maxSteps: 3,
        })
      )
    );
    expect(outcome).toMatchObject({ partial: true, stop: 'diagnosis_failed' });
    expect(outcome.answer).toContain('## Investigation (partial)');
    expect(outcome.answer).toContain(`[Alert ${h.entries[0].id}](${h.entries[0].href})`);
  });

  it('stops planning at the token ceiling and concludes within it', async () => {
    const h = harness();
    const planner = scriptedPort(
      Array.from({ length: 5 }, (_, i) => ({
        thought: `t${i}`,
        calls: [call('get_service', { id: `s${i}` })],
        done: false,
      })),
      [5_000, 1_000]
    );
    const diagnoser = scriptedPort(
      [{ summary: 's', hypotheses: [], nextChecks: [] }],
      [3_000, 500]
    );
    const { outcome } = await drain(
      runInvestigation(inputFor(h, planner, diagnoser, { tokenCeiling: 20_000 }))
    );
    expect(planner.requests.length).toBeLessThan(5);
    expect(diagnoser.requests).toHaveLength(1);
    expect(outcome).toMatchObject({ partial: false, stop: 'budget' });
    expect(outcome.tokens).toBeLessThanOrEqual(20_000);
    expect(outcome.answer).toContain('Planning stopped because the per-question token budget');
    expect(outcome.answer).toContain('tokens per investigation');
  });

  it('never calls the diagnosis model it cannot afford', async () => {
    const h = harness();
    // Each planning call reports far more than estimated, so nothing is left for the conclusion.
    const planner = scriptedPort(
      [
        { thought: 't0', calls: [call('get_service', { id: 's0' })], done: false },
        { thought: 't1', calls: [call('get_service', { id: 's1' })], done: false },
      ],
      [18_000, 1_000]
    );
    const diagnoser = scriptedPort([]);
    const { outcome } = await drain(
      runInvestigation(inputFor(h, planner, diagnoser, { tokenCeiling: 20_000 }))
    );
    expect(diagnoser.requests).toHaveLength(0);
    expect(outcome).toMatchObject({ partial: true, stop: 'budget' });
    expect(outcome.answer).toContain('token budget was reached');
    expect(outcome.answer).toContain('an administrator can raise the investigation limits');
  });

  it('reads the evidence pack once, and keeps it in view instead of reading it again', async () => {
    const h = harness({ delayMs: 0 });
    const planner = scriptedPort([
      { thought: 'pack', calls: [call('get_telemetry_evidence', { id: 'i1' })], done: false },
      {
        thought: 'pack again',
        calls: [call('get_telemetry_evidence', { id: 'i1', window: 60 })],
        done: false,
      },
    ]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    const { outcome } = await drain(runInvestigation(inputFor(h, planner, diagnoser)));
    expect(h.calls.filter(item => item.tool === 'get_telemetry_evidence')).toHaveLength(1);
    // The repeat leaves nothing new to read, so the run concludes.
    expect(outcome).toMatchObject({ stop: 'no_useful_reads', reads: 1 });
    const planned = JSON.stringify(planner.requests[1].messages);
    expect(planned).toContain('Never repeat an identical dispatched read');
  });

  it("counts cache reads against the ceiling at the daily budgets' weight", () => {
    expect(charged({ inputTokens: 10_000, outputTokens: 500, cacheReadTokens: 8_000 })).toBe(
      10_000 + 500 - 7_200
    );
    expect(charged({ inputTokens: 1_000, outputTokens: 100 })).toBe(1_100);
  });

  it('reserves the whole diagnosis allowance before concluding', async () => {
    const h = harness();
    // ~2,400 tokens left after planning: enough for the old 1,200 reserve, not for a full diagnosis.
    const planner = scriptedPort([{ thought: 'done', calls: [], done: true }], [5_300, 300]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    const { outcome } = await drain(
      runInvestigation(inputFor(h, planner, diagnoser, { tokenCeiling: 8_000 }))
    );
    expect(diagnoser.requests).toHaveLength(0);
    expect(outcome.stop).toBe('budget');
    expect(outcome.tokens).toBeLessThanOrEqual(8_000);
  });

  it('skips unknown tools, malformed input and repeated calls', async () => {
    const h = harness();
    const planner = scriptedPort([
      {
        thought: 'mixed',
        calls: [
          { tool: 'drop_database', input: '{}' },
          { tool: 'get_service', input: 'not json' },
          call('get_service', { id: 'a' }),
          call('get_service', { id: 'a' }),
        ],
        done: false,
      },
      { thought: 'again', calls: [call('get_service', { id: 'a' })], done: false },
    ]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    const { outcome } = await drain(runInvestigation(inputFor(h, planner, diagnoser)));
    expect(h.calls).toEqual([{ tool: 'get_service', input: { id: 'a' } }]);
    // The second plan only repeats a read: preserve the actual stopping reason.
    expect(outcome.stop).toBe('no_useful_reads');
  });

  it('records failed reads and still concludes', async () => {
    const h = harness({ fail: new Set(['get_slo_status']) });
    const planner = scriptedPort([
      { thought: 'slo', calls: [call('get_slo_status', { serviceId: 'hidden' })], done: false },
      { thought: 'done', calls: [], done: true },
    ]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    const { steps } = await drain(runInvestigation(inputFor(h, planner, diagnoser)));
    expect(steps[1]).toMatchObject({ status: 'failed', calls: [{ ok: false }] });
  });

  it('throws when planning fails before anything is read, so the caller can fall back', async () => {
    const h = harness();
    const planner = scriptedPort([new Error('provider down')]);
    await expect(drain(runInvestigation(inputFor(h, planner, scriptedPort([]))))).rejects.toThrow(
      'provider down'
    );
  });

  it('returns a partial answer when planning or diagnosis fails after reads', async () => {
    const h = harness();
    const plannerFails = scriptedPort([
      { thought: 'read', calls: [call('get_service')], done: false },
      new Error('Daily AI budget reached'),
    ]);
    const first = await drain(runInvestigation(inputFor(h, plannerFails, scriptedPort([]))));
    expect(first.outcome).toMatchObject({ partial: true, stop: 'budget' });

    const diagnosisFails = scriptedPort([
      { thought: 'read', calls: [call('get_service', { id: 'z' })], done: false },
      { thought: 'done', calls: [], done: true },
    ]);
    const second = await drain(
      runInvestigation(inputFor(h, diagnosisFails, scriptedPort([new Error('bad output')])))
    );
    expect(second.outcome).toMatchObject({ partial: true, stop: 'diagnosis_failed' });
    expect(second.steps.at(-1)).toMatchObject({ title: 'Weighing the evidence', status: 'failed' });
    expect(second.outcome.answer).toContain('### Evidence read');
  });

  it('classifies gateway refusals by code, not by message', async () => {
    const h = harness();
    const planner = scriptedPort([
      { thought: 'read', calls: [call('get_service')], done: false },
      new AiGatewayError('RATE_LIMITED', 'Slow down'),
    ]);
    const first = await drain(runInvestigation(inputFor(h, planner, scriptedPort([]))));
    expect(first.outcome).toMatchObject({ partial: true, stop: 'rate_limited' });

    const diagnosisRefused = scriptedPort([
      { thought: 'read', calls: [call('get_service', { id: 'y' })], done: false },
      { thought: 'done', calls: [], done: true },
    ]);
    const refusal = new AiGatewayError('BUDGET_EXHAUSTED', 'No more today');
    const second = await drain(
      runInvestigation(inputFor(h, diagnosisRefused, scriptedPort([refusal])))
    );
    expect(second.outcome).toMatchObject({ partial: true, stop: 'budget' });
  });

  it('reports a diagnosis cut off by the deadline as diagnosis_failed, not aborted', async () => {
    const h = harness();
    const planner = scriptedPort([{ thought: 'read', calls: [call('get_service')], done: false }]);
    // Waits for the call's own signal: only the engine's AbortSignal.timeout can end it.
    const diagnoser = {
      generate: vi.fn(),
      stream: vi.fn(),
      generateStructured: (request: AiStructuredRequest<unknown>) =>
        new Promise((_, reject) =>
          request.context.signal?.addEventListener('abort', () =>
            reject(request.context.signal?.reason)
          )
        ),
    } as unknown as LanguageModelPort;
    const user = new AbortController();
    const { outcome } = await drain(
      runInvestigation(
        inputFor(h, planner, diagnoser, {
          deadlineMs: 0,
          context: {
            actorId: 'u',
            callSite: 'interactive',
            dataClass: 'PERSONAL',
            signal: user.signal,
          },
        })
      )
    );
    expect(user.signal.aborted).toBe(false);
    expect(outcome).toMatchObject({ partial: true, stop: 'diagnosis_failed' });
  });

  it('concludes from what was read when a later planning step comes back unusable', async () => {
    const h = harness();
    const planner = scriptedPort([
      { thought: 'read', calls: [call('get_service')], done: false },
      new Error('No object generated: could not parse the response'),
    ]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    const { outcome } = await drain(runInvestigation(inputFor(h, planner, diagnoser)));
    expect(outcome).toMatchObject({ partial: false, stop: 'planner_unusable' });
    expect(diagnoser.requests).toHaveLength(1);

    // A provider that is down is not an unusable answer: partial, no extra diagnosis call.
    const down = scriptedPort([
      { thought: 'read', calls: [call('get_service', { id: 'b' })], done: false },
      new Error('provider down'),
    ]);
    const idle = scriptedPort([]);
    const second = await drain(runInvestigation(inputFor(h, down, idle)));
    expect(second.outcome).toMatchObject({ partial: true, stop: 'planner_failed' });
    expect(idle.requests).toHaveLength(0);
  });

  it('stops when the request is cancelled', async () => {
    const h = harness();
    const controller = new AbortController();
    controller.abort();
    const { outcome } = await drain(
      runInvestigation(
        inputFor(h, scriptedPort([]), scriptedPort([]), {
          context: {
            actorId: 'u',
            callSite: 'interactive',
            dataClass: 'PERSONAL',
            signal: controller.signal,
          },
        })
      )
    );
    expect(outcome).toMatchObject({ partial: true, stop: 'aborted', reads: 0 });
  });
});

describe('lean planner', () => {
  it('sends only a fixed system prompt and the question with observations, identical across steps', async () => {
    const h = harness({ delayMs: 0 });
    const planner = scriptedPort([
      { thought: 'a', calls: [call('get_service', { id: 's1' })], done: false },
      { thought: 'b', calls: [call('get_service', { id: 's2' })], done: false },
      { thought: 'c', calls: [], done: true },
    ]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    await drain(
      runInvestigation(
        inputFor(h, planner, diagnoser, {
          context: {
            actorId: 'u1',
            callSite: 'interactive',
            dataClass: 'PERSONAL',
            incidentId: 'inc-1',
          },
          preamble: [
            { role: 'system', content: 'CHAT RULES', dataClass: 'PERSONAL' },
            { role: 'user', content: 'EARLIER TURN', dataClass: 'PERSONAL' },
          ],
        })
      )
    );
    expect(planner.requests).toHaveLength(3);
    const systems = planner.requests.map(request => request.messages[0]);
    for (const request of planner.requests) {
      expect(request.context.capability).toBe('CLASSIFY');
      expect(request.messages.map(message => message.role)).toEqual(['system', 'user']);
      const all = request.messages.map(message => message.content).join('\n');
      expect(all).not.toContain('CHAT RULES');
      expect(all).not.toContain('EARLIER TURN');
      expect(request.messages[1].content).toContain('Why is checkout failing?');
      expect(request.messages[1].content).toContain('inc-1');
    }
    expect(new Set(systems.map(system => system.content)).size).toBe(1);
    expect(systems[0].content).toContain('get_service');
    // The diagnosis still sees the chat preamble (pinned briefing).
    expect(diagnoser.requests[0].messages[0].content).toBe('CHAT RULES');
  });

  it('runs a fixed first round of reads without a planner call', async () => {
    const h = harness({ delayMs: 0 });
    const planner = scriptedPort([{ thought: 'done', calls: [], done: true }]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    const firstReads = standardFirstReads(
      h.tools.map(tool => tool.name),
      'inc-1'
    );
    const { steps } = await drain(
      runInvestigation(inputFor(h, planner, diagnoser, { firstReads }))
    );
    expect(h.calls.map(c => c.tool).sort()).toEqual(['get_recent_changes', 'list_alerts']);
    expect(h.calls.find(c => c.tool === 'list_alerts')!.input).toEqual({ id: 'inc-1' });
    expect(steps[0]).toMatchObject({ index: 1, status: 'running' });
    expect(planner.requests).toHaveLength(1);
    expect(planner.requests[0].messages[1].content).toContain('[step 1] list_alerts');
  });

  it('shows the whole evidence pack read, while other reads stay at 2,500 characters', async () => {
    const h = harness({ delayMs: 0 });
    const long = (name: string): AiToolDefinition => ({
      name,
      description: `Read ${name}`,
      kind: 'READ',
      inputSchema: { type: 'object' },
      // Staging: the Kubernetes section sat past 2,500 characters of the pack and the diagnosis never saw it.
      execute: async () => ({ data: `${'x'.repeat(3_500)} TAIL-${name}` }),
    });
    const planner = scriptedPort([{ thought: 'done', calls: [], done: true }]);
    const diagnoser = scriptedPort([{ summary: 's', hypotheses: [], nextChecks: [] }]);
    await drain(
      runInvestigation(
        inputFor(h, planner, diagnoser, {
          tools: [long('get_telemetry_evidence'), long('get_alert_payload')],
          firstReads: [
            { tool: 'get_telemetry_evidence', input: { id: 'x' } },
            { tool: 'get_alert_payload', input: { id: 'x' } },
          ],
        })
      )
    );
    const seen = String(planner.requests[0].messages[1].content);
    expect(seen).toContain('TAIL-get_telemetry_evidence');
    expect(seen).not.toContain('TAIL-get_alert_payload');
  });

  it('gives the diagnosis room for the longest answer its schema accepts', () => {
    const longest = {
      summary: 's'.repeat(1_200),
      hypotheses: Array.from({ length: 6 }, () => ({
        title: 't'.repeat(200),
        explanation: 'e'.repeat(1_000),
        confidence: 0.55,
        support: 'alternatives_ruled_out',
        evidence: Array.from({ length: 8 }, () => 'h'.repeat(64)),
      })),
      nextChecks: Array.from({ length: 6 }, () => 'c'.repeat(240)),
    };
    expect(estimateTokens(JSON.stringify(longest))).toBeLessThanOrEqual(
      outputTokensFor('squire.diagnose')
    );
  });

  it('picks the standard first reads from the tools on offer', () => {
    expect(standardFirstReads(['get_recent_changes'], undefined)).toEqual([
      { tool: 'get_recent_changes', input: { hours: 6 } },
    ]);
    expect(
      standardFirstReads(
        ['get_incident', 'list_alerts', 'get_recent_changes', 'get_error_events', 'query_metrics'],
        'i'
      ).map(read => read.tool)
    ).toEqual(['get_incident', 'list_alerts', 'get_recent_changes', 'get_error_events']);
  });
});

describe('rendering', () => {
  it('renders evidence without a page as plain text and strips link syntax from labels', () => {
    const { text, shown } = renderDiagnosis(
      {
        summary: 'x',
        hypotheses: [{ title: 'T', explanation: 'E', confidence: 0.2, evidence: ['h1', 'h1'] }],
        nextChecks: [],
      },
      [{ handle: 'h1', kind: 'person', id: 'u1', label: 'A [b](c)', href: null }],
      { steps: 1, reads: 1 }
    );
    expect(shown).toBe(1);
    expect(text).toContain('Evidence: A b(c) (person)');
    expect(text).toContain('confidence 20% (low, speculation)');
  });

  it('keeps ruled-out hypotheses apart, labels evidence strength and says when nothing is established', () => {
    const ledger: EvidenceEntry[] = [
      { handle: 'h1', kind: 'change', id: 'c1', label: 'Deploy 42', href: '/changes/c1' },
      { handle: 'h2', kind: 'alert', id: 'a1', label: 'DB CPU', href: '/alerts/a1' },
      { handle: 'h3', kind: 'observability', id: 'o1', label: 'Prometheus', href: null },
    ];
    const { text } = renderDiagnosis(
      {
        summary: 'Deploy 42 is the likely trigger.',
        hypotheses: [
          {
            title: 'Bad deploy',
            explanation: 'Errors began two minutes after Deploy 42.',
            confidence: 0.8,
            support: 'validated',
            evidence: ['h1', 'h3'],
          },
          {
            title: 'Database saturation',
            explanation: 'CPU stayed under 40% throughout.',
            confidence: 0.1,
            support: 'contradicted',
            evidence: ['h2'],
          },
        ],
        nextChecks: [],
      },
      ledger,
      { steps: 2, reads: 2 }
    );
    expect(text).toContain('confidence 39% (low, speculation)');
    expect(text).toContain('### Weaker alternatives (not independently excluded)');
    expect(text).toContain('- **Database saturation**');
    expect(text).toContain('inconclusive');
    const weak = renderDiagnosis(
      {
        summary: 'Unclear.',
        hypotheses: [
          {
            title: 'Maybe DNS',
            explanation: 'x',
            confidence: 0.3,
            support: 'speculation',
            evidence: ['h2'],
          },
        ],
        nextChecks: [],
      },
      ledger,
      { steps: 1, reads: 1 }
    );
    expect(weak.text).toContain('**Result: inconclusive.**');
  });
});

describe('investigation trigger', () => {
  it('decides clear cases without a model', () => {
    expect(diagnosticCue('Why is checkout returning 500s?')).toBe('maybe');
    expect(diagnosticCue('investigate this incident')).toBe('yes');
    expect(diagnosticCue('What is the root cause?')).toBe('yes');
    expect(diagnosticCue('is the latency spike related to the deploy?')).toBe('maybe');
    expect(diagnosticCue('who is on call?')).toBe('no');
    expect(diagnosticCue('acknowledge this incident')).toBe('no');
    expect(diagnosticCue('/resolve fixed')).toBe('no');
    expect(diagnosticCue('list open incidents')).toBe('no');
  });

  it('sends a bare "why <aux>" question to the classifier instead of investigating outright', () => {
    expect(diagnosticCue('why did this happen?')).toBe('maybe');
    expect(diagnosticCue('Why are users seeing errors?')).toBe('maybe');
    expect(diagnosticCue('figure out why checkout broke')).toBe('yes');
  });

  it('answers questions about the past from history instead of investigating', () => {
    expect(
      diagnosticCue('Have we seen errors on FIX Taker Quote before, and how were they fixed?')
    ).toBe('no');
    expect(diagnosticCue('Have we seen this before?')).toBe('no');
    expect(diagnosticCue('how was it fixed last time?')).toBe('no');
    expect(diagnosticCue('any similar incidents with 5xx errors?')).toBe('no');
    // Explicit wording still investigates.
    expect(diagnosticCue('investigate why this happened before')).toBe('yes');
  });

  it('never investigates "why" questions about ownership or routing', () => {
    expect(diagnosticCue('why was I paged?')).toBe('no');
    expect(diagnosticCue('Why is this assigned to me?')).toBe('no');
    expect(diagnosticCue('why did Alice get notified about the outage?')).toBe('no');
    expect(diagnosticCue('why is Bob on-call for checkout?')).toBe('no');
    expect(diagnosticCue('why is it escalated to the platform team')).toBe('no');
  });

  it('asks the classifier only for ambiguous questions on an incident, and treats failure as no', async () => {
    const context = {
      actorId: 'u',
      callSite: 'interactive' as const,
      dataClass: 'PERSONAL' as const,
    };
    const classifier = vi.fn(
      async () =>
        ({
          generateStructured: async () => ({
            object: { investigate: true },
            usage: { inputTokens: 1, outputTokens: 1 },
            served: { providerId: 'p', model: 'm', fallbackDepth: 0 },
          }),
        }) as unknown as LanguageModelPort
    );
    const base = { classifier, context, dataClass: 'PERSONAL' as const };
    expect(
      await wantsInvestigation('investigate why it is down', { ...base, onIncident: false })
    ).toBe(true);
    expect(await wantsInvestigation('why is it down?', { ...base, onIncident: false })).toBe(false);
    expect(classifier).not.toHaveBeenCalled();
    expect(await wantsInvestigation('is the spike related?', { ...base, onIncident: false })).toBe(
      false
    );
    expect(await wantsInvestigation('is the spike related?', { ...base, onIncident: true })).toBe(
      true
    );
    expect(classifier).toHaveBeenCalledTimes(1);
    expect(
      await wantsInvestigation('is the spike related?', {
        ...base,
        onIncident: true,
        classifier: async () =>
          ({
            generateStructured: async () => {
              throw new Error('down');
            },
          }) as unknown as LanguageModelPort,
      })
    ).toBe(false);
  });
});

describe('review fixes', () => {
  const ledger: EvidenceEntry[] = [
    { handle: 'h1', kind: 'change', id: 'c1', label: 'Deploy 42', href: '/changes/c1' },
    { handle: 'h2', kind: 'service', id: 's1', label: 'Checkout', href: '/services/s1' },
    {
      handle: 'h3',
      kind: 'service',
      id: 's2',
      label: 'Payments',
      href: '/services/s2',
      tools: ['get_service'],
    },
  ];
  const hypothesis = (
    title: string,
    evidence: string[],
    support?: Diagnosis['hypotheses'][0]['support'],
    confidence = 0.6
  ) => ({
    title,
    explanation: 'x',
    confidence,
    ...(support ? { support } : {}),
    evidence,
  });

  it('does not grant validation from a change, catalog or live-source handle alone', () => {
    const { text, diagnosis } = renderDiagnosis(
      {
        summary: 's',
        hypotheses: [
          hypothesis('Only a change', ['h1', 'nope'], 'alternatives_ruled_out', 0.9),
          hypothesis('Service record without a live read', ['h2'], 'validated', 0.8),
          hypothesis('Live service state', ['h3'], 'validated', 0.7),
        ],
        nextChecks: ['check'],
      },
      ledger,
      { steps: 1, reads: 3 }
    );
    expect(diagnosis.hypotheses.map(h => h.support)).toEqual([
      'speculation',
      'speculation',
      'speculation',
    ]);
    // Only handles that were read survive in the structured result.
    expect(diagnosis.hypotheses[0].evidence).toEqual(['h1']);
    expect(text).toContain('confidence 39% (low, speculation)');
    expect(text).not.toContain('alternatives ruled out');
  });

  it('bounds standing and ruled-out hypotheses separately', () => {
    const { diagnosis } = renderDiagnosis(
      {
        summary: 's',
        hypotheses: [
          ...[1, 2, 3].map(i => hypothesis(`Ruled out ${i}`, ['h1'], 'contradicted', 0.9)),
          ...[1, 2, 3].map(i => hypothesis(`Standing ${i}`, ['h1'], 'supported', 0.5)),
        ],
        nextChecks: [],
      },
      ledger,
      { steps: 1, reads: 1 }
    );
    expect(diagnosis.hypotheses.filter(h => h.support !== 'contradicted')).toHaveLength(3);
    expect(diagnosis.hypotheses.filter(h => h.support === 'contradicted')).toHaveLength(3);
  });

  it('reports rate limiting as its own stop, not as the token budget', async () => {
    const h = harness();
    const planner = scriptedPort([
      { thought: 'read', calls: [call('get_service')], done: false },
      new Error('Too many requests'),
    ]);
    const { outcome } = await drain(runInvestigation(inputFor(h, planner, scriptedPort([]))));
    expect(outcome).toMatchObject({ partial: true, stop: 'rate_limited' });
    expect(outcome.answer).toContain('rate limit');
    expect(outcome.answer).not.toContain('token budget');
  });

  it('stops planning at the caller deadline and concludes from what was read', async () => {
    const h = harness();
    const planner = scriptedPort([
      { thought: 'read', calls: [call('get_service')], done: false },
      { thought: 'more', calls: [call('get_slo_status')], done: false },
    ]);
    const diagnoser = scriptedPort([
      { summary: 'Done in time.', hypotheses: [hypothesis('Bad deploy', [])], nextChecks: [] },
    ]);
    const { outcome } = await drain(
      runInvestigation(
        // Inside the conclusion reserve: only the first step runs before concluding.
        inputFor(h, planner, diagnoser, { deadlineMs: INVESTIGATION_LIMITS.conclusionMs - 1 })
      )
    );
    expect(planner.requests).toHaveLength(1);
    expect(outcome).toMatchObject({ partial: false, stop: 'deadline', reads: 1 });
    expect(outcome.diagnosis?.summary).toContain('Cause not established');
  });

  it('throws a typed start error only when nothing was read', async () => {
    const { InvestigationStartError } =
      await import('@/lib/intelligence/squire/investigation/engine');
    const h = harness();
    const run = drain(
      runInvestigation(inputFor(h, scriptedPort([new Error('provider down')]), scriptedPort([])))
    );
    await expect(run).rejects.toBeInstanceOf(InvestigationStartError);
  });
});
