import { describe, expect, it } from 'vitest';
import { summarizeAlertPayload } from '@/lib/alerts/payload-summary';

describe('summarizeAlertPayload', () => {
  it('extracts common infrastructure fields locally from nested payload JSON', () => {
    const payload = JSON.stringify({
      status: 'firing',
      commonLabels: {
        env: 'production',
        service: 'checkout-api',
        namespace: 'payments',
        pod: 'checkout-7d9f-abc',
        alertname: 'HighErrorRate',
      },
      message: '5xx error rate crossed 5% threshold',
    });

    const fields = summarizeAlertPayload(payload);
    expect(fields).toEqual([
      { key: 'message', label: 'Message', value: '5xx error rate crossed 5% threshold' },
      { key: 'env', label: 'Environment', value: 'production' },
      { key: 'service', label: 'Service', value: 'checkout-api' },
      { key: 'namespace', label: 'Cluster / NS', value: 'payments' },
      { key: 'pod', label: 'Pod / Workload', value: 'checkout-7d9f-abc' },
      { key: 'alertname', label: 'Monitor / Check', value: 'HighErrorRate' },
    ]);
  });

  it('returns empty list on invalid or missing payload', () => {
    expect(summarizeAlertPayload(null)).toEqual([]);
    expect(summarizeAlertPayload('not json')).toEqual([]);
  });
});
