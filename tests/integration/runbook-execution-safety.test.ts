// @vitest-environment node
/* eslint-disable security/detect-object-injection -- lookup key is a fixed literal, a typed enum value or a gated internal name, never a raw request-controlled name */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma, RunbookInputType } from '@prisma/client';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  computeDefinitionChecksum,
  computePlanDigest,
  computeTriggerFingerprint,
  parseRunbookDefinition,
} from '@/lib/runbooks/definition';
import * as ruleLocks from '@/lib/runbooks/locking';
import {
  pauseServiceRule,
  createServiceBinding,
  computeRuleUnattendedScope,
  updateServiceBinding,
} from '@/lib/runbooks/bindings';
import {
  advanceExecution,
  startRunbookExecution as startAuthorizedExecution,
  startTriggeredRunbookExecution,
  type RunbookExecutionRequest,
  previewRunbookExecution,
  cancelExecution,
  completeStep,
  approveExecutionStep,
} from '@/lib/runbooks/orchestrator';
import {
  claimAgentAttempt,
  fenceAgentAttempt,
  renewAgentAttemptLease,
  submitAgentResult,
  recordAgentHeartbeat,
} from '@/lib/runbooks/agent-claims';
import { consumeEnrollmentToken } from '@/lib/runbooks/agent-auth';
import { reconcileRunbooks } from '@/lib/runbooks/reconciler';
import { evaluateIncidentTriggers } from '@/lib/runbooks/triggers';
import { encrypt } from '@/lib/encryption';
import {
  getExecutionSigningKey,
  stageExecutionSigningKey,
  activateExecutionSigningKey,
  retireExecutionSigningKey,
  signExecutionEnvelope,
} from '@/lib/runbooks/execution-signing';
import { synchronizeLabelMemberships } from '@/lib/runbooks/pool-labels';
import { finalizeVerificationEvidence } from '@/lib/runbooks/verification-evidence';
import { verifyExecutionEnvelope } from '../../agent/src/envelope';
import type { RunbookDefinition } from '@/lib/runbooks/types';
import {
  createTestIncident,
  createTestService,
  createTestUser,
  resetDatabase,
  testPrisma,
} from '../helpers/test-db';
import { NextRequest } from 'next/server';
import { POST as executeRunbookV2Route } from '@/app/api/v2/runbooks/[id]/execute/route';
import { hashTokenV2 } from '@/lib/api-keys';

/** Explicitly provision legitimate automatic fixtures; actor-less production calls stay rejected. */
async function startRunbookExecution(input: RunbookExecutionRequest) {
  const binding =
    !input.triggeredByUserId && input.bindingId
      ? await testPrisma.serviceAutomationRule.findUnique({ where: { id: input.bindingId } })
      : null;
  if (binding) {
    if (!input.triggerId) {
      await testPrisma.runbookTrigger.createMany({
        data: [{ id: binding.id, bindingId: binding.id, event: 'INCIDENT_CREATED' }],
        skipDuplicates: true,
      });
    }
    const trigger = { id: input.triggerId ?? binding.id };
    // This helper provisions legitimate active Automatic fixtures before exercising runtime safety.
    // Trigger/configuration writes now pause rules and advance their database-owned revisions.
    const currentBinding = await testPrisma.serviceAutomationRule.findUniqueOrThrow({
      where: { id: binding.id },
    });
    if (!currentBinding.enabled) {
      await testPrisma.serviceAutomationRule.updateMany({
        where: { id: binding.id, enabled: false },
        data: { enabled: true },
      });
    }
    // The fixture's approval covers the rule as it stands once its trigger exists.
    if (binding.unattendedWritesAuthorizedAt) {
      const scopeHash = await computeRuleUnattendedScope(testPrisma, binding);
      await testPrisma.serviceAutomationRule.updateMany({
        where: {
          id: binding.id,
          OR: [
            { unattendedWritesScopeHash: null },
            { unattendedWritesScopeHash: { not: scopeHash } },
          ],
        },
        data: { unattendedWritesScopeHash: scopeHash },
      });
    }
    const currentRevision = (
      await testPrisma.serviceAutomationRule.findUniqueOrThrow({
        where: { id: binding.id },
      })
    ).configurationRevision;
    const incidentId =
      input.incidentId ??
      (await createTestIncident('Automatic safety fixture', binding.serviceId)).id;
    const runbookVersionId = input.runbookVersionId ?? binding.runbookVersionId!;
    const sourceEventId = input.sourceEventId ?? input.triggerFingerprint ?? crypto.randomUUID();
    return startTriggeredRunbookExecution({
      runbookId: input.runbookId,
      bindingId: binding.id,
      serviceId: input.serviceId ?? binding.serviceId,
      incidentId,
      runbookVersionId,
      sourceEventId,
      triggerId: trigger.id,
      expectedRuleRevision: currentRevision,
      triggerFingerprint: computeTriggerFingerprint({
        sourceEventId,
        bindingId: binding.id,
        runbookVersionId,
      }),
      inputValues: input.inputValues,
    });
  }
  const request = {
    ...input,
    triggeredByUserId: input.triggeredByUserId ?? (await createTestUser()).id,
  };
  if (request.expectedPlanDigest) return startAuthorizedExecution(request);
  const preview = await previewRunbookExecution(request);
  return startAuthorizedExecution({
    ...request,
    expectedPlanDigest: preview.digest,
    previewAuthorizationToken: preview.authorizationToken,
  });
}

const describeIfRealDB =
  process.env.VITEST_USE_REAL_DB === '1' || process.env.CI ? describe : describe.skip;

async function createPublishedRunbook(
  definition: RunbookDefinition,
  inputs?: Array<{
    key: string;
    label: string;
    type?: RunbookInputType;
    defaultValue?: string;
    required?: boolean;
    sequence?: number;
  }>
) {
  const parsed = parseRunbookDefinition(
    definition as unknown as Prisma.InputJsonValue,
    inputs ?? []
  );
  const runbook = await testPrisma.runbook.create({
    data: { name: `Safety ${crypto.randomUUID()}`, slug: `safety-${crypto.randomUUID()}` },
  });
  const version = await testPrisma.runbookVersion.create({
    data: {
      runbookId: runbook.id,
      version: 1,
      state: 'DRAFT',
      definition: parsed as unknown as Prisma.InputJsonValue,
      checksum: computeDefinitionChecksum(parsed),
      inputs: inputs
        ? {
            create: inputs.map(inp => ({
              key: inp.key,
              label: inp.label,
              type: inp.type ?? 'STRING',
              defaultValue: inp.defaultValue,
              required: inp.required ?? false,
              sequence: inp.sequence ?? 0,
            })),
          }
        : undefined,
    },
  });
  await testPrisma.runbookVersion.update({
    where: { id: version.id },
    data: { state: 'PUBLISHED', publishedAt: new Date() },
  });
  await testPrisma.runbook.update({
    where: { id: runbook.id },
    data: { publishedVersionId: version.id },
  });
  return { runbook, version };
}

async function createAgentTarget(
  definition: RunbookDefinition,
  inputs?: Array<{
    key: string;
    label: string;
    type?: RunbookInputType;
    defaultValue?: string;
    required?: boolean;
    sequence?: number;
  }>
) {
  const [{ runbook, version }, service, agent, actor] = await Promise.all([
    createPublishedRunbook(definition, inputs),
    createTestService('Runbook safety'),
    testPrisma.runbookAgent.create({
      data: {
        name: `agent-${crypto.randomUUID()}`,
        status: 'ONLINE',
        capabilities: ['RUNBOOK_SYSTEMD'],
        lastHeartbeatAt: new Date(),
      },
    }),
    createTestUser(),
  ]);
  const pool = await testPrisma.runbookAgentPool.create({
    data: {
      name: `pool-${crypto.randomUUID()}`,
      members: { create: { agentId: agent.id } },
    },
  });
  const binding = await testPrisma.serviceAutomationRule.create({
    data: {
      serviceId: service.id,
      runbookId: runbook.id,
      runbookVersionId: version.id,
      versionStrategy: 'PINNED',
      mode: 'AUTOMATIC',
      defaultAgentPoolId: pool.id,
      // These fixtures exercise unattended execution; unauthorized automatic writes wait for approval.
      unattendedWritesVersionId: version.id,
      unattendedWritesAuthorizedAt: new Date(),
    },
  });
  return { runbook, version, service, agent, actor, pool, binding };
}

describeIfRealDB('runbook execution safety (real PostgreSQL)', () => {
  beforeEach(async () => resetDatabase(), 30000);

  it.each(
    (['PENDING', 'CLAIMED', 'RUNNING', 'CLAIMED_LIVE'] as const).flatMap(state =>
      (['DIRECT_POOL', 'SELECTED_AGENT'] as const).map(target => ({ state, target }))
    )
  )(
    'converges $state work from $target after pool retirement without assigning a retry',
    async ({ state, target: selection }) => {
      const target = await createAgentTarget({
        description: 'Retirement convergence',
        steps: [
          {
            key: 'status',
            name: 'Status',
            type: 'SYSTEMD',
            riskClass: selection === 'SELECTED_AGENT' ? 'IDEMPOTENT_WRITE' : 'READ_ONLY',
            config: {
              action: selection === 'SELECTED_AGENT' ? 'start' : 'status',
              unit: 'api.service',
            },
          },
        ],
      });
      if (selection === 'SELECTED_AGENT')
        await testPrisma.runbookAgentPool.update({
          where: { id: target.pool.id },
          data: { mode: 'LOCAL_HOSTS' },
        });
      const execution = await startRunbookExecution({
        runbookId: target.runbook.id,
        serviceId: target.service.id,
        bindingId: target.binding.id,
      });
      await advanceExecution(execution.id);
      const attempt = await testPrisma.runbookStepAttempt.findFirstOrThrow({
        where: { executionStep: { executionId: execution.id } },
      });
      if (selection === 'SELECTED_AGENT') {
        expect(attempt.targetAgentId).toBe(target.agent.id);
        expect(attempt.targetAgentPoolId).toBeNull();
        const pinned = await testPrisma.runbookExecution.findUniqueOrThrow({
          where: { id: execution.id },
        });
        expect(pinned.targetSelection).toMatchObject({ sourcePoolId: target.pool.id });
      }
      await testPrisma.runbookExecutionStep.update({
        where: { id: attempt.executionStepId },
        data: { maxRetries: 3 },
      });
      if (state !== 'PENDING') {
        const claim = await claimAgentAttempt(target.agent.id);
        expect(claim?.attemptId).toBe(attempt.id);
        if (state === 'RUNNING')
          await fenceAgentAttempt({
            attemptId: attempt.id,
            agentId: target.agent.id,
            leaseToken: claim!.leaseToken,
          });
        if (state !== 'CLAIMED_LIVE')
          await testPrisma.runbookStepAttempt.update({
            where: { id: attempt.id },
            data: { leaseExpiresAt: new Date(Date.now() - 1000) },
          });
      }
      const { retireRunbookAgentPool } = await import('@/lib/runbooks/pool-commands');
      await retireRunbookAgentPool(target.pool.id, target.actor.id);
      await reconcileRunbooks();
      if (state === 'CLAIMED_LIVE') {
        expect(
          await testPrisma.runbookStepAttempt.findUniqueOrThrow({ where: { id: attempt.id } })
        ).toMatchObject({ status: 'CLAIMED', completedAt: null });
        await testPrisma.runbookStepAttempt.update({
          where: { id: attempt.id },
          data: { leaseExpiresAt: new Date(Date.now() - 1000) },
        });
        await reconcileRunbooks();
      }
      const result = await testPrisma.runbookStepAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
      });
      expect(result.status).toBe(state === 'RUNNING' ? 'UNKNOWN' : 'FAILED');
      expect(result.errorCode).toBe(
        state === 'RUNNING' ? 'AGENT_LEASE_EXPIRED' : 'TARGET_POOL_RETIRED'
      );
      expect(
        await testPrisma.runbookStepAttempt.count({
          where: { executionStepId: attempt.executionStepId },
        })
      ).toBe(1);
      const jobs = await testPrisma.backgroundJob.count({
        where: { type: 'RUNBOOK', payload: { path: ['executionId'], equals: execution.id } },
      });
      await reconcileRunbooks();
      expect(
        await testPrisma.backgroundJob.count({
          where: { type: 'RUNBOOK', payload: { path: ['executionId'], equals: execution.id } },
        })
      ).toBe(jobs);
    }
  );
  afterAll(async () => testPrisma.$disconnect());

  it.each(['pause', 'start'] as const)(
    'serializes pause against Automatic start when %s locks first',
    async winner => {
      const target = await createAgentTarget({
        steps: [
          {
            key: 'wait',
            name: 'Wait',
            type: 'WAIT',
            riskClass: 'READ_ONLY',
            config: { durationSeconds: 0 },
          },
        ],
      });
      const incident = await createTestIncident('Pause race', target.service.id);
      const trigger = await testPrisma.runbookTrigger.create({
        data: { bindingId: target.binding.id, event: 'INCIDENT_CREATED' },
      });
      const activeRule = await testPrisma.serviceAutomationRule.update({
        where: { id: target.binding.id },
        data: { enabled: true },
      });
      const sourceEventId = crypto.randomUUID();
      const request = {
        runbookId: target.runbook.id,
        runbookVersionId: target.version.id,
        serviceId: target.service.id,
        bindingId: target.binding.id,
        incidentId: incident.id,
        triggerId: trigger.id,
        expectedRuleRevision: activeRule.configurationRevision,
        sourceEventId,
        triggerFingerprint: computeTriggerFingerprint({
          sourceEventId,
          bindingId: target.binding.id,
          runbookVersionId: target.version.id,
        }),
      };
      let release!: () => void;
      let acquired!: () => void;
      const gate = new Promise<void>(resolve => {
        release = resolve;
      });
      const locked = new Promise<void>(resolve => {
        acquired = resolve;
      });
      const originalShare = ruleLocks.lockRunbookForShare;
      const originalUpdate = ruleLocks.lockServiceRuleForUpdate;
      const spy =
        winner === 'pause'
          ? vi
              .spyOn(ruleLocks, 'lockServiceRuleForUpdate')
              .mockImplementationOnce(async (...args) => {
                await originalUpdate(...args);
                acquired();
                await gate;
              })
          : vi.spyOn(ruleLocks, 'lockRunbookForShare').mockImplementationOnce(async (...args) => {
              const result = await originalShare(...args);
              acquired();
              await gate;
              return result;
            });
      const start = () => startTriggeredRunbookExecution(request);
      const pause = () => pauseServiceRule(target.service.id, target.binding.id, target.actor.id);
      try {
        const first = winner === 'pause' ? pause() : start();
        await locked;
        const second = winner === 'pause' ? start() : pause();
        // Attach rejection handling before releasing the deliberately held lock.
        const settled = Promise.allSettled([first, second]);
        let blocked = false;
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
          const [row] = await testPrisma.$queryRaw<
            { count: bigint }[]
          >`SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%Runbook%'`;
          if (Number(row.count) > 0) {
            blocked = true;
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        release();
        const results = await settled;
        expect(blocked).toBe(true);
        expect(results[0].status).toBe('fulfilled');
        expect(results[1].status).toBe(winner === 'pause' ? 'rejected' : 'fulfilled');
        expect(await testPrisma.runbookExecution.count()).toBe(winner === 'pause' ? 0 : 1);
        expect(
          (
            await testPrisma.serviceAutomationRule.findUniqueOrThrow({
              where: { id: target.binding.id },
            })
          ).enabled
        ).toBe(false);
        await expect(start()).rejects.toThrow(/boundary|AUTOMATION_NOT_AUTHORIZED/);
      } finally {
        release();
        spy.mockRestore();
      }
    }
  );

  it('previews without creating work and executes only an unchanged plan', async () => {
    const { runbook, version } = await createPublishedRunbook({
      steps: [
        {
          key: 'wait',
          name: 'Wait',
          type: 'WAIT',
          riskClass: 'READ_ONLY',
          config: { durationSeconds: 0 },
        },
      ],
    });
    const actor = await createTestUser({ role: 'ADMIN' });
    const request = {
      runbookId: runbook.id,
      runbookVersionId: version.id,
      triggeredByUserId: actor.id,
    };
    const jobs = await testPrisma.backgroundJob.count();
    const preview = await previewRunbookExecution(request);
    expect(await testPrisma.runbookExecution.count()).toBe(0);
    expect(await testPrisma.backgroundJob.count()).toBe(jobs);
    await expect(
      startRunbookExecution({
        ...request,
        expectedPlanDigest: 'a'.repeat(64),
        previewAuthorizationToken: preview.authorizationToken,
      })
    ).rejects.toThrow('PREVIEW_STALE');
    expect(await testPrisma.runbookExecution.count()).toBe(0);
    const execution = await startRunbookExecution({
      ...request,
      expectedPlanDigest: preview.digest,
      previewAuthorizationToken: preview.authorizationToken,
    });
    expect(execution.definitionChecksum).toBe(preview.checksum);
    expect(execution.inputValues).toEqual(preview.inputs);
    expect(execution.resolvedTargetAgentId).toBe(preview.agentId);
  });

  it('converts budget exhaustion into one frozen suggestion rather than dropping remediation', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    const incident = await createTestIncident('Budget exhausted', target.service.id);
    await testPrisma.systemSettings.create({
      data: { id: 'default', runbookAutoExecutionsPerIncident: 0 },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: {
        mode: 'AUTOMATIC',
        agentSelector: { env: 'prod' },
        triggers: { create: { event: 'INCIDENT_CREATED' } },
      },
    });
    await testPrisma.runbookAgent.update({
      where: { id: target.agent.id },
      data: { labels: { env: 'prod' } },
    });
    await testPrisma.runbookTrigger.updateMany({
      where: { bindingId: target.binding.id },
      data: { revision: 3 },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { enabled: true },
    });
    const reviewedTrigger = await testPrisma.runbookTrigger.findFirstOrThrow({
      where: { bindingId: target.binding.id },
    });
    expect(await evaluateIncidentTriggers(incident.id, 'budget-event')).toMatchObject({
      matched: 1,
      started: 0,
      suggested: 1,
    });
    await evaluateIncidentTriggers(incident.id, 'budget-event');
    expect(await testPrisma.runbookExecution.count()).toBe(0);
    expect(await testPrisma.runbookSuggestion.count()).toBe(1);
    expect(
      await testPrisma.incidentEvent.count({
        where: { incidentId: incident.id, type: 'RUNBOOK_SUGGESTED' },
      })
    ).toBe(1);
    expect((await testPrisma.runbookSuggestion.findFirstOrThrow()).triggerRevision).toBe(
      reviewedTrigger.revision
    );
    expect((await testPrisma.runbookSuggestion.findFirstOrThrow()).planSnapshot).toMatchObject({
      agentSelector: { env: 'prod' },
      definitionChecksum: target.version.checksum,
    });
    await testPrisma.systemSettings.update({
      where: { id: 'default' },
      data: { runbookAutoExecutionsPerIncident: 1 },
    });
    expect(await evaluateIncidentTriggers(incident.id, 'already-executed-event')).toMatchObject({
      started: 1,
    });
    expect(await evaluateIncidentTriggers(incident.id, 'already-executed-event')).toMatchObject({
      started: 0,
      suggested: 0,
    });
    expect(await testPrisma.runbookSuggestion.count()).toBe(1);
    const execution = await testPrisma.runbookExecution.findFirstOrThrow();
    expect(execution.triggerRevision).toBe(reviewedTrigger.revision);
    await testPrisma.runbookTrigger.updateMany({
      where: { bindingId: target.binding.id },
      data: { revision: 4 },
    });
    expect(
      (await testPrisma.runbookExecution.findUniqueOrThrow({ where: { id: execution.id } }))
        .triggerRevision
    ).toBe(reviewedTrigger.revision);
    expect((await testPrisma.runbookSuggestion.findFirstOrThrow()).triggerRevision).toBe(
      reviewedTrigger.revision
    );
  });

  it('resolves incident label targeting and fences removal of the pinned source-pool member', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    const incident = await createTestIncident('Selector incident', target.service.id);
    await testPrisma.incidentTag.create({
      data: {
        incident: { connect: { id: incident.id } },
        tag: { create: { name: 'host=node-a' } },
      },
    });
    await testPrisma.runbookAgent.update({
      where: { id: target.agent.id },
      data: { labels: { host: 'node-a' } },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { agentSelector: { host: '${{ incident.labels.host }}' } },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { enabled: true },
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
      incidentId: incident.id,
      triggeredByUserId: target.actor.id,
    });
    expect(execution).toMatchObject({
      resolvedTargetAgentId: target.agent.id,
      resolvedTargetAgentPoolId: null,
    });
    expect(execution.targetSelection).toMatchObject({
      sourcePoolId: target.pool.id,
      selectedAgentId: target.agent.id,
    });
    await advanceExecution(execution.id);
    const claim = (await claimAgentAttempt(target.agent.id))!;
    expect(claim).not.toBeNull();
    await testPrisma.runbookAgentPoolMember.deleteMany({
      where: { agentId: target.agent.id, poolId: target.pool.id },
    });
    await expect(
      fenceAgentAttempt({
        attemptId: claim.attemptId,
        agentId: target.agent.id,
        leaseToken: claim.leaseToken,
      })
    ).rejects.toThrow('source pool');
  });

  it.each(['podman', '${{ inputs.runtime }}'])(
    'never dispatches %s Podman work to a Docker-only Agent',
    async runtime => {
      const inputs =
        runtime !== 'podman'
          ? [
              {
                key: 'runtime',
                label: 'Runtime',
                type: 'STRING' as const,
                defaultValue: 'podman',
                sequence: 0,
              },
            ]
          : undefined;
      const target = await createAgentTarget(
        {
          steps: [
            {
              key: 'inspect',
              name: 'Inspect',
              type: 'DOCKER',
              riskClass: 'READ_ONLY',
              config: { runtime, action: 'inspect', container: 'api' },
            },
          ],
        },
        inputs
      );
      await testPrisma.runbookAgent.update({
        where: { id: target.agent.id },
        data: { capabilities: ['RUNBOOK_DOCKER', 'RUNBOOK_DOCKER_RUNTIME'] },
      });
      const execution = await startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
      });
      await advanceExecution(execution.id);
      expect(await claimAgentAttempt(target.agent.id)).toBeNull();
      await testPrisma.runbookAgent.update({
        where: { id: target.agent.id },
        data: { capabilities: ['RUNBOOK_DOCKER', 'RUNBOOK_PODMAN'] },
      });
      expect(await claimAgentAttempt(target.agent.id)).toMatchObject({
        step: { config: { runtime: 'podman' } },
      });
    }
  );

  it('keeps sensitive step metadata redacted from preview through history and incident events', async () => {
    const name = 'Inspect ${{ inputs.credential }} for ${{ inputs.label }}';
    const target = await createAgentTarget(
      {
        steps: [
          {
            key: 'inspect',
            name,
            type: 'MANUAL',
            riskClass: 'READ_ONLY',
            requiresApproval: true,
            config: {},
          },
        ],
      },
      [
        { key: 'credential', label: 'Credential', type: 'SECRET_REF' },
        { key: 'label', label: 'Label', type: 'STRING' },
      ]
    );
    const incident = await createTestIncident('Confidential display metadata', target.service.id);
    const inputValues = { credential: 'secret://production-api-token', label: 'Payments' };
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { inputValues },
    });
    const request = {
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
      incidentId: incident.id,
      triggeredByUserId: target.actor.id,
      inputValues,
    };
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { enabled: true },
    });
    const preview = await previewRunbookExecution(request);
    expect(preview.steps[0]?.name).toBe('Inspect [REDACTED] for Payments');
    const execution = await startAuthorizedExecution({
      ...request,
      expectedPlanDigest: preview.digest,
      previewAuthorizationToken: preview.authorizationToken,
    });
    await advanceExecution(execution.id);
    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id },
    });
    expect(step.name).toBe(preview.steps[0]?.name);
    const approver = await createTestUser({ role: 'RESPONDER' });
    await approveExecutionStep({
      executionId: execution.id,
      stepId: step.id,
      actorId: approver.id,
      planDigest: computePlanDigest({
        stepKey: step.stepKey,
        stepType: step.type,
        riskClass: step.riskClass,
        config: {},
        agentPoolId: target.pool.id,
        agentId: undefined,
        inputValues,
        versionChecksum: target.version.checksum,
      }),
    });
    const events = await testPrisma.incidentEvent.findMany({ where: { incidentId: incident.id } });
    expect(
      events.filter(event =>
        ['RUNBOOK_APPROVAL_REQUIRED', 'RUNBOOK_APPROVED'].includes(event.type ?? '')
      )
    ).toHaveLength(2);
    expect(JSON.stringify(events)).toContain('Inspect [REDACTED] for Payments');
    expect(JSON.stringify(events)).not.toContain('production-api-token');
    const version = await testPrisma.runbookVersion.findUniqueOrThrow({
      where: { id: target.version.id },
    });
    expect(JSON.stringify(version.definition)).toContain(name);
  });

  it('atomically reserves the per-incident budget under concurrent starts', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    await testPrisma.runbookTrigger.create({
      data: { id: target.binding.id, bindingId: target.binding.id, event: 'INCIDENT_CREATED' },
    });
    const incident = await createTestIncident('Budget concurrency', target.service.id);
    await testPrisma.systemSettings.create({
      data: { id: 'default', runbookAutoExecutionsPerIncident: 1 },
    });
    const input = {
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
      incidentId: incident.id,
    };
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { enabled: true },
    });
    const results = await Promise.allSettled([
      startRunbookExecution(input),
      startRunbookExecution(input),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({
      reason: expect.objectContaining({
        message: expect.stringContaining('AUTO_REMEDIATION_BUDGET_EXHAUSTED'),
      }),
    });
    expect(await testPrisma.runbookExecution.count({ where: { incidentId: incident.id } })).toBe(1);
    await expect(
      startRunbookExecution({ ...input, triggeredByUserId: target.actor.id })
    ).resolves.toBeDefined();
  });

  it('maintains explicit plus label membership without accepting Agent-authored labels', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    const dynamic = await testPrisma.runbookAgentPool.create({
      data: { name: 'Production', matchLabels: { env: 'prod' } },
    });
    await testPrisma.runbookAgent.update({
      where: { id: target.agent.id },
      data: { labels: { env: 'prod' } },
    });
    await testPrisma.$transaction(tx => synchronizeLabelMemberships(tx));
    expect(
      await testPrisma.runbookAgentPoolMember.findUnique({
        where: { poolId_agentId: { poolId: dynamic.id, agentId: target.agent.id } },
      })
    ).toMatchObject({ source: 'DYNAMIC' });
    await recordAgentHeartbeat({
      agentId: target.agent.id,
      version: 'test',
      platform: 'linux',
      labels: { env: 'attacker' },
      capabilities: ['RUNBOOK_SYSTEMD'],
    });
    expect(
      (await testPrisma.runbookAgent.findUniqueOrThrow({ where: { id: target.agent.id } })).labels
    ).toEqual({ env: 'prod' });
    await testPrisma.runbookAgent.update({
      where: { id: target.agent.id },
      data: { labels: { env: 'dev' } },
    });
    await testPrisma.$transaction(tx => synchronizeLabelMemberships(tx));
    expect(await testPrisma.runbookAgentPoolMember.count({ where: { poolId: dynamic.id } })).toBe(
      0
    );
    expect(
      await testPrisma.runbookAgentPoolMember.count({ where: { poolId: target.pool.id } })
    ).toBe(1);
  });

  it('pins exact selector matches and rejects ambiguous local write targeting', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'start',
          name: 'Start',
          type: 'SYSTEMD',
          riskClass: 'IDEMPOTENT_WRITE',
          requiresApproval: true,
          config: { action: 'start', unit: 'api.service' },
        },
      ],
    });
    await testPrisma.runbookAgentPool.update({
      where: { id: target.pool.id },
      data: { mode: 'LOCAL_HOSTS' },
    });
    await testPrisma.runbookAgent.update({
      where: { id: target.agent.id },
      data: { labels: { host: 'node-a' } },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { agentSelector: { host: 'node-a' } },
    });
    const input = {
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
      triggeredByUserId: target.actor.id,
    };
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { enabled: true },
    });
    expect(await startRunbookExecution(input)).toMatchObject({
      resolvedTargetAgentId: target.agent.id,
    });
    await testPrisma.runbookAgent.create({
      data: {
        name: 'duplicate',
        status: 'ONLINE',
        lastHeartbeatAt: new Date(),
        capabilities: ['RUNBOOK_SYSTEMD'],
        labels: { host: 'node-a' },
        poolMemberships: { create: { poolId: target.pool.id } },
      },
    });
    await expect(startRunbookExecution(input)).rejects.toThrow('TARGET_AMBIGUOUS');
  });

  it('rotates signing identity only after offline fleet acknowledgement and grace', async () => {
    const actor = await createTestUser();
    const old = await getExecutionSigningKey();
    const agent = await testPrisma.runbookAgent.create({
      data: { name: 'offline-agent', status: 'OFFLINE' },
    });
    const next = await stageExecutionSigningKey(actor.id);
    await expect(activateExecutionSigningKey(next.id)).rejects.toThrow('Every enrolled Agent');
    await testPrisma.runbookAgent.update({
      where: { id: agent.id },
      data: { trustedSigningKeys: [old.id, next.id] },
    });
    await activateExecutionSigningKey(next.id);
    expect((await signExecutionEnvelope({ test: true })).signingKeyId).toBe(next.id);
    expect(
      (await testPrisma.runbookExecutionSigningKey.findUniqueOrThrow({ where: { id: old.id } }))
        .state
    ).toBe('RETIRING');
    await expect(retireExecutionSigningKey(old.id)).rejects.toThrow('grace period');
    await testPrisma.runbookExecutionSigningKey.update({
      where: { id: old.id },
      data: { retiredAt: new Date(Date.now() - 1) },
    });
    await retireExecutionSigningKey(old.id);
    expect(
      (await testPrisma.runbookExecutionSigningKey.findUniqueOrThrow({ where: { id: old.id } }))
        .state
    ).toBe('RETIRED');
  });

  it('persists verification proof only with authored successful checks and healthy post-state', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'start',
          name: 'Start',
          type: 'SYSTEMD',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { action: 'start', unit: 'api.service' },
          verification: {
            steps: [
              {
                key: 'verify',
                name: 'Verify',
                type: 'SYSTEMD',
                riskClass: 'READ_ONLY',
                config: { action: 'status', unit: 'api.service' },
              },
            ],
          },
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
      triggeredByUserId: target.actor.id,
    });
    await testPrisma.runbookExecution.update({
      where: { id: execution.id },
      data: { status: 'SUCCEEDED' },
    });
    await testPrisma.runbookExecutionStep.updateMany({
      where: { executionId: execution.id },
      data: { status: 'SUCCEEDED' },
    });
    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'start' },
    });
    const capturedAt = new Date().toISOString();
    await testPrisma.runbookStepAttempt.create({
      data: {
        executionStepId: step.id,
        claimedAgentId: target.agent.id,
        attemptNumber: 1,
        status: 'SUCCEEDED',
        preState: { capturedAt, serviceState: 'inactive' },
        postState: { capturedAt, serviceState: 'active' },
      },
    });
    const verificationStep = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'verify' },
    });
    await testPrisma.runbookStepAttempt.create({
      data: {
        executionStepId: verificationStep.id,
        claimedAgentId: target.agent.id,
        attemptNumber: 1,
        status: 'SUCCEEDED',
        preState: { capturedAt, serviceState: 'active' },
        postState: { capturedAt, serviceState: 'active' },
      },
    });
    await testPrisma.$transaction(tx => finalizeVerificationEvidence(tx, execution.id));
    expect(
      (await testPrisma.runbookExecutionStep.findUniqueOrThrow({ where: { id: step.id } }))
        .verificationResult
    ).toMatchObject({ verified: true });
    await testPrisma.runbookExecutionStep.updateMany({
      where: { executionId: execution.id, stepKey: 'verify' },
      data: { status: 'FAILED' },
    });
    await testPrisma.$transaction(tx => finalizeVerificationEvidence(tx, execution.id));
    expect(
      (await testPrisma.runbookExecutionStep.findUniqueOrThrow({ where: { id: step.id } }))
        .verificationResult
    ).toMatchObject({ verified: false });
  });

  it.each(['precheck', 'verification'] as const)(
    'fails remediation when its %s fails',
    async phase => {
      const check = (key: string) => ({
        key,
        name: key,
        type: 'SYSTEMD' as const,
        riskClass: 'READ_ONLY' as const,
        config: { action: 'status', unit: 'payments.service' },
      });
      const target = await createAgentTarget({
        steps: [
          {
            key: 'restart',
            name: 'Restart service',
            type: 'SYSTEMD',
            riskClass: 'NON_IDEMPOTENT',
            requiresApproval: true,
            config: { action: 'restart', unit: 'payments.service' },
            precheck: { steps: [check('before')] },
            verification: { steps: [check('after')] },
          },
        ],
      });
      const execution = await startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
        triggeredByUserId: target.actor.id,
      });
      const steps = await testPrisma.runbookExecutionStep.findMany({
        where: { executionId: execution.id },
        orderBy: { sequence: 'asc' },
      });
      expect(steps.map(step => step.stepKey)).toEqual(['before', 'restart', 'after']);
      if (phase === 'verification')
        await testPrisma.runbookExecutionStep.updateMany({
          where: { executionId: execution.id, stepKey: { in: ['before', 'restart'] } },
          data: { status: 'SUCCEEDED', completedAt: new Date() },
        });
      await testPrisma.runbookExecutionStep.update({
        where: {
          id: steps.find(step => step.stepKey === (phase === 'precheck' ? 'before' : 'after'))!.id,
        },
        data: { status: 'FAILED', errorCode: 'CHECK_FAILED', completedAt: new Date() },
      });
      await advanceExecution(execution.id);
      expect(
        await testPrisma.runbookExecution.findUniqueOrThrow({ where: { id: execution.id } })
      ).toMatchObject({ status: 'FAILED', failureCode: 'CHECK_FAILED' });
      const action = await testPrisma.runbookExecutionStep.findUniqueOrThrow({
        where: { id: steps[1].id },
      });
      expect(action.status).toBe(phase === 'precheck' ? 'PENDING' : 'SUCCEEDED');
      expect(
        await testPrisma.runbookStepAttempt.count({ where: { executionStepId: action.id } })
      ).toBe(0);
    }
  );

  it.each(['NOT_EXISTS', 'NOT_EQUALS'] as const)(
    'suppresses stored invalid AUTOMATIC triggers using %s',
    async operator => {
      const target = await createAgentTarget({
        steps: [
          { key: 'manual', name: 'Manual', type: 'MANUAL', riskClass: 'READ_ONLY', config: {} },
        ],
      });
      await testPrisma.serviceAutomationRule.update({
        where: { id: target.binding.id },
        data: { mode: 'AUTOMATIC' },
      });
      await testPrisma.runbookTrigger.create({
        data: {
          bindingId: target.binding.id,
          event: 'INCIDENT_CREATED',
          conditions: { create: { field: 'incident.severityTYPO', operator, value: 'P1' } },
        },
      });
      const incident = await createTestIncident(
        'Invalid trigger must not start',
        target.service.id
      );
      await testPrisma.serviceAutomationRule.update({
        where: { id: target.binding.id },
        data: { enabled: true },
      });
      const result = await evaluateIncidentTriggers(incident.id, `typo-${operator}`);
      expect(result).toMatchObject({ matched: 0, started: 0, suppressed: 1 });
      expect(await testPrisma.runbookExecution.count()).toBe(0);
    }
  );

  it.each(['P1', 'P3'])(
    'evaluates live incident priority %s and gates following steps',
    async priority => {
      const target = await createAgentTarget({
        steps: [
          {
            key: 'gate',
            name: 'Priority gate',
            type: 'CONDITION',
            riskClass: 'READ_ONLY',
            config: { field: 'incident.priority', operator: 'EQUALS', value: 'P1' },
          },
          {
            key: 'inspect',
            name: 'Inspect service',
            type: 'SYSTEMD',
            riskClass: 'READ_ONLY',
            config: { action: 'status', unit: 'api.service' },
          },
        ],
      });
      const incident = await createTestIncident('Condition context', target.service.id, {
        priority,
      });
      const execution = await startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
        incidentId: incident.id,
      });
      await advanceExecution(execution.id);
      await advanceExecution(execution.id);
      const steps = await testPrisma.runbookExecutionStep.findMany({
        where: { executionId: execution.id },
        orderBy: { sequence: 'asc' },
      });
      expect(steps[0].status).toBe(priority === 'P1' ? 'SUCCEEDED' : 'SKIPPED');
      expect(steps[1].status).toBe(priority === 'P1' ? 'WAITING_AGENT' : 'SKIPPED');
      expect(
        await testPrisma.runbookStepAttempt.count({ where: { executionStepId: steps[1].id } })
      ).toBe(priority === 'P1' ? 1 : 0);
    }
  );

  it('claims public work after more than fifty transport-blocked secret attempts', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'inspect',
          name: 'Inspect',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);
    const publicAttempt = await testPrisma.runbookStepAttempt.findFirstOrThrow({
      where: { executionStep: { executionId: execution.id } },
    });
    await testPrisma.runbookStepAttempt.createMany({
      data: Array.from({ length: 51 }, (_, index) => ({
        executionStepId: publicAttempt.executionStepId,
        attemptNumber: index + 2,
        targetAgentPoolId: target.pool.id,
        status: 'PENDING' as const,
        requiresConfidentialTransport: true,
        claimDeadlineAt: new Date(Date.now() + 300000),
        createdAt: new Date(publicAttempt.createdAt.getTime() - 1000 - index),
      })),
    });
    expect((await claimAgentAttempt(target.agent.id))?.attemptId).toBe(publicAttempt.id);
    expect(
      await testPrisma.runbookStepAttempt.count({
        where: { requiresConfidentialTransport: true, status: 'PENDING' },
      })
    ).toBe(51);
  });

  it('rejects ambiguous local-host write targets during binding creation and update', async () => {
    const target = await createAgentTarget({
      description: 'Binding validation',
      steps: [
        {
          key: 'start',
          name: 'Start',
          type: 'SYSTEMD',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { action: 'start', unit: 'api.service' },
        },
      ],
    });
    const second = await testPrisma.runbookAgent.create({
      data: { name: 'Second machine', status: 'ONLINE' },
    });
    await testPrisma.runbookAgentPool.update({
      where: { id: target.pool.id },
      data: { mode: 'LOCAL_HOSTS', members: { create: { agentId: second.id } } },
    });
    await expect(
      updateServiceBinding(
        target.service.id,
        target.binding.id,
        { defaultAgentPoolId: target.pool.id },
        target.actor.id
      )
    ).rejects.toThrow('This LOCAL_HOSTS pool contains 2 Agents');
    const service = await createTestService('Binding guard');
    await expect(
      createServiceBinding(
        service.id,
        {
          runbookId: target.runbook.id,
          runbookVersionId: target.version.id,
          versionStrategy: 'PINNED',
          enabled: true,
          mode: 'MANUAL',
          defaultAgentPoolId: target.pool.id,
          inputValues: {},
        },
        target.actor.id
      )
    ).rejects.toThrow('Machine-specific write actions require a specific Agent');
    await expect(
      updateServiceBinding(
        target.service.id,
        target.binding.id,
        { defaultAgentPoolId: null, defaultAgentId: target.agent.id },
        target.actor.id
      )
    ).resolves.toHaveProperty('defaultAgentId', target.agent.id);
  });

  it('answers a result for an attempt this Agent did not claim as a fence failure, not a missing Agent', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);
    const attempt = await testPrisma.runbookStepAttempt.findFirstOrThrow({
      where: { executionStep: { executionId: execution.id } },
    });
    await expect(
      submitAgentResult(target.agent.id, {
        attemptId: attempt.id,
        leaseToken: 'x'.repeat(43),
        producedAt: new Date().toISOString(),
        status: 'SUCCEEDED',
        exitCode: 0,
        outputPreview: 'ok',
      })
    ).rejects.toMatchObject({ name: 'RunbookPreExecutionFenceError' });
  });

  it('stops counting an expired enrollment as awaiting handshake', async () => {
    const { getRunbookFleetSummary } = await import('@/lib/runbooks/presentation/summaries');
    await testPrisma.runbookAgent.createMany({
      data: [
        { name: 'Fresh', status: 'ENROLLING', enrollmentExpiresAt: new Date(Date.now() + 600_000) },
        {
          name: 'Abandoned',
          status: 'ENROLLING',
          enrollmentExpiresAt: new Date(Date.now() - 600_000),
        },
      ],
    });
    expect((await getRunbookFleetSummary()).enrolling).toBe(1);
  });

  it('degrades an Agent only when its result spool stays non-empty across heartbeats', async () => {
    const agent = await testPrisma.runbookAgent.create({
      data: { name: 'Spool', status: 'ONLINE' },
    });
    const beat = (spoolDepth: number) =>
      recordAgentHeartbeat({ agentId: agent.id, version: '2.0.0', platform: 'linux', spoolDepth });
    const status = async () =>
      (await testPrisma.runbookAgent.findUniqueOrThrow({ where: { id: agent.id } })).status;
    await beat(1);
    expect(await status()).toBe('ONLINE');
    await beat(2);
    expect(await status()).toBe('DEGRADED');
    await beat(0);
    expect(await status()).toBe('ONLINE');
  });

  it('keeps quarantined Agents degraded and rejects invalid enrollment keys before consuming tokens', async () => {
    const agent = await testPrisma.runbookAgent.create({
      data: { name: 'Quarantine', status: 'ONLINE' },
    });
    await recordAgentHeartbeat({
      agentId: agent.id,
      version: '2.0.0',
      platform: 'linux',
      spoolDepth: 0,
      deadLetterDepth: 1,
    });
    expect(
      (await testPrisma.runbookAgent.findUniqueOrThrow({ where: { id: agent.id } })).status
    ).toBe('DEGRADED');
    await expect(
      consumeEnrollmentToken({
        token: 'unused',
        publicKey: '-----BEGIN PUBLIC KEY-----invalid',
        version: '2.0.0',
        platform: 'linux',
      })
    ).rejects.toThrow('A PEM public signing key is required.');
    const wrongKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    await expect(
      consumeEnrollmentToken({
        token: 'unused',
        publicKey: wrongKey.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        version: '2.0.0',
        platform: 'linux',
      })
    ).rejects.toThrow('A PEM public signing key is required.');
  });

  it('rejects ambiguous writes to multi-member local-host pools but permits shared targets', async () => {
    const target = await createAgentTarget({
      description: 'Host targeting',
      steps: [
        {
          key: 'restart',
          name: 'Restart',
          type: 'SYSTEMD',
          riskClass: 'NON_IDEMPOTENT',
          config: { action: 'restart', unit: 'api.service' },
        },
      ],
    });
    const second = await testPrisma.runbookAgent.create({
      data: { name: 'Other host', status: 'ONLINE' },
    });
    await testPrisma.runbookAgentPool.update({
      where: { id: target.pool.id },
      data: { mode: 'LOCAL_HOSTS', members: { create: { agentId: second.id } } },
    });
    const start = {
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
      triggeredByUserId: target.actor.id,
    };
    await expect(startRunbookExecution(start)).rejects.toThrow(/AMBIGUOUS_HOST_TARGET/);
    await testPrisma.runbookAgentPool.update({
      where: { id: target.pool.id },
      data: { mode: 'SHARED_TARGET' },
    });
    await expect(startRunbookExecution(start)).resolves.toHaveProperty('id');
  });

  it('skips locked pending attempts instead of blocking other Agents', async () => {
    const target = await createAgentTarget({
      description: 'Skip locked',
      steps: [
        {
          key: 'status',
          name: 'Status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    const attemptIds: string[] = [];
    for (let index = 0; index < 2; index++) {
      const execution = await startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
        triggerFingerprint: `skip-${index}`,
      });
      await advanceExecution(execution.id);
      attemptIds.push(
        (
          await testPrisma.runbookStepAttempt.findFirstOrThrow({
            where: { executionStep: { executionId: execution.id } },
          })
        ).id
      );
    }
    await testPrisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "RunbookStepAttempt" WHERE "id" = ${attemptIds[0]} FOR UPDATE`;
      expect((await claimAgentAttempt(target.agent.id))?.attemptId).toBe(attemptIds[1]);
    });
    expect((await claimAgentAttempt(target.agent.id))?.attemptId).toBe(attemptIds[0]);
  });

  it('rechecks local-host membership at claim and start', async () => {
    const target = await createAgentTarget({
      description: 'Changing hosts',
      steps: [
        {
          key: 'start',
          name: 'Start',
          type: 'SYSTEMD',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { action: 'start', unit: 'api.service' },
        },
      ],
    });
    await testPrisma.runbookAgentPool.update({
      where: { id: target.pool.id },
      data: { mode: 'LOCAL_HOSTS' },
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);
    const second = await testPrisma.runbookAgent.create({
      data: { name: 'Joined host', status: 'ONLINE' },
    });
    const membership = await testPrisma.runbookAgentPoolMember.create({
      data: { poolId: target.pool.id, agentId: second.id },
    });
    expect(await claimAgentAttempt(target.agent.id)).toBeNull();
    await testPrisma.runbookAgentPoolMember.delete({ where: { id: membership.id } });
    const claim = (await claimAgentAttempt(target.agent.id))!;
    await testPrisma.runbookAgentPoolMember.create({
      data: { poolId: target.pool.id, agentId: second.id },
    });
    await expect(
      fenceAgentAttempt({
        attemptId: claim.attemptId,
        agentId: target.agent.id,
        leaseToken: claim.leaseToken,
      })
    ).rejects.toThrow();
    expect(
      (await testPrisma.runbookStepAttempt.findUniqueOrThrow({ where: { id: claim.attemptId } }))
        .status
    ).toBe('CLAIMED');
  });

  it('creates one execution signing identity under concurrent initialization', async () => {
    const keys = await Promise.all([
      getExecutionSigningKey(),
      getExecutionSigningKey(),
      getExecutionSigningKey(),
    ]);
    expect(new Set(keys.map(key => key.publicKey)).size).toBe(1);
    expect(await testPrisma.runbookExecutionSigningKey.count()).toBe(1);
    expect(keys[0].privateKeyEncrypted).not.toContain('PRIVATE KEY');
  });

  it('acknowledges repeated starts for the same fence without extending authority', async () => {
    const target = await createAgentTarget({
      description: 'Start retries',
      steps: [
        {
          key: 'status',
          name: 'Status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);
    const claim = (await claimAgentAttempt(target.agent.id))!;
    const key = await getExecutionSigningKey();
    expect(() => verifyExecutionEnvelope(claim, key.publicKey, target.agent.id)).not.toThrow();
    const fence = {
      attemptId: claim.attemptId,
      agentId: target.agent.id,
      leaseToken: claim.leaseToken,
    };
    const [first, second] = await Promise.all([fenceAgentAttempt(fence), fenceAgentAttempt(fence)]);
    expect([first.alreadyStarted, second.alreadyStarted].sort()).toEqual([false, true]);
    expect(first.startedAt).toBe(second.startedAt);
    expect(first.leaseExpiresAt).toBe(second.leaseExpiresAt);
    await expect(fenceAgentAttempt({ ...fence, leaseToken: 'incorrect' })).rejects.toThrow();
  });

  it('isolates a bad automatic binding from later valid Runbooks', async () => {
    const service = await createTestService('Trigger isolation');
    const incident = await createTestIncident('Trigger isolation', service.id);
    for (const needsAgent of [true, false]) {
      const { runbook, version } = await createPublishedRunbook({
        description: 'Trigger',
        steps: needsAgent
          ? [
              {
                key: 'status',
                name: 'Status',
                type: 'SYSTEMD',
                riskClass: 'READ_ONLY',
                config: { action: 'status', unit: 'api.service' },
              },
            ]
          : [
              {
                key: 'wait',
                name: 'Wait',
                type: 'WAIT',
                riskClass: 'READ_ONLY',
                config: { durationSeconds: 0 },
              },
            ],
      });
      await testPrisma.serviceAutomationRule.create({
        data: {
          serviceId: service.id,
          runbookId: runbook.id,
          runbookVersionId: version.id,
          versionStrategy: 'PINNED',
          mode: 'AUTOMATIC',
          triggers: { create: { event: 'INCIDENT_CREATED' } },
        },
      });
    }
    await testPrisma.serviceAutomationRule.updateMany({
      where: { serviceId: service.id },
      data: { enabled: true },
    });
    expect(await evaluateIncidentTriggers(incident.id, 'isolation-event')).toMatchObject({
      matched: 2,
      started: 1,
      suppressed: 1,
    });
    expect(await testPrisma.runbookExecution.count({ where: { incidentId: incident.id } })).toBe(1);
    expect(
      await testPrisma.incidentEvent.count({
        where: { incidentId: incident.id, type: 'RUNBOOK_FAILED' },
      })
    ).toBe(1);
  });

  it('delivers only inputs and secrets referenced by the claimed step', async () => {
    const target = await createAgentTarget(
      {
        description: 'Step secrets',
        steps: [
          {
            key: 'status',
            name: 'Status',
            type: 'SYSTEMD',
            riskClass: 'READ_ONLY',
            config: {
              action: 'status',
              unit: 'api.service',
              environment: { TOKEN: '${{ inputs.unit }}' },
            },
          },
        ],
      },
      [
        {
          key: 'unit',
          label: 'Unit',
          type: 'SECRET_REF',
          required: true,
        },
        {
          key: 'unused',
          label: 'Unused token',
          type: 'SECRET_REF',
          required: true,
        },
      ]
    );
    await testPrisma.runbookSecret.create({
      data: {
        name: 'unit-secret',
        valueEncrypted: await encrypt('api.service'),
        createdById: target.actor.id,
        grants: { create: { agentPoolId: target.pool.id } },
      },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { inputValues: { unit: 'secret://unit-secret', unused: 'secret://not-granted' } },
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);
    await expect(claimAgentAttempt(target.agent.id)).rejects.toThrow(
      'HTTPS required for secret-backed steps'
    );
    expect(
      await testPrisma.runbookStepAttempt.findFirst({
        where: { executionStep: { executionId: execution.id } },
        select: { requiresConfidentialTransport: true },
      })
    ).toEqual({ requiresConfidentialTransport: true });
    const secureClaim = await claimAgentAttempt(target.agent.id, true);
    expect(secureClaim?.inputValues).toEqual({ unit: 'api.service' });
    expect(secureClaim?.secretInputKeys).toEqual(['unit']);
  });

  it('hands a claimed attempt back when its envelope cannot be signed', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);
    await signExecutionEnvelope({ warm: true }); // creates the signing key row
    await testPrisma.runbookExecutionSigningKey.updateMany({
      data: { privateKeyEncrypted: 'not-a-ciphertext' },
    });

    await expect(claimAgentAttempt(target.agent.id)).rejects.toThrow();
    const attempt = await testPrisma.runbookStepAttempt.findFirstOrThrow({
      where: { executionStep: { executionId: execution.id } },
      select: { status: true, claimedAgentId: true, leaseToken: true },
    });
    expect(attempt).toEqual({ status: 'PENDING', claimedAgentId: null, leaseToken: null });
  });

  it('keeps revoked-authority terminalizations when the claim then reports the HTTPS block', async () => {
    const target = await createAgentTarget(
      {
        description: 'Blocked secret',
        steps: [
          {
            key: 'status',
            name: 'Status',
            type: 'SYSTEMD',
            riskClass: 'READ_ONLY',
            config: {
              action: 'status',
              unit: 'api.service',
              environment: { TOKEN: '${{ inputs.unit }}' },
            },
          },
        ],
      },
      [{ key: 'unit', label: 'Unit', type: 'SECRET_REF', required: true }]
    );
    await testPrisma.runbookSecret.create({
      data: {
        name: 'unit-secret',
        valueEncrypted: await encrypt('api.service'),
        createdById: target.actor.id,
        grants: { create: { agentPoolId: target.pool.id } },
      },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { inputValues: { unit: 'secret://unit-secret' } },
    });
    const start = () =>
      startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
      });
    const blocked = await start();
    await advanceExecution(blocked.id);
    const revoked = await start();
    await advanceExecution(revoked.id);
    await testPrisma.runbookExecution.update({
      where: { id: revoked.id },
      data: { targetSelection: { sourcePoolId: 'pool-that-was-deleted' } },
    });
    // Visible to a plain-HTTP claim scan, so the scan reaches its revoked source pool.
    await testPrisma.runbookStepAttempt.updateMany({
      where: { executionStep: { executionId: revoked.id } },
      data: { requiresConfidentialTransport: false },
    });

    await expect(claimAgentAttempt(target.agent.id)).rejects.toThrow(
      'HTTPS required for secret-backed steps'
    );
    const attempt = await testPrisma.runbookStepAttempt.findFirstOrThrow({
      where: { executionStep: { executionId: revoked.id } },
      select: { status: true },
    });
    expect(attempt.status).not.toBe('PENDING');
  });

  it.each(['membership', 'grant', 'agent', 'pool'] as const)(
    'fences secret disclosure behind a committing %s removal',
    async kind => {
      const { setRunbookPoolMember, retireRunbookAgentPool } =
        await import('@/lib/runbooks/pool-commands');
      const { revokeRunbookSecretGrant } = await import('@/lib/runbooks/secrets');
      const { revokeRunbookAgent } = await import('@/lib/runbooks/fleet-commands');
      const target = await createAgentTarget(
        {
          steps: [
            {
              key: 'status',
              name: 'Status',
              type: 'SYSTEMD',
              riskClass: 'READ_ONLY',
              config: {
                action: 'status',
                unit: 'api.service',
                environment: { TOKEN: '${{ inputs.token }}' },
              },
            },
          ],
        },
        [{ key: 'token', label: 'Token', type: 'SECRET_REF', required: true }]
      );
      const secret = await testPrisma.runbookSecret.create({
        data: {
          name: 'claim-race-secret',
          valueEncrypted: await encrypt('never-disclose-after-removal'),
          grants: { create: { agentPoolId: target.pool.id } },
        },
        include: { grants: true },
      });
      await testPrisma.serviceAutomationRule.update({
        where: { id: target.binding.id },
        data: { inputValues: { token: 'secret://claim-race-secret' } },
      });
      const execution = await startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
      });
      await advanceExecution(execution.id);
      let ready!: () => void;
      let release!: () => void;
      const locked = new Promise<void>(resolve => {
        ready = resolve;
      });
      const unlock = new Promise<void>(resolve => {
        release = resolve;
      });
      const mutation = testPrisma.$transaction(
        async tx => {
          if (kind === 'membership')
            await setRunbookPoolMember(target.pool.id, target.agent.id, false, target.actor.id, {
              client: tx,
            });
          else if (kind === 'grant')
            await revokeRunbookSecretGrant(secret.grants[0].id, target.actor.id, { client: tx });
          else if (kind === 'agent') await revokeRunbookAgent(target.agent.id, target.actor.id, tx);
          else await retireRunbookAgentPool(target.pool.id, target.actor.id, { client: tx });
          ready();
          await unlock;
        },
        { timeout: 10000 }
      );
      await Promise.race([
        locked,
        mutation.then(() => {
          throw new Error('Mutation ended before barrier');
        }),
      ]);
      const claim = claimAgentAttempt(target.agent.id, true).then(
        value => ({ value }),
        error => ({ error })
      );
      try {
        let blocked = false;
        for (let attempt = 0; attempt < 30; attempt++) {
          const rows = await testPrisma.$queryRaw<
            Array<{ waiting: boolean }>
          >`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event = 'advisory' AND query LIKE '%pg_advisory_xact_lock_shared%') AS waiting`;
          if (rows[0]?.waiting) {
            blocked = true;
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        expect(blocked).toBe(true);
      } finally {
        release();
        await mutation;
      }
      const result = await claim;
      expect('value' in result ? result.value : null).toBeNull();
      expect(
        await testPrisma.runbookStepAttempt.count({
          where: { executionStep: { executionId: execution.id }, status: 'CLAIMED' },
        })
      ).toBe(0);
    }
  );

  it('rejects a published definition with a corrupted checksum', async () => {
    const target = await createAgentTarget({
      description: 'Checksum',
      steps: [
        {
          key: 'status',
          name: 'Status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    });
    const corrupted = await testPrisma.runbookVersion.create({
      data: {
        runbookId: target.runbook.id,
        version: 2,
        state: 'PUBLISHED',
        definition: target.version.definition as Prisma.InputJsonValue,
        checksum: '0'.repeat(64),
      },
    });
    await testPrisma.runbook.update({
      where: { id: target.runbook.id },
      data: { publishedVersionId: corrupted.id },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { versionStrategy: 'LATEST_PUBLISHED', runbookVersionId: null },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { enabled: true },
    });
    await expect(
      startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        triggeredByUserId: target.actor.id,
        serviceId: target.service.id,
      })
    ).rejects.toThrow(/checksum/);
  });

  it('counts pending write steps in the Agent-pool concurrency guard', async () => {
    const definition: RunbookDefinition = {
      description: 'Pool write limit',
      steps: [
        {
          key: 'restart',
          name: 'Restart service',
          type: 'SYSTEMD',
          riskClass: 'NON_IDEMPOTENT',
          config: { action: 'restart', unit: 'api.service' },
        },
      ],
    };
    const target = await createAgentTarget(definition);
    for (let index = 0; index < 5; index++) {
      await startRunbookExecution({
        runbookId: target.runbook.id,
        runbookVersionId: target.version.id,
        serviceId: target.service.id,
        bindingId: target.binding.id,
        triggeredByUserId: target.actor.id,
        triggerFingerprint: `pool-write-${index}`,
      });
    }
    await expect(
      startRunbookExecution({
        runbookId: target.runbook.id,
        runbookVersionId: target.version.id,
        serviceId: target.service.id,
        bindingId: target.binding.id,
        triggeredByUserId: target.actor.id,
        triggerFingerprint: 'pool-write-over-limit',
      })
    ).rejects.toThrow(/AGENT_POOL_CONCURRENCY_LIMIT/);
  });

  it('allows only one Agent claim for a pending attempt', async () => {
    const definition: RunbookDefinition = {
      description: 'Claim fencing',
      steps: [
        {
          key: 'status',
          name: 'Service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    };
    const target = await createAgentTarget(definition);
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      serviceId: target.service.id,
      bindingId: target.binding.id,
    });
    await advanceExecution(execution.id);

    const claims = await Promise.all([
      claimAgentAttempt(target.agent.id),
      claimAgentAttempt(target.agent.id),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await testPrisma.runbookStepAttempt.count({ where: { status: 'CLAIMED' } })).toBe(1);
    const claimed = await testPrisma.runbookStepAttempt.findFirstOrThrow({
      where: { status: 'CLAIMED' },
    });
    expect(claimed.claimedAt).toBeInstanceOf(Date);
    expect(claimed.startedAt).toBeNull();
  });

  it('does not duplicate dispatch when two workers advance the same execution', async () => {
    const definition: RunbookDefinition = {
      description: 'Advance fencing',
      steps: [
        {
          key: 'status',
          name: 'Service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    };
    const target = await createAgentTarget(definition);
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      serviceId: target.service.id,
      bindingId: target.binding.id,
    });

    await Promise.all([advanceExecution(execution.id), advanceExecution(execution.id)]);
    expect(
      await testPrisma.runbookStepAttempt.count({
        where: { executionStep: { executionId: execution.id } },
      })
    ).toBe(1);
  });

  it('executes a retired version only through its existing pinned binding', async () => {
    const definition: RunbookDefinition = {
      description: 'Pinned retirement',
      steps: [
        {
          key: 'status',
          name: 'Service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    };
    const target = await createAgentTarget(definition);
    await testPrisma.runbookVersion.update({
      where: { id: target.version.id },
      data: { state: 'RETIRED' },
    });

    await expect(
      startRunbookExecution({
        runbookId: target.runbook.id,
        runbookVersionId: target.version.id,
        serviceId: target.service.id,
        bindingId: target.binding.id,
      })
    ).resolves.toMatchObject({ runbookVersionId: target.version.id });
    await expect(
      startRunbookExecution({
        runbookId: target.runbook.id,
        runbookVersionId: target.version.id,
        serviceId: target.service.id,
      })
    ).rejects.toThrow(/retired version/);
  });

  it('reconciles a fenced spooled result produced before lease expiry', async () => {
    const definition: RunbookDefinition = {
      description: 'Late result recovery',
      steps: [
        {
          key: 'start',
          name: 'Start service',
          type: 'SYSTEMD',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { action: 'start', unit: 'api.service' },
        },
      ],
    };
    const target = await createAgentTarget(definition);
    const incident = await createTestIncident('Late result recovery', target.service.id);
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      serviceId: target.service.id,
      bindingId: target.binding.id,
      incidentId: incident.id,
    });
    await advanceExecution(execution.id);
    const claim = await claimAgentAttempt(target.agent.id);
    expect(claim).not.toBeNull();
    await fenceAgentAttempt({
      attemptId: claim!.attemptId,
      agentId: target.agent.id,
      leaseToken: claim!.leaseToken,
    });

    const producedAt = new Date(Date.now() - 2_000);
    await testPrisma.runbookStepAttempt.update({
      where: { id: claim!.attemptId },
      data: { leaseExpiresAt: new Date(Date.now() - 1_000) },
    });
    await reconcileRunbooks();
    expect(
      await testPrisma.runbookStepAttempt.findUnique({
        where: { id: claim!.attemptId },
        select: { leaseToken: true, leaseExpiresAt: true },
      })
    ).toMatchObject({
      leaseToken: expect.any(String),
      leaseExpiresAt: expect.any(Date),
    });
    await advanceExecution(execution.id);
    expect(
      await testPrisma.runbookExecution.findUnique({
        where: { id: execution.id },
        select: { status: true, failureCode: true },
      })
    ).toMatchObject({ status: 'FAILED', failureCode: 'UNKNOWN_OUTCOME' });
    const result = await submitAgentResult(target.agent.id, {
      attemptId: claim!.attemptId,
      leaseToken: claim!.leaseToken,
      producedAt: producedAt.toISOString(),
      status: 'SUCCEEDED',
      exitCode: 0,
      outputPreview: 'service restarted',
    });

    expect(result).toMatchObject({ accepted: true, reconciledLate: true });
    expect(
      await testPrisma.runbookExecutionStep.findFirst({
        where: { executionId: execution.id },
        select: { status: true },
      })
    ).toMatchObject({ status: 'SUCCEEDED' });

    const auditLog = await testPrisma.auditLog.findFirst({
      where: {
        action: 'runbook.execution.late_result_reconciled',
        entityId: execution.id,
      },
    });
    expect(auditLog).not.toBeNull();
    const details = auditLog?.details as Record<string, unknown>;
    expect(details?.metadata).toMatchObject({
      attemptId: claim!.attemptId,
      agentId: target.agent.id,
      recoveredStatus: 'SUCCEEDED',
    });

    const incidentEvent = await testPrisma.incidentEvent.findFirst({
      where: {
        incidentId: incident.id,
        type: 'RUNBOOK_STEP_COMPLETED',
      },
    });
    expect(incidentEvent).not.toBeNull();
    expect(incidentEvent?.message).toContain('Late Agent result reconciled');
  });

  it('rejects a resolved target that becomes option-like after interpolation', async () => {
    const definition: RunbookDefinition = {
      description: 'Resolved target validation',
      steps: [
        {
          key: 'status',
          name: 'Service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: '${{ inputs.unit }}' },
        },
      ],
    };
    const target = await createAgentTarget(definition, [
      {
        key: 'unit',
        label: 'Unit',
        type: 'STRING',
        required: true,
      },
    ]);
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { inputValues: { unit: '--system' } },
    });
    await expect(
      startRunbookExecution({
        runbookId: target.runbook.id,
        serviceId: target.service.id,
        bindingId: target.binding.id,
      })
    ).rejects.toThrow(/invalid systemd unit/);
  });

  it('rejects Agent start after the execution deadline and after Agent revocation', async () => {
    const definition: RunbookDefinition = {
      description: 'Start fence',
      steps: [
        {
          key: 'status',
          name: 'Service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    };
    const expired = await createAgentTarget(definition);
    const expiredExecution = await startRunbookExecution({
      runbookId: expired.runbook.id,
      serviceId: expired.service.id,
      bindingId: expired.binding.id,
    });
    await advanceExecution(expiredExecution.id);
    const expiredClaim = await claimAgentAttempt(expired.agent.id);
    await testPrisma.runbookExecution.update({
      where: { id: expiredExecution.id },
      data: { deadlineAt: new Date(Date.now() - 1) },
    });
    await expect(
      fenceAgentAttempt({
        attemptId: expiredClaim!.attemptId,
        agentId: expired.agent.id,
        leaseToken: expiredClaim!.leaseToken,
      })
    ).rejects.toThrow(/state changed/);

    const revoked = await createAgentTarget(definition);
    const revokedExecution = await startRunbookExecution({
      runbookId: revoked.runbook.id,
      serviceId: revoked.service.id,
      bindingId: revoked.binding.id,
    });
    await advanceExecution(revokedExecution.id);
    const revokedClaim = await claimAgentAttempt(revoked.agent.id);
    await testPrisma.runbookAgent.update({
      where: { id: revoked.agent.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });
    await expect(
      fenceAgentAttempt({
        attemptId: revokedClaim!.attemptId,
        agentId: revoked.agent.id,
        leaseToken: revokedClaim!.leaseToken,
      })
    ).rejects.toThrow(/state changed/);
  });

  it('starts the exact suggested version after a newer version is published', async () => {
    const definition: RunbookDefinition = {
      description: 'Suggestion v1',
      steps: [
        {
          key: 'status',
          name: 'Service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'api.service' },
        },
      ],
    };
    const target = await createAgentTarget(definition);
    const incident = await createTestIncident('Suggested runbook', target.service.id);
    const trigger = await testPrisma.runbookTrigger.create({
      data: { bindingId: target.binding.id, event: 'INCIDENT_CREATED' },
    });
    const suggestion = await testPrisma.runbookSuggestion.create({
      data: {
        incidentId: incident.id,
        bindingId: target.binding.id,
        runbookVersionId: target.version.id,
        triggerId: trigger.id,
        sourceEventId: 'incident-created-v1',
        fingerprint: 'suggestion-v1',
        planSnapshot: {
          inputValues: {},
          agentId: null,
          agentPoolId: target.pool.id,
          definitionChecksum: target.version.checksum,
        },
      },
    });
    const version2 = await testPrisma.runbookVersion.create({
      data: {
        runbookId: target.runbook.id,
        version: 2,
        state: 'PUBLISHED',
        definition: definition as unknown as Prisma.InputJsonValue,
        checksum: `${target.version.checksum.slice(0, 63)}2`,
        publishedAt: new Date(),
      },
    });
    await testPrisma.$transaction([
      testPrisma.runbookVersion.update({
        where: { id: target.version.id },
        data: { state: 'RETIRED' },
      }),
      testPrisma.runbook.update({
        where: { id: target.runbook.id },
        data: { publishedVersionId: version2.id },
      }),
      testPrisma.serviceAutomationRule.update({
        where: { id: target.binding.id },
        data: {
          versionStrategy: 'LATEST_PUBLISHED',
          runbookVersionId: null,
          inputValues: { changed: 'must-not-be-used' },
          defaultAgentPoolId: null,
          defaultAgentId: target.agent.id,
        },
      }),
    ]);

    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { enabled: true },
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      runbookVersionId: suggestion.runbookVersionId,
      suggestionId: suggestion.id,
      incidentId: incident.id,
      serviceId: target.service.id,
      bindingId: target.binding.id,
      triggeredByUserId: target.actor.id,
    });
    expect(execution.runbookVersionId).toBe(target.version.id);
    expect(execution.inputValues).toEqual({});
    expect(execution.resolvedTargetAgentPoolId).toBe(target.pool.id);
    expect(execution.resolvedTargetAgentId).toBeNull();
    expect(execution.triggerId).toBe(trigger.id);
    expect(
      await testPrisma.runbookSuggestion.findUnique({
        where: { id: suggestion.id },
        select: { state: true },
      })
    ).toMatchObject({ state: 'STARTED' });
  });

  it('deduplicates simultaneous trigger starts by fingerprint', async () => {
    const definition: RunbookDefinition = {
      description: 'Trigger dedupe',
      steps: [
        {
          key: 'wait',
          name: 'Wait',
          type: 'WAIT',
          riskClass: 'READ_ONLY',
          config: { durationSeconds: 0 },
        },
      ],
    };
    const target = await createAgentTarget(definition);
    await testPrisma.runbookTrigger.create({
      data: { id: target.binding.id, bindingId: target.binding.id, event: 'INCIDENT_CREATED' },
    });
    const incident = await createTestIncident('Trigger deduplication', target.service.id);
    const sourceEventId = 'same-event';
    const request = {
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
      incidentId: incident.id,
      sourceEventId,
    };
    const starts = await Promise.allSettled([
      startRunbookExecution(request),
      startRunbookExecution(request),
    ]);
    expect(starts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const triggerFingerprint = computeTriggerFingerprint({
      sourceEventId,
      bindingId: target.binding.id,
      runbookVersionId: target.version.id,
    });
    expect(await testPrisma.runbookExecution.count({ where: { triggerFingerprint } })).toBe(1);
  });

  it.each(['LOCAL_HOSTS', 'SHARED_TARGET'] as const)(
    'preserves %s targeting during safe read retries',
    async mode => {
      const target = await createAgentTarget({
        description: 'Safe retry',
        steps: [
          {
            key: 'status',
            name: 'Status',
            type: 'SYSTEMD',
            riskClass: 'READ_ONLY',
            config: { action: 'status', unit: 'api.service' },
            maxRetries: 1,
          },
        ],
      });
      await testPrisma.runbookAgentPool.update({ where: { id: target.pool.id }, data: { mode } });
      const execution = await startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
      });
      await advanceExecution(execution.id);
      const claim = (await claimAgentAttempt(target.agent.id))!;
      await fenceAgentAttempt({
        attemptId: claim.attemptId,
        agentId: target.agent.id,
        leaseToken: claim.leaseToken,
      });
      await submitAgentResult(target.agent.id, {
        attemptId: claim.attemptId,
        leaseToken: claim.leaseToken,
        status: 'FAILED',
        errorCode: 'COMMAND_FAILED',
      });
      const retry = await testPrisma.runbookStepAttempt.findFirstOrThrow({
        where: { executionStep: { executionId: execution.id }, attemptNumber: 2 },
      });
      expect(retry.targetAgentId).toBe(mode === 'LOCAL_HOSTS' ? target.agent.id : null);
      expect(retry.targetAgentPoolId).toBe(mode === 'SHARED_TARGET' ? target.pool.id : null);
    }
  );

  it('keeps a started write timeout UNKNOWN without creating another attempt', async () => {
    const target = await createAgentTarget({
      description: 'Write timeout',
      steps: [
        {
          key: 'start',
          name: 'Start',
          type: 'SYSTEMD',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { action: 'start', unit: 'api.service' },
          maxRetries: 2,
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);
    const claim = (await claimAgentAttempt(target.agent.id))!;
    await fenceAgentAttempt({
      attemptId: claim.attemptId,
      agentId: target.agent.id,
      leaseToken: claim.leaseToken,
    });
    expect(
      await submitAgentResult(target.agent.id, {
        attemptId: claim.attemptId,
        leaseToken: claim.leaseToken,
        status: 'FAILED',
        errorCode: 'COMMAND_TIMEOUT',
      })
    ).toMatchObject({ status: 'UNKNOWN' });
    expect(
      await testPrisma.runbookStepAttempt.count({
        where: { executionStep: { executionId: execution.id } },
      })
    ).toBe(1);
  });

  it('accepts direct UNKNOWN result from agent on write command timeout without retrying or dead-lettering', async () => {
    const target = await createAgentTarget({
      description: 'Write direct timeout',
      steps: [
        {
          key: 'start',
          name: 'Start',
          type: 'SYSTEMD',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { action: 'start', unit: 'api.service' },
          maxRetries: 2,
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);
    const claim = (await claimAgentAttempt(target.agent.id))!;
    await fenceAgentAttempt({
      attemptId: claim.attemptId,
      agentId: target.agent.id,
      leaseToken: claim.leaseToken,
    });
    const result = await submitAgentResult(target.agent.id, {
      attemptId: claim.attemptId,
      leaseToken: claim.leaseToken,
      status: 'UNKNOWN',
      errorCode: 'COMMAND_TIMEOUT',
      errorMessage: 'Command exceeded 30 seconds.',
      outputPreview: 'systemctl start api timed out',
    });
    expect(result).toMatchObject({ accepted: true, status: 'UNKNOWN' });

    expect(
      await testPrisma.runbookStepAttempt.count({
        where: { executionStep: { executionId: execution.id } },
      })
    ).toBe(1);

    const attempt = await testPrisma.runbookStepAttempt.findUniqueOrThrow({
      where: { id: claim.attemptId },
    });
    expect(attempt.status).toBe('UNKNOWN');
    expect(attempt.errorCode).toBe('COMMAND_TIMEOUT');
    expect(attempt.errorMessage).toContain('Command exceeded 30 seconds.');
    expect(attempt.outputPreview).toBe('systemctl start api timed out');

    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id },
    });
    expect(step.status).toBe('UNKNOWN');
    expect(step.errorCode).toBe('COMMAND_TIMEOUT');

    await advanceExecution(execution.id);
    const finalExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(finalExecution.status).toBe('FAILED');
    expect(finalExecution.failureCode).toBe('UNKNOWN_OUTCOME');
  });

  it('accepts direct UNKNOWN result from agent on write nonzero exit code without retrying', async () => {
    const target = await createAgentTarget({
      description: 'Write nonzero exit',
      steps: [
        {
          key: 'start',
          name: 'Start',
          type: 'SYSTEMD',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { action: 'start', unit: 'api.service' },
          maxRetries: 2,
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);
    const claim = (await claimAgentAttempt(target.agent.id))!;
    await fenceAgentAttempt({
      attemptId: claim.attemptId,
      agentId: target.agent.id,
      leaseToken: claim.leaseToken,
    });
    const result = await submitAgentResult(target.agent.id, {
      attemptId: claim.attemptId,
      leaseToken: claim.leaseToken,
      status: 'UNKNOWN',
      exitCode: 1,
      errorCode: 'COMMAND_FAILED',
      errorMessage: 'Command exited with 1.',
      outputPreview: 'Job for api.service failed',
    });
    expect(result).toMatchObject({ accepted: true, status: 'UNKNOWN' });

    expect(
      await testPrisma.runbookStepAttempt.count({
        where: { executionStep: { executionId: execution.id } },
      })
    ).toBe(1);

    const attempt = await testPrisma.runbookStepAttempt.findUniqueOrThrow({
      where: { id: claim.attemptId },
    });
    expect(attempt.status).toBe('UNKNOWN');
    expect(attempt.exitCode).toBe(1);
    expect(attempt.errorCode).toBe('COMMAND_FAILED');
    expect(attempt.errorMessage).toContain('Command exited with 1.');
    expect(attempt.outputPreview).toBe('Job for api.service failed');

    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id },
    });
    expect(step.status).toBe('UNKNOWN');
    expect(step.errorCode).toBe('COMMAND_FAILED');

    await advanceExecution(execution.id);
    const finalExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(finalExecution.status).toBe('FAILED');
    expect(finalExecution.failureCode).toBe('UNKNOWN_OUTCOME');
  });

  it.each(['cancel', 'deadline', 'revoke'] as const)(
    'enforces %s while the Agent is executing',
    async reason => {
      const target = await createAgentTarget({
        description: 'Active fence',
        steps: [
          {
            key: 'status',
            name: 'Status',
            type: 'SYSTEMD',
            riskClass: 'READ_ONLY',
            config: { action: 'status', unit: 'api.service' },
          },
        ],
      });
      const execution = await startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
      });
      await advanceExecution(execution.id);
      const claim = (await claimAgentAttempt(target.agent.id))!;
      const fence = {
        attemptId: claim.attemptId,
        agentId: target.agent.id,
        leaseToken: claim.leaseToken,
      };
      await fenceAgentAttempt(fence);
      if (reason === 'revoke') {
        await testPrisma.runbookAgent.update({
          where: { id: target.agent.id },
          data: { status: 'REVOKED' },
        });
        await expect(
          submitAgentResult(target.agent.id, { ...fence, status: 'SUCCEEDED' })
        ).rejects.toThrow();
      } else {
        await testPrisma.runbookExecution.update({
          where: { id: execution.id },
          data:
            reason === 'cancel'
              ? { cancelRequestedAt: new Date() }
              : { deadlineAt: new Date(Date.now() - 1) },
        });
        expect(await renewAgentAttemptLease(fence)).toMatchObject({ cancelRequested: true });
        await expect(
          submitAgentResult(target.agent.id, { ...fence, status: 'SUCCEEDED' })
        ).rejects.toThrow();
      }
    }
  );

  async function assertTerminalExecutionInvariants(executionId: string) {
    const execution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: executionId },
      include: { steps: { include: { attempts: true } } },
    });
    expect(['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'UNKNOWN']).toContain(
      execution.status
    );
    for (const step of execution.steps) {
      expect(['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'SKIPPED', 'UNKNOWN']).toContain(
        step.status
      );
      expect(['PENDING', 'READY', 'RUNNING', 'WAITING_AGENT', 'WAITING_APPROVAL']).not.toContain(
        step.status
      );
      for (const attempt of step.attempts) {
        expect(['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'UNKNOWN']).toContain(
          attempt.status
        );
        expect(['PENDING', 'CLAIMED', 'RUNNING']).not.toContain(attempt.status);
      }
    }
  }

  it('enforces terminal parent invariant: in-flight local WAIT cancelled terminates step and parent without leaving running steps', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'wait_step',
          name: 'Wait step',
          type: 'WAIT',
          riskClass: 'READ_ONLY',
          config: { durationSeconds: 120 },
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);

    const runningStep = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'wait_step' },
    });
    expect(runningStep.status).toBe('RUNNING');

    await cancelExecution(execution.id, target.actor.id, 'operator cancelled');
    await advanceExecution(execution.id);

    const cancelledExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(cancelledExecution.status).toBe('CANCELLED');

    const cancelledStep = await testPrisma.runbookExecutionStep.findUniqueOrThrow({
      where: { id: runningStep.id },
    });
    expect(cancelledStep.status).toBe('CANCELLED');

    await assertTerminalExecutionInvariants(execution.id);
  });

  it('enforces terminal parent invariant: in-flight local write HTTP cancelled transitions step to UNKNOWN and parent to CANCELLED', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'http_write',
          name: 'HTTP Write Step',
          type: 'HTTP',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { url: 'https://example.com/api/deploy', method: 'PUT' },
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });

    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'http_write' },
    });
    await testPrisma.runbookExecutionStep.update({
      where: { id: step.id },
      data: { status: 'RUNNING', startedAt: new Date() },
    });

    await cancelExecution(execution.id, target.actor.id, 'operator cancelled');
    await advanceExecution(execution.id);

    const cancelledExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(cancelledExecution.status).toBe('FAILED');
    expect(cancelledExecution.failureCode).toBe('UNKNOWN_OUTCOME');

    const updatedStep = await testPrisma.runbookExecutionStep.findUniqueOrThrow({
      where: { id: step.id },
    });
    expect(updatedStep.status).toBe('UNKNOWN');
    expect(updatedStep.errorCode).toBe('CANCELLED_WITH_UNKNOWN_OUTCOME');

    await assertTerminalExecutionInvariants(execution.id);
  });

  it('completeStep does not resurrect cancelled execution and rolls back step completion', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'step1',
          name: 'Step 1',
          type: 'MANUAL',
          riskClass: 'READ_ONLY',
          config: {},
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'step1' },
    });

    await cancelExecution(execution.id, target.actor.id);
    await advanceExecution(execution.id);

    await completeStep(execution.id, step.id, 'SUCCEEDED', 'late output');

    const finalExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(finalExecution.status).toBe('CANCELLED');

    const finalStep = await testPrisma.runbookExecutionStep.findUniqueOrThrow({
      where: { id: step.id },
    });
    expect(finalStep.status).toBe('CANCELLED');

    await assertTerminalExecutionInvariants(execution.id);
  });

  it('approveExecutionStep rolls back if execution was cancelled concurrently', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'action',
          name: 'Action',
          type: 'MANUAL',
          riskClass: 'NON_IDEMPOTENT',
          requiresApproval: true,
          config: {},
        },
      ],
    });
    const execution = await startRunbookExecution({
      triggeredByUserId: target.actor.id,
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);

    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'action' },
    });
    expect(step.status).toBe('WAITING_APPROVAL');

    await cancelExecution(execution.id, target.actor.id);
    await advanceExecution(execution.id);

    await expect(
      approveExecutionStep({
        executionId: execution.id,
        stepId: step.id,
        planDigest: 'manual:action',
        actorId: target.actor.id,
      })
    ).rejects.toThrow();

    await assertTerminalExecutionInvariants(execution.id);
  });

  it('permits a sequential workflow with more write steps than pool concurrency limit', async () => {
    const target = await createAgentTarget({
      description: 'Multi-write sequential workflow',
      steps: Array.from({ length: 6 }, (_, i) => ({
        key: `step_${i}`,
        name: `Step ${i}`,
        type: 'SYSTEMD' as const,
        riskClass: 'NON_IDEMPOTENT' as const,
        config: { action: 'restart', unit: `service-${i}.service` },
      })),
    });

    // MAX_CONCURRENT_WRITE_ACTIONS_PER_POOL is 5.
    // A single sequential runbook with 6 write steps must be admitted because at most 1 step executes at a time.
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      runbookVersionId: target.version.id,
      serviceId: target.service.id,
      bindingId: target.binding.id,
      triggeredByUserId: target.actor.id,
      triggerFingerprint: 'sequential-write-multi-step',
    });
    expect(execution.status).toBe('QUEUED');
  });

  it('concurrent race: overlapping completeStep and cancelExecution preserve terminal parent and step invariants', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'step1',
          name: 'Step 1',
          type: 'MANUAL',
          riskClass: 'READ_ONLY',
          config: {},
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'step1' },
    });

    // Advance execution and put step into RUNNING to test genuine race on an in-flight active step
    await testPrisma.runbookExecution.update({
      where: { id: execution.id },
      data: { status: 'RUNNING' },
    });
    await testPrisma.runbookExecutionStep.update({
      where: { id: step.id },
      data: { status: 'RUNNING', startedAt: new Date() },
    });

    // Fire completeStep and cancelExecution simultaneously in parallel against real PostgreSQL
    await Promise.allSettled([
      completeStep(execution.id, step.id, 'SUCCEEDED', 'concurrent output'),
      cancelExecution(execution.id, target.actor.id, 'concurrent cancellation'),
    ]);
    await advanceExecution(execution.id);

    const finalExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(['CANCELLED', 'SUCCEEDED']).toContain(finalExecution.status);
    await assertTerminalExecutionInvariants(execution.id);
  });

  it('concurrent race: overlapping approveExecutionStep and cancelExecution preserve terminal parent and step invariants', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'action',
          name: 'Action',
          type: 'MANUAL',
          riskClass: 'NON_IDEMPOTENT',
          requiresApproval: true,
          config: {},
        },
      ],
    });
    const execution = await startRunbookExecution({
      triggeredByUserId: target.actor.id,
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);

    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'action' },
    });
    expect(step.status).toBe('WAITING_APPROVAL');

    const digest = computePlanDigest({
      stepKey: step.stepKey,
      stepType: step.type,
      riskClass: step.riskClass,
      config: step.config as Record<string, unknown>,
      agentPoolId: target.pool.id,
      agentId: undefined,
      inputValues: {},
      versionChecksum: target.version.checksum,
    });

    // Fire approval and cancellation simultaneously against real PostgreSQL
    const approver = await createTestUser({ role: 'RESPONDER' });
    await Promise.allSettled([
      approveExecutionStep({
        executionId: execution.id,
        stepId: step.id,
        planDigest: digest,
        actorId: approver.id,
      }),
      cancelExecution(execution.id, target.actor.id, 'racing cancel'),
    ]);
    await advanceExecution(execution.id);

    const finalExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(['CANCELLED', 'SUCCEEDED']).toContain(finalExecution.status);
    await assertTerminalExecutionInvariants(execution.id);
  });

  it('terminalizes attempt, step, and execution when source pool authority is revoked', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'diag',
          name: 'Diagnostics',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'app.service' },
        },
      ],
    });
    await testPrisma.runbookAgent.update({
      where: { id: target.agent.id },
      data: { labels: { host: 'node-a' } },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { agentSelector: { host: 'node-a' } },
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);

    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'diag' },
    });
    expect(step.status).toBe('WAITING_AGENT');

    // Simulate deleting the source pool while step attempt is pending
    await testPrisma.runbookAgentPoolMember.deleteMany({
      where: { poolId: target.pool.id },
    });
    await testPrisma.runbookAgentPool.delete({
      where: { id: target.pool.id },
    });

    // Agent attempts to claim: should detect pool is gone, terminalize attempt + step as FAILED
    const claim = await claimAgentAttempt(target.agent.id);
    expect(claim).toBeNull();

    // Verify attempt and step were atomically terminalized
    const updatedAttempt = await testPrisma.runbookStepAttempt.findFirstOrThrow({
      where: { executionStepId: step.id },
    });
    expect(updatedAttempt.status).toBe('FAILED');
    expect(updatedAttempt.errorCode).toBe('TARGET_AUTHORITY_REVOKED');
    expect(updatedAttempt.completedAt).not.toBeNull();

    const updatedStep = await testPrisma.runbookExecutionStep.findUniqueOrThrow({
      where: { id: step.id },
    });
    expect(updatedStep.status).toBe('FAILED');
    expect(updatedStep.errorCode).toBe('TARGET_AUTHORITY_REVOKED');
    expect(updatedStep.completedAt).not.toBeNull();

    // Advance execution: should transition parent execution to FAILED, not strand in WAITING_AGENT
    await advanceExecution(execution.id);

    const finalExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(finalExecution.status).toBe('FAILED');
    expect(finalExecution.failureCode).toBe('TARGET_AUTHORITY_REVOKED');
    expect(finalExecution.completedAt).not.toBeNull();

    await assertTerminalExecutionInvariants(execution.id);
  });

  it('terminalizes pinned attempt, step, and execution when agent loses source pool membership', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'diag_pinned',
          name: 'Pinned Diagnostics',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { action: 'status', unit: 'app.service' },
        },
      ],
    });
    await testPrisma.runbookAgent.update({
      where: { id: target.agent.id },
      data: { labels: { host: 'node-b' } },
    });
    await testPrisma.serviceAutomationRule.update({
      where: { id: target.binding.id },
      data: { agentSelector: { host: 'node-b' } },
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);

    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'diag_pinned' },
    });
    expect(step.status).toBe('WAITING_AGENT');

    // Remove agent from the source pool
    await testPrisma.runbookAgentPoolMember.deleteMany({
      where: { poolId: target.pool.id, agentId: target.agent.id },
    });

    // Pinned agent attempts to claim: detects lost membership, terminalizes attempt + step as FAILED
    const claim = await claimAgentAttempt(target.agent.id);
    expect(claim).toBeNull();

    const updatedAttempt = await testPrisma.runbookStepAttempt.findFirstOrThrow({
      where: { executionStepId: step.id },
    });
    expect(updatedAttempt.status).toBe('FAILED');
    expect(updatedAttempt.errorCode).toBe('TARGET_AUTHORITY_REVOKED');
    expect(updatedAttempt.completedAt).not.toBeNull();

    const updatedStep = await testPrisma.runbookExecutionStep.findUniqueOrThrow({
      where: { id: step.id },
    });
    expect(updatedStep.status).toBe('FAILED');
    expect(updatedStep.errorCode).toBe('TARGET_AUTHORITY_REVOKED');

    await advanceExecution(execution.id);

    const finalExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(finalExecution.status).toBe('FAILED');
    expect(finalExecution.failureCode).toBe('TARGET_AUTHORITY_REVOKED');
    await assertTerminalExecutionInvariants(execution.id);
  });

  it('marks in-flight write attempt as UNKNOWN and parent execution as FAILED when cancellation requested and lease expires', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'restart_svc',
          name: 'Restart Service',
          type: 'SYSTEMD',
          riskClass: 'NON_IDEMPOTENT',
          config: { action: 'restart', unit: 'app.service' },
        },
      ],
    });
    const execution = await startRunbookExecution({
      triggeredByUserId: target.actor.id,
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });
    await advanceExecution(execution.id);

    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'restart_svc' },
    });
    expect(step.status).toBe('WAITING_APPROVAL');

    const digest = computePlanDigest({
      stepKey: step.stepKey,
      stepType: step.type,
      riskClass: step.riskClass,
      config: step.config as Record<string, unknown>,
      agentPoolId: target.pool.id,
      agentId: undefined,
      inputValues: {},
      versionChecksum: target.version.checksum,
    });

    const approver = await createTestUser({ role: 'RESPONDER' });
    await approveExecutionStep({
      executionId: execution.id,
      stepId: step.id,
      planDigest: digest,
      actorId: approver.id,
    });
    await advanceExecution(execution.id);

    const stepAfterApproval = await testPrisma.runbookExecutionStep.findUniqueOrThrow({
      where: { id: step.id },
    });
    expect(stepAfterApproval.status).toBe('WAITING_AGENT');

    const claim = await claimAgentAttempt(target.agent.id);
    expect(claim).not.toBeNull();
    expect(claim?.step.key).toBe('restart_svc');

    const claimedAttempt = await testPrisma.runbookStepAttempt.findUniqueOrThrow({
      where: { id: claim!.attemptId },
    });
    expect(claimedAttempt.status).toBe('CLAIMED');

    await fenceAgentAttempt({
      attemptId: claim!.attemptId,
      agentId: target.agent.id,
      leaseToken: claim!.leaseToken,
    });

    const runningAttempt = await testPrisma.runbookStepAttempt.findFirstOrThrow({
      where: { executionStepId: step.id },
    });
    expect(runningAttempt.status).toBe('RUNNING');

    await cancelExecution(execution.id, target.actor.id, 'Operator aborted write');

    await testPrisma.runbookStepAttempt.update({
      where: { id: runningAttempt.id },
      data: { leaseExpiresAt: new Date(Date.now() - 5000) },
    });

    await reconcileRunbooks();

    const reconciledAttempt = await testPrisma.runbookStepAttempt.findUniqueOrThrow({
      where: { id: runningAttempt.id },
    });
    expect(reconciledAttempt.status).toBe('UNKNOWN');
    expect(reconciledAttempt.errorCode).toBe('CANCEL_ACK_TIMEOUT_UNKNOWN');

    const reconciledStep = await testPrisma.runbookExecutionStep.findUniqueOrThrow({
      where: { id: step.id },
    });
    expect(reconciledStep.status).toBe('UNKNOWN');
    expect(reconciledStep.errorCode).toBe('CANCEL_ACK_TIMEOUT_UNKNOWN');

    await advanceExecution(execution.id);

    const finalExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(finalExecution.status).toBe('FAILED');
    expect(finalExecution.failureCode).toBe('UNKNOWN_OUTCOME');
  });

  it('marks in-flight local write HTTP as UNKNOWN and parent execution as FAILED on deadline timeout', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'http_write_timeout',
          name: 'HTTP Write Step Timeout',
          type: 'HTTP',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { url: 'https://example.com/api/restart', method: 'PUT' },
        },
      ],
    });
    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
    });

    const step = await testPrisma.runbookExecutionStep.findFirstOrThrow({
      where: { executionId: execution.id, stepKey: 'http_write_timeout' },
    });
    await testPrisma.runbookExecutionStep.update({
      where: { id: step.id },
      data: { status: 'RUNNING', startedAt: new Date() },
    });

    // Simulate execution deadline reached
    await testPrisma.runbookExecution.update({
      where: { id: execution.id },
      data: { deadlineAt: new Date(Date.now() - 5000) },
    });

    await advanceExecution(execution.id);

    const updatedExecution = await testPrisma.runbookExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    expect(updatedExecution.status).toBe('FAILED');
    expect(updatedExecution.failureCode).toBe('UNKNOWN_OUTCOME');
    expect(updatedExecution.completedAt).not.toBeNull();

    const updatedStep = await testPrisma.runbookExecutionStep.findUniqueOrThrow({
      where: { id: step.id },
    });
    expect(updatedStep.status).toBe('UNKNOWN');
    expect(updatedStep.errorCode).toBe('TIMED_OUT_WITH_UNKNOWN_OUTCOME');
    expect(updatedStep.completedAt).not.toBeNull();

    await assertTerminalExecutionInvariants(execution.id);
  });

  it('trips the automatic-remediation circuit breaker on repeated timeouts while permitting operator manual execution', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'auto_step',
          name: 'Auto Remediation Step',
          type: 'SYSTEMD',
          riskClass: 'IDEMPOTENT_WRITE',
          config: { action: 'start', unit: 'app.service' },
        },
      ],
    });

    // Create 3 timed-out executions for this service within the 15-minute window
    for (let i = 0; i < 3; i++) {
      const exec = await startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
      });
      await testPrisma.runbookExecutionStep.updateMany({
        where: { executionId: exec.id },
        data: { status: 'CANCELLED', completedAt: new Date() },
      });
      await testPrisma.runbookExecution.update({
        where: { id: exec.id },
        data: {
          status: 'TIMED_OUT',
          completedAt: new Date(),
          failureCode: 'EXECUTION_TIMEOUT',
        },
      });
    }

    // 4th automatic run (no triggeredByUserId) should be rejected by the circuit breaker
    await expect(
      startRunbookExecution({
        runbookId: target.runbook.id,
        bindingId: target.binding.id,
        serviceId: target.service.id,
      })
    ).rejects.toThrow(/AUTOMATION_CIRCUIT_OPEN: recent runbook failures require operator review/);

    // Operator manual execution (with triggeredByUserId) should bypass the circuit breaker and succeed
    const manualExecution = await startRunbookExecution({
      runbookId: target.runbook.id,
      bindingId: target.binding.id,
      serviceId: target.service.id,
      triggeredByUserId: target.actor.id,
    });
    expect(manualExecution).toBeDefined();
    expect(manualExecution.id).toBeDefined();
    expect(manualExecution.triggeredByUserId).toBe(target.actor.id);
  });

  it('executes incident-linked runbook through preview and orchestrator with service boundary and agent target', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Check service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: {
            unit: 'nginx.service',
            action: 'status',
          },
        },
      ],
    });

    const incident = await createTestIncident('Incident linked execution', target.service.id);

    // Resolve service boundary and binding like the v2 API endpoint
    const binding = await testPrisma.serviceAutomationRule.findFirst({
      where: {
        runbookId: target.runbook.id,
        serviceId: incident.serviceId,
        enabled: true,
      },
    });
    expect(binding).toBeDefined();

    const preview = await previewRunbookExecution({
      runbookId: target.runbook.id,
      runbookVersionId: target.version.id,
      serviceId: incident.serviceId,
      bindingId: binding!.id,
      incidentId: incident.id,
      triggeredByUserId: target.actor.id,
    });

    expect(preview.digest).toBeDefined();
    expect(preview.authorizationToken).toBeDefined();

    const execution = await startRunbookExecution({
      runbookId: target.runbook.id,
      runbookVersionId: target.version.id,
      serviceId: incident.serviceId,
      bindingId: binding!.id,
      incidentId: incident.id,
      triggeredByUserId: target.actor.id,
      expectedPlanDigest: preview.digest,
      previewAuthorizationToken: preview.authorizationToken,
    });

    expect(execution.id).toBeDefined();
    expect(execution.serviceId).toBe(incident.serviceId);
    expect(execution.bindingId).toBe(binding!.id);
    expect(execution.incidentId).toBe(incident.id);
    expect(execution.resolvedTargetAgentPoolId).toBe(target.pool.id);

    // Advancing step claims agent attempt
    await advanceExecution(execution.id);
    const claim = await claimAgentAttempt(target.agent.id);
    expect(claim).not.toBeNull();
    expect(claim?.executionId).toBe(execution.id);
  });

  it('executes incident-linked runbook via v2 REST API route with bearer token authentication and idempotency against real PostgreSQL', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Check service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: {
            unit: 'nginx.service',
            action: 'status',
          },
        },
      ],
    });

    const incident = await createTestIncident('REST API incident runbook', target.service.id);

    // Create an API key with runbooks:execute and runbooks:read scopes for a responder user
    const responder = await createTestUser({ role: 'RESPONDER' });
    const rawToken = `ok_test_${randomUUID().replace(/-/g, '')}`;
    await testPrisma.apiKey.create({
      data: {
        name: 'Runbook API Key',
        prefix: rawToken.slice(0, 12),
        tokenHash: hashTokenV2(rawToken),
        // Incident-linked execution also reads the incident, so incidents:read is required.
        scopes: ['runbooks:read', 'runbooks:execute', 'incidents:read'],
        userId: responder.id,
      },
    });

    const idempotencyKey = `idem-${randomUUID()}`;

    // 1. Initial execution request
    const request = new NextRequest(
      `http://localhost:3000/api/v2/runbooks/${target.runbook.id}/execute`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${rawToken}`,
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({
          incidentId: incident.id,
          serviceId: target.service.id,
        }),
      }
    );

    const response = await executeRunbookV2Route(request, {
      params: Promise.resolve({ id: target.runbook.id }),
    });

    expect(response.status).toBe(202);
    const body = await response.json();
    expect(body.data).toBeDefined();
    expect(body.data.executionId).toBeDefined();
    expect(body.data.status).toBe('QUEUED');
    expect(body.data.runbookId).toBe(target.runbook.id);
    expect(body.data.incidentId).toBe(incident.id);
    expect(body.data.serviceId).toBe(target.service.id);

    // Verify execution record in database
    const dbExecution = await testPrisma.runbookExecution.findUnique({
      where: { id: body.data.executionId },
    });
    expect(dbExecution).not.toBeNull();
    expect(dbExecution?.serviceId).toBe(target.service.id);
    expect(dbExecution?.incidentId).toBe(incident.id);
    expect(dbExecution?.bindingId).toBe(target.binding.id);

    // 2. Idempotent replay with same idempotency key
    const replayRequest = new NextRequest(
      `http://localhost:3000/api/v2/runbooks/${target.runbook.id}/execute`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${rawToken}`,
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({
          incidentId: incident.id,
          serviceId: target.service.id,
        }),
      }
    );

    const replayResponse = await executeRunbookV2Route(replayRequest, {
      params: Promise.resolve({ id: target.runbook.id }),
    });

    expect(replayResponse.status).toBe(202);
    expect(replayResponse.headers.get('idempotency-replayed')).toBe('true');
    const replayBody = await replayResponse.json();
    expect(replayBody.data.executionId).toBe(body.data.executionId);

    // 3. Complete agent lifecycle: advance execution, claim attempt, submit agent command result
    await advanceExecution(body.data.executionId);
    const claim = await claimAgentAttempt(target.agent.id);
    expect(claim).not.toBeNull();
    expect(claim?.executionId).toBe(body.data.executionId);

    await fenceAgentAttempt({
      attemptId: claim!.attemptId,
      agentId: target.agent.id,
      leaseToken: claim!.leaseToken,
    });

    await submitAgentResult(target.agent.id, {
      attemptId: claim!.attemptId,
      leaseToken: claim!.leaseToken,
      producedAt: new Date().toISOString(),
      status: 'SUCCEEDED',
      exitCode: 0,
    });

    await advanceExecution(body.data.executionId);

    const completedExecution = await testPrisma.runbookExecution.findUnique({
      where: { id: body.data.executionId },
    });
    expect(completedExecution?.status).toBe('SUCCEEDED');
    expect(completedExecution?.completedAt).not.toBeNull();
  });

  it('rejects incident-linked runbook execution with 403 when the token lacks incidents:read, creating no execution', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Check service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: { unit: 'nginx.service', action: 'status' },
        },
      ],
    });
    const incident = await createTestIncident('Scope-limited runbook execution', target.service.id);
    const responder = await createTestUser({ role: 'RESPONDER' });
    const rawToken = `ok_test_${randomUUID().replace(/-/g, '')}`;
    await testPrisma.apiKey.create({
      data: {
        name: 'Runbook Only Key',
        prefix: rawToken.slice(0, 12),
        tokenHash: hashTokenV2(rawToken),
        scopes: ['runbooks:read', 'runbooks:execute'],
        userId: responder.id,
      },
    });

    const response = await executeRunbookV2Route(
      new NextRequest(`http://localhost:3000/api/v2/runbooks/${target.runbook.id}/execute`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${rawToken}`,
          'idempotency-key': `idem-${randomUUID()}`,
        },
        body: JSON.stringify({ incidentId: incident.id, serviceId: target.service.id }),
      }),
      { params: Promise.resolve({ id: target.runbook.id }) }
    );

    expect(response.status).toBe(403);
    const executions = await testPrisma.runbookExecution.count({
      where: { incidentId: incident.id },
    });
    expect(executions).toBe(0);
  });

  it('serves runbook execution over real HTTP server with Bearer auth, agent claim, and terminal verification', async () => {
    const target = await createAgentTarget({
      steps: [
        {
          key: 'status',
          name: 'Check service status',
          type: 'SYSTEMD',
          riskClass: 'READ_ONLY',
          config: {
            unit: 'nginx.service',
            action: 'status',
          },
        },
      ],
    });

    const incident = await createTestIncident('HTTP server runbook execution', target.service.id);
    const responder = await createTestUser({ role: 'RESPONDER' });
    const rawToken = `ok_test_${randomUUID().replace(/-/g, '')}`;
    await testPrisma.apiKey.create({
      data: {
        name: 'HTTP Server API Key',
        prefix: rawToken.slice(0, 12),
        tokenHash: hashTokenV2(rawToken),
        // Incident-linked execution also reads the incident, so incidents:read is required.
        scopes: ['runbooks:read', 'runbooks:execute', 'incidents:read'],
        userId: responder.id,
      },
    });

    // Set up real Node.js HTTP server on ephemeral port
    const server = createServer(async (nodeReq, nodeRes) => {
      try {
        let bodyBuffer = '';
        for await (const chunk of nodeReq) {
          bodyBuffer += chunk;
        }

        const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${nodeReq.url}`;
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(nodeReq.headers)) {
          if (v) headers[k] = Array.isArray(v) ? v.join(', ') : v;
        }

        const nextReq = new NextRequest(url, {
          method: nodeReq.method,
          headers,
          body: bodyBuffer || undefined,
        });

        const routeRes = await executeRunbookV2Route(nextReq, {
          params: Promise.resolve({ id: target.runbook.id }),
        });

        nodeRes.writeHead(routeRes.status, Object.fromEntries(routeRes.headers.entries()));
        nodeRes.end(await routeRes.text());
      } catch {
        nodeRes.writeHead(500, { 'content-type': 'application/json' });
        nodeRes.end(JSON.stringify({ error: 'Internal test server error' }));
      }
    });

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const serverUrl = `http://127.0.0.1:${port}/api/v2/runbooks/${target.runbook.id}/execute`;

    try {
      const idempotencyKey = `idem-http-${randomUUID()}`;

      // Invoke route over actual TCP / HTTP socket
      const res = await fetch(serverUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${rawToken}`,
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({
          incidentId: incident.id,
          serviceId: target.service.id,
        }),
      });

      expect(res.status).toBe(202);
      const resJson = (await res.json()) as { data: { executionId: string; status: string } };
      expect(resJson.data.executionId).toBeDefined();
      expect(resJson.data.status).toBe('QUEUED');

      const executionId = resJson.data.executionId;

      // Exercise full agent dispatch and completion lifecycle
      await advanceExecution(executionId);
      const claim = await claimAgentAttempt(target.agent.id);
      expect(claim).not.toBeNull();
      expect(claim?.executionId).toBe(executionId);

      await fenceAgentAttempt({
        attemptId: claim!.attemptId,
        agentId: target.agent.id,
        leaseToken: claim!.leaseToken,
      });

      await submitAgentResult(target.agent.id, {
        attemptId: claim!.attemptId,
        leaseToken: claim!.leaseToken,
        producedAt: new Date().toISOString(),
        status: 'SUCCEEDED',
        exitCode: 0,
      });

      await advanceExecution(executionId);

      // Verify database reflects SUCCEEDED state
      const dbRecord = await testPrisma.runbookExecution.findUnique({
        where: { id: executionId },
      });
      expect(dbRecord?.status).toBe('SUCCEEDED');
      expect(dbRecord?.completedAt).not.toBeNull();
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close(err => (err ? reject(err) : resolve()))
      );
    }
  });
  it.each([true, false])(
    'honors HTTP parameter contracts without silent input changes (bound: %s)',
    async bound => {
      const { runbook, version } = await createPublishedRunbook(
        {
          steps: [
            {
              key: 'wait',
              name: 'Wait',
              type: 'WAIT',
              riskClass: 'READ_ONLY',
              config: { durationSeconds: 0 },
            },
          ],
        },
        [{ key: 'environment', label: 'Environment', type: 'STRING', required: true, sequence: 0 }]
      );
      const service = await createTestService('Parameter contract');
      const actor = await createTestUser({ role: 'RESPONDER' });
      const binding = bound
        ? await testPrisma.serviceAutomationRule.create({
            data: {
              serviceId: service.id,
              runbookId: runbook.id,
              runbookVersionId: version.id,
              versionStrategy: 'PINNED',
              mode: 'MANUAL',
              inputValues: { environment: 'production' },
            },
          })
        : null;
      const token = `ok_test_${randomUUID().replace(/-/g, '')}`;
      await testPrisma.apiKey.create({
        data: {
          name: 'Parameter HTTP fixture',
          prefix: token.slice(0, 12),
          tokenHash: hashTokenV2(token),
          scopes: ['runbooks:read', 'runbooks:execute'],
          userId: actor.id,
        },
      });
      const server = createServer(async (req, res) => {
        try {
          let body = '';
          for await (const chunk of req) body += String(chunk);
          const headers = Object.fromEntries(
            Object.entries(req.headers).flatMap(([key, value]) =>
              value ? [[key, Array.isArray(value) ? value.join(', ') : value]] : []
            )
          );
          const response = await executeRunbookV2Route(
            new NextRequest(
              `http://127.0.0.1:${(server.address() as AddressInfo).port}${req.url}`,
              { method: 'POST', headers, body }
            ),
            { params: Promise.resolve({ id: runbook.id }) }
          );
          res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
          res.end(await response.text());
        } catch {
          res.writeHead(500);
          res.end('Fixture error');
        }
      });
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v2/runbooks/${runbook.id}/execute`;
      const send = (parameters?: Record<string, unknown>) =>
        fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${token}`,
            'idempotency-key': randomUUID(),
          },
          body: JSON.stringify({
            ...(binding ? { bindingId: binding.id } : {}),
            ...(parameters ? { parameters } : {}),
          }),
        });
      try {
        // Bound overrides are rejected even when well typed. Unbound inputs must satisfy the published schema.
        const invalid = await send(bound ? { environment: 'staging' } : { environment: 42 });
        expect(invalid.status).toBe(400);
        if (bound)
          expect((await invalid.json()).detail).toContain('Service rules use their saved inputs');
        expect(await testPrisma.runbookExecution.count()).toBe(0);
        const valid = await send(bound ? undefined : { environment: 'staging' });
        expect(valid.status).toBe(202);
        const payload = (await valid.json()) as { data: { executionId: string } };
        const execution = await testPrisma.runbookExecution.findUniqueOrThrow({
          where: { id: payload.data.executionId },
        });
        expect(execution.inputValues).toEqual({ environment: bound ? 'production' : 'staging' });
        expect(execution.bindingId).toBe(binding?.id ?? null);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close(error => (error ? reject(error) : resolve()))
        );
      }
    }
  );
});
