import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';

/**
 * GET /api/users/[id]/avatar
 * Serves the user's avatar image from the database.
 * Optimized with aggressive caching headers.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(await getAuthOptions());
  if (!session?.user) {
    return new NextResponse(null, { status: 401 });
  }

  const { id } = await params;

  try {
    const userAvatar = await prisma.userAvatar.findUnique({
      where: { userId: id },
      select: { data: true, mimeType: true },
    });

    if (!userAvatar) {
      return new NextResponse(null, { status: 404 });
    }

    // Prisma returns Bytes as Uint8Array; copy into a standalone body for NextResponse.
    const uint8Array = new Uint8Array(userAvatar.data);

    const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    const safeMimeType = ALLOWED_MIME_TYPES.has(userAvatar.mimeType)
      ? userAvatar.mimeType
      : 'image/png';

    return new NextResponse(uint8Array, {
      headers: {
        'Content-Type': safeMimeType,
        // Browser-only (private): the route needs a session, so shared caches must not keep it.
        // Cache invalidation is done by changing the URL query param (?t=timestamp)
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      },
    });
  } catch (error) {
    logger.error('api.user.avatar.error', {
      userId: id,
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Failed to fetch avatar' }, { status: 500 });
  }
}
