import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computePlanDigest } from '@/lib/runbooks/definition';
import { RunbookSelfApprovalNotAllowedError } from '@/lib/runbooks/errors';

const mocks = vi.hoisted(() => ({
  tx: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    customRole: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    runbookExecutionStep: { findFirst: vi.fn(), updateMany: vi.fn() },
    runbookExecution: { updateMany: vi.fn() },
  },
  revokeAllRegisteredSessions: vi.fn(),
  userUpdate: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  default: {
    user: { update: mocks.userUpdate },
    $transaction: async (callback: (tx: typeof mocks.tx) => unknown) => callback(mocks.tx),
  },
}));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/session-security-projection', () => ({
  invalidateSessionSecurityProjection: vi.fn(),
  invalidateSessionSecurityProjections: vi.fn(),
}));
vi.mock('@/lib/session-registry', () => ({
  revokeAllRegisteredSessions: mocks.revokeAllRegisteredSessions,
}));

import { archiveCustomRole, assignCustomRole, saveCustomRole } from '@/lib/access/admin';
import { DEFAULT_ACCESS_CONTROL_SETTINGS } from '@/lib/access/settings';
import { approveExecutionStep } from '@/lib/runbooks/orchestrator';
import { revokeUserSessions } from '@/lib/auth';

describe('Urgent security hardening guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.user.findUnique.mockResolvedValue({ role: 'RESPONDER', status: 'ACTIVE' });
  });

  it('defaults break-glass emergency access to disabled', () => {
    expect(DEFAULT_ACCESS_CONTROL_SETTINGS.breakGlassEnabled).toBe(false);
  });

  it('blocks custom-role self-assignment and temporary-admin role mutations', async () => {
    await expect(assignCustomRole('user-1', 'user-1', 'role-1')).rejects.toMatchObject({
      code: 'AUTHORIZATION_DENIED',
    });

    await expect(assignCustomRole('jit-1', 'user-2', 'role-1')).rejects.toMatchObject({
      code: 'AUTHORIZATION_DENIED',
    });
    expect(mocks.tx.user.update).not.toHaveBeenCalled();

    await expect(
      saveCustomRole('jit-1', { name: 'Backdoor', capabilities: ['runbook.execute'] })
    ).rejects.toMatchObject({ code: 'AUTHORIZATION_DENIED' });
    expect(mocks.tx.customRole.create).not.toHaveBeenCalled();

    await expect(archiveCustomRole('jit-1', 'role-1')).rejects.toMatchObject({
      code: 'AUTHORIZATION_DENIED',
    });
    expect(mocks.tx.customRole.update).not.toHaveBeenCalled();
  });

  it('blocks a user from approving a runbook step they initiated', async () => {
    const step = {
      id: 'step-1',
      stepKey: 'restart',
      name: 'Restart',
      type: 'APPROVAL' as const,
      riskClass: 'IDEMPOTENT_WRITE' as const,
      config: {},
      status: 'WAITING_APPROVAL',
      execution: {
        definitionChecksum: 'checksum-1',
        inputValues: {},
        resolvedTargetAgentId: null,
        resolvedTargetAgentPoolId: null,
        incidentId: null,
        triggeredByUserId: 'user-1',
      },
    };
    mocks.tx.runbookExecutionStep.findFirst.mockResolvedValue(step);
    const planDigest = computePlanDigest({
      stepKey: step.stepKey,
      stepType: step.type,
      riskClass: step.riskClass,
      config: {},
      inputValues: {},
      versionChecksum: step.execution.definitionChecksum,
    });

    await expect(
      approveExecutionStep({
        executionId: 'exec-1',
        stepId: 'step-1',
        planDigest,
        actorId: 'user-1',
      })
    ).rejects.toThrow(RunbookSelfApprovalNotAllowedError);
    expect(mocks.tx.runbookExecutionStep.updateMany).not.toHaveBeenCalled();
  });

  it('revokes stored session records when revoking user sessions', async () => {
    mocks.userUpdate.mockResolvedValue({ id: 'user-1' });
    mocks.revokeAllRegisteredSessions.mockResolvedValue(2);

    await revokeUserSessions('user-1');

    expect(mocks.userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
      })
    );
    expect(mocks.revokeAllRegisteredSessions).toHaveBeenCalledWith('user-1');
  });
});
