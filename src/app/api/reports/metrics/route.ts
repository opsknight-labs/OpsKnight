import { NextRequest } from 'next/server';
import { calculateActorSLAMetrics } from '@/lib/actor-metrics';
import { serializeSlaMetrics } from '@/lib/sla';
import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import { assertCanReadServiceMetrics, getCurrentAuthorizationActor } from '@/lib/rbac';
import { logger } from '@/lib/logger';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { jsonError, jsonOk } from '@/lib/api-response';
import { AppError } from '@/lib/errors';

export const dynamic = 'force-dynamic';

/**
 * Centralized Metrics API for Executive Dashboards
 *
 * Provides unified access to all SLA and operational metrics from sla-server.ts
 * Supports filtering by time range, team, service, and other dimensions.
 *
 * Query Parameters:
 * - window: number of days (default: 7)
 * - teamId: filter by team
 * - serviceId: filter by service
 * - assigneeId: filter by assignee
 * - urgency: filter by urgency level
 * - status: filter by incident status
 */
const URGENCIES = ['HIGH', 'MEDIUM', 'LOW'] as const;
const STATUSES = ['ACTIVE', 'OPEN', 'ACKNOWLEDGED', 'SNOOZED', 'SUPPRESSED', 'RESOLVED'] as const;

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(await getAuthOptions());
    if (!session?.user) {
      return jsonError(new AppError({ code: 'AUTHENTICATION_REQUIRED' }));
    }

    const { searchParams } = new URL(request.url);

    // Parse filter parameters
    const windowDays = Number(searchParams.get('window') || 7);
    const teamId = searchParams.get('teamId') || undefined;
    const serviceId = searchParams.get('serviceId') || undefined;
    const assigneeId = searchParams.get('assigneeId') || undefined;
    const urgencyParam = searchParams.get('urgency') || undefined;
    const statusParam = searchParams.get('status') || undefined;
    const urgency = URGENCIES.find(value => value === urgencyParam);
    const status = STATUSES.find(value => value === statusParam);
    if ((urgencyParam && !urgency) || (statusParam && !status)) {
      return jsonError(
        new AppError({
          code: 'VALIDATION_FAILED',
          userMessage: `urgency must be one of ${URGENCIES.join(', ')}; status must be one of ${STATUSES.join(', ')}.`,
        })
      );
    }
    // Description is opt-in (PII). The `?include=description` shape
    // lets us extend with more opt-in fields later (e.g.
    // `?include=description,internal-notes`) without churning the
    // route signature.
    const includeParam = searchParams.get('include') ?? '';
    const includeTokens = new Set(
      includeParam
        .split(',')
        .map(t => t.trim().toLowerCase())
        .filter(Boolean)
    );
    const includeDescription = includeTokens.has('description');

    // Enforce that the caller is allowed to read metrics for the requested
    // scope. ADMIN/RESPONDER pass through; regular USERs must have a team
    // membership covering every serviceId/teamId in the filter.
    let user;
    try {
      user = await assertCanReadServiceMetrics({ serviceId, teamId });
    } catch (err) {
      return jsonError(
        new AppError({
          code: 'AUTHORIZATION_DENIED',
          details: { cause: err instanceof Error ? err.name : 'unknown' },
          cause: err,
        })
      );
    }

    // `?include=description` is opt-in PII. It requires the centralized
    // sensitive-incident capability; regular USERs get description=null even when they
    // pass the flag, since their team scope might still expose them to
    // descriptions they shouldn't read.
    const effectiveIncludeDescription =
      includeDescription && hasCapability(user.role, CAPABILITIES.INCIDENT_SENSITIVE_READ);

    // Calculate metrics using the centralized SLA server
    const actor = await getCurrentAuthorizationActor();
    const metrics = await calculateActorSLAMetrics(actor, {
      windowDays,
      teamId,
      serviceId,
      assigneeId,
      urgency,
      status,
      includeDescription: effectiveIncludeDescription,
    });

    // Serialize dates for JSON response
    const serialized = serializeSlaMetrics(metrics);

    const meta = {
      dataState: 'available',
      calculatedAt: new Date().toISOString(),
      source: (metrics as { dataSource?: string }).dataSource || 'live',
      scope: {
        backlog: 'current',
        analysis: 'selected_period',
      },
    };
    const filters = {
      windowDays,
      teamId,
      serviceId,
      assigneeId,
      urgency,
      status,
    };

    // Keep the legacy `data: metrics`, `meta`, and `filters` shape while the
    // shared helper adds canonical request metadata. Passing an already-wrapped
    // payload to jsonOk would otherwise turn this into `data.data`.
    return jsonOk(serialized, 200, undefined, { meta, filters });
  } catch (error) {
    logger.error('api.reports.metrics.error', {
      error: error instanceof Error ? error.message : String(error),
    });
    // Don't expose internal error details to clients
    return jsonError(new AppError({ code: 'INTERNAL_ERROR', cause: error }));
  }
}
