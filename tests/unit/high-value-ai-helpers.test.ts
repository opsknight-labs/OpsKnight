// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildIncidentSmartJumpHref,
  parseIncidentSmartQuery,
} from '@/lib/incidents/smart-query';
import { encodeListCursor } from '@/lib/intelligence/lists/contract';
import {
  buildDeterministicResolutionDraft,
  draftIncidentResolutionNote,
} from '@/lib/intelligence/helpers/resolution-draft';
import { prioritizeActionItems } from '@/lib/intelligence/helpers/action-items-prioritize';
import {
  explainChangeDetailRisk,
  explainChangesRisk,
} from '@/lib/intelligence/helpers/change-risk-explain';
import type { AuthorizationActor } from '@/lib/authorization-policy';

const mocks = vi.hoisted(() => ({
  opsHelpersOn: vi.fn<() => Promise<boolean>>(),
  phraseOnDemand: vi.fn(),
  recurredActionItemIds: vi.fn(),
  changeReadWhere: vi.fn(),
  listChangesForActor: vi.fn(),
  getChangeFollowers: vi.fn(),
  incidentFindFirst: vi.fn(),
  incidentNoteFindMany: vi.fn(),
  runbookExecutionFindMany: vi.fn(),
  changeEventFindMany: vi.fn(),
  changeEventFindFirst: vi.fn(),
  actionItemFindMany: vi.fn(),
}));

vi.mock('@/lib/intelligence/helpers/on-demand', () => ({
  opsHelpersOn: mocks.opsHelpersOn,
  phraseOnDemand: mocks.phraseOnDemand,
}));

vi.mock('@/lib/intelligence/helpers/action-item-suggest-loader', () => ({
  recurredActionItemIds: mocks.recurredActionItemIds,
}));

vi.mock('@/lib/intelligence/lists/changes', () => ({
  changeReadWhere: mocks.changeReadWhere,
  listChangesForActor: mocks.listChangesForActor,
}));

vi.mock('@/lib/intelligence/changes/followers', () => ({
  FOLLOW_WINDOW_MINUTES: 120,
  getChangeFollowers: mocks.getChangeFollowers,
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    incident: { findFirst: mocks.incidentFindFirst },
    incidentNote: { findMany: mocks.incidentNoteFindMany },
    runbookExecution: { findMany: mocks.runbookExecutionFindMany },
    changeEvent: {
      findMany: mocks.changeEventFindMany,
      findFirst: mocks.changeEventFindFirst,
    },
    actionItem: { findMany: mocks.actionItemFindMany },
  },
}));

const activeAdmin: AuthorizationActor = {
  id: 'user-1',
  role: 'ADMIN',
  status: 'ACTIVE',
  teamIds: [],
};

const inactiveActor: AuthorizationActor = {
  id: 'user-2',
  role: 'RESPONDER',
  status: 'DISABLED',
  teamIds: [],
};

describe('parseIncidentSmartQuery', () => {
  const catalog = {
    teams: [
      { id: 'team-core', name: 'Core Platform' },
      { id: 'team-pay', name: 'Payments' },
    ],
    services: [
      { id: 'svc-checkout', name: 'Checkout' },
      { id: 'svc-checkout-api', name: 'Checkout API' },
    ],
  };

  it('parses structured priority, assignee, status, team, service, and leftover search keywords', () => {
    const parsed = parseIncidentSmartQuery('p1 unassigned active Checkout API redis timeout', catalog);
    expect(parsed.filters).toEqual({
      serviceId: 'svc-checkout-api',
      priority: 'P1',
      assignee: 'unassigned',
      filter: 'all_open',
      search: 'redis timeout',
    });
    expect(parsed.structuredCount).toBe(4);
    expect(parsed.chips).toEqual([
      'Service: Checkout API',
      'P1 Critical',
      'Unassigned',
      'Active',
      'Search: redis timeout',
    ]);

    const href = buildIncidentSmartJumpHref(parsed.filters);
    const url = new URL(href, 'http://localhost');
    expect(url.pathname).toBe('/incidents');
    expect(url.searchParams.get('serviceId')).toBe('svc-checkout-api');
    expect(url.searchParams.get('priority')).toBe('P1');
    expect(url.searchParams.get('assignee')).toBe('unassigned');
    expect(url.searchParams.get('filter')).toBe('all_open');
    expect(url.searchParams.get('search')).toBe('redis timeout');
  });

  it('handles multi-word phrases and drops filler joiners when nothing matches', () => {
    const mine = parseIncidentSmartQuery('high major in my teams', catalog);
    expect(mine.filters).toEqual({
      teamId: 'mine',
      urgency: 'HIGH',
      major: 'true',
    });

    const fillerOnly = parseIncidentSmartQuery('in on for', catalog);
    expect(fillerOnly.filters).toEqual({});
    expect(fillerOnly.chips).toEqual([]);
  });
});

describe('resolution draft helper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.changeReadWhere.mockReturnValue({});
  });

  it('builds a deterministic resolution draft from timeline facts', () => {
    const text = buildDeterministicResolutionDraft({
      title: 'Checkout 502 spike',
      serviceName: 'Checkout API',
      durationMinutes: 14,
      notes: ['Rolled back canary deployment to v2.4.1'],
      runbooks: [{ name: 'Flush Edge Cache', status: 'SUCCEEDED' }],
      recentChanges: [],
    });
    expect(text).toContain('Resolved "Checkout 502 spike" on Checkout API after 14m.');
    expect(text).toContain('Executed runbook: Flush Edge Cache.');
    expect(text).toContain('Operator notes: Rolled back canary deployment to v2.4.1.');

    const emptyTimeline = buildDeterministicResolutionDraft({
      title: 'Redis spike',
      serviceName: 'Cache',
      durationMinutes: 9,
      notes: [],
      runbooks: [],
      recentChanges: [],
    });
    expect(emptyTimeline).toContain('No responder notes, runbooks, or preceding changes were recorded');
    expect(emptyTimeline).not.toContain('monitoring metrics stabilized');

    const withChangeOnly = buildDeterministicResolutionDraft({
      title: 'Redis spike',
      serviceName: 'Cache',
      durationMinutes: 9,
      notes: [],
      runbooks: [],
      recentChanges: [{ summary: 'Bump ttl config', version: 'v1.2.0' }],
    });
    expect(withChangeOnly).toContain('Preceding change recorded: Bump ttl config (v1.2.0).');
    expect(withChangeOnly).not.toContain('Investigated recent change');
  });

  it('returns 0-token timeline draft when AI helpers are off and AI draft when enabled', async () => {
    const now = new Date('2026-12-01T12:20:00Z');
    mocks.incidentFindFirst.mockResolvedValue({
      id: 'inc-1',
      title: 'Database pool exhausted',
      createdAt: new Date('2026-12-01T12:00:00Z'),
      serviceId: 'svc-1',
      service: { name: 'Orders DB' },
    });
    mocks.incidentNoteFindMany.mockResolvedValue([{ content: 'Raised pool max size to 200' }]);
    mocks.runbookExecutionFindMany.mockResolvedValue([]);
    mocks.changeEventFindMany.mockResolvedValue([]);

    mocks.opsHelpersOn.mockResolvedValue(false);
    const offline = await draftIncidentResolutionNote(activeAdmin, 'inc-1', now);
    expect(offline).toEqual({
      ok: true,
      source: 'timeline',
      text: expect.stringContaining('Raised pool max size to 200'),
    });
    expect(mocks.phraseOnDemand).not.toHaveBeenCalled();

    mocks.opsHelpersOn.mockResolvedValue(true);
    mocks.phraseOnDemand.mockResolvedValue(
      'Resolved database pool exhaustion on Orders DB in 20m by increasing pool capacity to 200.'
    );
    const aiResult = await draftIncidentResolutionNote(activeAdmin, 'inc-1', now);
    expect(aiResult).toEqual({
      ok: true,
      source: 'ai',
      text: 'Resolved database pool exhaustion on Orders DB in 20m by increasing pool capacity to 200.',
    });
    expect(mocks.phraseOnDemand).toHaveBeenCalledWith(
      activeAdmin,
      expect.objectContaining({
        feature: 'incidents.resolution-draft',
        dataClass: 'PERSONAL',
      })
    );
  });

  it('rejects inactive actors gracefully without hitting prisma', async () => {
    const result = await draftIncidentResolutionNote(inactiveActor, 'inc-1');
    expect(result).toEqual({
      ok: false,
      message: 'Active session required to draft resolution notes.',
    });
    expect(mocks.incidentFindFirst).not.toHaveBeenCalled();
  });

  it('scopes change-event lookups using changeReadWhere and omits changes when access is null', async () => {
    const now = new Date('2026-12-01T12:20:00Z');
    mocks.incidentFindFirst.mockResolvedValue({
      id: 'inc-1',
      title: 'Edge latency',
      createdAt: new Date('2026-12-01T12:00:00Z'),
      serviceId: 'svc-other',
      service: { name: 'Other Team Service' },
    });
    mocks.incidentNoteFindMany.mockResolvedValue([]);
    mocks.runbookExecutionFindMany.mockResolvedValue([]);
    mocks.opsHelpersOn.mockResolvedValue(false);

    mocks.changeReadWhere.mockReturnValue({ service: { teamId: { in: ['team-1'] } } });
    mocks.changeEventFindMany.mockResolvedValue([]);
    await draftIncidentResolutionNote(activeAdmin, 'inc-1', now);
    expect(mocks.changeEventFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            expect.objectContaining({ serviceId: 'svc-other' }),
            { service: { teamId: { in: ['team-1'] } } },
          ],
        },
      })
    );

    vi.clearAllMocks();
    mocks.incidentFindFirst.mockResolvedValue({
      id: 'inc-1',
      title: 'Edge latency',
      createdAt: new Date('2026-12-01T12:00:00Z'),
      serviceId: 'svc-other',
      service: { name: 'Other Team Service' },
    });
    mocks.incidentNoteFindMany.mockResolvedValue([]);
    mocks.runbookExecutionFindMany.mockResolvedValue([]);
    mocks.opsHelpersOn.mockResolvedValue(false);
    mocks.changeReadWhere.mockReturnValue(null);

    const restricted = await draftIncidentResolutionNote(activeAdmin, 'inc-1', now);
    expect(mocks.changeEventFindMany).not.toHaveBeenCalled();
    expect(restricted.ok).toBe(true);
    if (restricted.ok) {
      expect(restricted.text).toContain('No responder notes, runbooks, or preceding changes');
    }
  });
});

describe('action-items prioritize & change-risk helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.changeReadWhere.mockReturnValue({});
  });

  it('prioritizes overdue and recurring follow-ups with filter links', async () => {
    const now = new Date('2026-12-07T12:00:00Z');
    mocks.opsHelpersOn.mockResolvedValue(true);
    mocks.actionItemFindMany.mockResolvedValue([
      {
        id: 'ai-low',
        title: 'Clean up old alerts doc',
        status: 'OPEN',
        priority: 'LOW',
        dueDate: null,
        ownerId: 'u1',
        postmortem: { incident: { service: { name: 'Docs' } } },
      },
      {
        id: 'ai-hot',
        title: 'Add connection timeout circuit breaker',
        status: 'BLOCKED',
        priority: 'HIGH',
        dueDate: new Date('2026-12-02T00:00:00Z'),
        ownerId: null,
        postmortem: { incident: { service: { name: 'Checkout' } } },
      },
    ]);
    mocks.recurredActionItemIds.mockResolvedValue(new Set(['ai-hot']));
    mocks.phraseOnDemand.mockResolvedValue(
      'Finish "Add connection timeout circuit breaker" first because Checkout already saw repeat incidents.'
    );

    const detail = await prioritizeActionItems(activeAdmin, now);
    expect(detail?.detail).toContain('1 overdue; 1 with repeat incidents; 1 blocked');
    expect(detail?.detail).toContain('Add connection timeout circuit breaker');
    expect(detail?.phrasing).toContain('Checkout already saw repeat incidents');
    expect(detail?.links).toEqual([
      { label: 'Overdue items', href: '/action-items?overdue=1' },
      { label: 'Blocked items', href: '/action-items?status=BLOCKED' },
      { label: 'High priority', href: '/action-items?priority=HIGH' },
    ]);
    expect(mocks.phraseOnDemand).toHaveBeenCalledWith(
      activeAdmin,
      expect.objectContaining({
        feature: 'action-items.prioritize',
        dataClass: 'PERSONAL',
      })
    );
  });

  it('explains risky changes on /changes and detailed risk components on /changes/[id]', async () => {
    mocks.opsHelpersOn.mockResolvedValue(true);
    mocks.listChangesForActor.mockResolvedValue({
      rows: [
        {
          id: 'chg-1',
          kind: 'DEPLOY',
          source: 'github',
          summary: 'Deploy v3.9.0 payments worker',
          serviceId: 'svc-1',
          serviceName: 'Payments',
          riskScore: 0.78,
          linkedIncidentCount: 2,
          occurredAt: new Date('2026-12-07T02:00:00Z'),
        },
      ],
      sources: ['github'],
      services: [{ id: 'svc-1', name: 'Payments' }],
      nextCursor: null,
      linksTruncated: false,
      servicesTruncated: false,
    });
    mocks.phraseOnDemand.mockResolvedValue('Deploy v3.9.0 on Payments has the highest risk (78%).');

    const cursorAt = new Date('2026-12-07T01:00:00Z');
    const encodedCursor = encodeListCursor({ at: cursorAt, id: 'chg-0' });
    const listDetail = await explainChangesRisk(activeAdmin, {
      window: '24h',
      cursor: encodedCursor,
    });
    expect(mocks.listChangesForActor).toHaveBeenCalledWith(
      activeAdmin,
      expect.objectContaining({
        window: '24h',
        cursor: { at: cursorAt, id: 'chg-0' },
      })
    );
    expect(listDetail?.detail).toContain('1 high risk and 1 linked to follow-up incidents');
    expect(listDetail?.links).toEqual([
      { label: 'Inspect "Deploy v3.9.0 payments worker"', href: '/changes/chg-1' },
      { label: 'Filter high risk', href: '/changes?risk=high' },
    ]);

    mocks.changeEventFindFirst.mockResolvedValue({
      id: 'chg-1',
      serviceId: 'svc-1',
      kind: 'DEPLOY',
      source: 'github',
      summary: 'Deploy v3.9.0 payments worker',
      riskScore: 0.78,
      riskEvidence: {
        components: { history: 0.6, blastRadius: 0.5, timing: 0.7, size: 0.65 },
        historicalSample: 8,
        blastRadius: 4,
        errorBudgetExhausted: ['Payments Checkout'],
      },
      service: { id: 'svc-1', name: 'Payments' },
    });
    mocks.getChangeFollowers.mockResolvedValue({
      riskScore: 0.78,
      incidents: [
        {
          id: 'inc-9',
          title: 'Payment gateway 503',
          status: 'OPEN',
          minutesAfter: 12,
          service: { id: 'svc-1', name: 'Payments' },
          dependant: false,
        },
      ],
    });

    const singleDetail = await explainChangeDetailRisk(activeAdmin, 'chg-1');
    expect(singleDetail?.detail).toContain('Risk score 78% (High risk) for Payments');
    expect(singleDetail?.detail).toContain('blast radius 4 dependant services');
    expect(singleDetail?.detail).toContain('exhausted error budget');
    expect(singleDetail?.links).toEqual([
      { label: 'Payments', href: '/services/svc-1' },
      { label: 'Open "Payment gateway 503"', href: '/incidents/inc-9' },
    ]);
  });
});
