import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod/v4';
import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';
import { maskVolatileText } from '@/lib/alerts/text';
import { CONNECTOR_ADAPTERS, type ConnectorAdapter } from '../connectors/adapters';
import { CONNECTOR_BOUNDS, KIND_LABELS, type ObservabilityKind } from '../connectors/contract';
import { ConnectorError, type ConnectorFetch } from '../connectors/http';
import type { TimeWindow } from '../connectors/normalize';
import { grafanaDataSourceType } from '../connectors/adapters/grafana-stack';
import { parseChangeUrl, webHostOf } from '../connectors/adapters/git';
import { asRecord, type ChangeRef } from '../connectors/adapters/types';
import { contextFor, loadConnectionForLane } from '../connectors/service';
import {
  AUTO_INVESTIGATION_LIMITS,
  EVIDENCE_SIGNALS,
  type AlertSource,
  type EvidenceSignal,
} from './contract';
import { kumaContext, kumaNextChecks } from '@/lib/integrations/uptime-kuma-context';
import { correlationLines } from './correlate';
import { alertContext, type AlertContext, type AlertRun } from './alert-context';
import {
  DEFAULT_RECIPES,
  ENTITY_NAME,
  recipeListSchema,
  renderRecipe,
  SELECTOR_NAME,
  selectorSchema,
  SOURCE_CONNECTION_KINDS,
  type Recipe,
  type TelemetrySelector,
} from './recipes';

/**
 * The Telemetry Evidence Pack: fixed recipes run against the telemetry bound to the incident's service, with no
 * model involved. Runs in the intelligence lane only, after paging, bounded in calls (per-connection rate limit,
 * concurrency, the connection's own timeout and 2 MB cap) and in size. What could not be read is reported as a
 * gap, never guessed. The result is stored as the incident's EVIDENCE proactive note.
 */

const text = (max: number) => z.string().max(max);
/** A read's section, its gap, and how long the vendor asked us to wait after a rate limit. */
type RecipeResult = { section: EvidenceSection; gap?: Gap; retryAfterMs?: number };
export const evidenceSectionSchema = z
  .object({
    recipeId: text(40),
    signal: z.enum(EVIDENCE_SIGNALS),
    label: text(120),
    /** null for sections built from OpsKnight's own data (changes, the alert payload). */
    connection: z
      .object({ id: text(64), name: text(64), kind: text(32) })
      .strict()
      .nullable(),
    binding: z.enum(['MANUAL', 'DISCOVERED', 'IMPORTED', 'INFERRED', 'BUILT_IN']),
    status: z.enum(['ok', 'empty', 'error', 'skipped']),
    structured: z.record(z.string(), z.unknown()).optional(),
    unit: text(32).optional(),
    coverage: z.enum(['complete', 'partial']).optional(),
    scopeVerified: z.boolean().optional(),
    supportsDiagnosis: z.boolean().optional(),
    reason: text(80).optional(),
    identity: z
      .object({
        service: text(128).nullable(),
        environment: text(128).nullable(),
        vendorService: text(128).optional(),
        account: text(128).optional(),
        region: text(128).optional(),
        traceId: text(128).optional(),
        operationId: text(128).optional(),
        failedOperation: z.boolean().optional(),
        revision: text(128).optional(),
        commit: text(128).optional(),
        workload: text(128).optional(),
        at: text(40).optional(),
        deployed: z.boolean().optional(),
      })
      .strict()
      .optional(),
    metric: z
      .object({
        mean: z.number().nullable(),
        last: z.number().nullable(),
        max: z.number().nullable(),
        baselineMean: z.number().nullable().optional(),
        deltaPct: z.number().nullable().optional(),
        /** Mean before investigation onset, the change since, and that change in pre-onset MAD units. */
        preMean: z.number().nullable().optional(),
        onsetDeltaPct: z.number().nullable().optional(),
        anomalyScore: z.number().nullable().optional(),
      })
      .strict()
      .optional(),
    /** Compact, numeric-first text; log and error text is masked and short. */
    summary: text(AUTO_INVESTIGATION_LIMITS.sectionChars),
    link: text(500).optional(),
    /** PERSONAL for log, error and trace text; INTERNAL for numbers, topology and changes. */
    dataClass: z.enum(['INTERNAL', 'PERSONAL']).optional(),
  })
  .strict();
export type EvidenceSection = z.infer<typeof evidenceSectionSchema>;

export const GAP_REASONS = [
  'NO_BINDING',
  'UNRESOLVED',
  'CONNECTION_DISABLED',
  'NOT_ALLOWED',
  'RATE_LIMITED',
  'ERROR',
  'UNSUPPORTED',
] as const;

export const evidencePackSchema = z
  .object({
    v: z.literal(1),
    generatedAt: z.iso.datetime(),
    window: z.object({ start: z.iso.datetime(), end: z.iso.datetime() }).strict(),
    baselineWindow: z
      .object({ start: z.iso.datetime(), end: z.iso.datetime() })
      .strict()
      .nullable(),
    /** Reported alert onset, falling back to incident opening, used to place changes and metric movement. */
    openedAt: z.iso.datetime().optional(),
    resolution: z
      .object({
        service: text(128).nullable(),
        env: text(128).nullable(),
        entity: text(512).nullable(),
        source: text(32).nullable(),
      })
      .strict(),
    sections: z.array(evidenceSectionSchema).max(40),
    missing: z
      .array(
        z
          .object({
            reason: z.enum(GAP_REASONS),
            detail: text(200),
            connectionId: text(64).optional(),
            global: z.boolean().optional(),
          })
          .strict()
      )
      .max(40),
    /** Hash of the numeric evidence: two packs with the same digest say the same thing. */
    digest: text(64),
  })
  .strict();
export type EvidencePack = z.infer<typeof evidencePackSchema>;

export interface EvidenceRequest {
  referenceTraceId?: string;
  previewBindingId?: string;
  incidentId: string;
  serviceId: string;
  teamId: string | null;
  openedAt: Date;
  now: Date;
  resolution: {
    service: string | null;
    env: string | null;
    entity: string | null;
    source: AlertSource | null;
    /** Other names the service may go by (catalog alias, OpsKnight service slug), tried when a read finds nothing. */
    alternates?: readonly string[];
    /** The alert's own job/instance label matchers (filled from the lead alert when not given). */
    matchers?: string | null;
  };
  options: { signals: readonly EvidenceSignal[]; lookbackMinutes: number; baseline: boolean };
  /** The lead alert's stored payload (Uptime Kuma checks read their state from it, no network). */
  leadAlert?: { payload: unknown; labels?: unknown } | null;
  signal?: AbortSignal;
  /** Unreviewed suggestions at or above this confidence are used (workspace setting). */
  autoUseSuggestionsAbove?: number;
}

export interface EvidenceDependencies {
  fetch?: ConnectorFetch;
  adapters?: Readonly<Partial<Record<ObservabilityKind, ConnectorAdapter>>>;
  /** Per-connection admission; defaults to the shared limiter (30 reads a minute per connection). */
  admit?: (connectionId: string) => Promise<boolean>;
  /** Shared by every recipe and follow-up in this collection. Counts actual vendor calls. */
  readBudget?: {
    calls: number;
    byConnection: Map<string, number>;
    started: number;
    firstUsableMs: number | null;
    deadline: number;
  };
}

/** Reads per connection per minute across every incident and instance (Datadog spans: 50/min per org). */
export const CONNECTION_READS_PER_MINUTE = 30;
const CONCURRENCY = 4;
/** Connections read per incident: every one a typical workspace has, bounded for a storm. */
const MAX_BINDINGS = 12;
const BASELINE_OFFSET_MS = 7 * 24 * 3_600_000;
const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 500;

// In process: one read in flight per key (singleflight). Across instances: TelemetryReadCache rows, so incidents on
// one service handled by different lane workers still read a vendor once per minute bucket.
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
const cacheId = (key: string) => createHash('sha256').update(key).digest('hex');

async function sharedRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  const id = cacheId(key);
  const hit = await prisma.telemetryReadCache
    .findFirst({ where: { key: id, expiresAt: { gt: new Date() } }, select: { value: true } })
    .catch(() => null);
  if (hit) return hit.value as T;
  const value = await load();
  const expiresAt = new Date(Date.now() + CACHE_TTL_MS);
  await prisma.telemetryReadCache
    .upsert({
      where: { key: id },
      create: { key: id, value: value as Prisma.InputJsonValue, expiresAt },
      update: { value: value as Prisma.InputJsonValue, expiresAt },
    })
    .catch(() => undefined);
  return value;
}

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.value as Promise<T>;
  if (cache.size >= CACHE_MAX)
    for (const [entry, value] of cache) if (now - value.at >= CACHE_TTL_MS) cache.delete(entry);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  const value = sharedRead(key, load);
  cache.set(key, { at: now, value });
  // A failed read is not cached: the next incident tries again.
  value.catch(() => cache.delete(key));
  return value;
}

/** Tests only. */
export async function resetEvidenceCache(): Promise<void> {
  cache.clear();
  await prisma.telemetryReadCache.deleteMany().catch(() => undefined);
}

const backoffKey = (connectionId: string) => `telemetry:${connectionId}`;
/** A vendor said slow down (429) or did not answer: every instance leaves it alone for a while. */
const BACKOFF_MS = { rateLimited: 60_000, failing: 120_000 } as const;

const bucket = (at: Date) => Math.floor(at.getTime() / 60_000);
const round = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? Number(value.toPrecision(4)) : null;
const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const clip = (value: unknown, max: number) =>
  (typeof value === 'string' ? value : JSON.stringify(value ?? ''))
    .replace(/\s+/g, ' ')
    .slice(0, max);

interface Binding {
  id: string | null;
  connectionId: string;
  connectionName?: string;
  connectionKind?: string;
  environment?: string;
  source: EvidenceSection['binding'];
  selector: TelemetrySelector;
  recipes: Recipe[] | null;
  /** Set by a retry: the Prometheus label that names the service (default service_name). */
  serviceLabel?: 'job';
}

/** Explicit bindings first (exact environment before "any"), then every other connection the team may use. */
async function resolveBindings(
  request: EvidenceRequest
): Promise<{ bindings: Binding[]; omitted: number }> {
  const rows = await prisma.telemetryBinding.findMany({
    where: {
      serviceId: request.serviceId,
      ...(request.previewBindingId ? { id: request.previewBindingId } : { enabled: true }),
      environment: { in: request.resolution.env ? [request.resolution.env, ''] : [''] },
      // A discovered binding is a suggestion until someone reviews it, unless confident enough to auto-use.
      OR: [
        { source: { not: 'DISCOVERED' } },
        ...(request.previewBindingId ? [{ id: request.previewBindingId }] : []),
        { reviewedAt: { not: null } },
        ...(request.autoUseSuggestionsAbove !== undefined
          ? [{ confidence: { gte: request.autoUseSuggestionsAbove } }]
          : []),
      ],
    },
    orderBy: [{ environment: 'desc' }, { createdAt: 'asc' }],
    take: MAX_BINDINGS * 2,
    select: {
      id: true,
      connectionId: true,
      source: true,
      selector: true,
      recipes: true,
      environment: true,
      connection: { select: { name: true, kind: true } },
    },
  });
  const seen = new Set<string>();
  const explicit: Binding[] = [];
  for (const row of [...rows].sort(
    (a, b) =>
      Number(b.environment === request.resolution.env) -
      Number(a.environment === request.resolution.env)
  )) {
    if (seen.has(row.connectionId)) continue;
    seen.add(row.connectionId);
    const selector = selectorSchema.safeParse(row.selector);
    const recipes = row.recipes ? recipeListSchema.safeParse(row.recipes) : null;
    explicit.push({
      id: row.id,
      connectionId: row.connectionId,
      connectionName: row.connection?.name,
      connectionKind: row.connection?.kind,
      environment: row.environment,
      source: row.source as Binding['source'],
      selector: selector.success ? selector.data : {},
      recipes: recipes?.success ? recipes.data : null,
    });
  }
  if (request.previewBindingId)
    return {
      bindings: explicit.filter(binding => binding.id === request.previewBindingId),
      omitted: 0,
    };
  // Every other enabled connection this incident's team may use is read too (bindings only override how one
  // connection is queried, they never switch the rest off): the alert's own tool first, then by name.
  const preferred = new Set<string>(
    request.resolution.source ? (SOURCE_CONNECTION_KINDS[request.resolution.source] ?? []) : []
  );
  const others = await prisma.observabilityConnection.findMany({
    where: {
      enabled: true,
      id: { notIn: [...seen] },
      OR: [
        { allowedTeamIds: { isEmpty: true } },
        ...(request.teamId ? [{ allowedTeamIds: { has: request.teamId } }] : []),
      ],
    },
    orderBy: { name: 'asc' },
    // Enough to sort the alert's own tool first before the per-incident cap.
    take: 100,
    select: { id: true, name: true, kind: true },
  });
  const inferred = others
    .sort((a, b) => Number(preferred.has(b.kind)) - Number(preferred.has(a.kind)))
    .map(row => ({
      id: null,
      connectionId: row.id,
      connectionName: row.name,
      connectionKind: row.kind,
      source: 'INFERRED' as const,
      selector: {},
      recipes: null,
    }));
  const all = [...explicit, ...inferred];
  return { bindings: all.slice(0, MAX_BINDINGS), omitted: Math.max(0, all.length - MAX_BINDINGS) };
}

type Gap = EvidencePack['missing'][number];

interface MetricStats {
  mean: number | null;
  last: number | null;
  max: number | null;
  series: number;
  preMean: number | null;
  onsetDeltaPct: number | null;
  anomalyScore: number | null;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  // eslint-disable-next-line security/detect-object-injection -- numeric indexes within the sorted array
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * One metric read reduced to numbers. With raw points (adapters that expose `series`), it also compares the
 * minutes before investigation onset with the minutes since (onset delta) and scores the change against the
 * pre-onset spread (median absolute deviation, as metric-anomaly does): an anomaly score above ~3 is unusual.
 */
export async function readMetric(
  adapter: ConnectorAdapter,
  context: ReturnType<typeof contextFor>,
  query: string,
  window: TimeWindow,
  cacheKey: string,
  openedAt: Date,
  reduction?: Pick<Recipe, 'metricColumn' | 'denominatorColumn' | 'aggregateSeries'>
): Promise<MetricStats | null> {
  if (adapter.series) {
    const raw = await cached(`${cacheKey}|raw`, () => adapter.series!(context, { query, window }));
    const identities = new Set(
      raw
        .map(
          entry =>
            entry.labels.column ??
            entry.labels.aggregate ??
            entry.labels.metric ??
            entry.labels.__name__
        )
        .filter(Boolean)
    );
    if (!reduction?.metricColumn && !reduction?.aggregateSeries && identities.size > 1)
      throw new ConnectorError(
        'UNSUPPORTED',
        'Distinct metric series require separate recipes or an explicit compatible aggregation'
      );
    let selected = raw;
    if (reduction?.metricColumn) {
      selected = raw.filter(entry => entry.labels.column === reduction.metricColumn);
      if (reduction.denominatorColumn) {
        const denominators = raw.filter(
          entry => entry.labels.column === reduction.denominatorColumn
        );
        const counts = new Map(denominators.flatMap(entry => entry.points));
        selected = selected.map(entry => {
          let numerator = 0;
          let denominator = 0;
          let aligned = 0;
          for (const [at, value] of entry.points) {
            const count = counts.get(at);
            if (count === undefined || count < 0) continue;
            numerator += value;
            denominator += count;
            aligned += 1;
          }
          return {
            ...entry,
            points:
              aligned === entry.points.length && denominator > 0
                ? [[window.end.getTime(), (numerator / denominator) * 100] as [number, number]]
                : [],
          };
        });
      } else {
        // Counts represent the full queried window, not the average five-minute bucket.
        selected = selected.map(entry => ({
          ...entry,
          points: [[window.end.getTime(), entry.points.reduce((sum, [, value]) => sum + value, 0)]],
        }));
      }
    }
    const series = selected.slice(0, 8).filter(entry => entry.points.length);
    if (!series.length) return null;
    const points = series.flatMap(entry => entry.points);
    const values = points.map(([, value]) => value);
    const means = series.map(
      entry => entry.points.reduce((sum, [, v]) => sum + v, 0) / entry.points.length
    );
    const onset = openedAt.getTime();
    const pre = points.filter(([at]) => at < onset).map(([, value]) => value);
    const post = points.filter(([at]) => at >= onset).map(([, value]) => value);
    const preMean = pre.length ? pre.reduce((a, b) => a + b, 0) / pre.length : null;
    const postMean = post.length ? post.reduce((a, b) => a + b, 0) / post.length : null;
    let anomalyScore: number | null = null;
    if (pre.length >= 3 && postMean !== null) {
      const center = median(pre);
      const mad = median(pre.map(value => Math.abs(value - center))) * 1.4826;
      anomalyScore = mad > 0 ? round((postMean - center) / mad) : null;
    }
    const firstPoints = series[0].points;
    return {
      mean: round(means.reduce((a, b) => a + b, 0) / means.length),
      last: round(firstPoints[firstPoints.length - 1]?.[1]),
      max: round(Math.max(...values)),
      series: series.length,
      preMean: round(preMean),
      onsetDeltaPct:
        preMean !== null && postMean !== null && preMean !== 0
          ? round(((postMean - preMean) / Math.abs(preMean)) * 100)
          : null,
      anomalyScore,
    };
  }
  const summary = await cached(cacheKey, () => adapter.metrics!(context, { query, window }));
  if (!summary.series.length) return null;
  const max = Math.max(...summary.series.map(s => s.max ?? Number.NEGATIVE_INFINITY));
  return {
    mean: round(summary.series.reduce((sum, s) => sum + (s.mean ?? 0), 0) / summary.series.length),
    last: round(summary.series[0]?.last),
    max: Number.isFinite(max) ? round(max) : null,
    series: summary.series.length,
    preMean: null,
    onsetDeltaPct: null,
    anomalyScore: null,
  };
}

/** Where a person can see the same data in the vendor's own UI (only for an http(s) address). */
export function deepLink(
  connection: { kind: ObservabilityKind; baseUrl: string; org: string | null },
  recipe: Recipe,
  query: string,
  service: string | null
): string | undefined {
  let base: URL;
  try {
    base = new URL(connection.baseUrl);
  } catch {
    return undefined;
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return undefined;
  const root = base.origin;
  const q = encodeURIComponent(query);
  switch (connection.kind) {
    case 'DATADOG': {
      // US1/EU/Gov: api.X -> app.X. US3/US5/AP1/AP2 serve their UI at the site host itself (us3.datadoghq.com).
      const app = /^https?:\/\/api\.(us3|us5|ap1|ap2)\./.test(root)
        ? root.replace('://api.', '://')
        : root.replace('://api.', '://app.');
      if (recipe.capability === 'logs') return `${app}/logs?query=${q}`;
      if (recipe.capability === 'traces') return `${app}/apm/traces?query=${q}`;
      return service
        ? `${app}/apm/services/${encodeURIComponent(service)}`
        : `${app}/metric/explorer`;
    }
    case 'PROMETHEUS':
      return `${root}/graph?g0.expr=${q}&g0.tab=0`;
    case 'GRAFANA':
      return `${root}/explore`;
    // Loki and Tempo are APIs without a UI: an /explore link there is dead.
    case 'LOKI':
    case 'TEMPO':
      return undefined;
    case 'SENTRY':
      return connection.org
        ? `${root}/organizations/${encodeURIComponent(connection.org)}/issues/?query=${q}`
        : undefined;
    case 'NEW_RELIC':
      return base.hostname.includes('.eu.')
        ? 'https://one.eu.newrelic.com/data-exploration'
        : 'https://one.newrelic.com/data-exploration';
    default:
      return undefined;
  }
}

/** Log lines and error text can name people; metrics, KPIs, topology and changes are operational data. */
const KIND_PROVIDER = { GITHUB: 'github', GITLAB: 'gitlab', AZURE_DEVOPS: 'azure' } as const;

const SECTION_DATA_CLASS = (capability: string) =>
  capability === 'logs' ||
  capability === 'errors' ||
  capability === 'traces' ||
  capability === 'mcp'
    ? ('PERSONAL' as const)
    : ('INTERNAL' as const);

/** One CI run: its outcome and, for each failed job, the failed steps and the last log line (masked). */
export function runSection(
  repository: string,
  result: Awaited<ReturnType<NonNullable<ConnectorAdapter['pipelines']>>>
): Pick<EvidenceSection, 'status' | 'summary' | 'dataClass' | 'link'> {
  const run = result.runs[0];
  if (!run) return { status: 'empty', summary: `${clip(repository, 80)}: the run was not found.` };
  const jobs = (result.failedJobs ?? []).slice(0, 3).map(job => {
    const tail = job.logTail.trim().split('\n').filter(Boolean).at(-1);
    return `${clip(job.name, 60)} ${clip(job.conclusion, 20)}${
      job.failedSteps.length
        ? ` at ${job.failedSteps
            .slice(0, 2)
            .map(step => clip(step, 50))
            .join(', ')}`
        : ''
    }${tail ? ` (last line: ${maskVolatileText(tail).slice(0, 160)})` : ''}`;
  });
  const started = run.startedAt ? Date.parse(run.startedAt) : NaN;
  const ended = run.updatedAt ? Date.parse(run.updatedAt) : NaN;
  const minutes =
    Number.isFinite(started) && Number.isFinite(ended)
      ? Math.round((ended - started) / 60_000)
      : null;
  return {
    status: 'ok',
    // A failed job's last log line is log text.
    ...(jobs.length ? { dataClass: 'PERSONAL' as const } : {}),
    ...(run.url ? { link: run.url.slice(0, 500) } : {}),
    summary: [
      `${clip(repository, 80)}: ${clip(run.name, 60)} on ${clip(run.branch, 40)} (${clip(run.event, 20)}) at ${clip(run.sha, 12)}, ${clip(run.conclusion ?? run.status, 20)}${minutes !== null ? ` after ${minutes} min` : ''}.`,
      jobs.length ? `Failed jobs: ${jobs.join('; ')}.` : 'No failed jobs reported.',
      'Build result only; deployment state is not verified.',
    ]
      .join('\n')
      .slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
  };
}

const KPI_LABELS: ReadonlyArray<[string, string, string]> = [
  ['error_pct', 'error rate', '%'],
  ['p95_ms', 'p95', ' ms'],
  ['p99_ms', 'p99', ' ms'],
  ['p50_ms', 'p50', ' ms'],
  ['avg_ms', 'avg', ' ms'],
  ['max_ms', 'max', ' ms'],
];

/** APM KPIs in words, each against the same window a week earlier; error rate drives the ranking. */
export function kpiSection(
  now: Record<string, unknown>,
  before?: Record<string, unknown>
): Pick<EvidenceSection, 'status' | 'summary' | 'metric' | 'unit'> {
  const compare = (key: string, unit: string) => {
    const value = num(Reflect.get(now, key));
    if (value === null) return null;
    const old = before ? num(Reflect.get(before, key)) : null;
    const delta = old !== null && old !== 0 ? round(((value - old) / Math.abs(old)) * 100) : null;
    return `${round(value)}${unit}${old !== null ? ` (week ago ${round(old)}${unit}${delta !== null ? `, ${delta >= 0 ? '+' : ''}${delta}%` : ''})` : ''}`;
  };
  const parts: string[] = [];
  const spans = num(now.spans ?? now.transactions);
  const errors = num(now.errors);
  if (spans !== null)
    parts.push(
      `${round(spans)} ${num(now.transactions) !== null ? 'transactions' : 'spans'}${before && num(before.spans ?? before.transactions) !== null ? ` (week ago ${round(num(before.spans ?? before.transactions))})` : ''}`
    );
  if (errors !== null) parts.push(`${round(errors)} errors`);
  for (const [key, label, unit] of KPI_LABELS) {
    const text = compare(key, unit);
    if (text) parts.push(`${label} ${text}`);
  }
  const rate = num(now.error_pct);
  const oldRate = before ? num(before.error_pct) : null;
  return {
    status: 'ok',
    summary: `${parts.join(', ')}.`.slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
    ...(rate !== null
      ? {
          unit: '%' as const,
          metric: {
            mean: rate,
            last: null,
            max: null,
            baselineMean: oldRate,
            deltaPct:
              oldRate !== null && oldRate !== 0
                ? round(((rate - oldRate) / Math.abs(oldRate)) * 100)
                : null,
          },
        }
      : {}),
  };
}

/** Rollouts, then the pods that are restarting or not ready and why, then warning events. */
export function kubernetesText(
  namespace: string,
  result: Awaited<ReturnType<NonNullable<ConnectorAdapter['kubernetes']>>>
): string {
  const unhealthy = result.workloads.filter(
    workload => workload.rollout !== 'complete' || workload.ready < workload.desired
  );
  const pods = result.pods.filter(pod => pod.restarts > 0 || !pod.ready).slice(0, 4);
  const warnings = result.events.filter(event => event.type !== 'Normal').slice(0, 3);
  return [
    `${clip(namespace, 63)}: ${result.workloads.length} workloads, ${unhealthy.length} not healthy${
      unhealthy.length
        ? ` (${unhealthy
            .slice(0, 4)
            .map(w => `${clip(w.name, 40)} ${w.ready}/${w.desired} ${w.rollout}`)
            .join('; ')})`
        : ''
    }.`,
    pods.length
      ? `Pods: ${pods
          .map(
            pod =>
              `${clip(pod.name, 50)} ${pod.restarts} restarts${pod.reason ? `, ${clip(pod.reason, 30)}` : ''}${pod.images?.length ? ` images ${pod.images.join(', ')}` : ''}${pod.lastTermination ? `, last exit ${clip(pod.lastTermination, 30)}` : ''}${pod.ready ? '' : ', not ready'}`
          )
          .join('; ')}.`
      : '',
    warnings.length
      ? `Warning events: ${warnings
          .map(
            event =>
              `${clip(event.reason, 30)} ×${event.count} on ${clip(event.object, 50)}${event.at ? ` (last ${event.at.slice(0, 16)}Z)` : ''}: ${maskVolatileText(event.message).slice(0, 100)}`
          )
          .join('; ')}.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Credential or scope changes and setup probes must never reuse an earlier account's evidence. */
function readIdentity(
  connection: Parameters<typeof contextFor>[0],
  request: EvidenceRequest
): string {
  const scope = createHash('sha256')
    .update(
      JSON.stringify([
        connection.baseUrl,
        connection.region,
        connection.org,
        connection.project,
        connection.credential,
      ])
    )
    .digest('hex')
    .slice(0, 24);
  return `${connection.id}:${scope}${request.incidentId.startsWith('test:') ? `:preview:${request.now.getTime()}` : ''}`;
}

function evidenceContext(
  connection: Parameters<typeof contextFor>[0],
  request: EvidenceRequest,
  deps: EvidenceDependencies
): ReturnType<typeof contextFor> {
  const context = contextFor(connection, { fetch: deps.fetch, signal: request.signal });
  const fetch = context.fetch;
  context.fetch = async (input, init) => {
    const budget = deps.readBudget;
    if (budget) {
      const own = budget.byConnection.get(connection.id) ?? 0;
      const exact = Boolean(
        request.referenceTraceId ?? alertContext(request.leadAlert ?? null).traceId
      );
      if (
        budget.calls >= (exact ? 64 : 62) ||
        own >= (exact ? 12 : 11) ||
        Date.now() >= budget.deadline
      )
        throw new ConnectorError('UNSUPPORTED', 'Investigation read budget exhausted', undefined, {
          detail: 'Read skipped because of call or time limits',
        });
      budget.calls += 1;
      budget.byConnection.set(connection.id, own + 1);
    }
    if (
      !deps.admit &&
      !(
        await checkRateLimit(
          `telemetry:connection:${connection.id}`,
          CONNECTION_READS_PER_MINUTE,
          60_000
        )
      ).allowed
    )
      throw new ConnectorError('HTTP_ERROR', 'Shared connection read limit reached', 429);
    return fetch(input, init);
  };
  return context;
}

async function runRecipe(
  recipe: Recipe,
  binding: Binding,
  connection: Awaited<ReturnType<typeof loadConnectionForLane>> & object,
  request: EvidenceRequest,
  windows: { current: TimeWindow; baseline: TimeWindow | null },
  deps: EvidenceDependencies,
  broken: Set<string>,
  code: CodeContext = { refs: [], repositories: [], namespaces: [] }
): Promise<RecipeResult> {
  const kind = connection.connection.kind;
  // eslint-disable-next-line security/detect-object-injection -- kind is a member of the closed union
  const adapter = (deps.adapters ?? CONNECTOR_ADAPTERS)[kind];
  // eslint-disable-next-line security/detect-object-injection -- kind is a member of the closed union
  const kindLabel = KIND_LABELS[kind] ?? kind;
  const base: Omit<EvidenceSection, 'status' | 'summary'> = {
    recipeId: recipe.id,
    signal: recipe.signal,
    label: `${recipe.label} (${kindLabel})`.slice(0, 120),
    connection: {
      id: connection.connection.id,
      name: connection.connection.name.slice(0, 64),
      kind,
    },
    binding: binding.source,
    identity: {
      service: request.resolution.service,
      ...(binding.selector.service ? { vendorService: binding.selector.service } : {}),
      environment: binding.environment || null,
    },
    dataClass: SECTION_DATA_CLASS(recipe.capability),
  };
  const skipped = (reason: string, gapReason: Gap['reason'], detail: string) => ({
    section: { ...base, status: 'skipped' as const, reason, summary: detail.slice(0, 200) },
    gap: {
      reason: gapReason,
      connectionId: connection.connection.id,
      detail: `${base.label}: ${detail}`.slice(0, 200),
    },
  });
  if (broken.has(connection.connection.id))
    return skipped('CONNECTION_FAILING', 'ERROR', 'skipped after an earlier read failed');
  // Alert-supplied names reach vendor queries: anything a selector could not hold is treated as missing.
  const named = (value: string | null | undefined, pattern: RegExp) =>
    value && pattern.test(value) ? value : null;
  const vars = {
    service: named(binding.selector.service ?? request.resolution.service, SELECTOR_NAME),
    env: named(binding.selector.env ?? request.resolution.env, SELECTOR_NAME),
    matchers: binding.selector.matchers ?? null,
    entity: named(binding.selector.entity ?? request.resolution.entity, ENTITY_NAME),
    alertMatchers: request.resolution.matchers ?? null,
    serviceLabel: binding.serviceLabel,
  };
  if (
    vars.env &&
    request.resolution.env &&
    vars.env !== request.resolution.env &&
    binding.environment !== request.resolution.env
  )
    return skipped(
      'ENVIRONMENT_MISMATCH',
      'NOT_ALLOWED',
      'Binding environment does not match this incident'
    );
  const scopeVerified =
    !request.resolution.env ||
    binding.environment === request.resolution.env ||
    /\{\{(?:env|ddTags|ddEnv|esEnv|promSelector|tempoEnv)\}\}/.test(recipe.query ?? '') ||
    recipe.capability === 'errors' ||
    (recipe.capability === 'apm' && (kind === 'DATADOG' || kind === 'ELASTIC'));
  base.scopeVerified =
    scopeVerified &&
    !(
      request.resolution.source === 'UPTIME_KUMA' &&
      !request.resolution.env &&
      !binding.selector.env
    );
  if (scopeVerified)
    base.identity = { ...base.identity!, environment: request.resolution.env ?? vars.env };
  let query = '';
  // A rollout in the window names its namespace: better than guessing it from the environment.
  // A rollout of this service names its namespace: better than guessing from the environment (a binding's own
  // recipes always win).
  if (
    recipe.capability === 'kubernetes' &&
    !binding.recipes &&
    (binding.selector.entity || connection.connection.project || code.namespaces.length)
  )
    query = binding.selector.entity ?? connection.connection.project ?? code.namespaces[0]!;
  else if (recipe.query) {
    const rendered = renderRecipe(recipe.query, vars);
    if ('missing' in rendered)
      return skipped('UNRESOLVED', 'UNRESOLVED', `needs a ${rendered.missing} value`);
    query = rendered.query;
  } else if (recipe.capability === 'errors' && vars.env) {
    query = `environment:${vars.env}`;
  }
  const admitted = deps.admit ? await deps.admit(connection.connection.id) : true;
  if (!admitted)
    return skipped('RATE_LIMITED', 'RATE_LIMITED', 'read limit reached for this minute');
  const context = evidenceContext(
    kind === 'CLOUDWATCH' && recipe.capability === 'logs' && binding.selector.logGroup
      ? { ...connection.connection, project: binding.selector.logGroup }
      : connection.connection,
    request,
    deps
  );
  const link = deepLink(connection.connection, recipe, query, vars.service);
  if (link) Object.assign(base, { link });
  const key = (window: TimeWindow) =>
    [
      readIdentity(connection.connection, request),
      recipe.capability,
      recipe.view ?? '',
      binding.selector.logGroup ?? '',
      request.referenceTraceId ?? alertContext(request.leadAlert ?? null).traceId ?? '',
      query,
      vars.service ?? '',
      vars.env ?? '',
      bucket(window.start),
      bucket(window.end),
    ].join('|');
  try {
    if (kind === 'CLOUDWATCH') {
      const details = asRecord(asRecord(request.leadAlert?.payload).custom_details);
      const account = details.awsAccountId ?? details.AWSAccountId;
      if (typeof account === 'string' && /^[0-9]{12}$/.test(account)) {
        if (!adapter?.identity)
          return skipped(
            'UNRESOLVED',
            'UNRESOLVED',
            'AWS account identity cannot be verified by this adapter'
          );
        const caller = await cached(
          `${readIdentity(connection.connection, request)}|aws-account`,
          () => adapter.identity!(context)
        );
        if (caller.account !== account)
          return skipped(
            'NOT_ALLOWED',
            'NOT_ALLOWED',
            'Configured AWS account does not match the alarm account'
          );
        base.identity = {
          ...base.identity!,
          account: caller.account,
          ...(caller.region ? { region: caller.region } : {}),
        };
      }
    }
    switch (recipe.capability) {
      case 'metrics': {
        if (!adapter?.metrics) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no metrics read');
        const read = (window: TimeWindow) =>
          readMetric(adapter, context, query, window, key(window), request.openedAt, recipe);
        const current = await read(windows.current);
        if (!current)
          return {
            section: {
              ...base,
              status: 'empty',
              summary: recipe.denominatorColumn
                ? 'Failure rate unavailable: request denominator is zero, missing, or unaligned in the window.'
                : 'No data in the window.',
            },
          };
        let exemplarGap: string | null = null;
        if (
          recipe.id === 'alert-query' &&
          adapter.exemplars &&
          !request.referenceTraceId &&
          !alertContext(request.leadAlert ?? null).traceId
        ) {
          try {
            const exemplars = await cached(`${key(windows.current)}|exemplars`, () =>
              adapter.exemplars!(context, { query, window: windows.current })
            );
            if (exemplars[0])
              base.identity = {
                ...base.identity!,
                traceId: exemplars[0].traceId,
                at: new Date(exemplars[0].at).toISOString(),
              };
          } catch {
            exemplarGap = 'Exemplar-to-trace linkage could not be verified.';
          }
        }
        let baselineMean: number | null = null;
        let baselineGap: string | null = null;
        let baselineReason: string | undefined;
        let retryAfterMs: number | undefined;
        if (recipe.baseline && windows.baseline) {
          try {
            const baseline = await read(windows.baseline);
            baselineMean = baseline?.mean ?? null;
            if (!baseline) baselineGap = 'No matching baseline data was returned.';
          } catch (error) {
            baselineReason =
              error instanceof ConnectorError &&
              error.extra.detail === 'Read skipped because of call or time limits'
                ? 'BUDGET_LIMIT'
                : error instanceof ConnectorError
                  ? error.status
                    ? `HTTP_${error.status}`
                    : error.code
                  : 'FAILED';
            baselineGap = `Baseline comparison could not be verified (${baselineReason}).`;
            if (error instanceof ConnectorError && error.status === 429) {
              broken.add(connection.connection.id);
              retryAfterMs = error.extra.retryAfterMs;
            }
          }
        }
        const { mean, last, max, preMean, onsetDeltaPct, anomalyScore } = current;
        const deltaPct =
          baselineMean !== null && mean !== null && baselineMean !== 0
            ? round(((mean - baselineMean) / Math.abs(baselineMean)) * 100)
            : null;
        const parts = [`mean ${mean ?? 'n/a'}`, `last ${last ?? 'n/a'}`, `max ${max ?? 'n/a'}`];
        if (baselineMean !== null)
          parts.push(
            `a week ago ${baselineMean}${deltaPct !== null ? ` (${deltaPct >= 0 ? '+' : ''}${deltaPct}%)` : ''}`
          );
        if (onsetDeltaPct !== null)
          parts.push(`since onset ${onsetDeltaPct >= 0 ? '+' : ''}${onsetDeltaPct}% vs before`);
        if (anomalyScore !== null) parts.push(`anomaly score ${anomalyScore}`);
        if (baselineGap) parts.push(baselineGap);
        if (exemplarGap) parts.push(exemplarGap);
        return {
          section: {
            ...base,
            ...(recipe.unit ? { unit: recipe.unit } : {}),
            ...(baselineGap
              ? {
                  coverage: 'partial' as const,
                  ...(baselineReason ? { reason: baselineReason } : {}),
                }
              : {}),
            status: 'ok',
            metric: {
              mean,
              last,
              max,
              baselineMean,
              deltaPct,
              preMean,
              onsetDeltaPct,
              anomalyScore,
            },
            summary: `${parts.join(', ')}; ${current.series} series.`,
          },
          ...(retryAfterMs ? { retryAfterMs } : {}),
        };
      }
      case 'logs': {
        if (!adapter?.logs) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no logs read');
        const logs = await cached(key(windows.current), () =>
          adapter.logs!(context, { query, window: windows.current, limit: 50 })
        );
        if (!logs.matched)
          return { section: { ...base, status: 'empty', summary: 'No matching log lines.' } };
        const traceId = logs.lines
          .flatMap(line => [line.labels?.trace_id, line.labels?.traceId, line.labels?.['trace.id']])
          .find(id => id && /^(?:[0-9a-f]{16}|[0-9a-f]{32}|1-[0-9a-f]{8}-[0-9a-f]{24})$/i.test(id));
        if (traceId) base.identity = { ...base.identity!, traceId };
        // Grouped by masked template: numbers, ids and hosts collapse, so the pack holds shapes, not records.
        const templates = new Map<string, number>();
        for (const line of logs.lines) {
          const template = maskVolatileText(line.text).slice(0, 140);
          templates.set(template, (templates.get(template) ?? 0) + 1);
        }
        const top = [...templates.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
        return {
          section: {
            ...base,
            status: 'ok',
            summary: [
              `${logs.matched} reported matching lines; grouped sample of ${logs.lines.length}${logs.truncated ? ' (truncated)' : ''}.`,
              ...top.map(([template, count]) => `${count}× ${template}`),
            ]
              .join('\n')
              .slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
          },
        };
      }
      case 'traces': {
        if (!adapter?.traces) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no traces read');
        let traces = await cached(key(windows.current), () =>
          adapter.traces!(context, {
            query,
            window: windows.current,
            traceId: request.referenceTraceId ?? alertContext(request.leadAlert ?? null).traceId,
          })
        );
        if (!traces.traces.length)
          return { section: { ...base, status: 'empty', summary: 'No matching traces.' } };
        let expansionGap: string | null = null;
        if (
          traces.searchOnly &&
          !request.referenceTraceId &&
          !alertContext(request.leadAlert ?? null).traceId
        ) {
          const id = traces.traces[0].traceId;
          if (/^(?:[0-9a-f]{16}|[0-9a-f]{32})$/i.test(id)) {
            try {
              const expanded = await cached(`${key(windows.current)}|representative|${id}`, () =>
                adapter.traces!(context, { traceId: id, query, window: windows.current })
              );
              if (
                expanded.traces.length &&
                expanded.traces.every(trace => trace.traceId === id) &&
                !expanded.searchOnly
              )
                traces = expanded;
              else
                expansionGap =
                  'Representative trace details could not be verified from the search result.';
            } catch {
              expansionGap =
                'Representative trace details could not be read; search roots do not identify the failing span.';
            }
          }
        }
        const inWindow = traces.traces.filter(trace => {
          const start = trace.startedAt ? Date.parse(trace.startedAt) : NaN;
          return (
            !Number.isFinite(start) ||
            (start <= windows.current.end.getTime() &&
              start + (trace.durationMs ?? 0) >= windows.current.start.getTime())
          );
        });
        if (!inWindow.length)
          return {
            section: {
              ...base,
              status: 'empty',
              reason: 'OUTSIDE_WINDOW',
              summary:
                'Returned trace observations are outside the incident window and were excluded.',
            },
          };
        traces = { ...traces, traces: inWindow };
        const exactId = request.referenceTraceId ?? alertContext(request.leadAlert ?? null).traceId;
        if (exactId && traces.traces.some(trace => trace.traceId !== exactId))
          return skipped(
            'UNSUPPORTED',
            'UNSUPPORTED',
            'Connector did not return the requested exact trace'
          );
        const representative = traces.traces[0];
        const serviceSpans = representative.spans.filter(span => span.service === vars.service);
        const identitySpan = serviceSpans.find(span => span.error) ?? serviceSpans[0];
        const rootIdentity =
          representative.rootService === vars.service && identitySpan?.depth === 0
            ? representative
            : undefined;
        const environment = identitySpan?.environment ?? rootIdentity?.environment;
        const revision = identitySpan?.revision ?? rootIdentity?.revision;
        const workload = identitySpan?.workload ?? rootIdentity?.workload;
        if (environment && vars.env && environment !== vars.env)
          return skipped(
            'ENVIRONMENT_MISMATCH',
            'NOT_ALLOWED',
            'Returned trace is in a different environment'
          );
        if (environment) {
          base.scopeVerified = true;
          base.identity = {
            ...base.identity!,
            environment: request.resolution.env ?? environment,
          };
        }
        base.identity = {
          ...base.identity!,
          ...(revision ? { revision } : {}),
          ...(workload ? { workload } : {}),
          ...(representative.operationId ? { operationId: representative.operationId } : {}),
          ...(representative.startedAt ? { at: representative.startedAt } : {}),
        };
        const failingSpans = traces.traces
          .flatMap(trace => trace.spans.filter(span => span.error))
          .slice(0, 3);
        base.identity = {
          ...base.identity!,
          failedOperation: Boolean(identitySpan?.error) && !traces.searchOnly,
        };
        const errors = traces.traces.reduce((sum, trace) => sum + trace.errorCount, 0);
        const slowest = [...traces.traces].sort(
          (a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0)
        )[0];
        const services = [...new Set(traces.traces.flatMap(trace => trace.services))].slice(0, 6);
        return {
          section: {
            ...base,
            identity: {
              ...base.identity!,
              ...((request.referenceTraceId ?? alertContext(request.leadAlert ?? null).traceId)
                ? {
                    traceId:
                      request.referenceTraceId ?? alertContext(request.leadAlert ?? null).traceId,
                  }
                : {}),
            },
            status: 'ok',
            ...(expansionGap ||
            traces.searchOnly ||
            traces.truncated ||
            traces.traces.some(trace => trace.truncated || !trace.startedAt)
              ? { coverage: 'partial' as const }
              : {}),
            summary: [
              `${traces.traces.length} traces, ${traces.searchOnly ? 'failing span unverified from search summaries' : `${errors} observed error spans`}.${(request.referenceTraceId ?? alertContext(request.leadAlert ?? null).traceId) ? ` Exact alert trace ID: ${request.referenceTraceId ?? alertContext(request.leadAlert ?? null).traceId}.` : ' Bounded error-trace search.'}`,
              slowest
                ? `Slowest: ${clip(slowest.rootService, 60)} ${clip(slowest.rootName, 80)} ${round(slowest.durationMs)} ms.`
                : '',
              expansionGap ?? '',
              traces.truncated || traces.traces.some(trace => trace.truncated)
                ? 'Bounded trace/span sample; additional spans may be absent.'
                : '',
              failingSpans.length
                ? `Failing spans: ${failingSpans.map(span => `${clip(span.service, 60)} ${clip(span.name, 80)}`).join('; ')}.`
                : 'Failing span not verified from the returned trace summary.',
              services.length ? `Services: ${services.map(s => clip(s, 40)).join(', ')}.` : '',
            ]
              .filter(Boolean)
              .join(' '),
          },
        };
      }
      case 'errors': {
        if (!adapter?.errors) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no error read');
        const details = asRecord(asRecord(request.leadAlert?.payload).custom_details);
        const issueId = asRecord(details.issue).id;
        const eventId = details.event_id ?? asRecord(details.event).event_id;
        const release =
          typeof details.release === 'string' ? details.release : asRecord(details.release).version;
        const issues = await cached(
          `${key(windows.current)}|${String(issueId ?? '')}|${String(eventId ?? '')}|${String(release ?? '')}`,
          () =>
            adapter.errors!(context, {
              query,
              environment: vars.env ?? undefined,
              ...(typeof issueId === 'string' || typeof issueId === 'number'
                ? { issueId: String(issueId) }
                : {}),
              ...(typeof eventId === 'string' ? { eventId } : {}),
              ...(typeof release === 'string' ? { release } : {}),
              window: windows.current,
            })
        );
        if (!issues.issues.length)
          return {
            section: { ...base, status: 'empty', summary: 'No issues seen in the window.' },
          };
        return {
          section: {
            ...base,
            ...(issues.issues[0]?.link ? { link: issues.issues[0].link } : {}),
            ...(issues.eventGap ? { coverage: 'partial' as const } : {}),
            status: 'ok',
            summary: [
              `${issues.issues.length}${issues.truncated ? '+' : ''} issues seen.`,
              ...(issues.event
                ? [
                    `Exact event ${issues.event.id} at ${issues.event.at}, release ${issues.event.release ?? 'unverified'}.`,
                  ]
                : []),
              ...(issues.eventGap ? [issues.eventGap] : []),
              ...issues.issues
                .slice(0, 3)
                .map(
                  issue =>
                    `${issue.events ?? 'unverified'} incident-window events${issue.lifetimeEvents !== undefined ? ` (${issue.lifetimeEvents ?? '?'} issue-wide)` : ''}: ${maskVolatileText(issue.title).slice(0, 120)}${issue.status === 'regressed' ? ' (regressed)' : ''}${issue.link ? ` ${issue.link}` : ''}`
                ),
            ].join('\n'),
          },
        };
      }
      case 'apm': {
        if (!adapter?.apm) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no APM read');
        if (!vars.service) return skipped('UNRESOLVED', 'UNRESOLVED', 'needs a service value');
        const view = recipe.view ?? 'kpis';
        const result = await cached(key(windows.current), () =>
          adapter.apm!(context, {
            view,
            service: vars.service!,
            environment: vars.env ?? undefined,
            window: windows.current,
          })
        );
        if (view === 'kpis') {
          const summary = (result.summary ?? {}) as Record<string, unknown>;
          // Zero spans is "nothing recorded under this name", not a healthy service.
          if (
            !Object.values(summary).some(value => num(value) !== null) ||
            num(summary.spans) === 0 ||
            num(summary.transactions) === 0
          )
            return {
              section: {
                ...base,
                status: 'empty',
                summary: `No ${num(summary.transactions) === 0 ? 'transactions' : 'spans'} recorded for ${clip(vars.service, 60)} in the window.`,
              },
            };
          let before: Record<string, unknown> | undefined;
          let baselineGap: string | null = null;
          if (windows.baseline) {
            try {
              const previous = await cached(key(windows.baseline), () =>
                adapter.apm!(context, {
                  view,
                  service: vars.service!,
                  environment: vars.env ?? undefined,
                  window: windows.baseline!,
                })
              );
              before = asRecord(previous.summary);
            } catch (error) {
              baselineGap = `Baseline comparison could not be verified (${error instanceof ConnectorError ? (error.status ? `HTTP_${error.status}` : error.code) : 'FAILED'}).`;
            }
          }
          const kpis = kpiSection(summary, before);
          const dimensions = [
            Array.isArray(result.operations) ? `Operations: ${clip(result.operations, 200)}` : '',
            Array.isArray(result.versions) ? `Versions: ${clip(result.versions, 200)}` : '',
            typeof result.coverage === 'string' ? result.coverage : '',
          ].filter(Boolean);
          return {
            section: {
              ...base,
              ...kpis,
              ...(baselineGap || result.partial === true ? { coverage: 'partial' as const } : {}),
              summary: [kpis.summary, ...dimensions, ...(baselineGap ? [baselineGap] : [])]
                .join('\n')
                .slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
            },
          };
        }
        const dependencies = Array.isArray(result.dependencies)
          ? (result.dependencies as Array<Record<string, unknown>>)
          : [];
        return {
          section: {
            ...base,
            status: dependencies.length ? 'ok' : 'empty',
            summary: dependencies.length
              ? `${num(result.total) ?? dependencies.length} edges: ${dependencies
                  .slice(0, 6)
                  .map(edge => `${clip(edge.source, 40)} → ${clip(edge.target, 40)}`)
                  .join('; ')}.`
              : 'No dependencies recorded.',
          },
        };
      }
      case 'releases': {
        if (!adapter?.releases) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no release read');
        const result = await cached(key(windows.current), () =>
          adapter.releases!(context, { window: windows.current })
        );
        const releases = Array.isArray(result.releases)
          ? (result.releases as Array<Record<string, unknown>>)
          : [];
        return {
          section: {
            ...base,
            status: releases.length ? 'ok' : 'empty',
            summary: releases.length
              ? releases
                  .slice(0, 5)
                  .map(
                    release =>
                      `${clip(release.version, 60)} at ${clip(release.at, 30)}${num(release.newIssues) ? `, ${num(release.newIssues)} new issues` : ''}`
                  )
                  .join('\n')
              : 'No releases in the window.',
          },
        };
      }
      case 'repository': {
        if (!adapter?.repositoryAccess)
          return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no scoped repository probe');
        const repository = binding.selector.entity;
        if (!repository)
          return skipped(
            'UNRESOLVED',
            'UNRESOLVED',
            'Set the exact repository path in the binding entity to verify repository reads'
          );
        if (!repositoryAllowed(connection.connection.org, repository))
          return skipped(
            'NOT_ALLOWED',
            'NOT_ALLOWED',
            'Repository is outside the configured organization scope'
          );
        const result = await cached(
          `${readIdentity(connection.connection, request)}|repository-access|${repository}`,
          () => adapter.repositoryAccess!(context, { repository })
        );
        return {
          section: {
            ...base,
            status: 'ok',
            supportsDiagnosis: false,
            ...(typeof result.url === 'string' ? { link: result.url.slice(0, 500) } : {}),
            summary: `Repository read verified: ${clip(result.repository ?? repository, 128)}, default branch ${clip(result.defaultBranch ?? 'not returned', 80)}. This access probe is not an incident change or a deployment observation.`,
          },
        };
      }
      case 'diff': {
        if (!adapter?.diff) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no diff read');
        const provider = KIND_PROVIDER[kind as keyof typeof KIND_PROVIDER];
        const refs = code.refs.filter(
          ref =>
            ref.provider === provider &&
            (kind === 'AZURE_DEVOPS'
              ? ref.url.startsWith(`${connection.connection.baseUrl.replace(/\/+$/, '')}/`)
              : webHostOf(kind as 'GITHUB' | 'GITLAB', connection.connection.baseUrl) ===
                ref.host) &&
            repositoryAllowed(connection.connection.org, ref.repository)
        );
        if (!refs.length)
          return {
            section: {
              ...base,
              status: 'empty',
              summary: 'No commit or pull request in the window points at this connection.',
            },
          };
        let failure: unknown;
        const diffs = await Promise.all(
          refs.map(ref =>
            cached(`${readIdentity(connection.connection, request)}|diff|${ref.url}`, () =>
              adapter.diff!(context, ref)
            ).catch((error: unknown) => {
              failure ??= error;
              return null;
            })
          )
        );
        const read = diffs.filter((diff): diff is NonNullable<typeof diff> => diff !== null);
        const exactCommit = refs.find(ref => ref.type === 'commit');
        if (exactCommit) base.identity = { ...base.identity!, commit: exactCommit.id };
        // Nothing read: surface the backend's own failure (status, 404, rate limit), not a status-less error.
        if (!read.length)
          throw failure instanceof ConnectorError
            ? failure
            : new ConnectorError('HTTP_ERROR', 'The diff could not be read');
        Object.assign(base, { link: read[0]!.url.slice(0, 500) });
        return {
          section: {
            ...base,
            status: 'ok',
            // File paths and line counts only: the patch text never leaves OpsKnight in the pack.
            summary: read
              .map(
                diff =>
                  `${clip(diff.title, 90)} (${clip(diff.ref, 20)}): ${diff.filesChanged} files, +${diff.additions} −${diff.deletions}; ${diff.files
                    .slice()
                    .sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions))
                    .slice(0, 4)
                    .map(file => clip(file.path, 60))
                    .join(', ')}`
              )
              .join('\n'),
          },
        };
      }
      case 'pipelines': {
        if (kind === 'AZURE_DEVOPS') {
          const own = alertContext(request.leadAlert ?? null).azureBuild;
          if (!adapter?.azurePipelines)
            return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no Azure pipeline read');
          if (!own) {
            const project = connection.connection.project;
            const pipelineId = binding.selector.pipelineId;
            if (!project || !pipelineId)
              return skipped(
                'UNRESOLVED',
                'UNRESOLVED',
                'Needs an exact Azure build reference, or a bound project and pipeline ID'
              );
            const result = await cached(
              `${key(windows.current)}|project:${project}|pipeline:${pipelineId}`,
              () => adapter.azurePipelines!(context, { project, pipelineId })
            );
            const revisions = new Set(
              code.refs.filter(ref => ref.type === 'commit').map(ref => ref.id)
            );
            const runs = (Array.isArray(result.runs) ? result.runs : [])
              .map(asRecord)
              .filter(run => {
                const at = Date.parse(String(run.startedAt ?? run.finishedAt ?? ''));
                return (
                  Number.isFinite(at) &&
                  at >= windows.current.start.getTime() &&
                  at <= windows.current.end.getTime() &&
                  (!revisions.size || (typeof run.commit === 'string' && revisions.has(run.commit)))
                );
              });
            const failure = asRecord(result.failure);
            const failureMatches = runs.some(run => run.id === failure.runId);
            return {
              section: {
                ...base,
                status: runs.length ? 'ok' : 'empty',
                ...(typeof runs[0]?.url === 'string' ? { link: runs[0].url.slice(0, 500) } : {}),
                summary:
                  `${project} pipeline ${pipelineId}: ${runs.length} runs returned for the incident window${revisions.size ? ' and referenced revision' : ''}. Build result only; deployment state is unverified. Bounded recent-run page; older runs were not scanned. ${maskVolatileText(JSON.stringify(runs.map(run => ({ id: run.id, result: run.result, commit: run.commit, startedAt: run.startedAt }))))}${failureMatches ? ` Failed tasks: ${maskVolatileText(JSON.stringify(failure.records))}. Failure excerpt: ${maskVolatileText(JSON.stringify(failure.logTail))}` : ''}`.slice(
                    0,
                    AUTO_INVESTIGATION_LIMITS.sectionChars
                  ),
              },
            };
          }
          const root = new URL(connection.connection.baseUrl);
          if (
            root.hostname !== 'dev.azure.com' ||
            root.pathname.split('/').filter(Boolean)[0] !== own.organization
          )
            return skipped(
              'NOT_ALLOWED',
              'NOT_ALLOWED',
              'Alert build belongs to a different Azure organization'
            );
          if (connection.connection.project && connection.connection.project !== own.project)
            return skipped(
              'NOT_ALLOWED',
              'NOT_ALLOWED',
              'Alert build belongs to a different Azure project'
            );
          const result = await cached(`${key(windows.current)}|${own.project}|${own.buildId}`, () =>
            adapter.azurePipelines!(context, own)
          );
          const runs = Array.isArray(result.runs) ? result.runs : [];
          const run = runs[0] as Record<string, unknown> | undefined;
          if (binding.selector.pipelineId && run?.pipelineId !== binding.selector.pipelineId)
            return skipped(
              'NOT_ALLOWED',
              'NOT_ALLOWED',
              'Alert build is outside the configured Azure pipeline'
            );
          return {
            section: {
              ...base,
              status: run ? 'ok' : 'empty',
              ...(typeof run?.url === 'string' ? { link: run.url.slice(0, 500) } : {}),
              identity: {
                ...base.identity!,
                ...(typeof run?.commit === 'string' ? { commit: run.commit } : {}),
              },
              summary:
                `${own.project} build ${own.buildId}: ${clip(run?.result ?? run?.status ?? 'not returned', 40)}. Build result does not verify deployment. Failed tasks: ${maskVolatileText(JSON.stringify(asRecord(result.failure).records ?? []))}. Failure excerpt: ${maskVolatileText(JSON.stringify(asRecord(result.failure).logTail ?? []))}`.slice(
                  0,
                  AUTO_INVESTIGATION_LIMITS.sectionChars
                ),
            },
          };
        }
        if (!adapter?.pipelines) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no pipeline read');
        const provider = kind === 'GITLAB_CI' ? 'gitlab' : 'github';
        const host = webHostOf(
          kind === 'GITLAB_CI' ? 'GITLAB' : 'GITHUB',
          connection.connection.baseUrl
        );
        const own = code.alertRun;
        // A CI alert names the run that failed: read that run and its failed jobs first.
        if (
          own &&
          own.provider === provider &&
          own.host === host &&
          repositoryAllowed(connection.connection.org, own.repository)
        ) {
          const result = await cached(
            `${readIdentity(connection.connection, request)}|run|${own.repository}|${own.runId}`,
            () => adapter.pipelines!(context, { repository: own.repository, runId: own.runId })
          );
          return {
            section: {
              ...base,
              ...runSection(own.repository, result),
              identity: {
                ...base.identity!,
                ...(result.runs[0]?.sha ? { commit: result.runs[0].sha } : {}),
              },
            },
          };
        }
        const boundRepository =
          binding.selector.entity &&
          binding.selector.entity.split('/').length >= 2 &&
          binding.selector.entity.split('/').length <= 10 &&
          binding.selector.entity
            .split('/')
            .every(
              segment => /^[A-Za-z0-9._-]+$/.test(segment) && segment !== '.' && segment !== '..'
            )
            ? { provider, host, repository: binding.selector.entity }
            : null;
        const repositories = [
          ...(boundRepository ? [boundRepository] : []),
          ...code.repositories,
        ].filter(
          repo =>
            repo.provider === provider &&
            repo.host === host &&
            repositoryAllowed(connection.connection.org, repo.repository)
        );
        if (!repositories.length)
          return {
            section: {
              ...base,
              status: 'empty',
              summary: 'No repository is linked to a change in the window.',
            },
          };
        const lines: string[] = [];
        let succeeded = 0;
        let failedReads = 0;
        let returned = 0;
        for (const repo of repositories.slice(0, 2)) {
          // One repository this connection cannot read must not hide the others.
          const result = await cached(
            `${readIdentity(connection.connection, request)}|pipelines|${repo.repository}|${bucket(windows.current.end)}`,
            () => adapter.pipelines!(context, { repository: repo.repository })
          ).catch((error: unknown) => error as Error);
          if (result instanceof Error) {
            failedReads += 1;
            const code =
              result instanceof ConnectorError
                ? ` (${result.status ? `HTTP ${result.status}` : result.code})`
                : '';
            lines.push(
              `${clip(repo.repository, 80)}: could not be read with this connection${code}`
            );
            continue;
          }
          succeeded += 1;
          const inWindow = result.runs.filter(run => {
            const at = run.startedAt ? Date.parse(run.startedAt) : NaN;
            return (
              Number.isFinite(at) &&
              at >= windows.current.start.getTime() &&
              at <= windows.current.end.getTime()
            );
          });
          returned += inWindow.length;
          const failed = inWindow.filter(run =>
            ['failure', 'failed', 'timed_out', 'cancelled', 'canceled'].includes(
              String(run.conclusion ?? run.status).toLowerCase()
            )
          );
          lines.push(
            `${clip(repo.repository, 80)}: ${inWindow.length} runs in the window, ${failed.length} failed${
              failed.length
                ? ` (${failed
                    .slice(0, 3)
                    .map(run => `${clip(run.name, 40)} on ${clip(run.branch, 30)}`)
                    .join('; ')})`
                : ''
            }`
          );
        }
        return {
          section: {
            ...base,
            status: succeeded === 0 ? 'error' : returned ? 'ok' : 'empty',
            ...(failedReads
              ? { reason: 'REPOSITORY_READ_FAILED', coverage: 'partial' as const }
              : {}),
            summary: [
              ...lines,
              'Bounded recent-run scan of at most two repositories; runs outside the returned recent page were not verified. Build results do not establish deployment state.',
            ]
              .join('\n')
              .slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
          },
        };
      }
      case 'deployments': {
        if (!adapter?.deployments)
          return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no deployment read');
        const app = await cached(key(windows.current), () =>
          adapter.deployments!(context, { app: query })
        );
        const field = (group: unknown, name: string) =>
          group && typeof group === 'object' ? Reflect.get(group, name) : undefined;
        const sync = clip(field(app.sync, 'status') ?? 'unknown', 30);
        const health = clip(field(app.health, 'status') ?? 'unknown', 30);
        const revision = field(app.sync, 'revision');
        const resources = field(app.resources, 'unhealthy');
        const failures = Array.isArray(resources)
          ? resources
              .slice(0, 3)
              .map(
                resource =>
                  `${clip(field(resource, 'kind'), 40)}/${clip(field(resource, 'name'), 80)}: ${clip(field(resource, 'message') ?? field(resource, 'health') ?? field(resource, 'sync'), 120)}`
              )
          : [];
        const operationAt = Date.parse(String(field(app.lastOperation, 'startedAt') ?? ''));
        const relative = Number.isFinite(operationAt)
          ? operationAt < request.openedAt.getTime()
            ? 'before incident onset'
            : 'after incident onset'
          : 'operation time unavailable';
        const last = app.lastOperation;
        return {
          section: {
            ...base,
            status: 'ok',
            identity: {
              ...base.identity!,
              ...(typeof revision === 'string' ? { revision } : {}),
              workload: query.slice(0, 128),
              deployed: sync === 'Synced',
              ...(Number.isFinite(operationAt) ? { at: new Date(operationAt).toISOString() } : {}),
            },
            summary:
              `${clip(query, 60)}: sync ${sync}, health ${health}${typeof revision === 'string' ? `, revision ${revision.slice(0, 12)}` : ''}${last ? `; last sync ${clip(field(last, 'phase'), 20)} at ${clip(field(last, 'finishedAt') ?? field(last, 'startedAt'), 30)} (${relative})` : ''}${failures.length ? `; affected resources: ${failures.join('; ')}` : ''}`.slice(
                0,
                AUTO_INVESTIGATION_LIMITS.sectionChars
              ),
          },
        };
      }
      case 'kubernetes': {
        if (!adapter?.kubernetes) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'no workload read');
        if (!isNamespace(query))
          return skipped('UNRESOLVED', 'UNRESOLVED', 'needs a Kubernetes namespace');
        const result = await cached(key(windows.current), () =>
          adapter.kubernetes!(context, {
            namespace: query,
            ...(vars.matchers && !/[~]/.test(vars.matchers)
              ? { labelSelector: vars.matchers.replace(/="([^"]*)"/g, '=$1') }
              : {}),
          })
        );
        return {
          section: {
            ...base,
            status: result.workloads.length || result.pods.length ? 'ok' : 'empty',
            summary: (result.workloads.length || result.pods.length
              ? kubernetesText(query, result)
              : `No workloads in namespace ${clip(query, 63)}.`
            ).slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
          },
        };
      }
      case 'mcp': {
        if (!adapter?.mcp) return skipped('UNSUPPORTED', 'UNSUPPORTED', 'not an MCP connection');
        if (!/^[A-Za-z0-9_.-]{1,64}$/.test(query))
          return skipped('UNSUPPORTED', 'UNSUPPORTED', 'not a valid tool name');
        const entries: Array<[string, unknown]> = [];
        for (const [name, value] of Object.entries(recipe.arguments ?? {})) {
          if (typeof value !== 'string') {
            entries.push([name, value]);
            continue;
          }
          const rendered = renderRecipe(value, vars);
          if ('missing' in rendered)
            return skipped('UNRESOLVED', 'UNRESOLVED', `needs a ${rendered.missing} value`);
          entries.push([name, rendered.query]);
        }
        const args: Record<string, unknown> = Object.fromEntries(entries);
        const result = await cached(`${key(windows.current)}|${JSON.stringify(args)}`, () =>
          adapter.mcp!(context, { tool: query, arguments: args })
        );
        const text = typeof result.text === 'string' ? result.text : JSON.stringify(result);
        // The tool ran but reported an error: a failed read, with the tool's own words.
        if (result.isError)
          return {
            section: {
              ...base,
              status: 'error',
              reason: 'TOOL_ERROR',
              summary: `The tool reported an error: ${maskVolatileText(text)}`.slice(
                0,
                AUTO_INVESTIGATION_LIMITS.sectionChars
              ),
            },
            gap: {
              reason: 'ERROR',
              connectionId: connection.connection.id,
              detail: `${base.label}: TOOL_ERROR`.slice(0, 200),
            },
          };
        return {
          section: {
            ...base,
            status: text.trim() ? 'ok' : 'empty',
            ...(result.structuredContent &&
            typeof result.structuredContent === 'object' &&
            !Array.isArray(result.structuredContent) &&
            JSON.stringify(result.structuredContent).length <=
              AUTO_INVESTIGATION_LIMITS.sectionChars
              ? {
                  structured: JSON.parse(
                    JSON.stringify(result.structuredContent, (_key, value: unknown) =>
                      typeof value === 'string' ? maskVolatileText(value) : value
                    )
                  ) as Record<string, unknown>,
                }
              : {}),
            summary:
              `Tool ${query}, source ${connection.connection.name}, window ${windows.current.start.toISOString()} to ${windows.current.end.toISOString()}. ${maskVolatileText(text)}`.slice(
                0,
                AUTO_INVESTIGATION_LIMITS.sectionChars
              ),
          },
        };
      }
    }
  } catch (error) {
    if (request.signal?.aborted) throw error;
    if (
      error instanceof ConnectorError &&
      error.extra.detail === 'Read skipped because of call or time limits'
    )
      return skipped('BUDGET_LIMIT', 'UNSUPPORTED', 'Read skipped because of call or time limits');
    const raw = error instanceof ConnectorError ? error.code : 'FAILED';
    // The status tells a refused token (401/403) from a rate limit (429); a 429 also backs the connection off.
    const code =
      raw === 'HTTP_ERROR' && error instanceof ConnectorError && error.status
        ? `HTTP_${error.status}`
        : raw;
    const detail = error instanceof ConnectorError ? error.extra.detail : undefined;
    // 404: the service, trace, run, app or index is not there in this window. That is no data, not a failure.
    if (code === 'HTTP_404')
      return {
        section: {
          ...base,
          status: 'empty',
          reason: 'NOT_FOUND',
          summary: `Nothing found (HTTP 404${detail ? `: ${detail}` : ''}).`.slice(0, 300),
        },
      };
    if (code === 'TIMEOUT' || code === 'UNREACHABLE' || code === 'BLOCKED' || code === 'HTTP_429')
      broken.add(connection.connection.id);
    return {
      section: {
        ...base,
        status: 'error',
        reason: code,
        summary: `Read failed (${code}${detail ? `: ${detail}` : ''}).`.slice(0, 300),
      },
      gap: {
        connectionId: connection.connection.id,
        reason: code === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'ERROR',
        detail: `${base.label}: ${code}${detail ? ` ${detail}` : ''}`.slice(0, 200),
      },
      ...(error instanceof ConnectorError && error.extra.retryAfterMs
        ? { retryAfterMs: error.extra.retryAfterMs }
        : {}),
    };
  }
}

/** Kuma observes a check from its own vantage point; application causes require corroborating reads. */
export function uptimeSection(payload: unknown): EvidenceSection | null {
  const details = asRecord(asRecord(payload).custom_details);
  if (!Object.keys(details).length) return null;
  const context = kumaContext({ ...asRecord(details.raw), ...details });
  const observed =
    context.state !== 'unknown' || Boolean(context.message || context.target || context.monitorId);
  const gaps = [
    context.state === 'unknown' && 'check state',
    !context.monitorId && 'monitor ID',
    !context.target && 'target',
    !context.monitorType && 'check type',
    !context.at && 'heartbeat time',
    !context.environment && 'environment',
    !context.service && 'telemetry service mapping',
  ].filter(Boolean);
  const lines = [
    `Observation: ${context.monitorName ?? 'Unnamed monitor'}${context.monitorId ? ` (monitor ${context.monitorId})` : ''} reports ${context.state.toUpperCase()}${context.monitorType ? ` (${context.monitorType})` : ''}${context.at ? ` at ${context.at}` : ''}.`,
    context.target ? `Checked target: ${context.target}.` : '',
    context.pingMs !== null
      ? `Check response time: ${context.pingMs} ms; one heartbeat, not a latency percentile.`
      : '',
    context.httpStatus !== null ? `Reported HTTP status: ${context.httpStatus}.` : '',
    context.message ? `Checker message: ${maskVolatileText(context.message).slice(0, 400)}` : '',
    context.format === 'text'
      ? 'Reduced custom notification: status was read from explicit fields or a Kuma state marker; omitted monitor details were not reconstructed.'
      : '',
    'This is an uptime-check observation, not a verified application root cause or proof that every user is affected.',
    gaps.length
      ? `Not supplied: ${gaps.join(', ')}. A monitor display name is not a verified telemetry service name.`
      : '',
    `Open checks: ${kumaNextChecks(context.failure).join(' ')}`,
  ].filter(Boolean);
  return {
    recipeId: 'uptime-check',
    signal: 'uptime',
    label: 'Uptime check (Uptime Kuma)',
    connection: null,
    binding: 'BUILT_IN',
    status: observed ? 'ok' : 'empty',
    dataClass: 'PERSONAL',
    ...(context.url ? { link: context.url } : {}),
    identity: {
      service: context.service,
      environment: context.environment,
      ...(context.at ? { at: context.at } : {}),
    },
    scopeVerified: Boolean(context.service && context.environment),
    summary: lines.join('\n').slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
  };
}

interface WindowChange {
  summary: string;
  kind: string;
  occurredAt: Date;
  url: string | null;
}

/** What the window's changes say about code: commits and pull requests to diff, repositories, namespaces. */
export interface CodeContext {
  refs: ChangeRef[];
  repositories: Array<{ provider: ChangeRef['provider']; host: string; repository: string }>;
  namespaces: string[];
  /** The CI run a GitHub Actions or GitLab pipeline alert is about. */
  alertRun?: AlertRun | null;
}

/**
 * The commit a deploy names when it links its run or environment instead: repository and sha on the same host
 * (GitHub: owner/repo/commit/sha; GitLab: group/project/-/commit/sha).
 */
function commitUrlOf(
  row: { url: string | null; version: string | null },
  labels: Record<string, unknown>
) {
  if (!row.version || !SHA.test(row.version)) return null;
  // The repository's own URL wins: a deploy's url is often the deployed site or a CI log on another host.
  if (typeof labels.repositoryUrl === 'string' && labels.repositoryUrl.startsWith('https://')) {
    const gitlab = typeof labels.project === 'string' && !labels.appNamespace;
    return `${labels.repositoryUrl}/${gitlab || /gitlab/i.test(labels.repositoryUrl) ? '-/' : ''}commit/${row.version}`;
  }
  let origin = 'https://github.com';
  try {
    if (row.url) origin = new URL(row.url).origin;
  } catch {
    return null;
  }
  if (typeof labels.repository === 'string')
    return `${origin}/${labels.repository}/commit/${row.version}`;
  if (typeof labels.project === 'string')
    return `${origin}/${labels.project}/-/commit/${row.version}`;
  return null;
}

/** A Git or CI connection's org (if set) limits which repositories a change may point it at. */
const repositoryAllowed = (org: string | null | undefined, repository: string) =>
  !org ||
  org
    .split(',')
    .map(entry => entry.trim().toLowerCase())
    .some(entry => entry && repository.toLowerCase().startsWith(`${entry}/`));

const SHA = /^[0-9a-f]{7,40}$/i;
const CODE_KINDS: ReadonlySet<string> = new Set([
  'GITHUB',
  'GITLAB',
  'AZURE_DEVOPS',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
]);
/** A Kubernetes namespace name (RFC 1123 label). */
const isNamespace = (value: string) =>
  value.length <= 63 &&
  /^[a-z0-9-]+$/.test(value) &&
  !value.startsWith('-') &&
  !value.endsWith('-');

/** Changes on the service, and workspace-wide ones (no service), in the window: newest first. */
async function windowChanges(
  request: EvidenceRequest,
  window: TimeWindow
): Promise<{ changes: WindowChange[]; code: CodeContext }> {
  const rows = await prisma.changeEvent.findMany({
    where: {
      // Workspace-wide changes only: an unmapped change from a multi-service integration is never global.
      OR: [{ serviceId: request.serviceId }, { serviceId: null, unmappedIntegrationId: null }],
      occurredAt: { gte: window.start, lte: window.end },
    },
    orderBy: { occurredAt: 'desc' },
    take: 10,
    select: {
      serviceId: true,
      summary: true,
      kind: true,
      occurredAt: true,
      url: true,
      version: true,
      labels: true,
    },
  });
  const refs = new Map<string, ChangeRef>();
  const repositories = new Map<string, CodeContext['repositories'][number]>();
  const namespaces = new Set<string>();
  const changes: WindowChange[] = [];
  for (const row of rows) {
    const labels =
      row.labels && typeof row.labels === 'object' ? (row.labels as Record<string, unknown>) : {};
    const environment = labels.environment ?? labels.env ?? labels['deployment.environment'];
    if (
      request.resolution.env &&
      typeof environment === 'string' &&
      environment !== request.resolution.env
    )
      continue;
    // A deploy webhook links its run or environment, not the commit: the repository and sha name the commit.
    const built = commitUrlOf(row, labels);
    const ref =
      (row.url ? parseChangeUrl(row.url) : null) ?? (built ? parseChangeUrl(built) : null);
    // Code, pipelines and namespaces are read only for this service's own changes: a workspace-wide change
    // (no service) stays in the list but never points a connection at a repository or namespace.
    if (ref && row.serviceId === request.serviceId) {
      refs.set(ref.url, ref);
      repositories.set(`${ref.provider}:${ref.host}:${ref.repository}`, {
        provider: ref.provider,
        host: ref.host,
        repository: ref.repository,
      });
    }
    if (
      row.serviceId === request.serviceId &&
      typeof labels.namespace === 'string' &&
      isNamespace(labels.namespace)
    )
      namespaces.add(labels.namespace);
    changes.push({
      summary: row.summary,
      kind: String(row.kind),
      occurredAt: row.occurredAt,
      // Only a parsed commit or pull request link is shown as a link; any other URL stays text.
      url: ref?.url ?? null,
    });
  }
  return {
    changes,
    code: {
      refs: [...refs.values()].slice(0, 3),
      repositories: [...repositories.values()].slice(0, 3),
      namespaces: [...namespaces].slice(0, 2),
    },
  };
}

function changesSection(request: EvidenceRequest, changes: WindowChange[]): EvidenceSection {
  const linked = changes.find(change => change.url);
  return {
    recipeId: 'changes',
    signal: 'changes',
    label: 'Changes in the window',
    connection: null,
    binding: 'BUILT_IN',
    status: changes.length ? 'ok' : 'empty',
    ...(linked?.url ? { link: linked.url.slice(0, 500) } : {}),
    summary: changes.length
      ? changes
          .slice(0, 5)
          .map(
            change =>
              // Relative to investigation onset, and said to be inside the window, so a model never reads a
              // deploy minutes before the incident as outside the evidence.
              `${Math.max(0, Math.round((request.openedAt.getTime() - change.occurredAt.getTime()) / 60_000))} min before investigation onset (inside the window): ${change.kind.toLowerCase()} ${clip(change.summary, 120)}`
          )
          .join('\n')
      : 'No recorded changes.',
  };
}

/** A coarse, signed size class of a percentage move, so jitter between two looks does not change the digest. */
const moveClass = (value: number | null | undefined) =>
  value === null || value === undefined
    ? null
    : Math.sign(value) * Math.floor(Math.log2(1 + Math.abs(value) / 25));

/**
 * What a pack says, for reusing a conclusion across incidents of the same alert: which reads answered, how far
 * each metric moved (against last week and since onset), and the shape of every text finding with ids and
 * numbers masked (pod restarts OOMKilled vs ImagePullBackOff, a new log template, a new deploy).
 */
export function evidenceDigest(sections: readonly EvidenceSection[]): string {
  return createHash('sha256')
    .update('claim-policy-v1:')
    .update(
      JSON.stringify(
        sections.map(section => [
          section.recipeId,
          section.status,
          section.connection?.id ?? null,
          section.identity ?? null,
          section.unit ?? null,
          section.coverage ?? null,
          section.scopeVerified ?? null,
          section.supportsDiagnosis ?? null,
          section.reason ?? null,
          moveClass(section.metric?.deltaPct),
          moveClass(section.metric?.onsetDeltaPct),
          // The alert's own text is not compared: reuse already requires the same alert fingerprint.
          section.status === 'ok' && !section.metric && section.recipeId !== 'alert'
            ? section.summary.replace(/[A-Za-z0-9]*\d[A-Za-z0-9]*/g, '#')
            : null,
        ])
      )
    )
    .digest('hex')
    .slice(0, 32);
}

const ALERT_QUERY_KINDS: Readonly<
  Record<NonNullable<AlertContext['query']>['dialect'], readonly ObservabilityKind[]>
> = {
  promql: ['PROMETHEUS', 'GRAFANA'],
  datadog: ['DATADOG'],
  scout: ['BASE14_SCOUT'],
  cloudwatch: ['CLOUDWATCH'],
};

/** The alert's own query, read on a connection that speaks its dialect, against a week ago and before onset. */
export function alertQueryRecipe(fired: AlertContext, kind: ObservabilityKind): Recipe | null {
  const query = fired.query;
  if (!query || !ALERT_QUERY_KINDS[query.dialect].includes(kind)) return null;
  return {
    id: 'alert-query',
    label: 'The alert’s own metric',
    signal: 'golden',
    capability: 'metrics',
    // Alert text is never a template: braces cannot open a placeholder.
    query:
      query.dialect === 'scout'
        ? `service={{service}} metric=${query.text}`
        : query.text.replace(/\{\{/g, '{ {'),
    baseline: true,
  };
}

/** Reads that need a service name: these are retried under the service's other names when they find nothing. */
const usesService = (recipe: Recipe) =>
  recipe.capability === 'apm' || /\{\{(service|promSelector|ddTags)\}\}/.test(recipe.query ?? '');

/**
 * One recipe, retried under the service's other names (the alert's, a catalog alias, the OpsKnight service
 * slug) while it finds nothing: teams rarely name a service the same in every tool. At most two retries.
 */
async function readAnyName(
  recipe: Recipe,
  binding: Binding,
  lane: Parameters<typeof runRecipe>[2],
  request: EvidenceRequest,
  windows: { current: TimeWindow; baseline: TimeWindow | null },
  deps: EvidenceDependencies,
  broken: Set<string>,
  code: CodeContext
): Promise<RecipeResult> {
  const result = await runRecipe(recipe, binding, lane, request, windows, deps, broken, code);
  if (result.section.status !== 'empty' || !usesService(recipe) || binding.selector.matchers)
    return result;
  const firstName = binding.selector.service ?? request.resolution.service;
  const tried = [firstName].filter((name): name is string => Boolean(name));
  for (const name of [request.resolution.service, ...(request.resolution.alternates ?? [])]) {
    if (tried.length >= 3) break;
    if (!name || tried.includes(name) || !SELECTOR_NAME.test(name)) continue;
    tried.push(name);
    const next = await runRecipe(
      recipe,
      { ...binding, selector: { ...binding.selector, service: name } },
      lane,
      request,
      windows,
      deps,
      broken,
      code
    );
    if (next.section.status === 'ok')
      return {
        ...next,
        section: {
          ...next.section,
          binding: 'INFERRED',
          scopeVerified: false,
          label: `${next.section.label} · ${name}`.slice(0, 120),
          summary: `Read as "${clip(name, 60)}" (nothing under ${tried
            .slice(0, -1)
            .map(other => `"${clip(other, 60)}"`)
            .join(', ')}). ${next.section.summary}`.slice(
            0,
            AUTO_INVESTIGATION_LIMITS.sectionChars
          ),
        },
      };
    if (next.section.status !== 'empty') break;
  }
  // OTLP ingest into Prometheus names the service in `job`, not `service_name`: one more try under that label.
  if (
    !binding.serviceLabel &&
    (lane.connection.kind === 'PROMETHEUS' || lane.connection.kind === 'GRAFANA') &&
    recipe.query?.includes('{{promSelector}}') &&
    firstName
  ) {
    const byJob = await runRecipe(
      recipe,
      { ...binding, serviceLabel: 'job' },
      lane,
      request,
      windows,
      deps,
      broken,
      code
    );
    if (byJob.section.status === 'ok')
      return {
        ...byJob,
        section: {
          ...byJob.section,
          binding: 'INFERRED',
          scopeVerified: false,
          summary: `Read by the job label (no service_name label). ${byJob.section.summary}`.slice(
            0,
            AUTO_INVESTIGATION_LIMITS.sectionChars
          ),
        },
      };
  }
  return tried.length > 1
    ? {
        ...result,
        section: {
          ...result.section,
          summary: `${result.section.summary} Also tried ${tried
            .slice(1)
            .map(name => `"${clip(name, 60)}"`)
            .join(', ')}.`.slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
        },
      }
    : result;
}

export async function collectEvidence(
  request: EvidenceRequest,
  deps: EvidenceDependencies = {}
): Promise<EvidencePack> {
  const started = Date.now();
  deps = {
    ...deps,
    readBudget: {
      calls: 0,
      byConnection: new Map(),
      started,
      firstUsableMs: null,
      deadline: started + 45_000,
    },
  };
  const fired = alertContext(request.leadAlert ?? null);
  // Preserve delayed-alert onset within the provider window; never use an untrusted future timestamp.
  const onset = fired.startsAt && fired.startsAt <= request.now ? fired.startsAt : request.openedAt;
  request = { ...request, openedAt: onset };
  const end = request.now;
  const start = new Date(
    Math.max(
      onset.getTime() - request.options.lookbackMinutes * 60_000,
      end.getTime() - CONNECTOR_BOUNDS.maxWindowMs
    )
  );
  const current = { start, end };
  const baseline = request.options.baseline
    ? {
        start: new Date(start.getTime() - BASELINE_OFFSET_MS),
        end: new Date(end.getTime() - BASELINE_OFFSET_MS),
      }
    : null;
  const wanted = new Set(request.options.signals);
  const sections: EvidenceSection[] = [];
  const missing: Gap[] = [];
  if (fired.startsAt && fired.startsAt > request.now)
    missing.push({
      reason: 'UNRESOLVED',
      global: true,
      detail: 'Alert onset is in the future; using the incident opening time.',
    });
  if (onset < start)
    missing.push({
      reason: 'UNRESOLVED',
      global: true,
      detail:
        'Alert onset is outside the provider’s bounded lookback window; onset evidence was not collected.',
    });

  if (wanted.has('uptime') && request.resolution.source === 'UPTIME_KUMA') {
    const section = uptimeSection(request.leadAlert?.payload);
    if (section) sections.push(section);
  }
  // What fired comes first: the condition, value and start time the alert itself reports.
  if (request.resolution.matchers === undefined && fired.matchers)
    request = { ...request, resolution: { ...request.resolution, matchers: fired.matchers } };
  if (fired.lines.length)
    sections.push({
      recipeId: 'alert',
      signal: 'golden',
      label: 'What fired',
      connection: null,
      binding: 'BUILT_IN',
      status: 'ok',
      dataClass: 'PERSONAL',
      summary: fired.lines.join('\n').slice(0, AUTO_INVESTIGATION_LIMITS.sectionChars),
    });
  const { changes, code: windowCode } = await windowChanges(request, current);
  // No rollout named a namespace: the one the alert names is the next best.
  // A CI alert names the commit its run built: read that diff even when no deploy recorded it.
  const runRef = fired.run?.sha
    ? parseChangeUrl(
        `https://${fired.run.host}/${fired.run.repository}/${fired.run.provider === 'gitlab' ? '-/' : ''}commit/${fired.run.sha}`
      )
    : null;
  const code: CodeContext = {
    ...windowCode,
    ...(runRef
      ? {
          refs: [runRef, ...windowCode.refs.filter(ref => ref.url !== runRef.url)].slice(0, 3),
          repositories: [
            { provider: runRef.provider, host: runRef.host, repository: runRef.repository },
            ...windowCode.repositories.filter(repo => repo.repository !== runRef.repository),
          ].slice(0, 3),
        }
      : {}),
    namespaces:
      windowCode.namespaces.length || !fired.namespace ? windowCode.namespaces : [fired.namespace],
    alertRun: fired.run,
  };
  if (wanted.has('changes')) sections.push(changesSection(request, changes));

  const resolved = await resolveBindings(request);
  const bindings = resolved.bindings;
  if (resolved.omitted)
    missing.push({
      reason: 'UNSUPPORTED',
      global: true,
      detail: `${resolved.omitted} connections skipped by the ${MAX_BINDINGS}-connection incident limit.`,
    });
  if (!bindings.length)
    missing.push({
      reason: 'NO_BINDING',
      detail:
        'No connection this incident’s team may use. Connect your tools under Settings → Intelligence → Assistant → Connections.',
    });

  const broken = new Set<string>();
  // Connections another run saw rate limited or failing are left alone until their backoff ends.
  const backingOff = new Set(
    (
      await prisma.squireChannelBackoff
        .findMany({
          where: {
            key: { in: bindings.map(binding => backoffKey(binding.connectionId)) },
            until: { gt: new Date() },
          },
          select: { key: true },
        })
        .catch(() => [])
    ).map(row => row.key)
  );
  const jobs: Array<() => Promise<RecipeResult>> = [];
  const queues: Array<Array<() => Promise<RecipeResult>>> = [];
  const used: Array<{ id: string; connectionId: string }> = [];
  const traceTargets: Array<{
    recipe: Recipe;
    binding: Binding;
    lane: NonNullable<Awaited<ReturnType<typeof loadConnectionForLane>>>;
  }> = [];
  for (const binding of bindings) {
    const connectionLabel = binding.connectionName
      ? `${binding.connectionName.slice(0, 64)} (${binding.connectionId})`
      : binding.connectionId;
    if (backingOff.has(backoffKey(binding.connectionId))) {
      missing.push({
        connectionId: binding.connectionId,
        reason: 'RATE_LIMITED',
        detail: `${connectionLabel} is backing off after a rate limit or failure; read again shortly.`,
      });
      continue;
    }
    const lane = await loadConnectionForLane(binding.connectionId);
    if (!lane || !lane.enabled) {
      missing.push({
        connectionId: binding.connectionId,
        reason: 'CONNECTION_DISABLED',
        detail: !lane
          ? `Bound connection ${connectionLabel} is missing or deleted.`
          : `${lane.connection.name.slice(0, 64)} (${binding.connectionId}) is disabled.`,
      });
      continue;
    }
    // Read as the owning team: a connection limited to other teams is never used for this service.
    if (
      lane.allowedTeamIds.length > 0 &&
      !(request.teamId && lane.allowedTeamIds.includes(request.teamId))
    ) {
      missing.push({
        connectionId: binding.connectionId,
        reason: 'NOT_ALLOWED',
        detail: `${lane.connection.name.slice(0, 64)} is not shared with the owning team.`,
      });
      continue;
    }
    // A CI failure is about code, not the service's telemetry: metrics, logs and cluster reads are noise there.
    if ((fired.run || fired.azureBuild) && !CODE_KINDS.has(lane.connection.kind)) continue;
    // The MCP bridge is chat-first: background reads only with a service token on the connection.
    // MCP is read only through a binding's own recipes: nothing to report for an inferred one.
    if (lane.connection.kind === 'MCP' && binding.id === null) continue;
    if (lane.connection.kind === 'MCP' && !lane.connection.credential.secret) {
      missing.push({
        connectionId: binding.connectionId,
        reason: 'NOT_ALLOWED',
        detail: `${lane.connection.name.slice(0, 64)} has no service token, so it is used in chat only.`,
      });
      continue;
    }
    let recipes = (binding.recipes ?? DEFAULT_RECIPES[lane.connection.kind] ?? []).filter(
      recipe =>
        wanted.has(recipe.signal) &&
        (binding.recipes !== null ||
          recipe.capability !== 'repository' ||
          Boolean(binding.selector.entity))
    );
    if (lane.connection.kind === 'GRAFANA') {
      try {
        const type = await cached(`${readIdentity(lane.connection, request)}|datasource-type`, () =>
          grafanaDataSourceType(evidenceContext(lane.connection, request, deps))
        );
        recipes = recipes.filter(recipe =>
          type === 'prometheus'
            ? recipe.capability === 'metrics'
            : type === 'loki'
              ? recipe.capability === 'logs'
              : false
        );
        if (!recipes.length)
          missing.push({
            connectionId: binding.connectionId,
            reason: 'UNSUPPORTED',
            detail:
              `${connectionLabel}: data source ${type} has no supported investigation recipe. Tempo proxy reads are not verified.`.slice(
                0,
                200
              ),
          });
      } catch (error) {
        const reason =
          error instanceof ConnectorError
            ? error.status
              ? `HTTP_${error.status}`
              : error.code
            : 'FAILED';
        sections.push({
          recipeId: 'datasource-readiness',
          signal: 'topology',
          label: `Data-source access (${lane.connection.name})`.slice(0, 120),
          connection: {
            id: lane.connection.id,
            name: lane.connection.name.slice(0, 64),
            kind: 'GRAFANA',
          },
          binding: binding.source,
          status: 'error',
          reason,
          supportsDiagnosis: false,
          summary: `Configured data-source type could not be verified (${reason}); no signal recipe was scheduled.`,
        });
        missing.push({
          connectionId: binding.connectionId,
          reason: 'ERROR',
          detail:
            `${connectionLabel}: could not verify the configured Grafana data-source type (${reason}).`.slice(
              0,
              200
            ),
        });
        continue;
      }
    }
    if (!recipes.length) continue;
    for (const recipe of recipes)
      if (recipe.capability === 'traces') traceTargets.push({ recipe, binding, lane });
    const queueStart = jobs.length;
    for (const recipe of recipes)
      jobs.push(() =>
        readAnyName(recipe, binding, lane, request, { current, baseline }, deps, broken, code)
      );
    const own = alertQueryRecipe(fired, lane.connection.kind);
    if (own && wanted.has('golden'))
      jobs.splice(queueStart, 0, () =>
        readAnyName(own, binding, lane, request, { current, baseline }, deps, broken, code)
      );
    queues.push(jobs.splice(queueStart));
    if (binding.id) used.push({ id: binding.id, connectionId: binding.connectionId });
  }
  // Metric templates (the anomaly evidence administrators already curate) run as recipes too, and anomalies the
  // template evaluations recorded in the window are a section of their own.
  if (wanted.has('golden')) {
    const [anomalies, templates] = await Promise.all([
      prisma.metricAnomaly.findMany({
        where: { serviceId: request.serviceId, at: { gte: start, lte: end } },
        orderBy: { score: 'desc' },
        take: 5,
        select: {
          score: true,
          direction: true,
          value: true,
          baselineMedian: true,
          at: true,
          template: { select: { name: true } },
        },
      }),
      prisma.serviceMetricTemplate.findMany({
        where: { serviceId: request.serviceId, enabled: true, connectionId: { not: null } },
        orderBy: { name: 'asc' },
        take: 5,
        select: { name: true, query: true, connectionId: true },
      }),
    ]);
    if (anomalies.length)
      sections.push({
        recipeId: 'anomalies',
        signal: 'golden',
        label: 'Detected metric anomalies',
        connection: null,
        binding: 'BUILT_IN',
        status: 'ok',
        dataClass: 'INTERNAL',
        summary: anomalies
          .map(
            row =>
              `${clip(row.template.name, 60)}: ${row.direction.toLowerCase()} to ${round(row.value)} (usual ${round(row.baselineMedian)}), score ${round(row.score)}`
          )
          .join('\n'),
      });
    for (const template of templates) {
      if (!template.connectionId || backingOff.has(backoffKey(template.connectionId))) continue;
      const lane = await loadConnectionForLane(template.connectionId);
      if (
        !lane?.enabled ||
        (lane.allowedTeamIds.length > 0 &&
          !(request.teamId && lane.allowedTeamIds.includes(request.teamId)))
      )
        continue;
      const recipe: Recipe = {
        id: `template-${template.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 30)}`,
        label: template.name.slice(0, 80),
        signal: 'golden',
        capability: 'metrics',
        query: template.query.replace(/\{\{/g, '{ {'),
        baseline: true,
      };
      const binding: Binding = {
        id: null,
        connectionId: template.connectionId,
        source: 'BUILT_IN',
        selector: {},
        recipes: null,
      };
      jobs.push(() =>
        runRecipe(recipe, binding, lane, request, { current, baseline }, deps, broken)
      );
    }
  }
  // Round-robin connections: a slow provider cannot occupy every initial slot.
  while (queues.some(queue => queue.length))
    for (const queue of queues) {
      const job = queue.shift();
      if (job) jobs.push(job);
    }
  // At most CONCURRENCY reads in flight; results keep the recipe order.
  const results = new Array<Awaited<ReturnType<(typeof jobs)[number]>>>(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
      while (next < jobs.length) {
        const index = next++;
        // eslint-disable-next-line security/detect-object-injection -- index within the array bounds
        const result = await jobs[index]();
        // eslint-disable-next-line security/detect-object-injection -- index is allocated from the bounded jobs array
        results[index] = result;
        if (result.section.status === 'ok' && deps.readBudget!.firstUsableMs === null)
          deps.readBudget!.firstUsableMs = Date.now() - started;
      }
    })
  );
  if (!request.referenceTraceId && !alertContext(request.leadAlert ?? null).traceId) {
    const source = results.find(
      result =>
        (result.section.signal === 'logs' || result.section.recipeId === 'alert-query') &&
        result.section.identity?.traceId &&
        result.section.status === 'ok'
    );
    const target = source
      ? traceTargets.find(
          target =>
            (target.binding.selector.env ?? request.resolution.env) ===
            source.section.identity?.environment
        )
      : undefined;
    if (source?.section.identity?.traceId && target)
      results.push(
        await runRecipe(
          {
            ...target.recipe,
            id: `exact-${target.recipe.id}`.slice(0, 40),
            label: `Exact trace · ${target.recipe.label}`.slice(0, 80),
          },
          target.binding,
          target.lane,
          { ...request, referenceTraceId: source.section.identity.traceId },
          { current, baseline },
          deps,
          broken,
          code
        )
      );
  }
  for (const result of results) {
    sections.push(result.section);
    if (result.gap) missing.push(result.gap);
  }
  // Remember what failed, for every instance and the next incident: rate limits and dead endpoints back off.
  const backoffs = new Map<string, { until: Date; reason: string }>();
  for (const result of results) {
    const id = result.section.connection?.id;
    const reason = result.section.reason;
    if (!id || !reason) continue;
    if (reason === 'HTTP_429')
      backoffs.set(id, {
        until: new Date(Date.now() + (result.retryAfterMs ?? BACKOFF_MS.rateLimited)),
        reason,
      });
    else if (reason === 'TIMEOUT' || reason === 'UNREACHABLE')
      backoffs.set(id, { until: new Date(Date.now() + BACKOFF_MS.failing), reason });
  }
  for (const [id, backoff] of backoffs)
    await prisma.squireChannelBackoff
      .upsert({
        where: { key: backoffKey(id) },
        create: { key: backoffKey(id), ...backoff },
        update: backoff,
      })
      .catch(() => undefined);
  // Binding health for the coverage report: OK when anything read, ERROR when every read failed.
  for (const binding of used) {
    const own = results.filter(result => result.section.connection?.id === binding.connectionId);
    const status = own.some(result => result.section.status === 'ok')
      ? 'OK'
      : own.some(result => result.section.status === 'error')
        ? `ERROR:${own.find(result => result.section.status === 'error')?.section.reason ?? ''}`
        : 'EMPTY';
    await prisma.telemetryBinding
      .update({ where: { id: binding.id }, data: { lastUsedAt: request.now, lastStatus: status } })
      .catch(() => undefined);
  }
  const omitted = sections.length > 40 ? sections.length - 40 : 0;
  if (omitted)
    missing.push({
      reason: 'UNSUPPORTED',
      global: true,
      detail: `${omitted} sections omitted by the evidence section limit.`,
    });
  logger.info('[Squire] Evidence collection baseline', {
    incidentId: request.incidentId,
    calls: deps.readBudget!.calls,
    firstUsableMs: deps.readBudget!.firstUsableMs,
    elapsedMs: Date.now() - started,
    failed: sections.filter(section => section.status === 'error').length,
    skipped: sections.filter(section => section.status === 'skipped').length,
    omitted,
  });
  rankSections(sections);
  const failed = results.filter(result => result.section.status === 'error').length;
  if (failed)
    logger.info('[Squire] Evidence reads failed', { incidentId: request.incidentId, failed });
  return evidencePackSchema.parse({
    v: 1,
    generatedAt: request.now.toISOString(),
    window: { start: start.toISOString(), end: end.toISOString() },
    baselineWindow: baseline
      ? { start: baseline.start.toISOString(), end: baseline.end.toISOString() }
      : null,
    openedAt: onset.toISOString(),
    resolution: {
      service: request.resolution.service,
      env: request.resolution.env,
      entity: request.resolution.entity,
      source: request.resolution.source,
    },
    sections: diverseSections(sections, 40),
    missing: missing.slice(0, 40),
    digest: evidenceDigest(sections),
  });
}

/** Reserve one result from every signal before filling remaining slots by evidence strength. */
export function diverseSections(sections: EvidenceSection[], max: number): EvidenceSection[] {
  const reserved = [...new Set(sections.map(section => section.signal))].flatMap(signal => {
    const section = sections.find(section => section.signal === signal);
    return section ? [section] : [];
  });
  return [...new Set([...reserved, ...sections])].slice(0, max);
}

const STATUS_RANK: Readonly<Record<EvidenceSection['status'], number>> = {
  ok: 0,
  empty: 1,
  skipped: 2,
  error: 3,
};

/** Strongest evidence first: read sections before gaps, then by how far a metric moved. */
export function rankSections(sections: EvidenceSection[]): EvidenceSection[] {
  const strength = (section: EvidenceSection) =>
    Math.max(
      Math.abs(section.metric?.deltaPct ?? 0),
      Math.abs(section.metric?.onsetDeltaPct ?? 0),
      Math.abs(section.metric?.anomalyScore ?? 0) * 25
    );
  // What fired always leads: every other section is read against it.
  const pinned = (section: EvidenceSection) => (section.recipeId === 'alert' ? 0 : 1);
  return sections.sort(
    (a, b) =>
      pinned(a) - pinned(b) ||
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      strength(b) - strength(a)
  );
}

/** The pack as model input: numbers and masked templates only, one block per section. */
/** Log or tool text cannot open a section of its own: line-leading heading marks are dropped. */
const unheaded = (text: string) => text.replace(/^[ \t]*#+/gm, '');

/**
 * Empty, skipped and failed reads, one line each, except that a connection with nothing at all for this service
 * collapses to one line: when it was only inferred (no binding), it most likely does not monitor the service,
 * and listing each of its reads makes "fix this tool" look like the next step.
 */
export function gapLines(sections: readonly EvidenceSection[]): string[] {
  const answered = new Set(
    sections.flatMap(section =>
      section.status === 'ok' && section.connection ? [section.connection.id] : []
    )
  );
  const lines: string[] = [];
  const silent = new Map<string, { name: string; inferred: boolean; reads: number }>();
  for (const section of sections) {
    if (section.status === 'ok') continue;
    if (
      section.status === 'empty' &&
      section.coverage !== 'partial' &&
      section.connection &&
      !answered.has(section.connection.id)
    ) {
      const entry = silent.get(section.connection.id) ?? {
        name: section.connection.name,
        inferred: section.binding === 'INFERRED',
        reads: 0,
      };
      entry.reads += 1;
      silent.set(section.connection.id, entry);
      continue;
    }
    lines.push(
      `${section.label}: ${section.status}${section.reason ? ` (${section.reason})` : ''}. ${clip(section.summary, 160)}`
    );
  }
  for (const entry of silent.values())
    lines.push(
      `${entry.name}: nothing for this service in ${entry.reads} read${entry.reads === 1 ? '' : 's'}${
        entry.inferred
          ? '; it is not bound to this service, so it most likely does not monitor it.'
          : '; it is bound to this service, so the data is missing there.'
      }`
    );
  return lines;
}

/** Gaps with no section of their own: a connection skipped before any read (rate limited, disabled, not allowed). */
export const connectionGaps = (pack: EvidencePack): string[] =>
  pack.missing.map(gap => `${gap.reason}: ${gap.detail}`);

export function evidenceBrief(pack: EvidencePack): string {
  const coverage = {
    read: pack.sections.filter(section => section.status === 'ok').length,
    empty: pack.sections.filter(section => section.status === 'empty').length,
    failed: pack.sections.filter(section => section.status === 'error').length,
    skipped: pack.sections.filter(section => section.status === 'skipped').length,
    partial: pack.sections.filter(section => section.coverage === 'partial').length,
  };
  const lines = pack.sections
    .filter(section => section.status === 'ok')
    .map(
      section =>
        `## ${section.label} [${section.status}${section.coverage === 'partial' ? ', partial coverage' : ''}${section.unit ? `, ${section.unit}` : ''}${section.scopeVerified === false ? ', environment not verified; treat as a lead only' : ''}]\n${unheaded(section.summary)}${section.identity ? `\nIdentity: ${unheaded(JSON.stringify(section.identity))}` : ''}${section.structured ? `\nStructured tool result: ${unheaded(JSON.stringify(section.structured))}` : ''}${section.link ? `\nSource: ${section.link}` : ''}`
    );
  const gaps = [...gapLines(pack.sections), ...connectionGaps(pack)].map(
    line => `- ${unheaded(line)}`
  );
  return [
    `Window ${pack.window.start} → ${pack.window.end}${pack.baselineWindow ? ', baseline one week earlier' : ''}.`,
    `Coverage: ${coverage.read} read, ${coverage.empty} empty, ${coverage.failed} failed, ${coverage.skipped} skipped; ${coverage.partial} partial reads.`,
    ...(pack.openedAt ? [`Investigation onset ${pack.openedAt}.`] : []),
    `Resolved service: ${pack.resolution.service ?? 'unknown'}; environment: ${pack.resolution.env ?? 'unknown'}.`,
    ...lines,
    'Interpretation: distinguish observations, likely explanations, and open questions. A nearby change or a failed build does not prove a deployment. Never infer a cause across environments or from a failed read.',
    ...correlationLines(pack),
    ...(gaps.length ? ['## Empty or failed reads', ...gaps] : []),
  ].join('\n\n');
}

/** Channel-safe KPI lines: metric deltas and counts, never log or error text. */
export function evidenceChannelLines(pack: EvidencePack, max = 5): string[] {
  return pack.sections
    .filter(section => section.status === 'ok' && section.metric)
    .slice(0, max)
    .map(section => {
      const metric = section.metric!;
      const delta =
        metric.deltaPct !== null && metric.deltaPct !== undefined
          ? ` (${metric.deltaPct >= 0 ? '+' : ''}${metric.deltaPct}% vs last week)`
          : '';
      return `${section.label.replace(/[*_~`[\]<>|]/g, '')}: ${metric.mean ?? 'n/a'}${section.unit ? ` ${section.unit}` : ''}${delta}${section.coverage === 'partial' ? ' (partial coverage)' : ''}`;
    });
}
