'use server';

import * as z from 'zod/v3';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { CHANGE_METRICS } from '@/lib/intelligence/helpers/metric-change';
import {
  explainMetricChangeFor,
  METRIC_CHANGE_MAX_WINDOW_DAYS,
  type MetricChangeDetail,
} from '@/lib/intelligence/helpers/metric-change-loader';
import {
  analyticsHref,
  ANALYTICS_QUERY_MAX_CHARS,
  parseAnalyticsQuery,
  toAnalyticsFilters,
} from '@/lib/intelligence/helpers/analytics-query';
import {
  interpretAnalyticsQuery,
  readableOptions,
  type AnalyticsQueryResult,
} from '@/lib/intelligence/helpers/analytics-query-loader';

const inputSchema = z.object({
  metric: z.enum(CHANGE_METRICS),
  windowDays: z.number().int().min(1).max(METRIC_CHANGE_MAX_WINDOW_DAYS),
  teamId: z.string().min(1).max(64).optional(),
});

/**
 * The expanded "why did this change" for one analytics card, recomputed for the signed-in viewer. A helper,
 * never a gate: invalid input, a denied reader or any failure answer null and the card stays as it was.
 */
export async function explainMetricChangeAction(
  input: unknown
): Promise<MetricChangeDetail | null> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return null;
  try {
    const { metric, ...options } = parsed.data;
    const actor = await getCurrentAuthorizationActor();
    // Same gate as the Analytics page itself.
    if (!actorHasCapability(actor, CAPABILITIES.REPORT_READ)) return null;
    return await explainMetricChangeFor(actor, metric, options);
  } catch {
    return null;
  }
}

const querySchema = z.string().trim().min(3).max(ANALYTICS_QUERY_MAX_CHARS);

/**
 * The analytics box: one sentence → the page's filter query string, for the signed-in viewer. Null on
 * invalid input, while the helper is off, or on any failure; the box then just says it could not read it.
 */
export async function interpretAnalyticsQueryAction(
  input: unknown
): Promise<AnalyticsQueryResult | null> {
  const parsed = querySchema.safeParse(input);
  if (!parsed.success) return null;
  try {
    const actor = await getCurrentAuthorizationActor();
    if (!actorHasCapability(actor, CAPABILITIES.REPORT_READ)) return null;
    return await interpretAnalyticsQuery(actor, parsed.data);
  } catch {
    return null;
  }
}

/**
 * Deterministic zero-token keyword filter for Analytics when AI helpers are off.
 * Scoped strictly to teams, services, and assignees the signed-in viewer may read.
 */
export async function filterAnalyticsKeywordsAction(
  input: unknown
): Promise<AnalyticsQueryResult | null> {
  const parsed = querySchema.safeParse(input);
  if (!parsed.success) return null;
  try {
    const actor = await getCurrentAuthorizationActor();
    if (actor.status !== 'ACTIVE' || !actorHasCapability(actor, CAPABILITIES.REPORT_READ)) {
      return null;
    }
    const options = await readableOptions(actor);
    const filters = toAnalyticsFilters(parseAnalyticsQuery(parsed.data, options), options);
    return { href: analyticsHref(filters), filters, source: 'keywords' };
  } catch {
    return null;
  }
}
