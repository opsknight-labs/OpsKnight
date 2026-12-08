import 'server-only';
import { evidenceSectionSchema, type EvidenceSection } from '../auto-investigation/evidence';
import type { EvidenceSignal } from '../auto-investigation/contract';

export interface IncidentReadScopeBinding {
  connectionId: string;
  connectionKind?: string | null;
  source: 'MANUAL' | 'DISCOVERED' | 'IMPORTED';
  reviewed: boolean;
  environment: string | null;
  selectorService: string | null;
  selectorEnv: string | null;
  selectorEntity: string | null;
}

export interface IncidentReadScope {
  incidentId: string;
  serviceId: string;
  service: string | null;
  alternates: string[];
  env: string | null;
  bindings: IncidentReadScopeBinding[];
}

const SCOPED_OBSERVABILITY_TOOLS: Readonly<
  Record<string, { signal: EvidenceSignal; label: string }>
> = {
  query_metrics: { signal: 'golden', label: 'Metrics query' },
  search_logs: { signal: 'logs', label: 'Log search' },
  get_traces: { signal: 'traces', label: 'Trace lookup' },
  get_error_events: { signal: 'errors', label: 'Error tracker' },
  get_k8s_state: { signal: 'topology', label: 'Kubernetes state' },
  get_apm_kpis: { signal: 'golden', label: 'APM KPIs' },
};

const isWordChar = (code: number) => (code >= 48 && code <= 57) || (code >= 97 && code <= 122);

function mentionsScopeToken(haystack: string, token: string): boolean {
  const normalizedToken = token.trim().toLowerCase();
  if (normalizedToken.length < 2) return false;
  const hay = haystack.toLowerCase();
  let start = 0;
  while (start <= hay.length - normalizedToken.length) {
    const idx = hay.indexOf(normalizedToken, start);
    if (idx === -1) return false;
    const beforeOk = idx === 0 || !isWordChar(hay.charCodeAt(idx - 1));
    const afterIdx = idx + normalizedToken.length;
    const afterOk = afterIdx >= hay.length || !isWordChar(hay.charCodeAt(afterIdx));
    if (beforeOk && afterOk) return true;
    start = idx + 1;
  }
  return false;
}

function hasNonEmptyObservabilityData(toolName: string, object: Row): boolean {
  switch (toolName) {
    case 'query_metrics':
      return rows(object.series).length > 0;
    case 'search_logs':
      return rows(object.lines).length > 0;
    case 'get_traces':
      return (
        rows(object.traces).length > 0 ||
        (typeof object.traceId === 'string' && rows(object.spans).length > 0)
      );
    case 'get_error_events':
      return (
        rows(object.issues).length > 0 ||
        Boolean(object.event && typeof object.event === 'object' && !Array.isArray(object.event))
      );
    case 'get_k8s_state':
      return (
        rows(object.workloads).length + rows(object.pods).length + rows(object.events).length > 0
      );
    case 'get_apm_kpis':
      return Object.keys(row(object.summary)).length > 0;
    default:
      return false;
  }
}

function matchesIncidentScope(
  toolName: string,
  inputObj: Row,
  scope: IncidentReadScope,
  binding: IncidentReadScopeBinding
): boolean {
  if (scope.env) {
    if (binding.environment && binding.environment !== scope.env) return false;
    if (binding.selectorEnv && binding.selectorEnv !== scope.env) return false;
  }
  const names = [
    ...new Set(
      [binding.selectorService, scope.service, ...scope.alternates, binding.selectorEntity]
        .filter((value): value is string => typeof value === 'string' && value.trim().length >= 2)
        .map(value => value.trim().toLowerCase())
    ),
  ];
  const query = typeof inputObj.query === 'string' ? inputObj.query.trim() : '';
  const serviceArg = typeof inputObj.service === 'string' ? inputObj.service.trim() : '';
  const namespace = typeof inputObj.namespace === 'string' ? inputObj.namespace.trim() : '';
  const labelSelector =
    typeof inputObj.labelSelector === 'string' ? inputObj.labelSelector.trim() : '';
  const envInInput = scope.env
    ? mentionsScopeToken(`${query} ${namespace} ${labelSelector}`, scope.env)
    : true;
  const envOk =
    !scope.env ||
    binding.environment === scope.env ||
    binding.selectorEnv === scope.env ||
    envInInput;
  if (!envOk) return false;

  switch (toolName) {
    case 'get_apm_kpis':
      return Boolean(serviceArg) && names.includes(serviceArg.toLowerCase());
    case 'query_metrics':
    case 'search_logs':
      return Boolean(query) && names.some(token => mentionsScopeToken(query, token));
    case 'get_traces':
      return Boolean(query) && names.some(token => mentionsScopeToken(query, token));
    case 'get_k8s_state':
      return Boolean(
        (namespace &&
          ((binding.selectorEntity &&
            namespace.toLowerCase() === binding.selectorEntity.trim().toLowerCase()) ||
            names.some(token => mentionsScopeToken(namespace, token)))) ||
        (labelSelector && names.some(token => mentionsScopeToken(labelSelector, token)))
      );
    case 'get_error_events':
      return Boolean(
        (query && names.some(token => mentionsScopeToken(query, token))) ||
        binding.selectorService ||
        binding.selectorEntity
      );
    default:
      return false;
  }
}
import { randomUUID } from 'node:crypto';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { sha256 } from '../ai/digest';
import type { AiDataClass } from '../ai/port';
import type { SourceReference } from '../conversations/contract';
import type { SquireCitation } from './contract';
import { readSourceStates, sourceKey, type SourceIdentity } from './evidence-access';
import type { IncidentBriefing } from './prompt';
import { catchUpEvidence, type SquireCatchUp } from './catch-up';

export type EvidenceSnapshot = SourceIdentity & {
  data: unknown;
  label?: string;
  pack?: { incidentId: string; generation: string };
};
type Row = Record<string, unknown>;
const row = (value: unknown): Row =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {};
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.map(row) : []);
const unavailable = { error: 'Evidence could not be verified. Read the source again.' };
/** Distinct sources one turn may cite; reads beyond it are still answered, without new citations. */
export const MAX_EVIDENCE_SOURCES = 32;
/**
 * Bytes of one result kept for the model: under the gateway's 8 KB tool envelope (capOutput), leaving room for
 * the preamble and the evidence handles, so evidence is minted only for rows the model actually receives. The
 * investigation planner sees less per result and passes its own bound.
 */
export const MAX_RESULT_BYTES = 6_000;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
export const OVER_CAP_NOTICE = `This answer read more than ${MAX_EVIDENCE_SOURCES} sources; later reads are used without citations.`;

/**
 * An oversized result keeps its leading rows: the longest list (the result itself, or a top-level field) is
 * halved until the whole fits. Returns null when there is no list left to trim.
 */
const PROTECTED_KEYS = new Set([
  'id',
  'kind',
  'provider',
  'ref',
  'status',
  'severity',
  'serviceId',
  'incidentId',
  'changeId',
  'connectionId',
  'connectionName',
  'href',
  'url',
  'title',
  'filesChanged',
  'additions',
  'deletions',
  'truncated',
]);

const STRUCTURED_COMPACT_TOOLS = new Set(['get_alert_payload', 'get_change_diff']);

function clonePlain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clonePlain);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) Reflect.set(out, k, clonePlain(v));
    }
    return out;
  }
  return value;
}

function shrinkOneStep(node: unknown, dropProtected = false): boolean {
  if (Array.isArray(node)) {
    if (node.length > 1) {
      node.length = Math.floor(node.length / 2);
      return true;
    }
    if (node.length === 1) {
      if (shrinkOneStep(node[0], true)) return true;
      node.length = 0;
      return true;
    }
    return false;
  }
  if (!node || typeof node !== 'object') return false;
  const obj = node as Record<string, unknown>;
  const entries = Object.entries(obj).sort((a, b) => bytes(b[1]) - bytes(a[1]));
  for (const [key, val] of entries) {
    if (!dropProtected && PROTECTED_KEYS.has(key)) continue;
    if (typeof val === 'string' && val.length > 40) {
      const cut = Math.max(24, Math.floor(val.length / 2));
      const suffix = cut > 80 ? '… [truncated]' : '…';
      const next =
        cut + suffix.length < val.length
          ? `${val.slice(0, cut)}${suffix}`
          : val.slice(0, Math.max(16, val.length - 16));
      Reflect.set(obj, key, next);
      return true;
    }
    if (Array.isArray(val) && val.length > 0 && shrinkOneStep(val, true)) return true;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      if (shrinkOneStep(val, true)) return true;
      Reflect.deleteProperty(obj, key);
      return true;
    }
  }
  for (const [key] of entries) {
    if (!dropProtected && PROTECTED_KEYS.has(key)) continue;
    Reflect.deleteProperty(obj, key);
    return true;
  }
  if (dropProtected && entries.length > 1) {
    Reflect.deleteProperty(obj, entries[0][0]);
    return true;
  }
  return false;
}

function compactObjectToLimit(result: unknown, limit: number): unknown {
  const clone = clonePlain(result);
  if (clone && typeof clone === 'object' && !Array.isArray(clone) && 'truncated' in clone) {
    Reflect.set(clone as Record<string, unknown>, 'truncated', true);
  }
  for (let steps = 0; steps < 256 && bytes(clone) > limit; steps += 1) {
    if (!shrinkOneStep(clone, false) && !shrinkOneStep(clone, true)) break;
  }
  return bytes(clone) <= limit ? clone : null;
}

function trimRows(result: unknown, limit = MAX_RESULT_BYTES): unknown {
  let current = result;
  while (bytes(current) > limit) {
    if (Array.isArray(current)) {
      if (current.length <= 1) return null;
      current = current.slice(0, Math.floor(current.length / 2));
      continue;
    }
    const object = row(current);
    const longest = Object.entries(object)
      .filter(
        (entry): entry is [string, unknown[]] => Array.isArray(entry[1]) && entry[1].length > 1
      )
      .sort((a, b) => bytes(b[1]) - bytes(a[1]))[0];
    if (!longest) {
      // A generic read nests its rows one level down ({ data: { items: [...] } }): trim inside the largest object.
      const nested = Object.entries(object)
        .filter(([, value]) => value && typeof value === 'object' && !Array.isArray(value))
        .sort((a, b) => bytes(b[1]) - bytes(a[1]))[0];
      if (!nested) return null;
      const target = limit - (bytes(current) - bytes(nested[1]));
      const inner = target > 0 ? trimRows(nested[1], target) : null;
      return inner === null ? null : { ...object, [nested[0]]: inner };
    }
    current = { ...object, [longest[0]]: longest[1].slice(0, Math.floor(longest[1].length / 2)) };
  }
  return current;
}

function fitObservationResult(tool: string, full: unknown, limit: number): unknown {
  const trimmed = trimRows(full, limit);
  if (trimmed !== null) return trimmed;
  // Compact valid payloads/diffs (and any read already below MAX_RESULT_BYTES being narrowed for a tight step budget)
  // rather than failing verification on single-object fields like `patch` or alert `payload`.
  const canCompact =
    STRUCTURED_COMPACT_TOOLS.has(tool) ||
    (limit < MAX_RESULT_BYTES && bytes(full) <= MAX_RESULT_BYTES);
  return canCompact ? compactObjectToLimit(full, limit) : null;
}
const prefixes = new Map<SourceReference['kind'], string>([
  ['incident', '/incidents/'],
  ['runbook', '/runbooks/'],
  ['change', '/changes/'],
  ['alert', '/alerts/'],
  ['service', '/services/'],
  ['schedule', '/schedules/'],
  ['postmortem', '/postmortems/'],
  ['business_service', '/services/business/'],
]);

/** Turn-local provenance. Handles are minted only after an actual read and a current visibility check. */
export class SquireEvidenceRegistry {
  private readonly captured = new Map<
    string,
    {
      source: SourceReference;
      label: string;
      ref: string;
      tools: Set<string>;
    }
  >();
  private sectionEvidence = new Map<
    string,
    {
      handle: string;
      kind: SourceReference['kind'];
      id: string;
      label: string;
      href: string;
      tools: string[];
      sections: EvidenceSection[];
      incidentId: string;
      generation: string;
    }
  >();
  private readonly packGenerations = new Map<string, string>();
  private agentReadSeq = 0;
  private complete = true;
  private readonly coverageNotices = new Set<string>();
  notices(): string[] {
    return [...this.coverageNotices];
  }
  constructor(
    private readonly actor: AuthorizationActor,
    private readonly dataClass: AiDataClass,
    private readonly scope?: IncidentReadScope
  ) {}

  get verified(): boolean {
    return this.complete && this.captured.size > 0;
  }
  sources(): SourceReference[] {
    return [...this.captured.values()].map(value => value.source);
  }

  /** `via`: the read tool the snapshots came back from, kept so live-state reads can be told apart. */
  async capture(snapshots: EvidenceSnapshot[], via?: string): Promise<SourceReference[] | null> {
    const obsolete = (snapshot: EvidenceSnapshot) => {
      const current = snapshot.pack
        ? this.packGenerations.get(snapshot.pack.incidentId)
        : undefined;
      return !!current && Date.parse(snapshot.pack!.generation) < Date.parse(current);
    };
    const unique = [
      ...new Map(snapshots.map(source => [sourceKey(source), source])).values(),
    ].filter(snapshot => !obsolete(snapshot));
    const additional = unique.filter(source => !this.captured.has(sourceKey(source)));
    if (this.captured.size + additional.length > MAX_EVIDENCE_SOURCES) {
      this.complete = false;
      return null;
    }
    const states = await readSourceStates(this.actor, unique);
    const current = unique.filter(snapshot => !obsolete(snapshot));
    if (current.some(source => !states.has(sourceKey(source)))) {
      this.complete = false;
      return null;
    }
    // Other reads may have filled the source budget while visibility was being checked.
    if (
      this.captured.size + current.filter(source => !this.captured.has(sourceKey(source))).length >
      MAX_EVIDENCE_SOURCES
    ) {
      this.complete = false;
      return null;
    }
    const observedAt = new Date().toISOString();
    const result: SourceReference[] = [];
    for (const snapshot of current) {
      if (snapshot.pack && !this.advancePack(snapshot.pack.incidentId, snapshot.pack.generation))
        continue;
      const version = sha256(JSON.stringify(snapshot.data));
      const existing = this.captured.get(sourceKey(snapshot));
      // Different views of the same source can have different snapshot digests.
      // Only a real revision change establishes that the underlying source changed.
      const rawUpdatedAt = row(snapshot.data).updatedAt;
      const updatedAt = rawUpdatedAt instanceof Date ? rawUpdatedAt.toISOString() : rawUpdatedAt;
      const sourceUpdatedAt =
        typeof updatedAt === 'string' && Number.isFinite(Date.parse(updatedAt))
          ? new Date(updatedAt).toISOString()
          : existing?.source.sourceUpdatedAt;
      if (
        existing?.source.sourceUpdatedAt &&
        sourceUpdatedAt &&
        existing.source.sourceUpdatedAt !== sourceUpdatedAt
      )
        this.complete = false;
      const source: SourceReference = {
        kind: snapshot.kind,
        id: snapshot.id,
        handle: existing?.source.handle ?? randomUUID(),
        observedAt,
        version,
        dataClass: this.dataClass,
        ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
      };
      this.captured.set(sourceKey(snapshot), {
        source,
        label: (snapshot.label ?? snapshot.id).slice(0, 200),
        // The model sees this short handle; the uuid, digest and read time stay on the server.
        ref: existing?.ref ?? `E${this.captured.size + 1}`,
        tools: new Set([...(existing?.tools ?? []), ...(via ? [via] : [])]),
      });
      result.push(source);
    }
    return result;
  }

  async briefing(briefing: IncidentBriefing): Promise<IncidentBriefing | null> {
    const snapshots: EvidenceSnapshot[] = [
      {
        kind: 'incident',
        id: briefing.incident.id,
        label: briefing.incident.title,
        data: { ...briefing, updatedAt: briefing.incident.updatedAt },
      },
      ...briefing.similar.map(data => ({
        kind: 'incident' as const,
        id: data.id,
        label: data.title,
        data,
      })),
      ...briefing.runbooks.map(data => ({
        kind: 'runbook' as const,
        id: data.id,
        label: data.name,
        data,
      })),
      ...briefing.changes.flatMap(data =>
        data.id ? [{ kind: 'change' as const, id: data.id, label: data.summary, data }] : []
      ),
    ];
    if (briefing.changes.some(change => !change.id)) this.complete = false;
    return (await this.capture(snapshots)) ? briefing : null;
  }

  async observe(
    name: string,
    input: unknown,
    full: unknown,
    maxBytes = MAX_RESULT_BYTES
  ): Promise<unknown> {
    const result = fitObservationResult(name, full, maxBytes);
    if (result === null) {
      this.complete = false;
      return unavailable;
    }
    const truncated = result !== full;
    if (truncated)
      this.coverageNotices.add(
        'A tool result was too large and was trimmed to its first rows; more matches may exist.'
      );
    const object = row(result);
    if (name === 'semantic_search_incidents') {
      const coverage = row(object.coverage);
      if (coverage.mode === 'BOUNDED_EXACT')
        this.coverageNotices.add(
          'Semantic search used a bounded scan of recent visible embeddings. Older matches may be missing.'
        );
      else if (coverage.mode === 'ANN')
        this.coverageNotices.add(
          'Semantic search is approximate; some matching incidents may be missing.'
        );
      else if (coverage.mode === 'UNAVAILABLE')
        this.coverageNotices.add(
          'Semantic search is unavailable. This does not establish that there are no matching incidents.'
        );
    }
    if (object.error) {
      const incidentId = row(input).id;
      if (
        name === 'get_telemetry_evidence' &&
        typeof incidentId === 'string' &&
        this.packGenerations.has(incidentId)
      )
        this.advancePack(incidentId, object.generatedAt);
      return result;
    }
    if (name === 'get_telemetry_evidence' && object.incidentId !== row(input).id) {
      this.complete = false;
      return unavailable;
    }
    const snapshots: EvidenceSnapshot[] = [];
    const add = (kind: SourceReference['kind'], data: Row, field = 'id') => {
      const id =
        field === 'personId'
          ? data.personId
          : field === 'scheduleId'
            ? data.scheduleId
            : field === 'incidentId'
              ? data.incidentId
              : data.id;
      if (typeof id !== 'string' || !id || id.length > 64) {
        this.complete = false;
        return;
      }
      snapshots.push({
        kind,
        id,
        data,
        label: String(data.title ?? data.name ?? data.summary ?? id),
        ...(name === 'get_telemetry_evidence' &&
        typeof object.incidentId === 'string' &&
        typeof object.generatedAt === 'string'
          ? { pack: { incidentId: object.incidentId, generation: object.generatedAt } }
          : {}),
      });
    };
    const subject = (kind: SourceReference['kind']) =>
      add(kind, { ...object, id: row(input).id, snapshot: result });
    switch (name) {
      case 'semantic_search_incidents':
      case 'search_incidents':
        rows(object.items ?? result).forEach(data => add('incident', data));
        break;
      case 'get_incident':
        add('incident', object);
        break;
      case 'get_runbook':
        add('runbook', object);
        break;
      case 'get_recent_changes':
        rows(result).forEach(data => add('change', data));
        break;
      case 'get_timeline':
        subject('incident');
        break;
      case 'list_alerts':
        subject('incident');
        rows(result).forEach(data => add('alert', data));
        break;
      case 'get_intelligence':
        subject('incident');
        [
          ...rows(object.similarIncidents),
          ...rows(object.relatedIncidents),
          ...rows(object.upstreamIncidents),
        ].forEach(data => add('incident', data));
        rows(object.possibleChanges).forEach(data => add('change', data));
        rows(object.runbooks).forEach(data => add('runbook', data));
        break;
      case 'get_service':
        add('service', object);
        rows(object.dependencySources).forEach(data => add('service', data));
        rows(object.openIncidents).forEach(data => add('incident', data));
        rows(object.changesLast24h).forEach(data => add('change', data));
        break;
      case 'search_postmortems':
        rows(result).forEach(data => add('postmortem', data, 'incidentId'));
        break;
      case 'who_is_on_call':
        rows(result).forEach(data => add('schedule', data, 'scheduleId'));
        rows(object.onCallNow).forEach(data => add('schedule', data, 'scheduleId'));
        rows(object.schedules).forEach(data => add('schedule', data, 'scheduleId'));
        if (typeof row(input).incidentId === 'string')
          add('incident', { id: row(input).incidentId });
        break;
      case 'find_people':
        rows(result).forEach(data => add('person', data, 'personId'));
        break;
      // A catch-up cites every incident and schedule it names.
      case 'get_catch_up':
        snapshots.push(...catchUpEvidence(object as unknown as SquireCatchUp));
        break;
      case 'get_business_service':
        add('business_service', object);
        rows(object.members).forEach(data => add('service', data));
        // Related business services are rechecked on replay too: their names and health appear in the answer.
        rows(object.supportedBy).forEach(data => add('business_service', data));
        rows(object.supports).forEach(data => add('business_service', data));
        break;
      case 'get_status_page':
        add('status_page', object);
        rows(object.services).forEach(data => add('service', data));
        break;
      case 'get_problem_outcomes':
        subject('incident');
        if (object.bestRunbook) add('runbook', row(object.bestRunbook));
        break;
      // Observability connectors (slice F1): the source is the connection that was queried, re-checked for
      // this person on replay; a diff also cites the recorded change it was read for.
      case 'query_metrics':
      case 'search_logs':
      case 'get_traces':
      case 'get_error_events':
      case 'get_change_diff':
      case 'get_k8s_state':
      case 'get_pipeline_runs':
      case 'get_repo_activity':
      case 'get_azure_pipeline_runs':
      case 'get_deployment_status':
      case 'get_apm_kpis':
      case 'call_mcp_tool':
      case 'get_service_topology':
      case 'list_metrics':
      case 'label_values':
        add('observability', {
          id: object.connectionId,
          name: object.connectionName,
          snapshot: result,
        });
        if (name === 'get_change_diff') add('change', { id: object.changeId, title: object.title });
        break;
      // The evidence pack is about the incident, read through the connections each section names.
      case 'get_telemetry_evidence':
        add('incident', { id: row(input).id, snapshot: result });
        rows(object.sections).forEach(data => {
          if (typeof data.connectionId === 'string')
            add('observability', {
              id: data.connectionId,
              name: data.connectionName,
              snapshot: data,
            });
        });
        break;
      // Saved metric queries are read from the services they belong to.
      case 'list_metric_templates':
        rows(object.templates).forEach(data =>
          add('service', { id: data.serviceId, name: data.serviceName })
        );
        break;
      // Automation (tools-automation.ts): a decision is about the incident (and the service it ran on);
      // a rule explanation is read from the service's live automation version.
      case 'get_automation_decision':
        add('incident', { ...object, id: row(input).incidentId, snapshot: result });
        if (typeof object.serviceId === 'string') add('service', { id: object.serviceId });
        break;
      case 'explain_automation_rule':
        add('service', { ...object, id: row(input).serviceId, snapshot: result });
        break;
      // ---- Incident-response tools (tools-incident.ts) ----
      case 'get_alert_payload':
        add('alert', object);
        add('incident', { id: object.incidentId });
        break;
      case 'get_runbook_steps':
        add('runbook', object);
        break;
      case 'get_slo_status':
        add('service', object);
        break;
      case 'get_escalation_policy':
        add('service', object);
        rows(row(object.policy).steps)
          .filter(step => typeof step.scheduleId === 'string')
          .forEach(step => add('schedule', step, 'scheduleId'));
        break;
      case 'incident_analytics':
        rows(object.noisiestServices).forEach(data => add('service', data));
        break;
      // ---- Analytics tools (tools-analytics.ts) ----
      // Aggregates computed by the report engine under the person's own access, like incident_analytics:
      // the numbers are the evidence, each answer links to its view; the incidents behind a number are cited.
      case 'query_report_metrics':
      case 'explain_metric_change':
      case 'get_dashboard_data':
      case 'get_business_impact':
        break;
      case 'list_incidents_behind_metric':
        rows(object.incidents).forEach(data => add('incident', data));
        break;
      // The metric catalog and a prepared link: no workspace record to verify or cite.
      case 'list_report_metrics':
      case 'prepare_dashboard_change':
        // Keep the trim marker: a cut catalog must not read as "these are all the metrics".
        return { ...(truncated ? { truncated: true } : {}), data: result };
      // Knowledge memory (F4): each passage is cited as the record it came from.
      case 'search_knowledge':
        rows(object.items).forEach(data => {
          const source = row(data.source);
          const kind = source.kind;
          if (
            kind === 'incident' ||
            kind === 'postmortem' ||
            kind === 'runbook' ||
            kind === 'service'
          )
            add(kind, { ...data, id: source.id });
          // Admin-connected docs, already team-scoped by the search: like product docs, nothing to re-verify.
          else if (kind !== 'document') this.complete = false;
        });
        break;
      // Public product documentation: no workspace record to verify or cite.
      case 'search_product_docs':
      case 'find_operations':
      case 'describe_operation':
        return { data: result };
      // A generic read: shown to the model, but its rows are not citable evidence, so the answer stays unverified.
      case 'read_operation':
        this.complete = false;
        return { data: result };
      default:
        this.complete = false;
        return unavailable;
    }
    // The cap bounds citations, not answers: past it the data is still returned, citing only sources this turn
    // already holds, and the answer is no longer fully verified.
    const activeSnapshots = snapshots.filter(snapshot => {
      const generation = snapshot.pack
        ? this.packGenerations.get(snapshot.pack.incidentId)
        : undefined;
      return !generation || Date.parse(snapshot.pack!.generation) >= Date.parse(generation);
    });
    const fresh = new Set(activeSnapshots.map(sourceKey).filter(key => !this.captured.has(key)))
      .size;
    const citable =
      this.captured.size + fresh > MAX_EVIDENCE_SOURCES
        ? activeSnapshots.filter(source => this.captured.has(sourceKey(source)))
        : activeSnapshots;
    if (citable !== activeSnapshots) {
      this.complete = false;
      this.coverageNotices.add(OVER_CAP_NOTICE);
    }
    const evidence = await this.capture(citable, name);
    if (!evidence) return unavailable;
    const currentGeneration =
      typeof object.incidentId === 'string'
        ? this.packGenerations.get(object.incidentId)
        : undefined;
    if (
      name === 'get_telemetry_evidence' &&
      currentGeneration &&
      typeof object.generatedAt === 'string' &&
      Date.parse(object.generatedAt) < Date.parse(currentGeneration)
    )
      return {
        error: 'A newer evidence pack was already read; use the current section handles.',
        generatedAt: currentGeneration,
      };
    const refs = evidence
      .filter(source => name !== 'get_telemetry_evidence' || source.kind === 'incident')
      .map(source => ({
        handle: this.captured.get(sourceKey(source))!.ref,
        kind: source.kind,
        id: source.id,
      }));
    const rawDisplayed =
      name === 'get_telemetry_evidence' ? this.sectionCitations(input, result, evidence) : result;
    const sectionHandle = this.mintScopedAgentSection(name, input, object, evidence);
    const cleanedDisplayed =
      rawDisplayed && typeof rawDisplayed === 'object' && !Array.isArray(rawDisplayed)
        ? (() => {
            const { evidenceHandle: _untrustedHandle, ...rest } = rawDisplayed as Row;
            return rest;
          })()
        : rawDisplayed;
    const displayed =
      sectionHandle &&
      cleanedDisplayed &&
      typeof cleanedDisplayed === 'object' &&
      !Array.isArray(cleanedDisplayed)
        ? { ...(cleanedDisplayed as Row), evidenceHandle: sectionHandle }
        : cleanedDisplayed;
    // Handles first: if the envelope cuts the text, the model still has what it may cite.
    return { evidence: refs, ...(truncated ? { truncated: true } : {}), data: displayed };
  }

  /**
   * Mints a verified EvidenceSection handle when an investigation read uses a bound observability
   * connection, returns non-empty data, and targets the incident's resolved service and environment.
   * Never trusts adapter return payloads for scope claims.
   */
  private mintScopedAgentSection(
    name: string,
    input: unknown,
    object: Row,
    verified: SourceReference[]
  ): string | null {
    const scope = this.scope;
    const toolMeta = Reflect.get(SCOPED_OBSERVABILITY_TOOLS, name);
    if (!scope || !toolMeta || object.error) return null;
    const connectionId = typeof object.connectionId === 'string' ? object.connectionId : '';
    if (!connectionId) return null;
    const obsSource = verified.find(
      source => source.kind === 'observability' && source.id === connectionId
    );
    if (!obsSource) return null;
    const obsEntry = this.captured.get(sourceKey(obsSource));
    if (!obsEntry) return null;
    const eligibleBindings = scope.bindings.filter(
      binding =>
        binding.connectionId === connectionId &&
        (binding.source === 'MANUAL' ||
          binding.source === 'IMPORTED' ||
          (binding.source === 'DISCOVERED' && binding.reviewed))
    );
    const matchingBinding = eligibleBindings.find(binding =>
      matchesIncidentScope(name, row(input), scope, binding)
    );
    if (!matchingBinding || !hasNonEmptyObservabilityData(name, object)) return null;
    if (this.sectionEvidence.size >= 40) {
      this.coverageNotices.add(
        'The section citation limit was reached; further reads cannot strengthen a claim without a section citation.'
      );
      return null;
    }
    const connName = String(object.connectionName ?? connectionId).slice(0, 64);
    const sectionPayload = {
      recipeId: `agent:${name}`.slice(0, 40),
      signal: toolMeta.signal,
      label: `${toolMeta.label} (${connName})`.slice(0, 120),
      connection: {
        id: connectionId.slice(0, 64),
        name: connName,
        kind: (matchingBinding.connectionKind ?? String(object.backend ?? 'CUSTOM')).slice(0, 32),
      },
      binding: matchingBinding.source,
      status: 'ok' as const,
      summary: `Scoped ${toolMeta.label.toLowerCase()} read verified for ${scope.service ?? 'incident service'}${scope.env ? ` (${scope.env})` : ''}.`,
      scopeVerified: true,
      identity: {
        service: scope.service ? scope.service.slice(0, 128) : null,
        environment: scope.env ? scope.env.slice(0, 128) : null,
        ...(matchingBinding.selectorService
          ? { vendorService: matchingBinding.selectorService.slice(0, 128) }
          : {}),
      },
      dataClass: this.dataClass,
    };
    const parsed = evidenceSectionSchema.safeParse(sectionPayload);
    if (!parsed.success) return null;
    const seq = ++this.agentReadSeq;
    const handle = `${obsEntry.ref}:r${seq}:${sha256(
      JSON.stringify([scope.incidentId, name, input, connectionId, seq])
    ).slice(0, 12)}`;
    this.sectionEvidence.set(`${scope.incidentId}:agent:${seq}`, {
      handle,
      kind: 'incident',
      id: scope.incidentId,
      label: parsed.data.label,
      href: `/incidents/${encodeURIComponent(scope.incidentId)}`,
      tools: [name],
      sections: [parsed.data],
      incidentId: scope.incidentId,
      generation: '0',
    });
    return handle;
  }

  /** Retire obsolete pack sections; live agent-executed reads stay valid across pack advances. */
  private advancePack(incidentId: string, generation: unknown): boolean {
    if (
      typeof generation !== 'string' ||
      generation.length > 40 ||
      !Number.isFinite(Date.parse(generation))
    )
      return false;
    const previous = this.packGenerations.get(incidentId);
    if (previous && Date.parse(generation) < Date.parse(previous)) return false;
    if (previous && previous !== generation) {
      this.sectionEvidence = new Map(
        [...this.sectionEvidence].filter(
          ([, entry]) =>
            entry.incidentId !== incidentId || !entry.tools.includes('get_telemetry_evidence')
        )
      );
      this.coverageNotices.add(
        'The evidence pack changed. Earlier section handles are obsolete; cite the latest section handles.'
      );
    }
    this.packGenerations.set(incidentId, generation);
    return true;
  }

  /** Exact, generation-bound sections share their real incident/connection authorization sources. */
  private sectionCitations(input: unknown, result: unknown, verified: SourceReference[]): unknown {
    const object = row(result);
    const incidentId = row(input).id;
    const generation = object.generatedAt;
    if (
      typeof incidentId !== 'string' ||
      object.incidentId !== incidentId ||
      typeof generation !== 'string' ||
      generation.length > 40 ||
      !Number.isFinite(Date.parse(generation))
    )
      return result;
    const incident = verified.find(
      source => source.kind === 'incident' && source.id === incidentId
    );
    if (!incident) return result;
    const base = this.captured.get(sourceKey(incident))!;
    if (!this.advancePack(incidentId, generation)) return result;
    const sections = rows(object.sections).map(section => {
      const { evidenceHandle: _untrustedHandle, ...clean } = section;
      const { ref, connectionId: _connectionId, connectionName: _connectionName, ...raw } = clean;
      if (typeof ref !== 'string' || !/^s(?:[1-9]|[1-3]\d|40)$/.test(ref)) return clean;
      const key = `${incidentId}:${ref}`;
      this.sectionEvidence = new Map(
        [...this.sectionEvidence].filter(([entryKey]) => entryKey !== key)
      );
      const parsed = evidenceSectionSchema.safeParse(raw);
      if (!parsed.success) return clean;
      const data = parsed.data;
      if (
        data.connection &&
        !verified.some(
          source => source.kind === 'observability' && source.id === data.connection!.id
        )
      )
        return clean;
      if (!this.sectionEvidence.has(key) && this.sectionEvidence.size >= 40) {
        this.coverageNotices.add(
          'The section citation limit was reached; further reads cannot strengthen a claim without a section citation.'
        );
        return clean;
      }
      const handle = `${base.ref}:${ref}:${sha256(JSON.stringify([generation, data])).slice(0, 12)}`;
      this.sectionEvidence.set(key, {
        handle,
        kind: 'incident',
        id: incidentId,
        label: data.label,
        href: `/incidents/${encodeURIComponent(incidentId)}`,
        tools: ['get_telemetry_evidence'],
        sections: [data],
        incidentId,
        generation,
      });
      return { ...clean, evidenceHandle: handle };
    });
    return { ...object, sections };
  }

  /**
   * Every source read so far this turn with its short handle, label and in-app link, for answers that are
   * assembled from evidence (investigation hypotheses, partial answers) rather than written by the model.
   */
  entries(): Array<{
    handle: string;
    kind: SourceReference['kind'];
    id: string;
    label: string;
    href: string | null;
    tools: string[];
    sections?: EvidenceSection[];
  }> {
    const sources = [...this.captured.values()].map(({ source, label, ref, tools }) => {
      const prefix = prefixes.get(source.kind);
      return {
        // The short handle the model saw; it is only ever resolved back through this turn's ledger.
        handle: ref,
        kind: source.kind,
        id: source.id,
        label,
        href: prefix ? `${prefix}${encodeURIComponent(source.id)}` : null,
        tools: [...tools],
      };
    });
    return [
      ...sources,
      ...[...this.sectionEvidence.values()].map(
        ({ incidentId: _incidentId, generation: _generation, ...entry }) => entry
      ),
    ];
  }

  /** A readable but unretrieved URL never becomes a citation. */
  citations(text: string): SquireCitation[] {
    return [...this.captured.values()]
      .flatMap(({ source, label, ref }) => {
        if (
          source.kind !== 'incident' &&
          source.kind !== 'runbook' &&
          source.kind !== 'change' &&
          source.kind !== 'alert' &&
          source.kind !== 'service' &&
          source.kind !== 'schedule' &&
          source.kind !== 'postmortem' &&
          source.kind !== 'business_service'
        )
          return [];
        const kind = source.kind;
        const href = `${prefixes.get(kind)}${encodeURIComponent(source.id)}`;
        // Require an exact URL boundary, so a short id cannot cite a different longer id.
        const referenced =
          text.includes(`[evidence:${ref}]`) ||
          text.includes(`[evidence:${source.handle}]`) ||
          [
            ...text.matchAll(
              /\/(?:incidents|runbooks|changes|alerts|services(?:\/business)?|schedules|postmortems)\/[A-Za-z0-9_-]{1,64}(?![A-Za-z0-9_-])/g
            ),
          ].some(match => match[0] === href);
        return referenced
          ? [
              {
                kind,
                id: source.id,
                label,
                href,
                handle: source.handle,
                observedAt: source.observedAt,
                version: source.version,
                why: 'Read during this answer; relevance is an interpretation.',
              },
            ]
          : [];
      })
      .slice(0, 8);
  }
}
