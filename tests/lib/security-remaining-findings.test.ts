import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  auditCreate: vi.fn(),
  userFindUnique: vi.fn(),
  resolveStatusPage: vi.fn(),
  verifyStatusAuthTicket: vi.fn(),
  createStatusSessionToken: vi.fn(),
  getAppUrl: vi.fn(),
  queryRaw: vi.fn(),
  certifyNotificationControlPlane: vi.fn(),
  stepFindFirst: vi.fn(),
  stepFindUnique: vi.fn(),
  execFindUniqueOrThrow: vi.fn(),
  execFindUnique: vi.fn(),
  stepUpdateMany: vi.fn(),
  txExecUpdateMany: vi.fn(),
  txStepUpdateMany: vi.fn(),
  backgroundJobCreate: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  default: {
    auditLog: { create: mocks.auditCreate },
    user: { findUnique: mocks.userFindUnique },
    $queryRaw: mocks.queryRaw,
    $transaction: async (callback: (tx: unknown) => unknown) =>
      callback({
        runbookExecutionStep: {
          findUnique: mocks.stepFindUnique,
          updateMany: mocks.txStepUpdateMany,
        },
        runbookExecution: { updateMany: mocks.txExecUpdateMany },
        backgroundJob: { create: mocks.backgroundJobCreate },
      }),
    runbookExecutionStep: {
      findFirst: mocks.stepFindFirst,
      findUnique: mocks.stepFindUnique,
      updateMany: mocks.stepUpdateMany,
    },
    runbookExecution: {
      findUnique: mocks.execFindUnique,
      findUniqueOrThrow: mocks.execFindUniqueOrThrow,
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  },
}));
vi.mock('@/lib/status-page-resolver', () => ({
  resolveStatusPage: mocks.resolveStatusPage,
}));
vi.mock('@/lib/status-pages/status-auth', () => ({
  verifyStatusAuthTicket: mocks.verifyStatusAuthTicket,
  createStatusSessionToken: mocks.createStatusSessionToken,
  STATUS_SESSION_COOKIE_NAME: 'ok_status_session',
}));
vi.mock('@/lib/app-config', () => ({ getAppUrl: mocks.getAppUrl }));
vi.mock('@/lib/provider-admission', () => ({
  certifyNotificationControlPlane: mocks.certifyNotificationControlPlane,
}));
vi.mock('@/lib/intelligence/metrics', () => ({
  getIntelligenceHealthCheck: () => ({ status: 'disabled' }),
}));

import { GET as statusAuthCallback } from '@/app/status-auth/callback/route';
import { GET as healthGet } from '@/app/api/health/route';
import { emitAuditEvent } from '@/lib/audit';
import { extractIntegrationKeyCandidates } from '@/lib/integrations/auth';
import { extractWebhookProvidedSecret } from '@/app/api/jira/webhook/handler';
import { advanceExecution } from '@/lib/runbooks/orchestrator';

describe('Remaining security review findings', () => {
  const originalDisableQuery = process.env.DISABLE_QUERY_PARAM_CREDENTIALS;
  const originalScrapeToken = process.env.PROMETHEUS_SCRAPE_TOKEN;
  const originalHealthCacheMs = process.env.HEALTH_READINESS_CACHE_MS;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPSKNIGHT_PROCESS_ROLE = 'http';
    process.env.OPSKNIGHT_INGESTION_MODE = 'sync';
    mocks.getAppUrl.mockResolvedValue('https://ops.example.com');
    mocks.resolveStatusPage.mockResolvedValue({ id: 'page-1' });
    mocks.verifyStatusAuthTicket.mockResolvedValue({ userId: 'u-1' });
    mocks.createStatusSessionToken.mockResolvedValue('status-tok');
    mocks.queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    mocks.certifyNotificationControlPlane.mockResolvedValue(undefined);
    mocks.userFindUnique.mockResolvedValue({ email: 'u@example.com', name: 'User' });
    mocks.auditCreate.mockResolvedValue({ id: 'audit-1' });
  });

  afterEach(() => {
    if (originalDisableQuery === undefined) delete process.env.DISABLE_QUERY_PARAM_CREDENTIALS;
    else process.env.DISABLE_QUERY_PARAM_CREDENTIALS = originalDisableQuery;
    if (originalScrapeToken === undefined) delete process.env.PROMETHEUS_SCRAPE_TOKEN;
    else process.env.PROMETHEUS_SCRAPE_TOKEN = originalScrapeToken;
    if (originalHealthCacheMs === undefined) delete process.env.HEALTH_READINESS_CACHE_MS;
    else process.env.HEALTH_READINESS_CACHE_MS = originalHealthCacheMs;
  });

  it('blocks backslash open redirects in status-auth callback', async () => {
    const req = new NextRequest(
      'https://status.example.com/status-auth/callback?ticket=valid&returnTo=%2F%5Cevil.com'
    );
    const res = await statusAuthCallback(req);
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://status.example.com/');
  });

  it('redacts version and instance diagnostics from unauthenticated /api/health responses', async () => {
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'scrape-secret-123';
    process.env.HEALTH_READINESS_CACHE_MS = '0';
    const anonRes = await healthGet(new NextRequest('http://localhost/api/health?mode=readiness'));
    const anonBody = await anonRes.json();
    expect(anonBody.version).toBeUndefined();
    expect(anonBody.deploymentId).toBeUndefined();
    expect(anonBody.instanceId).toBeUndefined();

    const authRes = await healthGet(
      new NextRequest('http://localhost/api/health?mode=readiness', {
        headers: { authorization: 'Bearer scrape-secret-123' },
      })
    );
    const authBody = await authRes.json();
    expect(authBody.version).toBeDefined();
    expect(authBody.deploymentId).toBeDefined();
  });

  it('writes a deterministic SHA-256 integrityHash into audit event details', async () => {
    await emitAuditEvent({
      action: 'test.event',
      source: 'UI',
      target: { type: 'USER', id: 'u-1' },
      actor: { type: 'USER', id: 'u-1' },
      occurredAt: new Date('2026-12-23T00:00:00.000Z'),
      requestId: 'req-1',
    });
    const created = mocks.auditCreate.mock.calls[0]?.[0]?.data?.details as Record<string, unknown>;
    expect(created.integrityHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('supports disabling URL query-parameter credentials across integrations and Jira webhooks', () => {
    process.env.DISABLE_QUERY_PARAM_CREDENTIALS = 'true';
    const req = new NextRequest('https://ops.example.com/api/integrations/webhook?key=secret-123');
    expect(extractIntegrationKeyCandidates(req)).toEqual([]);

    const jiraReq = new NextRequest('https://ops.example.com/api/jira/webhook?secret=jira-123');
    expect(extractWebhookProvidedSecret(jiraReq)).toBeNull();
  });

  it('rejects automated HTTP runbook steps whose hostname is templated by inputs', async () => {
    const step = {
      id: 'step-1',
      executionId: 'exec-1',
      type: 'HTTP',
      status: 'READY',
      sequence: 0,
      requiresApproval: false,
      approvedAt: null,
      config: { url: 'https://{{host}}/hook', headers: { Authorization: 'Bearer secret' } },
    };
    const execRecord = {
      id: 'exec-1',
      status: 'RUNNING',
      deadlineAt: new Date(Date.now() + 60_000),
      inputValues: { host: 'attacker.example' },
      triggeredByType: 'TRIGGER',
      steps: [step],
    };
    mocks.execFindUnique.mockResolvedValue(execRecord);
    mocks.execFindUniqueOrThrow.mockResolvedValue(execRecord);
    mocks.stepFindFirst.mockResolvedValue(step);
    mocks.stepFindUnique.mockResolvedValue({ ...step, attemptCount: 0, maxAttempts: 1 });
    mocks.txStepUpdateMany.mockResolvedValue({ count: 1 });

    await advanceExecution('exec-1');
    expect(mocks.txStepUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: expect.stringContaining(
            'Automated runbook executions cannot use input-templated hostnames in HTTP steps.'
          ),
        }),
      })
    );
    expect(mocks.stepUpdateMany).not.toHaveBeenCalled();
  });
});
