import { randomBytes } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { encrypt } from '@/lib/encryption';
import { integrationKeyFingerprint } from '@/lib/integrations/credentials';

const db = vi.hoisted(() => ({ integration: { findFirst: vi.fn() } }));
vi.mock('@/lib/prisma', () => ({ default: db }));

const plaintext = 'routing-key-plaintext-0123456789abcdef';
let stored: string;

const request = async (key: string) => {
  const { POST } = await import('@/app/api/events/route');
  const res = await POST(
    new NextRequest('http://localhost/api/events', {
      method: 'POST',
      headers: { Authorization: `Token token=${key}`, 'Content-Type': 'application/json' },
      body: '{}',
    })
  );
  return res;
};
const post = async (key: string) => {
  const res = await request(key);
  return (await res.json()) as { error?: { code?: string }; code?: string };
};
const code = (body: { error?: { code?: string }; code?: string }) =>
  body.error?.code ?? body.code ?? JSON.stringify(body);

beforeAll(async () => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString('hex');
  stored = await encrypt(plaintext);
});

beforeEach(() => {
  db.integration.findFirst.mockReset();
});

describe('/api/events routing-key authentication', () => {
  it('returns a retryable response on database outage during authentication', async () => {
    const { Prisma } = await import('@prisma/client');
    db.integration.findFirst.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('private host', {
        code: 'P1001',
        clientVersion: 'test',
      })
    );
    const res = await request(plaintext);
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    expect(await res.text()).not.toContain('private host');
  });

  it('finds encrypted keys by fingerprint and accepts the plaintext key', async () => {
    db.integration.findFirst.mockResolvedValue({
      id: 'i1',
      type: 'EVENTS_API_V2',
      enabled: false, // stop right after authentication
      key: stored,
      previousKey: null,
      previousKeyExpiresAt: null,
    });
    expect(code(await post(plaintext))).toContain('INTEGRATION_DISABLED');
    const where = db.integration.findFirst.mock.calls[0][0].where;
    expect(where.OR).toContainEqual({ keyFingerprint: integrationKeyFingerprint(plaintext) });
  });

  it('rejects the stored ciphertext presented as a key for keys created after the upgrade', async () => {
    db.integration.findFirst.mockResolvedValue({
      id: 'i1',
      type: 'EVENTS_API_V2',
      enabled: true,
      key: stored,
      previousKey: null,
      previousKeyExpiresAt: null,
      legacyStoredKeyAccepted: false,
    });
    expect(code(await post(stored))).toContain('INTEGRATION_KEY_INVALID');
  });

  it('still accepts the encrypted value the old UI displayed for pre-upgrade integrations', async () => {
    db.integration.findFirst.mockResolvedValue({
      id: 'i1',
      type: 'EVENTS_API_V2',
      enabled: false, // stop right after authentication
      key: stored,
      previousKey: null,
      previousKeyExpiresAt: null,
      legacyStoredKeyAccepted: true,
    });
    expect(code(await post(stored))).toContain('INTEGRATION_DISABLED');
    expect(db.integration.findFirst.mock.calls[0][0].where.OR).toContainEqual({ key: stored });
    // Only an exact match of the stored column counts.
    expect(code(await post(`${stored}0`))).toContain('INTEGRATION_KEY_INVALID');
  });

  it('accepts the previous key during the rotation overlap window', async () => {
    db.integration.findFirst.mockResolvedValue({
      id: 'i1',
      type: 'EVENTS_API_V2',
      enabled: false,
      key: await encrypt('new-key'),
      previousKey: stored,
      previousKeyExpiresAt: new Date(Date.now() + 60_000),
    });
    expect(code(await post(plaintext))).toContain('INTEGRATION_DISABLED');
  });

  it('rejects unknown keys', async () => {
    db.integration.findFirst.mockResolvedValue(null);
    expect(code(await post('nope'))).toContain('INTEGRATION_KEY_INVALID');
  });
});
