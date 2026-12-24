import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getAuthOptions: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: mocks.getServerSession }));
vi.mock('@/lib/auth', () => ({ getAuthOptions: mocks.getAuthOptions }));
vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    userAvatar: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ data: new Uint8Array([1, 2]), mimeType: 'image/png' }),
    },
  },
}));

import { GET } from '@/app/api/users/[id]/avatar/route';

describe('GET /api/users/[id]/avatar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAuthOptions.mockResolvedValue({});
  });

  it('rejects unauthenticated and user-less sessions with 401', async () => {
    mocks.getServerSession.mockResolvedValueOnce(null);
    const anon = await GET(new NextRequest('http://localhost/api/users/u1/avatar'), {
      params: Promise.resolve({ id: 'u1' }),
    });
    expect(anon.status).toBe(401);

    mocks.getServerSession.mockResolvedValueOnce({ error: 'SESSION_REVOKED' });
    const cleared = await GET(new NextRequest('http://localhost/api/users/u1/avatar'), {
      params: Promise.resolve({ id: 'u1' }),
    });
    expect(cleared.status).toBe(401);
  });

  it('lets only the browser cache an avatar, never a shared cache or CDN', async () => {
    mocks.getServerSession.mockResolvedValue({ user: { id: 'viewer-1' } });
    const response = await GET(new NextRequest('http://localhost/api/users/u1/avatar'), {
      params: Promise.resolve({ id: 'u1' }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toMatch(/^private,/);
  });
});
