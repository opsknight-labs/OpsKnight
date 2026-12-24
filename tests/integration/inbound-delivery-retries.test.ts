import { afterAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { testPrisma } from '../helpers/test-db';
import { claimInboundDelivery, completeInboundDelivery } from '@/lib/integrations/request-security';

const integration = randomUUID();
afterAll(async () => {
  await testPrisma.inboundDelivery.deleteMany({ where: { integrationId: integration } });
});

it('gives a concurrent retry storm one owner and acknowledges later replays', async () => {
  const claim = () => claimInboundDelivery(integration, 'GITHUB', 'same-nonce');
  const results = await Promise.all(Array.from({ length: 16 }, claim));
  const owners = results.filter(result => result?.disposition === 'CLAIMED');
  expect(owners).toHaveLength(1);
  expect(results.filter(result => result?.disposition === 'BUSY')).toHaveLength(15);
  await completeInboundDelivery(owners[0]);
  expect(await Promise.all(Array.from({ length: 16 }, claim))).toEqual(
    Array.from({ length: 16 }, () => ({ disposition: 'COMPLETED' }))
  );
  expect(await testPrisma.inboundDelivery.count({ where: { integrationId: integration } })).toBe(1);
});
