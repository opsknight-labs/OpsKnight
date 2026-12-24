import { METRICS, type MetricDefinition, type MetricUnit } from '@/lib/analytics/definitions';
import type { DrillKind } from '@/lib/analytics/drilldown';

/**
 * The report metric catalog: every number, chart and table a dashboard widget can show.
 * Client-safe metadata only; `resolve.ts` loads the values on the server from the same
 * modules the Analytics overview, Intelligence overview and business-service pages use,
 * so a metric means the same thing on every surface.
 */

export type ReportUnit = MetricUnit | 'currency';

/** What a metric returns; it decides which visualisations make sense. */
export type ReportShape = 'number' | 'series' | 'breakdown' | 'table' | 'heatmap' | 'note';

export type ReportViz =
  | 'number'
  | 'gauge'
  | 'line'
  | 'area'
  | 'bar'
  | 'stacked'
  | 'donut'
  | 'hbar'
  | 'table'
  | 'heatmap'
  | 'note';

export const VIZ_FOR_SHAPE: Record<ReportShape, readonly ReportViz[]> = {
  number: ['number', 'gauge'],
  series: ['line', 'area', 'bar', 'stacked', 'table'],
  breakdown: ['hbar', 'donut', 'table'],
  table: ['table'],
  heatmap: ['heatmap', 'table'],
  note: ['note'],
};

export const VIZ_LABELS: Record<ReportViz, string> = {
  number: 'Number',
  gauge: 'Gauge',
  line: 'Line',
  area: 'Area',
  bar: 'Bars',
  stacked: 'Stacked bars',
  donut: 'Donut',
  hbar: 'Ranked bars',
  table: 'Table',
  heatmap: 'Heatmap',
  note: 'Text',
};

export type ReportFamily =
  | 'incidents'
  | 'responders'
  | 'reliability'
  | 'business'
  | 'noise'
  | 'change'
  | 'ai'
  | 'automation'
  | 'comms'
  | 'platform'
  | 'layout';

export const FAMILIES: Array<{ id: ReportFamily; label: string; description: string }> = [
  { id: 'incidents', label: 'Incidents & SLA', description: 'Volume, response times, SLA' },
  { id: 'responders', label: 'On-call & responders', description: 'Load, fatigue, escalation' },
  { id: 'reliability', label: 'Reliability & SLOs', description: 'Uptime, budgets, follow-up' },
  { id: 'business', label: 'Business services', description: 'Customer impact and cost' },
  { id: 'noise', label: 'Noise & AIOps', description: 'Alerts, grouping, suppression' },
  { id: 'change', label: 'Changes', description: 'Deploys and change-linked incidents' },
  { id: 'ai', label: 'Squire & AI', description: 'Insights, acceptance, AI usage' },
  { id: 'automation', label: 'Runbooks & automation', description: 'Runs and success rate' },
  { id: 'comms', label: 'Status pages', description: 'Subscribers and announcements' },
  { id: 'platform', label: 'Platform', description: 'MCP and admin usage' },
  { id: 'layout', label: 'Layout', description: 'Text and section headings' },
];

/**
 * Who may add and see the metric. `reader` follows the viewer's incident and service scope;
 * the others are workspace-wide numbers and need the matching permission.
 */
export type ReportAccess = 'reader' | 'runbooks' | 'statusPages' | 'admin';

export type CatalogEntry = Omit<MetricDefinition, 'unit'> & {
  id: string;
  family: ReportFamily;
  shape: ReportShape;
  unit: ReportUnit;
  access: ReportAccess;
  /** Default size on the 12-column grid. */
  size: { w: number; h: number };
  /** Opens the incidents behind the number. */
  drill?: DrillKind;
  /** Where the full detail lives. */
  href?: string;
  /** Short note on how the period is applied when the source uses fixed windows. */
  windowNote?: string;
  /** Gauge target default (percent metrics). */
  target?: number;
  /** Returns people's names: kept from AI providers not cleared for Personal data. */
  personal?: true;
};

const NUMBER = { w: 3, h: 2 };
const WIDE = { w: 6, h: 4 };
const FULL = { w: 12, h: 4 };

const fromAnalytics = (
  id: keyof typeof METRICS,
  family: ReportFamily,
  extra: Partial<CatalogEntry> = {}
): CatalogEntry => ({
  // eslint-disable-next-line security/detect-object-injection -- id is a typed METRICS key
  ...METRICS[id],
  id,
  family,
  shape: 'number',
  access: 'reader',
  size: NUMBER,
  ...extra,
});

const NEAREST_7_30_90 = 'Uses the nearest of 7, 30 or 90 days to the selected period.';
const UP_TO_90 = 'Covers up to the last 90 days of the selected period.';

export const CATALOG: CatalogEntry[] = [
  // ------------------------------------------------------------ Incidents & SLA
  fromAnalytics('incidents', 'incidents', { drill: 'all' }),
  fromAnalytics('openNow', 'incidents', { drill: 'open' }),
  fromAnalytics('mttaP50', 'incidents'),
  fromAnalytics('mttaP90', 'incidents'),
  fromAnalytics('mttrP50', 'incidents'),
  fromAnalytics('mttrP90', 'incidents'),
  fromAnalytics('ackSla', 'incidents', { drill: 'ackBreached', target: 95 }),
  fromAnalytics('resolveSla', 'incidents', { drill: 'resolveBreached', target: 95 }),
  fromAnalytics('escalationRate', 'incidents', { drill: 'escalated' }),
  fromAnalytics('afterHoursRate', 'incidents', { drill: 'afterHours' }),
  {
    id: 'incidentVolume',
    label: 'Incident volume',
    description: 'Incidents created per period, split by urgency, with the previous period.',
    unit: 'count',
    better: 'down',
    family: 'incidents',
    shape: 'series',
    access: 'reader',
    size: FULL,
  },
  {
    id: 'responseTimes',
    label: 'Response times',
    description: 'Median time to acknowledge and to resolve per period.',
    unit: 'duration',
    better: 'down',
    family: 'incidents',
    shape: 'series',
    access: 'reader',
    size: WIDE,
  },
  {
    id: 'responseTimesP90',
    label: 'Response times (p90)',
    description: 'p90 time to acknowledge and to resolve per period: the slow tail.',
    unit: 'duration',
    better: 'down',
    family: 'incidents',
    shape: 'series',
    access: 'reader',
    size: WIDE,
  },
  {
    id: 'incidentTiming',
    label: 'When incidents start',
    description: 'Incidents by weekday and hour, in your timezone.',
    unit: 'count',
    better: 'neutral',
    family: 'incidents',
    shape: 'heatmap',
    access: 'reader',
    size: WIDE,
  },
  {
    id: 'serviceTable',
    label: 'Services scorecard',
    description: 'Per service: incidents, change vs previous period, MTTA, MTTR and SLA.',
    unit: 'count',
    better: 'down',
    family: 'incidents',
    shape: 'table',
    access: 'reader',
    size: FULL,
    href: '/services',
  },
  {
    id: 'byTeam',
    label: 'Incidents by team',
    description: 'Incidents per owning team in the period.',
    unit: 'count',
    better: 'neutral',
    family: 'incidents',
    shape: 'breakdown',
    access: 'reader',
    size: WIDE,
  },
  {
    id: 'byPriority',
    label: 'Incidents by priority',
    description: 'Incidents per priority in the period.',
    unit: 'count',
    better: 'neutral',
    family: 'incidents',
    shape: 'breakdown',
    access: 'reader',
    size: WIDE,
  },
  {
    id: 'byUrgency',
    label: 'Incidents by urgency',
    description: 'Incidents per urgency in the period.',
    unit: 'count',
    better: 'neutral',
    family: 'incidents',
    shape: 'breakdown',
    access: 'reader',
    size: WIDE,
  },

  // ------------------------------------------------------------ On-call & responders
  fromAnalytics('onCallHours', 'responders'),
  fromAnalytics('handlingHours', 'responders'),
  fromAnalytics('offHoursInterruptions', 'responders'),
  {
    id: 'responderLoad',
    label: 'Responder load',
    personal: true,
    description:
      'Per person: incidents by working, evening and overnight hours, on-call and handling hours.',
    unit: 'count',
    better: 'neutral',
    family: 'responders',
    shape: 'table',
    access: 'reader',
    size: FULL,
  },
  {
    id: 'interruptionsTrend',
    label: 'Off-hours interruptions over time',
    description: 'Incidents that reached a responder in the evening or overnight, per period.',
    unit: 'count',
    better: 'down',
    family: 'responders',
    shape: 'series',
    access: 'reader',
    size: WIDE,
  },
  {
    id: 'escalationLevels',
    label: 'Escalation depth',
    description:
      'Incidents whose escalation reached each level. Level 1 is the first responder; higher levels mean nobody answered in time.',
    unit: 'count',
    better: 'neutral',
    family: 'responders',
    shape: 'breakdown',
    access: 'reader',
    size: WIDE,
  },
  {
    id: 'overrides',
    label: 'Shift overrides',
    description:
      'On-call overrides (cover, swaps) starting in the period on schedules you can see.',
    unit: 'count',
    better: 'neutral',
    family: 'responders',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    href: '/schedules',
  },

  // ------------------------------------------------------------ Reliability & SLOs
  fromAnalytics('uptime', 'reliability', {
    description:
      'Average uptime across the services in view: the share of the period outside recorded outages.',
    target: 99.9,
  }),
  fromAnalytics('errorBudgetRemaining', 'reliability', {
    description:
      'The lowest share of error budget left among services with an uptime objective. Negative means overspent.',
  }),
  {
    id: 'servicesOverBudget',
    label: 'Services over budget',
    description: 'Services with an uptime objective that have used all of their error budget.',
    unit: 'count',
    better: 'down',
    family: 'reliability',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
  },
  {
    id: 'sloBurnAlerts',
    label: 'SLO burn alerts',
    description:
      'Burn-rate alerts that escalated to a ticket or a page: an objective was spending its error budget too fast.',
    unit: 'count',
    better: 'down',
    family: 'reliability',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    href: '/settings/service-objectives',
  },
  {
    id: 'availabilityTable',
    label: 'Uptime & error budget',
    description: 'Per service: uptime, downtime, objective and error budget left. Worst first.',
    unit: 'percent',
    better: 'up',
    family: 'reliability',
    shape: 'table',
    access: 'reader',
    size: FULL,
    href: '/settings/service-objectives',
  },
  fromAnalytics('postmortemRate', 'reliability', { target: 90 }),
  fromAnalytics('actionItemsOpen', 'reliability'),
  fromAnalytics('actionItemsOverdue', 'reliability'),
  {
    id: 'actionItemsCompleted',
    label: 'Completed action items',
    description: 'Postmortem action items completed for incidents in the period.',
    unit: 'count',
    better: 'up',
    family: 'reliability',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
  },
  {
    id: 'recurringIncidents',
    label: 'Recurring incidents',
    description: 'Incident titles seen most often in the period: candidates for a permanent fix.',
    unit: 'count',
    better: 'down',
    family: 'reliability',
    shape: 'table',
    access: 'reader',
    size: WIDE,
  },

  // ------------------------------------------------------------ Business services
  {
    id: 'bizImpactedServices',
    label: 'Business services impacted',
    description: 'Business services with any customer impact in the period.',
    unit: 'count',
    better: 'down',
    family: 'business',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    href: '/reports/business-impact',
    windowNote: NEAREST_7_30_90,
  },
  {
    id: 'bizImpactHours',
    label: 'Customer impact hours',
    description:
      'Hours of customer impact summed across business services (overlapping incidents counted once per service).',
    unit: 'hours',
    better: 'down',
    family: 'business',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    href: '/reports/business-impact',
    windowNote: NEAREST_7_30_90,
  },
  {
    id: 'bizLowestUptime',
    label: 'Lowest business uptime',
    description: 'Severity-weighted uptime of the worst business service, maintenance excluded.',
    unit: 'percent',
    better: 'up',
    family: 'business',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    target: 99.9,
    windowNote: NEAREST_7_30_90,
  },
  {
    id: 'bizDowntimeCost',
    label: 'Estimated downtime cost',
    description:
      'Weighted downtime × revenue per hour, summed. Only shown to people who may see business-service financials.',
    unit: 'currency',
    better: 'down',
    family: 'business',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    windowNote: NEAREST_7_30_90,
  },
  {
    id: 'bizImpactRanking',
    label: 'Most impacted business services',
    description: 'Business services ranked by hours of customer impact.',
    unit: 'hours',
    better: 'down',
    family: 'business',
    shape: 'breakdown',
    access: 'reader',
    size: WIDE,
    windowNote: NEAREST_7_30_90,
  },
  {
    id: 'bizScorecard',
    label: 'Business service scorecard',
    description: 'Per business service: tier, uptime, impact, incidents, MTTA, MTTR and cost.',
    unit: 'percent',
    better: 'up',
    family: 'business',
    shape: 'table',
    access: 'reader',
    size: FULL,
    href: '/reports/business-impact',
    windowNote: NEAREST_7_30_90,
  },

  // ------------------------------------------------------------ Noise & AIOps
  fromAnalytics('alertsPerIncident', 'noise'),
  fromAnalytics('autoResolvedRate', 'noise'),
  {
    id: 'pagesAvoided',
    label: 'Pages avoided',
    description:
      'Alerts that noise controls suppressed, dropped, appended or grouped instead of paging.',
    unit: 'count',
    better: 'up',
    family: 'noise',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    href: '/settings/intelligence/noise-controls',
    windowNote: UP_TO_90,
  },
  {
    id: 'compressionRatio',
    label: 'Alert compression',
    description: 'Alerts received per incident created after noise controls.',
    unit: 'ratio',
    better: 'up',
    family: 'noise',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    windowNote: UP_TO_90,
  },
  {
    id: 'shadowWouldAvoid',
    label: 'Would avoid (shadow)',
    description: 'Pages that controls running in shadow mode would have avoided if switched on.',
    unit: 'count',
    better: 'neutral',
    family: 'noise',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    windowNote: UP_TO_90,
  },
  {
    id: 'falseGroupRate',
    label: 'Wrong grouping rate',
    description: 'Share of grouped alerts that responders marked as wrongly grouped.',
    unit: 'percent',
    better: 'down',
    family: 'noise',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
    windowNote: UP_TO_90,
  },
  {
    id: 'heartbeatsMissing',
    label: 'Missing heartbeats',
    description: 'Heartbeat monitors that are currently missing or late.',
    unit: 'count',
    better: 'down',
    family: 'noise',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
  },
  {
    id: 'suppressedBySource',
    label: 'Suppressed by source',
    description: 'Alerts held back by maintenance windows and suppression rules, per source.',
    unit: 'count',
    better: 'neutral',
    family: 'noise',
    shape: 'breakdown',
    access: 'reader',
    size: WIDE,
    windowNote: UP_TO_90,
  },
  {
    id: 'noisyServices',
    label: 'Noisiest services',
    description: 'Services sending the most alerts, with the incidents they became.',
    unit: 'count',
    better: 'down',
    family: 'noise',
    shape: 'table',
    access: 'reader',
    size: WIDE,
  },

  // ------------------------------------------------------------ Changes
  {
    id: 'changeLinkedRate',
    label: 'Change-linked incidents',
    description: 'Share of incidents linked to a deploy or change event: a change failure rate.',
    unit: 'percent',
    better: 'down',
    family: 'change',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
  },
  {
    id: 'changes',
    label: 'Changes',
    description: 'Deploys and change events recorded on services in view.',
    unit: 'count',
    better: 'neutral',
    family: 'change',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
  },
  {
    id: 'riskiestChanges',
    label: 'Riskiest changes',
    description: 'Changes with the highest risk score in the period.',
    unit: 'ratio',
    better: 'down',
    family: 'change',
    shape: 'table',
    access: 'reader',
    size: WIDE,
  },

  // ------------------------------------------------------------ Squire & AI
  {
    id: 'insightCoverage',
    label: 'Incidents with an insight',
    description: 'Share of incidents where Squire recorded at least one finding.',
    unit: 'percent',
    better: 'up',
    family: 'ai',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
  },
  {
    id: 'timeToFirstInsight',
    label: 'Time to first insight',
    description:
      'Median time from incident creation to Squire’s first finding (live findings only).',
    unit: 'duration',
    better: 'down',
    family: 'ai',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
  },
  {
    id: 'findingAcceptance',
    label: 'Findings accepted',
    description: 'Share of rated Squire findings (similar, cause, change, runbook) marked useful.',
    unit: 'percent',
    better: 'up',
    family: 'ai',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
  },
  {
    id: 'triageAcceptance',
    label: 'Triage suggestions accepted',
    description: 'Share of triage suggestions (urgency, owner, duplicate) responders accepted.',
    unit: 'percent',
    better: 'up',
    family: 'ai',
    shape: 'number',
    access: 'reader',
    size: NUMBER,
  },
  {
    id: 'squireHelpful',
    label: 'Squire answers rated helpful',
    description: 'Thumbs-up share of all rated Squire answers across the workspace.',
    unit: 'percent',
    better: 'up',
    family: 'ai',
    shape: 'number',
    access: 'admin',
    size: NUMBER,
    windowNote: UP_TO_90,
  },
  {
    id: 'aiTokens',
    label: 'AI tokens per day',
    description: 'Tokens used by AI features per day across the workspace.',
    unit: 'count',
    better: 'neutral',
    family: 'ai',
    shape: 'series',
    access: 'admin',
    size: WIDE,
    windowNote: UP_TO_90,
  },

  // ------------------------------------------------------------ Runbooks & automation
  {
    id: 'runbookRuns',
    label: 'Runbook runs',
    description: 'Runbook executions started in the period.',
    unit: 'count',
    better: 'neutral',
    family: 'automation',
    shape: 'number',
    access: 'runbooks',
    size: NUMBER,
    href: '/runbooks',
  },
  {
    id: 'runbookSuccessRate',
    label: 'Runbook success rate',
    description: 'Share of finished runbook runs that succeeded.',
    unit: 'percent',
    better: 'up',
    family: 'automation',
    shape: 'number',
    access: 'runbooks',
    size: NUMBER,
    target: 95,
  },
  {
    id: 'automatedRunShare',
    label: 'Runs started automatically',
    description:
      'Share of runbook runs started by a trigger, schedule, API or chat instead of a person.',
    unit: 'percent',
    better: 'up',
    family: 'automation',
    shape: 'number',
    access: 'runbooks',
    size: NUMBER,
  },
  {
    id: 'runbookOutcomes',
    label: 'Runbook outcomes',
    description: 'Runbook runs by final status.',
    unit: 'count',
    better: 'neutral',
    family: 'automation',
    shape: 'breakdown',
    access: 'runbooks',
    size: WIDE,
  },
  {
    id: 'runbookTable',
    label: 'Runbooks by runs',
    description: 'Most-run runbooks with success rate and median run time.',
    unit: 'count',
    better: 'neutral',
    family: 'automation',
    shape: 'table',
    access: 'runbooks',
    size: WIDE,
  },

  // ------------------------------------------------------------ Status pages
  {
    id: 'statusSubscribers',
    label: 'Status page subscribers',
    description: 'Active subscribers across your status pages.',
    unit: 'count',
    better: 'up',
    family: 'comms',
    shape: 'number',
    access: 'statusPages',
    size: NUMBER,
    href: '/settings/status-pages',
  },
  {
    id: 'statusNewSubscribers',
    label: 'New subscribers',
    description: 'People who subscribed to a status page in the period.',
    unit: 'count',
    better: 'up',
    family: 'comms',
    shape: 'number',
    access: 'statusPages',
    size: NUMBER,
  },
  {
    id: 'statusBounceRate',
    label: 'Subscriber bounce rate',
    description: 'Share of subscribers whose address bounced, complained or was suppressed.',
    unit: 'percent',
    better: 'down',
    family: 'comms',
    shape: 'number',
    access: 'statusPages',
    size: NUMBER,
  },
  {
    id: 'statusAnnouncements',
    label: 'Public announcements',
    description: 'Status page announcements and incident updates published in the period.',
    unit: 'count',
    better: 'neutral',
    family: 'comms',
    shape: 'number',
    access: 'statusPages',
    size: NUMBER,
  },

  // ------------------------------------------------------------ Platform
  {
    id: 'mcpCalls',
    label: 'MCP calls',
    description: 'Requests AI assistants made through the MCP server.',
    unit: 'count',
    better: 'neutral',
    family: 'platform',
    shape: 'number',
    access: 'admin',
    size: NUMBER,
    href: '/settings/integrations/mcp',
  },
  {
    id: 'mcpErrorRate',
    label: 'MCP error rate',
    description: 'Share of MCP calls that did not complete.',
    unit: 'percent',
    better: 'down',
    family: 'platform',
    shape: 'number',
    access: 'admin',
    size: NUMBER,
  },
  {
    id: 'mcpLatencyP95',
    label: 'MCP latency (p95)',
    description: '95th percentile duration of MCP calls that reached domain work.',
    unit: 'duration',
    better: 'down',
    family: 'platform',
    shape: 'number',
    access: 'admin',
    size: NUMBER,
  },
  {
    id: 'mcpByTool',
    label: 'MCP calls by tool',
    description: 'Most-used MCP tools with failures.',
    unit: 'count',
    better: 'neutral',
    family: 'platform',
    shape: 'breakdown',
    access: 'admin',
    size: WIDE,
  },

  // ------------------------------------------------------------ Layout
  {
    id: 'note',
    label: 'Text',
    description: 'A heading or note to explain a section of the dashboard.',
    unit: 'count',
    better: 'neutral',
    family: 'layout',
    shape: 'note',
    access: 'reader',
    size: { w: 12, h: 1 },
  },
];

const BY_ID = new Map(CATALOG.map(entry => [entry.id, entry]));

/** Whether a metric's result names people (Personal data for AI providers). */
export function isPersonalMetric(metricKey: string): boolean {
  return getCatalogEntry(metricKey)?.personal === true;
}

export function getCatalogEntry(id: string): CatalogEntry | undefined {
  return BY_ID.get(id);
}

export function defaultViz(entry: CatalogEntry): ReportViz {
  if (entry.shape === 'number' && entry.unit === 'percent' && entry.target !== undefined) {
    return 'number';
  }
  if (entry.id === 'incidentVolume') return 'stacked';
  return VIZ_FOR_SHAPE[entry.shape][0];
}

export function vizAllowed(entry: CatalogEntry, viz: string): viz is ReportViz {
  return (VIZ_FOR_SHAPE[entry.shape] as readonly string[]).includes(viz);
}

/**
 * Old dashboards (before the metric catalog) stored keys from the SLA engine. Only map compatible keys.
 * Reject retired metrics rather than changing units or populations; MTTA/MTTR become medians.
 */
export const LEGACY_METRIC_KEYS: Record<string, { id: string; viz?: ReportViz }> = {
  totalIncidents: { id: 'incidents' },
  activeIncidents: { id: 'openNow' },
  mttr: { id: 'mttrP50' },
  mtta: { id: 'mttaP50' },
  ackCompliance: { id: 'ackSla', viz: 'gauge' },
  resolveCompliance: { id: 'resolveSla', viz: 'gauge' },
  escalationRate: { id: 'escalationRate' },
  afterHoursRate: { id: 'afterHoursRate' },
  trendSeries: { id: 'incidentVolume' },
  urgencyMix: { id: 'byUrgency', viz: 'donut' },
  heatmapData: { id: 'incidentTiming' },
  topServices: { id: 'serviceTable' },
  serviceMetrics: { id: 'serviceTable' },
  serviceSlaTable: { id: 'serviceTable' },
  assigneeLoad: { id: 'responderLoad' },
  onCallLoad: { id: 'responderLoad' },
  recurringTitles: { id: 'recurringIncidents' },
  insights: { id: 'note' },
};

/** Map a stored metric key (catalog id or legacy key) to a catalog entry. */
export function resolveMetricKey(
  metricKey: string,
  config?: Record<string, unknown>
): { entry: CatalogEntry; viz?: ReportViz } | null {
  const direct = getCatalogEntry(metricKey);
  if (direct) return { entry: direct };
  // trendSeries stored its variant in config.chartType.
  if (metricKey === 'trendSeries') {
    const variant = String(config?.chartType ?? '');
    if (variant === 'mttaVsMttr') return { entry: getCatalogEntry('responseTimes')!, viz: 'line' };
    if (variant === 'slaCompliance') return { entry: getCatalogEntry('ackSla')! };
  }
  const legacy = Object.prototype.hasOwnProperty.call(LEGACY_METRIC_KEYS, metricKey)
    ? // eslint-disable-next-line security/detect-object-injection -- own-property checked above
      LEGACY_METRIC_KEYS[metricKey]
    : undefined;
  if (!legacy) return null;
  const entry = getCatalogEntry(legacy.id);
  return entry ? { entry, viz: legacy.viz } : null;
}
