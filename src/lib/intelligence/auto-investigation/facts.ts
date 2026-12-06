import type { Prisma } from '@prisma/client';
import {
  SEVERITIES,
  type AlertSource,
  type AutoInvestigationFacts,
  type ExtractionRule,
  type ExtractionVariable,
  type Trigger,
} from './contract';

type Tx = Prisma.TransactionClient;

/** The stored payload's `source` names the integration (see each transform in lib/integrations). */
const SOURCE_PREFIXES: ReadonlyArray<[RegExp, AlertSource]> = [
  [/^base14/i, 'BASE14'],
  [/^uptime\s*kuma/i, 'UPTIME_KUMA'],
  [/^datadog/i, 'DATADOG'],
  [/^grafana/i, 'GRAFANA'],
  [/^prometheus/i, 'PROMETHEUS'],
  [/^cloudwatch/i, 'CLOUDWATCH'],
  [/^aws cloudwatch/i, 'CLOUDWATCH'],
  [/^azure\s*monitor/i, 'AZURE_MONITOR'],
  [/^new\s*relic/i, 'NEW_RELIC'],
  [/^sentry/i, 'SENTRY'],
  [/^elastic/i, 'ELASTIC'],
  [/^dynatrace/i, 'DYNATRACE'],
];

export function inferAlertSource(source: unknown): AlertSource | null {
  if (typeof source !== 'string' || !source.trim()) return null;
  return SOURCE_PREFIXES.find(([pattern]) => pattern.test(source.trim()))?.[1] ?? 'OTHER';
}

/**
 * Built-in places to find the service, environment and entity, tried in order after any administrator rules.
 * Keys are canonical alert labels (lower-case, dotted); `payload.` reads the stored payload's custom details
 * (array indexes allowed); `tag:<name>` reads Datadog-style `name:value` tags.
 */
export const DEFAULT_EXTRACTION: readonly ExtractionRule[] = [
  {
    variable: 'service',
    paths: [
      'labels.service_name',
      'labels.service',
      'commonlabels.service_name',
      'commonlabels.service',
      'tag:service',
      'payload.alerts.0.labels.service',
      'payload.alerts.0.labels.job',
      'labels.job',
      'labels.app',
    ],
  },
  {
    source: 'UPTIME_KUMA',
    variable: 'service',
    paths: [
      'payload.kuma.service',
      'payload.monitor.service',
      'monitor.name',
      'payload.monitor.name',
    ],
  },
  {
    source: 'UPTIME_KUMA',
    variable: 'env',
    paths: ['payload.kuma.environment', 'payload.environment', 'payload.env'],
  },
  // CloudWatch alarms name the resource in the alarm's metric dimensions.
  {
    source: 'CLOUDWATCH',
    variable: 'service',
    paths: ['cwdim:ServiceName', 'cwdim:FunctionName', 'cwdim:ClusterName', 'cwdim:LoadBalancer'],
  },
  {
    source: 'CLOUDWATCH',
    variable: 'entity',
    paths: ['cwdim:InstanceId', 'cwdim:DBInstanceIdentifier', 'payload.trigger.Dimensions.0.value'],
  },
  {
    variable: 'env',
    paths: [
      'labels.env',
      'labels.environment',
      'labels.deployment_environment',
      'commonlabels.env',
      'tag:env',
      'payload.alerts.0.labels.env',
    ],
  },
  {
    source: 'UPTIME_KUMA',
    variable: 'entity',
    paths: [
      'payload.kuma.monitorId',
      'monitor.id',
      'heartbeat.monitorid',
      'payload.monitor.id',
      'payload.heartbeat.monitorID',
    ],
  },
  {
    source: 'NEW_RELIC',
    variable: 'entity',
    paths: ['payload.entity_guid', 'payload.entity.guid'],
  },
  {
    source: 'AZURE_MONITOR',
    variable: 'entity',
    paths: ['payload.essentials.alertTargetIDs.0', 'payload.alertTargetIds.0'],
  },
  { source: 'SENTRY', variable: 'entity', paths: ['payload.project', 'payload.project_slug'] },
];

function atPath(value: unknown, path: string, max = 128): string | null {
  let current: unknown = value;
  for (const part of path.split('.')) {
    if (current === null || current === undefined) return null;
    if (Array.isArray(current)) current = /^\d+$/.test(part) ? current[Number(part)] : undefined;
    else if (typeof current === 'object' && Object.hasOwn(current, part))
      current = Reflect.get(current, part);
    else return null;
  }
  if (typeof current === 'string') {
    const value = current.trim();
    return value && value.length <= max ? value : null;
  }
  if (typeof current === 'number' && Number.isFinite(current)) return String(current);
  return null;
}

/** Datadog sends `$TAGS` as "service:checkout,env:prod" or as an array of such strings. */
function tagValue(tags: unknown, name: string): string | null {
  const list = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(',') : [];
  for (const tag of list) {
    if (typeof tag !== 'string') continue;
    const [key, ...rest] = tag.trim().split(':');
    if (key?.toLowerCase() === name.toLowerCase() && rest.length)
      return rest.join(':').trim() || null;
  }
  return null;
}

/** One CloudWatch alarm dimension by name (`trigger.Dimensions` is a list of {name, value}). */
function dimensionValue(details: unknown, name: string): string | null {
  const trigger =
    details && typeof details === 'object' ? Reflect.get(details, 'trigger') : undefined;
  const dimensions =
    trigger && typeof trigger === 'object' ? Reflect.get(trigger, 'Dimensions') : undefined;
  if (!Array.isArray(dimensions)) return null;
  for (const dimension of dimensions) {
    if (!dimension || typeof dimension !== 'object') continue;
    if (Reflect.get(dimension, 'name') === name || Reflect.get(dimension, 'Name') === name) {
      const value = Reflect.get(dimension, 'value') ?? Reflect.get(dimension, 'Value');
      return typeof value === 'string' && value.trim() ? value.trim() : null;
    }
  }
  return null;
}

export interface AlertView {
  labels: Readonly<Record<string, string>>;
  /** The stored payload's custom details. */
  details: unknown;
}

/** Catch-all label values (an alert "for every service") that name nothing a tool can be queried by. */
const PLACEHOLDER = /^(?:all|any|\*|\.\*|none|null|n\/a|na|unknown|default|undefined|global|-)$/i;

/** The first value the rules find for `variable`, administrator rules before the built-in ones. */
export function extractVariable(
  variable: ExtractionVariable,
  alert: AlertView,
  source: AlertSource | null,
  rules: readonly ExtractionRule[]
): string | null {
  for (const rule of [...rules, ...DEFAULT_EXTRACTION]) {
    if (rule.variable !== variable || (rule.source && rule.source !== source)) continue;
    for (const path of rule.paths) {
      const value = path.startsWith('payload.')
        ? atPath(alert.details, path.slice('payload.'.length), variable === 'entity' ? 512 : 128)
        : path.startsWith('cwdim:')
          ? dimensionValue(alert.details, path.slice('cwdim:'.length))
          : path.startsWith('tag:')
            ? tagValue(
                alert.details && typeof alert.details === 'object'
                  ? Reflect.get(alert.details, 'tags')
                  : undefined,
                path.slice(4)
              )
            : Object.hasOwn(alert.labels, path)
              ? // eslint-disable-next-line security/detect-object-injection -- own-property lookup
                alert.labels[path]
              : null;
      // "all", "*", "default": a catch-all label names no service or environment; keep looking.
      if (value && value.length <= (variable === 'entity' ? 512 : 128) && !PLACEHOLDER.test(value))
        return value;
    }
  }
  return null;
}

const RAW_SEVERITY_PATHS = [
  'labels.severity',
  'payload.alertType',
  'payload.incident.severity',
  'payload.essentials.severity',
  'payload.level',
];

const severityRank = (severity: string | null) => {
  const rank = severity ? SEVERITIES.indexOf(severity as (typeof SEVERITIES)[number]) : -1;
  return rank < 0 ? 99 : rank;
};

export interface IncidentForFacts {
  id: string;
  title: string;
  status: string;
  urgency: AutoInvestigationFacts['urgency'];
  priority: string | null;
  serviceId: string;
  teamId: string | null;
  visibility: AutoInvestigationFacts['visibility'];
  maintenanceWindowId: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
  alerts: Array<{
    severity: string | null;
    labels: unknown;
    payload: unknown;
    fingerprintHash?: string | null;
  }>;
  storm: AutoInvestigationFacts['storm'];
  businessServiceIds?: readonly string[];
}

const asLabels = (value: unknown): Record<string, string> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value as Record<string, unknown>).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      )
    : {};

const detailsOf = (payload: unknown) =>
  payload && typeof payload === 'object' ? Reflect.get(payload, 'custom_details') : undefined;

/** One stable lead selection shared by policy facts and evidence collection. */
export function leadAlert<T extends { severity: string | null }>(alerts: readonly T[]): T | null {
  return [...alerts].sort((a, b) => severityRank(a.severity) - severityRank(b.severity))[0] ?? null;
}

/** Pure: the facts the rules match on, from one incident and its first alerts. */
export function buildFacts(
  incident: IncidentForFacts,
  trigger: Trigger,
  extraction: readonly ExtractionRule[]
): AutoInvestigationFacts & { entity: string | null; serviceName: string | null } {
  // The highest-severity alert speaks for the incident; ties go to the earliest.
  const lead = leadAlert(incident.alerts);
  const labels = asLabels(lead?.labels);
  const source = inferAlertSource(
    lead?.payload && typeof lead.payload === 'object' ? Reflect.get(lead.payload, 'source') : null
  );
  const view: AlertView = { labels, details: detailsOf(lead?.payload) };
  const rawSeverity =
    RAW_SEVERITY_PATHS.map(path =>
      path.startsWith('payload.')
        ? atPath(view.details, path.slice('payload.'.length))
        : Object.hasOwn(labels, path)
          ? // eslint-disable-next-line security/detect-object-injection -- own-property lookup
            labels[path]
          : null
    ).find(Boolean) ?? (lead ? atPath(lead.payload, 'severity') : null);
  const severity = SEVERITIES.find(value => value === lead?.severity) ?? null;
  return {
    incidentId: incident.id,
    urgency: incident.urgency,
    priority: incident.priority,
    severity,
    rawSeverity,
    source,
    serviceId: incident.serviceId,
    teamId: incident.teamId,
    environment: lead ? extractVariable('env', view, source, extraction) : null,
    serviceName: lead ? extractVariable('service', view, source, extraction) : null,
    entity: lead ? extractVariable('entity', view, source, extraction) : null,
    labels,
    trigger,
    storm: incident.storm,
    inMaintenance: Boolean(incident.maintenanceWindowId),
    visibility: incident.visibility,
    businessServiceIds: incident.businessServiceIds ?? [],
  };
}

/** Reads what buildFacts needs: the incident, its first alerts and whether it is a storm parent or child. */
export async function loadIncidentForFacts(
  tx: Tx,
  incidentId: string
): Promise<IncidentForFacts | null> {
  const incident = await tx.incident.findUnique({
    where: { id: incidentId },
    select: {
      id: true,
      title: true,
      status: true,
      urgency: true,
      priority: true,
      serviceId: true,
      teamId: true,
      visibility: true,
      maintenanceWindowId: true,
      createdAt: true,
      resolvedAt: true,
      service: { select: { teamId: true } },
      alerts: {
        orderBy: { createdAt: 'asc' },
        take: 5,
        select: { severity: true, labels: true, payload: true, fingerprintHash: true },
      },
    },
  });
  if (!incident) return null;
  const [asChild, asParent, memberships] = await Promise.all([
    tx.incidentRelationship.findFirst({
      where: { sourceIncidentId: incidentId, type: 'PARENT_CHILD', decision: 'ACCEPTED' },
      select: { id: true },
    }),
    tx.incidentRelationship.findFirst({
      where: { targetIncidentId: incidentId, type: 'PARENT_CHILD', decision: 'ACCEPTED' },
      select: { id: true },
    }),
    tx.businessServiceMember.findMany({
      where: { serviceId: incident.serviceId },
      select: { businessServiceId: true },
      take: 50,
    }),
  ]);
  return {
    id: incident.id,
    title: incident.title,
    status: incident.status,
    urgency: incident.urgency,
    priority: incident.priority,
    serviceId: incident.serviceId,
    // The owning team: the incident's own, else its service's.
    teamId: incident.teamId ?? incident.service.teamId,
    visibility: incident.visibility,
    maintenanceWindowId: incident.maintenanceWindowId,
    createdAt: incident.createdAt,
    resolvedAt: incident.resolvedAt,
    alerts: incident.alerts,
    storm: asChild ? 'CHILD' : asParent ? 'PARENT' : 'NONE',
    businessServiceIds: memberships.map(row => row.businessServiceId),
  };
}
