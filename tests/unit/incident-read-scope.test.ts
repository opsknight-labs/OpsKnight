import { beforeEach, describe, expect, it, vi } from 'vitest';

const loadIncident = vi.fn();
vi.mock('@/lib/prisma', () => ({
  default: { telemetryBinding: { findMany: vi.fn().mockResolvedValue([]) } },
}));
vi.mock('@/lib/intelligence/auto-investigation/facts', async importOriginal => ({
  ...(await importOriginal<object>()),
  loadIncidentForFacts: (...args: unknown[]) => loadIncident(...args),
}));

import { loadIncidentReadScope } from '@/lib/intelligence/memory/proactive-investigation';

describe('incident read scope window', () => {
  beforeEach(() => vi.clearAllMocks());

  it('starts where the evidence pack starts', async () => {
    const scope = await loadIncidentReadScope('inc', 'svc', {
      packContent: {
        v: 1,
        generatedAt: '2026-12-06T10:00:00Z',
        window: { start: '2026-12-06T09:00:00Z', end: '2026-12-06T10:00:00Z' },
        baselineWindow: null,
        resolution: { service: 'checkout', env: 'prod', entity: null, source: null },
        sections: [],
        missing: [],
        digest: 'd',
      },
    });
    expect(scope).toMatchObject({ service: 'checkout', since: '2026-12-06T09:00:00Z' });
    expect(loadIncident).not.toHaveBeenCalled();
  });

  it('starts half an hour before the incident without a pack, and is unknown without an incident', async () => {
    loadIncident.mockResolvedValueOnce({
      id: 'inc',
      title: 'Checkout errors',
      status: 'OPEN',
      createdAt: new Date('2026-12-06T10:00:00Z'),
      alerts: [],
      storm: null,
    });
    expect((await loadIncidentReadScope('inc', 'svc'))?.since).toBe('2026-12-06T09:30:00.000Z');
    loadIncident.mockResolvedValueOnce(null);
    expect((await loadIncidentReadScope('inc', 'svc'))?.since).toBeNull();
  });
});
