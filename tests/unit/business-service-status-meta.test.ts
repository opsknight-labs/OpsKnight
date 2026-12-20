import { describe, expect, it } from 'vitest';
import { BS_STATUS_INFO } from '@/lib/business-services/status-meta';
import { describeReason } from '@/components/business-service/reasons';

describe('BS_STATUS_INFO (server-safe business service status metadata)', () => {
  it('defines labels, tones, and severity ranks without importing lucide-react', () => {
    expect(BS_STATUS_INFO.OPERATIONAL.rank).toBeLessThan(BS_STATUS_INFO.MAJOR_OUTAGE.rank);
    expect(BS_STATUS_INFO.DEGRADED.label).toBe('Degraded');
    expect(
      describeReason(
        {
          kind: 'NESTED',
          childBusinessServiceId: 'child-1',
          status: 'PARTIAL_OUTAGE',
          depth: 1,
          incidentId: 'inc-1',
        },
        { services: new Map(), businessServices: new Map([['child-1', 'Payments']]) }
      )
    ).toBe('Payments is partial outage.');
  });
});
