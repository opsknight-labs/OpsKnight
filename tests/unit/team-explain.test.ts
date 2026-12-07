import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthorizationError, CAPABILITIES } from '@/lib/authorization';

const phraseOnDemand = vi.fn();
let helpersOn = true;

const db = {
  team: { findFirst: vi.fn() },
  incident: { count: vi.fn() },
};

const incidentScope = { visibilityMarker: 'u1-scope' };
let allowIncidentRead = true;

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ default: db }));
vi.mock('@/lib/authorization-filters', () => ({
  teamReadWhere: () => ({}),
  incidentReadWhere: () => {
    if (!allowIncidentRead) {
      throw new AuthorizationError('Forbidden', CAPABILITIES.INCIDENT_READ_SCOPED);
    }
    return incidentScope;
  },
}));
vi.mock('@/lib/intelligence/helpers/on-demand', () => ({
  opsHelpersOn: async () => helpersOn,
  phraseOnDemand: (...args: unknown[]) => phraseOnDemand(...args),
}));

const { explainTeam } = await import('@/lib/intelligence/helpers/team-explain');
const actor = { id: 'u1', status: 'ACTIVE', role: 'ADMIN' } as never;

beforeEach(() => {
  helpersOn = true;
  allowIncidentRead = true;
  phraseOnDemand.mockReset().mockResolvedValue('Team looks covered except one missing policy.');
  db.team.findFirst.mockReset();
  db.incident.count.mockReset();
});

describe('explainTeam', () => {
  it('returns null when helpers are off or team is inaccessible', async () => {
    helpersOn = false;
    expect(await explainTeam(actor, 't1')).toBeNull();

    helpersOn = true;
    db.team.findFirst.mockResolvedValue(null);
    expect(await explainTeam(actor, 't1')).toBeNull();
  });

  it('summarizes readiness and next steps using structural counts only (zero member PII)', async () => {
    db.team.findFirst.mockResolvedValue({
      id: 't1',
      name: 'Checkout Platform',
      teamLeadId: null,
      members: [{ userId: 'u1' }, { userId: 'u2' }],
      services: [
        { id: 's1', name: 'API', escalationPolicyId: 'p1' },
        { id: 's2', name: 'Worker', escalationPolicyId: null },
      ],
    });
    db.incident.count.mockResolvedValue(3);

    const res = await explainTeam(actor, 't1');
    expect(db.incident.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([incidentScope]),
        }),
      })
    );
    expect(res?.detail).toContain('no team lead assigned');
    expect(res?.detail).toContain('1 of 2 owned services lack an escalation policy');
    expect(res?.detail).toContain('3 active incidents');
    expect(res?.links).toEqual(
      expect.arrayContaining([
        { label: 'Assign a team lead', href: '/teams/t1?tab=members' },
        { label: 'Review active incidents', href: '/teams/t1?tab=incidents' },
      ])
    );

    const facts = phraseOnDemand.mock.calls[0][1].facts as string;
    expect(facts).not.toContain('u1');
    expect(facts).not.toContain('u2');
    expect(facts).toContain('Team members: 2');
  });

  it('omits open incident count when the viewer lacks incident read permission', async () => {
    allowIncidentRead = false;
    db.team.findFirst.mockResolvedValue({
      id: 't1',
      name: 'Platform',
      teamLeadId: 'u1',
      members: [{ userId: 'u1' }],
      services: [],
    });

    const res = await explainTeam(actor, 't1');
    expect(db.incident.count).not.toHaveBeenCalled();
    expect(res?.detail).toContain('Open incident counts are hidden');
  });
});
