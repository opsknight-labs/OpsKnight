import { NextResponse, type NextRequest } from 'next/server';
import { resolveStatusPage } from '@/lib/status-page-resolver';
import {
  STATUS_SESSION_COOKIE_NAME,
  createStatusSessionToken,
  verifyStatusAuthTicket,
} from '@/lib/status-pages/status-auth';
import { useSecureCookies } from '@/lib/auth-cookies';

import { normalizeHostname, parseHostname } from '@/lib/status-pages/status-route-resolver';
import { getAppUrl } from '@/lib/app-config';
import { statusRequestHost } from '@/lib/request-host';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const ticket = searchParams.get('ticket')?.trim();
  const rawReturnTo = searchParams.get('returnTo')?.trim() || '/';

  if (!ticket) {
    return new NextResponse('Missing ticket parameter', { status: 400 });
  }

  const host = statusRequestHost(req.headers);

  const cleanHost = normalizeHostname(host);
  const canonicalAppUrl = await getAppUrl();
  const appHost = parseHostname(canonicalAppUrl);
  const statusPage = await resolveStatusPage({ host: cleanHost, appHost });

  if (!statusPage) {
    return new NextResponse('Status page not found for host', { status: 404 });
  }

  const ticketPayload = await verifyStatusAuthTicket(ticket, statusPage.id, cleanHost);
  if (!ticketPayload) {
    return new NextResponse('Invalid or expired status authentication ticket', { status: 401 });
  }

  // Ensure returnTo is a relative path on this origin to prevent open redirect (including /\evil.com)
  let safeReturnTo = '/';
  const hasUnsafeControlOrBackslash = /[\u0000-\u001f\u007f\\]/.test(rawReturnTo);
  if (
    !hasUnsafeControlOrBackslash &&
    rawReturnTo.startsWith('/') &&
    !rawReturnTo.startsWith('//')
  ) {
    safeReturnTo = rawReturnTo;
  } else if (!hasUnsafeControlOrBackslash) {
    try {
      const parsed = new URL(rawReturnTo);
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        parsed.host.toLowerCase().split(':')[0] === cleanHost
      ) {
        safeReturnTo = parsed.pathname + parsed.search;
      }
    } catch {
      safeReturnTo = '/';
    }
  }

  const sessionToken = await createStatusSessionToken(statusPage.id, ticketPayload.userId);
  const candidateRedirectUrl = new URL(safeReturnTo, req.nextUrl.origin);
  const redirectUrl =
    candidateRedirectUrl.origin === req.nextUrl.origin
      ? candidateRedirectUrl
      : new URL('/', req.nextUrl.origin);
  const response = NextResponse.redirect(redirectUrl);

  response.cookies.set({
    name: STATUS_SESSION_COOKIE_NAME,
    value: sessionToken,
    httpOnly: true,
    secure: useSecureCookies,
    sameSite: 'lax',
    path: '/',
    maxAge: 24 * 60 * 60, // 24 hours
  });

  return response;
}
