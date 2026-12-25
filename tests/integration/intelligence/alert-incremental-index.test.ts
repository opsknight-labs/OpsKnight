import { createPrismaClient } from '../../../src/lib/db/create-client';
import { beforeEach, expect, it } from 'vitest';
import { indexIncident } from '@/lib/intelligence/jobs/indexer';
import {
  createTestIncident,
  createTestService,
  resetDatabase,
  testPrisma as db,
} from '../../helpers/test-db';

beforeEach(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'))
    throw new Error('Dedicated test DB required');
  await resetDatabase();
});

it('indexes an empty incident and picks up its first alert on the next pass', async () => {
  const service = await createTestService('Empty incident');
  const incident = await createTestIncident('Pool exhausted', service.id);
  const index = () => db.$transaction(tx => indexIncident(incident.id, tx));
  const where = { incidentId: incident.id };
  expect(await index()).toBe('indexed');
  const empty = await db.incidentFingerprint.findUniqueOrThrow({ where });
  expect(empty.indexedAlertCount).toBe(0);
  expect(empty.lastIndexedAlertId).toBeNull();
  expect(await index()).toBe('unchanged');
  const alert = await db.alert.create({
    data: { ...where, serviceId: service.id, payload: { summary: 'Pool exhausted' } },
  });
  expect(await index()).toBe('indexed');
  const updated = await db.incidentFingerprint.findUniqueOrThrow({ where });
  expect(updated.indexedAlertCount).toBe(1);
  expect(updated.lastIndexedAlertId).toBe(alert.id);
  expect(updated.alertInputDigest).not.toBe(empty.alertInputDigest);
  expect(await db.alertFingerprint.count({ where })).toBe(1);
});

it('reads only new/edited payloads in a 5k-alert incident and repairs labels, ordering and deletion', async () => {
  const service = await createTestService('Incremental indexing');
  const incident = await createTestIncident('Pool exhausted', service.id);
  const at = Date.now() - 60000;
  await db.alert.createMany({
    data: Array.from({ length: 5000 }, (_, i) => ({
      id: `incremental-alert-${i.toString().padStart(5, '0')}`,
      incidentId: incident.id,
      serviceId: service.id,
      createdAt: new Date(at + i),
      payload: { summary: 'Pool exhausted', custom_details: { env: 'prod' } },
    })),
  });
  const client = createPrismaClient();
  let payloadRowsRead = 0;
  // Prisma 7 has no $use middleware; count rows through a query extension on a view of the client.
  const counted = client.$extends({
    query: {
      alert: {
        async findMany({ args, query }) {
          const rows = await query(args);
          payloadRowsRead += rows.length;
          return rows;
        },
      },
    },
  });
  const index = (force = false) =>
    counted.$transaction(tx => indexIncident(incident.id, tx as never, { force }), { timeout: 30000 });
  try {
    await index();
    expect(payloadRowsRead).toBe(5000);
    await db.alert.create({
      data: {
        incidentId: incident.id,
        serviceId: service.id,
        payload: { summary: 'Pool exhausted', custom_details: { region: 'eu-west-1' } },
      },
    });
    payloadRowsRead = 0;
    expect(await index()).toBe('indexed');
    expect(payloadRowsRead).toBe(1);
    payloadRowsRead = 0;
    expect(await index()).toBe('unchanged');
    expect(payloadRowsRead).toBe(0);
    await new Promise(resolve => setTimeout(resolve, 2));
    await db.alert.update({
      where: { id: 'incremental-alert-00000' },
      data: { payload: { summary: 'Pool changed', custom_details: { env: 'stage' } } },
    });
    payloadRowsRead = 0;
    expect(await index()).toBe('indexed');
    expect(payloadRowsRead).toBe(1);
    expect(
      (await db.incidentFingerprint.findUniqueOrThrow({ where: { incidentId: incident.id } }))
        .labels
    ).toEqual({ env: 'stage', region: 'eu-west-1' });
    await db.alert.delete({ where: { id: 'incremental-alert-00000' } });
    payloadRowsRead = 0;
    expect(await index()).toBe('indexed');
    expect(payloadRowsRead).toBe(0);
    expect(
      (await db.incidentFingerprint.findUniqueOrThrow({ where: { incidentId: incident.id } }))
        .labels
    ).toEqual({ env: 'prod', region: 'eu-west-1' });
    await db.alert.create({
      data: {
        incidentId: incident.id,
        serviceId: service.id,
        createdAt: new Date(at - 1000),
        payload: { summary: 'Pool exhausted', custom_details: { env: 'legacy' } },
      },
    });
    payloadRowsRead = 0;
    expect(await index()).toBe('indexed');
    expect(payloadRowsRead).toBe(1);
    const before = await db.incidentFingerprint.findUniqueOrThrow({
      where: { incidentId: incident.id },
    });
    expect(before.labels).toEqual({ env: 'legacy', region: 'eu-west-1' });
    // A forced rebuild reads every payload again, but in bounded passes: the first stops at its per-pass
    // ceiling with the progress saved, the next finishes the remainder.
    payloadRowsRead = 0;
    expect(await index(true)).toBe('partial');
    expect(payloadRowsRead).toBe(5000);
    expect(
      await db.incidentFingerprint.findUniqueOrThrow({ where: { incidentId: incident.id } })
    ).toMatchObject({ alertIndexPartial: true, analysisInputHash: null, indexedAlertCount: 5000 });
    expect(await index()).toBe('indexed');
    expect(payloadRowsRead).toBe(5001);
    expect(
      await db.incidentFingerprint.findUniqueOrThrow({ where: { incidentId: incident.id } })
    ).toMatchObject({
      alertIndexPartial: false,
      analysisInputHash: before.analysisInputHash,
      indexedAlertCount: 5001,
    });
  } finally {
    await client.$disconnect();
  }
});

it('discovers the first ORM edit to a legacy null timestamp and repairs an out-of-band old insertion', async () => {
  const service = await createTestService('Legacy alert cursor');
  const incident = await createTestIncident('Errors', service.id);
  const alert = await db.alert.create({
    data: {
      incidentId: incident.id,
      serviceId: service.id,
      updatedAt: null,
      payload: { summary: 'Errors', custom_details: { env: 'prod' } },
    },
  });
  const index = () => db.$transaction(tx => indexIncident(incident.id, tx));
  await index();
  expect(
    (await db.incidentFingerprint.findUniqueOrThrow({ where: { incidentId: incident.id } }))
      .lastModifiedAlertAt
  ).toBeNull();
  await db.alert.update({
    where: { id: alert.id },
    data: { payload: { summary: 'Errors', custom_details: { env: 'stage' } } },
  });
  expect(await index()).toBe('indexed');
  await db.alert.create({
    data: {
      incidentId: incident.id,
      serviceId: service.id,
      updatedAt: null,
      createdAt: new Date(+alert.createdAt - 1000),
      payload: { summary: 'Errors', custom_details: { env: 'older' } },
    },
  });
  expect(await index()).toBe('indexed');
  expect(
    (await db.incidentFingerprint.findUniqueOrThrow({ where: { incidentId: incident.id } })).labels
  ).toEqual({ env: 'older' });
  expect(await db.alertFingerprint.count({ where: { incidentId: incident.id } })).toBe(2);
});
