import { describe, expect, it, vi } from 'vitest';
import prisma from '@/lib/prisma';
import EventLogsPage from '@/app/(app)/events/page';

vi.mock('@/lib/rbac', () => ({
  assertAdmin: vi.fn(),
  getCurrentUser: vi.fn().mockResolvedValue({ timeZone: 'UTC' }),
}));
vi.mock('@/lib/access/server', () => ({ requirePageAccess: vi.fn() }));
vi.mock('@/components/events/EventsListTable', () => ({ default: () => null }));
vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    incidentEvent: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
    service: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

describe('Event Logs filters', () => {
  it('filters by service id and matches a pasted "#ABCDE" short id', async () => {
    await EventLogsPage({ searchParams: Promise.resolve({ service: 'svc_1', search: '#ABCDE' }) });
    const where = vi.mocked(prisma.incidentEvent.count).mock.calls[0][0]!.where as {
      AND: Array<Record<string, unknown>>;
    };
    // A legacy link carrying the service name still matches.
    expect(where.AND[0]).toEqual({
      incident: { OR: [{ serviceId: 'svc_1' }, { service: { name: 'svc_1' } }] },
    });
    expect(JSON.stringify(where.AND[1])).toContain('{"incidentId":{"contains":"ABCDE"');
  });
});
