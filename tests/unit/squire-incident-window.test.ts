import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ incident: vi.fn(), alerts: vi.fn() }));
vi.mock('@/lib/intelligence/squire/deterministic', () => ({
  readIncidentForActor: state.incident,
}));
vi.mock('@/lib/prisma', () => ({ default: { alert: { findMany: state.alerts } } }));
import { resolveWindow } from '@/lib/intelligence/squire/tools-observability';

const actor = { id: 'reader', status: 'ACTIVE' } as never;
const now = new Date('2026-12-06T10:30:00Z');
beforeEach(() => {
  vi.clearAllMocks();
  state.incident.mockResolvedValue({ createdAt: new Date('2026-12-06T10:00:00Z') });
  state.alerts.mockResolvedValue([]);
});

describe('incident follow-up window', () => {
  it('uses the same highest-severity lead and reported onset as collection', async () => {
    state.alerts.mockResolvedValue([
      { severity: 'warning', payload: { custom_details: { startsAt: '2026-12-06T09:00:00Z' } } },
      {
        severity: 'critical',
        payload: { custom_details: { stateChangeTime: '2026-12-06T08:00:00Z' } },
      },
    ]);
    expect(await resolveWindow(actor, { incidentId: 'i1' }, now)).toEqual({
      start: new Date('2026-12-06T07:30:00Z'),
      end: new Date('2026-12-06T08:30:00Z'),
    });
    expect(state.incident).toHaveBeenCalledWith(actor, 'i1');
    expect(state.alerts).toHaveBeenCalledWith(
      expect.objectContaining({ where: { incidentId: 'i1' }, take: 5 })
    );
  });

  it.each([undefined, 'malformed-date', '2030-12-06T09:00:00Z'])(
    'falls back to incident opening for an absent, invalid or future onset: %s',
    async startsAt => {
      state.alerts.mockResolvedValue([
        { severity: 'critical', payload: { custom_details: { startsAt } } },
      ]);
      expect(await resolveWindow(actor, { incidentId: 'i1' }, now)).toEqual({
        start: new Date('2026-12-06T09:30:00Z'),
        end: now,
      });
    }
  );

  it('does not read alert payloads for an inaccessible incident', async () => {
    state.incident.mockResolvedValue(null);
    expect(await resolveWindow(actor, { incidentId: 'hidden' }, now)).toBeNull();
    expect(state.alerts).not.toHaveBeenCalled();
  });

  it('preserves explicit windows without looking up incident metadata', async () => {
    const input = { incidentId: 'i1', start: '2026-12-06T09:15:00Z', end: '2026-12-06T09:45:00Z' };
    expect(await resolveWindow(actor, input, now)).toEqual({
      start: new Date(input.start),
      end: new Date(input.end),
    });
    expect(state.incident).not.toHaveBeenCalled();
    expect(state.alerts).not.toHaveBeenCalled();
  });
});
