import { describe, expect, it, vi } from 'vitest';
import {
  buildPresetSteps,
  draftRunbookStepsFromText,
  RUNBOOK_DRAFT_PRESETS,
} from '@/lib/runbooks/draft-nlp';

const opsHelpersOn = vi.fn<() => Promise<boolean>>(async () => true);
const phraseOnDemand = vi.fn<(actor: unknown, input: unknown) => Promise<string | null>>(
  async () => null
);

vi.mock('server-only', () => ({}));
vi.mock('@/lib/intelligence/helpers/on-demand', () => ({
  opsHelpersOn: () => opsHelpersOn(),
  phraseOnDemand: (actor: unknown, input: unknown) => phraseOnDemand(actor, input),
}));
const { draftRunbookSteps, parseAiDraftSteps } = await import(
  '@/lib/intelligence/helpers/runbook-draft'
);

describe('runbook draft-nlp', () => {
  it('creates unique valid steps for presets', () => {
    const preset = RUNBOOK_DRAFT_PRESETS.find(item => item.id === 'service-restart');
    expect(preset).toBeDefined();
    const steps = buildPresetSteps(preset!, ['step_1', 'step_2']);
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(steps.every(step => !['step_1', 'step_2'].includes(step.key))).toBe(true);
    expect(steps.some(step => step.type === 'WAIT' && step.config.durationSeconds === 15)).toBe(
      true
    );
    const restartStep = steps.find(step => step.type === 'SYSTEMD');
    expect(restartStep).toMatchObject({
      type: 'SYSTEMD',
      riskClass: 'NON_IDEMPOTENT',
      requiresApproval: true,
      config: { action: 'restart', unit: 'api.service' },
    });
  });

  it('parses comma/arrow clauses into typed runbook steps at 0 tokens', () => {
    const steps = draftRunbookStepsFromText(
      'Capture linux diagnostics, approve action, wait 30s -> check http health endpoint',
      ['existing']
    );
    expect(steps.map(step => step.type)).toEqual([
      'LINUX_DIAGNOSTICS',
      'APPROVAL',
      'WAIT',
      'HTTP',
    ]);
    expect(steps[2].config.durationSeconds).toBe(30);
    expect(steps[0].key).not.toBe('existing');
  });

  it('preserves restart action and approval requirements in AI-drafted SYSTEMD steps', () => {
    const parsed = parseAiDraftSteps(
      JSON.stringify([
        { type: 'SYSTEMD', name: 'Restart nginx service' },
        { type: 'WAIT', name: 'Warm up', waitSeconds: 20 },
      ]),
      []
    );
    expect(parsed?.[0]).toMatchObject({
      type: 'SYSTEMD',
      riskClass: 'NON_IDEMPOTENT',
      requiresApproval: true,
      config: { action: 'restart', unit: 'api.service' },
    });
    expect(parsed?.[1]).toMatchObject({
      type: 'WAIT',
      config: { durationSeconds: 20 },
    });
  });

  it('returns empty array for blank input', () => {
    expect(draftRunbookStepsFromText('   ', [])).toEqual([]);
  });

  it('requests PERSONAL data clearance for free-text runbook drafts and falls back to rules', async () => {
    opsHelpersOn.mockResolvedValueOnce(true);
    phraseOnDemand.mockResolvedValueOnce(null);

    const result = await draftRunbookSteps(
      { id: 'u1', status: 'ACTIVE', role: 'ADMIN', teamIds: [] } as never,
      {
        runbookName: 'API Recovery',
        description: 'Ask Jane Doe to approve, then restart service',
        existingKeys: [],
      }
    );

    expect(phraseOnDemand).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        feature: 'runbooks.draft-steps',
        dataClass: 'PERSONAL',
      })
    );
    expect(result.source).toBe('rules');
    expect(result.steps.map(step => step.type)).toEqual(['APPROVAL', 'SYSTEMD']);
  });
});
