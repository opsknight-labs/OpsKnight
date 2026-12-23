import { isStatusPageIpAllowed } from '@/lib/status-pages/ip-allow-gate';
import { NextRequest, NextResponse } from 'next/server';
import { getBaseUrl } from '@/lib/env-validation';
import { logger } from '@/lib/logger';
import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import { authorizeStatusApiRequest } from '@/lib/status-api-auth';
import { createHash } from 'node:crypto';
import { getStatusPagePublicUrl } from '@/lib/status-page-url';
import { getStatusPageSnapshotByRoute } from '@/lib/status-pages/snapshot';
import { eventInGroupScope, projectPublicStatusEvents } from '@/lib/status-pages/event-projection';
import { etagMatches, statusCacheControl, statusEtag } from '@/lib/status-pages/cache-policy';
import { groupScope } from './public-access';
import { getAppUrl } from '@/lib/app-config';
import {
  extractStatusSessionToken,
  hasStatusPageAccess,
  isRequestToAppHost,
} from '@/lib/status-pages/status-auth';
import { statusRequestHost } from '@/lib/request-host';

export function opaqueRssIncidentGuid(
  baseUrl: string,
  statusPageId: string,
  incidentId: string
): string {
  const opaqueId = createHash('sha256').update(`${statusPageId}\u0000${incidentId}`).digest('hex');
  return `${baseUrl}/status#update-${opaqueId}`;
}

/**
 * RSS Feed for Status Page
 * GET /api/status/rss
 */
export async function GET(req: NextRequest) {
  return getStatusRssResponse(req);
}

export async function getStatusRssResponse(req: NextRequest, slug?: string) {
  try {
    const projected = await getStatusPageSnapshotByRoute(slug || 'default');
    if (!projected.pageId) {
      return new NextResponse('Status page not found', { status: 404 });
    }
    const statusPage = projected.snapshot?.page;

    if (!statusPage) {
      return new NextResponse('Published status information is temporarily unavailable', {
        status: 503,
        headers: {
          'Retry-After': '30',
          'Cache-Control': 'public, max-age=5, stale-if-error=30',
        },
      });
    }

    const authResult = await authorizeStatusApiRequest(req, statusPage.id, {
      requireToken: statusPage.statusApiRequireToken === true,
      rateLimitEnabled: statusPage.statusApiRateLimitEnabled === true,
      rateLimitMax: statusPage.statusApiRateLimitMax ?? 120,
      rateLimitWindowSec: statusPage.statusApiRateLimitWindowSec ?? 60,
    });
    if (!authResult.allowed) {
      if (authResult.status === 429) {
        return new NextResponse('Rate limit exceeded', {
          status: 429,
          headers: authResult.retryAfter
            ? { 'Retry-After': String(authResult.retryAfter) }
            : undefined,
        });
      }
      return new NextResponse('Authentication required', { status: authResult.status || 401 });
    }

    // Check if authentication is required
    if (statusPage.requireAuth) {
      if (!(await isStatusPageIpAllowed(statusPage.id, req.headers)))
        return new NextResponse('Access restricted', { status: 403 });
      const cookieHeader = req.headers.get('cookie');
      const statusToken = extractStatusSessionToken(cookieHeader);
      const host = statusRequestHost(req.headers);
      const appUrl = await getAppUrl();
      const isAppHost = isRequestToAppHost(host, appUrl);

      let isAuthorized = false;
      if (statusToken) {
        isAuthorized = await hasStatusPageAccess({
          pageId: statusPage.id,
          statusSessionCookie: statusToken,
          isAppHost,
        });
      }
      if (!isAuthorized && isAppHost) {
        const session = await getServerSession(await getAuthOptions());
        isAuthorized = Boolean(session?.user);
      }
      if (!isAuthorized) {
        return new NextResponse('Authentication required', { status: 401 });
      }
    }

    if (projected.snapshot) {
      const snapshot = projected.snapshot;
      const pageUrl = getStatusPagePublicUrl(statusPage, getBaseUrl());
      // `?group=<businessServiceId>`: only events touching that group's (nested) member services.
      const groupId = new URL(req.url).searchParams.get('group');
      const scope = groupId ? groupScope(snapshot, groupId) : null;
      if (groupId && !scope) return new NextResponse('Group not found', { status: 404 });
      const groupIds = new Set(scope?.scope.map(item => item.id));
      const events = projectPublicStatusEvents(snapshot).filter(
        event => !scope || eventInGroupScope(event, { memberIds: scope.memberIds, groupIds })
      );
      const items = events
        .map(event => {
          const title = event.status ? `${event.title} - ${event.status}` : event.title;
          const createdAt = event.publishedAt;
          const guid = opaqueRssIncidentGuid(pageUrl, statusPage.id, event.id);
          return `<item><title>${escapeXml(title)}</title><link>${guid}</link><guid isPermaLink="false">${guid}</guid>${createdAt ? `<pubDate>${new Date(createdAt).toUTCString()}</pubDate>` : ''}<description>${escapeXml(event.body ?? event.title)}</description></item>`;
        })
        .join('');
      const cacheControl = statusCacheControl(statusPage);
      const etag = statusEtag([
        statusPage.id,
        snapshot.revision,
        projected.stale,
        'rss',
        groupId ?? '',
      ]);
      if (etagMatches(req.headers.get('if-none-match'), etag)) {
        return new NextResponse(null, {
          status: 304,
          headers: { 'Cache-Control': cacheControl, ETag: etag },
        });
      }
      return new NextResponse(
        `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${escapeXml(scope ? `${statusPage.name} / ${scope.group.name}` : statusPage.name)} - Status Updates</title><link>${pageUrl}</link><description>Current status and incidents</description>${items}</channel></rss>`,
        {
          headers: {
            'Content-Type': 'application/rss+xml; charset=utf-8',
            'Cache-Control': cacheControl,
            ETag: etag,
            ...(projected.stale ? { Warning: '110 - "Response is stale"' } : {}),
          },
        }
      );
    }

    return new NextResponse('Published status information is temporarily unavailable', {
      status: 503,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Retry-After': '30',
        'Cache-Control': 'public, max-age=5, stale-if-error=30',
      },
    });

    // Retained temporarily for compatibility while snapshot-only serving settles.
    // This guard also keeps the legacy fallback type-safe although it is unreachable.
    if (!statusPage) return new NextResponse('Status page not found', { status: 404 });
  } catch (error: unknown) {
    logger.error('api.status.rss_error', {
      error: error instanceof Error ? error.message : String(error),
    });
    return new NextResponse('Failed to generate RSS feed', { status: 500 });
  }
}

function escapeXml(unsafe: string | null): string {
  if (!unsafe) return '';
  return unsafe
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
