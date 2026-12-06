'use client';

import { useActionState, useId, useState } from 'react';
import { parse as parseYaml, stringify as toYaml } from 'yaml';
import {
  deleteAutoInvestigationPolicyAction,
  rollbackAutoInvestigationPolicyAction,
  saveQuickAutoInvestigationAction,
  deleteTelemetryBindingAction,
  discoverTelemetryBindingsAction,
  saveAutoInvestigationPolicyAction,
  saveTelemetryBindingAction,
  simulateAutoInvestigationPolicyAction,
  testTelemetryBindingsAction,
  type AutoInvestigationActionState,
} from '@/app/(app)/settings/intelligence/ai/auto-investigation-actions';
import { Button } from '@/components/ui/shadcn/button';
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import { Switch } from '@/components/ui/shadcn/switch';
import {
  ActionMessage as Status,
  SettingsSelect,
  fieldClass as formFieldClass,
} from '@/components/settings/form-kit';
import { EvidencePackView } from '@/components/incident/intelligence/EvidencePackView';
import type { SimulationResult } from '@/lib/intelligence/auto-investigation/simulate';
import {
  ALERT_SOURCES,
  AUTO_INVESTIGATION_LIMITS,
  DELIVERY_TARGETS,
  DEPTHS,
  PRIORITY_TOKENS,
  QUICK_DEFAULTS,
  renderDeliveryTemplate,
  type QuickSetup,
  SEVERITIES,
  START_DELAY_SECONDS,
  TEMPLATE_PLACEHOLDERS,
  URGENCIES,
} from '@/lib/intelligence/auto-investigation/contract';

/** The rules as an object, from JSON or YAML text; null while it does not parse. */
function parseRules(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    try {
      const value = parseYaml(text) as unknown;
      return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}

const initial: AutoInvestigationActionState = { ok: false, message: '' };

export interface PolicyEditorValue {
  mode: 'OFF' | 'SHADOW' | 'ON';
  inheritParent: boolean;
  /** Pretty-printed definition JSON. */
  definition: string;
  revision: number;
}

const QUICK_DEPTHS = [
  {
    value: 'EVIDENCE',
    label: 'Evidence only',
    help: 'Reads every connected tool and lists what changed. No AI cost.',
  },
  {
    value: 'SUMMARY',
    label: 'Brief',
    help: 'Evidence plus one AI call that ranks the likely causes. Recommended.',
  },
  {
    value: 'INVESTIGATE',
    label: 'Full investigation',
    help: 'A multi-step AI investigation on every incident. Highest quality and cost.',
  },
] as const;

const QUICK_INCIDENTS = [
  { value: 'ALL', label: 'Every new incident' },
  { value: 'HIGH_URGENCY', label: 'High-urgency incidents' },
  { value: 'TOP_PRIORITY', label: 'P1 and P2 incidents' },
] as const;

/**
 * The main auto-investigation setting: one switch, how deep, which incidents and where to post. It writes the
 * workspace policy (rules with `quick-` ids); hand-written rules stay available under Advanced.
 */
export function AutoInvestigationQuickSetup({
  value,
  revision,
  services = [],
  customRules,
  canManage,
}: {
  /** The current simple setup, or null when off or never set. */
  value: QuickSetup | null;
  revision: number;
  /** Services that can be picked when it should run only for some. */
  services?: { id: string; name: string }[];
  /** The workspace rules were written by hand: saving here replaces them. */
  customRules: boolean;
  canManage: boolean;
}) {
  const [state, save, saving] = useActionState(saveQuickAutoInvestigationAction, initial);
  const start = value ?? { ...QUICK_DEFAULTS, enabled: false };
  const [enabled, setEnabled] = useState(start.enabled);
  const [depth, setDepth] = useState<QuickSetup['depth']>(start.depth);
  // Every choice is state, so a failed save (React resets the form) shows what was chosen, not the old values.
  const [incidents, setIncidents] = useState<QuickSetup['incidents']>(start.incidents);
  const [top, setTop] = useState(start.investigateTopPriority);
  const [chat, setChat] = useState(start.postToChat);
  const [cap, setCap] = useState(start.monthlyUsd === undefined ? '' : String(start.monthlyUsd));
  // A picked service that no longer exists is dropped, so it neither counts toward the limit nor is saved
  // (read-only viewers get no service list, and keep the count).
  const [picked, setPicked] = useState<string[] | null>(
    start.services && services.length
      ? start.services.filter(serviceId => services.some(service => service.id === serviceId))
      : (start.services ?? null)
  );
  const [resets, setResets] = useState(0);
  const id = useId();
  const disabled = !canManage || saving;
  return (
    <form
      action={save}
      onReset={() => setResets(count => count + 1)}
      className="space-y-4 rounded-lg border border-border p-4"
    >
      <input type="hidden" name="expectedRevision" value={revision} />
      <fieldset key={`quick-${resets}`} disabled={disabled} className="space-y-4">
        <div className="flex items-start justify-between gap-4 rounded-lg border border-border/80 bg-muted/20 p-3.5">
          <div className="space-y-1">
            <label htmlFor={`${id}-enabled`} className="cursor-pointer text-sm font-medium">
              Investigate new incidents automatically
            </label>
            <span className="block text-sm text-muted-foreground">
              After paging, Squire checks every connected tool (metrics, logs, traces, errors, code
              changes, CI and deploys) for the incident’s service and posts a brief on the incident.
            </span>
          </div>
          <Switch
            id={`${id}-enabled`}
            form="__detached__"
            checked={enabled}
            onCheckedChange={setEnabled}
            disabled={disabled}
            className="mt-0.5 shrink-0"
          />
          {enabled && <input type="hidden" name="enabled" value="on" />}
        </div>
        <div className={enabled ? 'space-y-4' : 'space-y-4 opacity-60'}>
          <div className="space-y-1">
            <p className="text-sm font-medium" id={`${id}-depth-label`}>
              How deep
            </p>
            <div
              role="radiogroup"
              aria-labelledby={`${id}-depth-label`}
              className="grid gap-2 sm:grid-cols-3"
            >
              {QUICK_DEPTHS.map(option => (
                <label
                  key={option.value}
                  className={`flex cursor-pointer flex-col gap-1 rounded-md border p-3 text-sm ${
                    depth === option.value ? 'border-primary bg-primary/5' : 'border-border'
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <input
                      type="radio"
                      name="depth"
                      value={option.value}
                      checked={depth === option.value}
                      onChange={() => setDepth(option.value)}
                    />
                    {option.label}
                  </span>
                  <span className="text-xs text-muted-foreground">{option.help}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 text-sm">
              <label htmlFor={`${id}-incidents`} className="block font-medium">
                Which incidents
              </label>
              <SettingsSelect
                id={`${id}-incidents`}
                name="incidents"
                value={incidents}
                onValueChange={next => setIncidents(next as QuickSetup['incidents'])}
                options={QUICK_INCIDENTS.map(option => ({
                  value: option.value,
                  label: option.label,
                }))}
              />
            </div>
            <label htmlFor={`${id}-cap`} className="space-y-1 text-sm">
              <span className="font-medium">Monthly AI spend cap (USD, optional)</span>
              <input
                id={`${id}-cap`}
                name="monthlyUsd"
                type="number"
                min={0}
                step="1"
                inputMode="decimal"
                value={cap}
                onChange={event => setCap(event.target.value)}
                placeholder="No cap"
                className={formFieldClass}
              />
            </label>
          </div>
          <ServiceScope services={services} picked={picked} onChange={setPicked} />
          {depth !== 'INVESTIGATE' && (
            <div className="flex items-center gap-2.5 text-sm">
              <Checkbox
                id={`${id}-top`}
                form="__detached__"
                checked={top}
                onCheckedChange={checked => setTop(checked === true)}
                disabled={disabled}
                className="shrink-0"
              />
              <label htmlFor={`${id}-top`} className="cursor-pointer">
                Full investigation for P1 and P2 incidents
              </label>
              {top && <input type="hidden" name="investigateTopPriority" value="on" />}
            </div>
          )}
          {depth === 'INVESTIGATE' && (
            <input type="hidden" name="investigateTopPriority" value="on" />
          )}
          <div className="flex items-start gap-2.5 text-sm">
            <Checkbox
              id={`${id}-chat`}
              form="__detached__"
              checked={chat}
              onCheckedChange={checked => setChat(checked === true)}
              disabled={disabled}
              className="mt-0.5 shrink-0"
            />
            <label htmlFor={`${id}-chat`} className="cursor-pointer">
              Post the brief in Slack or Teams
              <span className="block text-muted-foreground">
                In the incident’s war room channel and under the alert notification, edited in place
                as Squire learns more. Only titles, confidence and metric changes are posted, never
                log text.
              </span>
            </label>
            {chat && <input type="hidden" name="postToChat" value="on" />}
          </div>
        </div>
      </fieldset>
      {customRules && (
        <p role="status" className="text-sm text-amber-600 dark:text-amber-400">
          Hand-written rules are in use (see Advanced). Saving here replaces them.
        </p>
      )}
      {canManage && (
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={disabled}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
          <Status state={state} />
        </div>
      )}
    </form>
  );
}

/** The quick rules accept at most this many services (the rule match list limit). */
const MAX_SERVICES = AUTO_INVESTIGATION_LIMITS.maxListValues;

/**
 * All services, or a picked list of up to 50. Picks are sent as hidden inputs, so a search or filter that hides
 * a picked service never drops it from the save.
 */
function ServiceScope({
  services,
  picked,
  onChange,
}: {
  services: { id: string; name: string }[];
  picked: string[] | null;
  onChange: (next: string[] | null) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [onlyPicked, setOnlyPicked] = useState(false);
  const needle = query.trim().toLowerCase();
  const shown = services.filter(
    service =>
      (!needle || service.name.toLowerCase().includes(needle)) &&
      (!onlyPicked || picked?.includes(service.id))
  );
  const full = (picked?.length ?? 0) >= MAX_SERVICES;
  const toggle = (serviceId: string, on: boolean) =>
    picked && onChange(on ? [...picked, serviceId] : picked.filter(other => other !== serviceId));
  return (
    <fieldset className="space-y-2 text-sm">
      <legend className="font-medium">Which services</legend>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="serviceScope"
            value="ALL"
            checked={picked === null}
            onChange={() => onChange(null)}
          />
          All services
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="serviceScope"
            value="SELECTED"
            checked={picked !== null}
            onChange={() => onChange(picked ?? [])}
          />
          Only selected services
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        Incidents on services without an owning team or marked private on status pages still match
        these rules (reading workspace-wide read-only with viewer-checked citations).
      </p>
      {picked !== null && (
        <div className="space-y-2 rounded-md border border-border p-3">
          {picked.map(serviceId => (
            <input key={serviceId} type="hidden" name="services" value={serviceId} />
          ))}
          {services.length === 0 ? (
            <p className="text-muted-foreground">No services to show.</p>
          ) : (
            <>
              <label htmlFor={`${id}-search`} className="sr-only">
                Search services
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  id={`${id}-search`}
                  type="search"
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  onKeyDown={event => event.key === 'Enter' && event.preventDefault()}
                  placeholder="Search services"
                  className={formFieldClass}
                />
                <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox
                    checked={onlyPicked}
                    onCheckedChange={checked => setOnlyPicked(checked === true)}
                    className="shrink-0"
                  />
                  <span>Show selected only</span>
                </label>
              </div>
              <div
                role="group"
                aria-label="Services to investigate"
                className="grid max-h-56 grid-cols-1 gap-x-4 gap-y-0.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3"
              >
                {shown.length === 0 && (
                  <p className="col-span-full px-1 py-2 text-muted-foreground">
                    {needle ? `No service matches “${query}”.` : 'No service selected yet.'}
                  </p>
                )}
                {shown.map(service => {
                  const checked = picked.includes(service.id);
                  return (
                    <label
                      key={service.id}
                      className={`flex items-center gap-2 rounded px-1 py-1.5 hover:bg-muted ${
                        !checked && full ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                      }`}
                    >
                      <Checkbox
                        checked={checked}
                        disabled={!checked && full}
                        onCheckedChange={state => toggle(service.id, state === true)}
                        className="shrink-0"
                      />
                      <span className="truncate" title={service.name}>
                        {service.name}
                      </span>
                    </label>
                  );
                })}
              </div>
            </>
          )}
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span aria-live="polite">
              {picked.length} of {MAX_SERVICES} selected
              {full ? ' (limit reached)' : ''}. This setting skips every other service.
            </span>
            {picked.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="underline underline-offset-4 hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </fieldset>
  );
}

const MODES = [
  { value: 'OFF', label: 'Off', help: 'Nothing runs for this scope (and nothing inherits).' },
  {
    value: 'SHADOW',
    label: 'Shadow',
    help: 'Rules are evaluated and recorded as “would have run”, with the estimated cost. Nothing runs.',
  },
  { value: 'ON', label: 'On', help: 'Matching incidents are investigated as each rule says.' },
] as const;

/**
 * One scope's auto-investigation policy: mode, inheritance and the ordered rules as JSON (the same JSON is the
 * export/import format). Simulate replays recent incidents before anything is saved.
 */
export function AutoInvestigationPolicyEditor({
  scopeKey,
  value,
  canManage,
  templates,
  canInherit,
}: {
  scopeKey: string;
  value: PolicyEditorValue | null;
  canManage: boolean;
  templates: ReadonlyArray<{ id: string; label: string; description: string; json: string }>;
  /** The workspace has no parent scope. */
  canInherit: boolean;
}) {
  const [saveState, save, saving] = useActionState(saveAutoInvestigationPolicyAction, initial);
  const [simState, simulate, simulating] = useActionState(
    simulateAutoInvestigationPolicyAction,
    initial
  );
  const [deleteState, remove, removing] = useActionState(
    deleteAutoInvestigationPolicyAction,
    initial
  );
  const [definition, setDefinition] = useState(value?.definition ?? '{\n  "rules": []\n}');
  const [mode, setMode] = useState<PolicyEditorValue['mode']>(value?.mode ?? 'OFF');
  // React resets a form after its action runs; the mode choice is re-rendered from state afterwards.
  const [resets, setResets] = useState(0);
  // Shadow is no longer offered; a policy saved in Shadow before keeps it until changed.
  const modes = MODES.filter(option => option.value !== 'SHADOW' || value?.mode === 'SHADOW');
  const id = useId();
  const disabled = !canManage || saving || simulating;
  const [format, setFormat] = useState<'json' | 'yaml'>('json');
  const parsedRules = parseRules(definition);
  const jsonError = parsedRules ? null : 'Not valid JSON or YAML yet.';
  const switchFormat = (next: 'json' | 'yaml') => {
    if (!parsedRules || next === format) return;
    setDefinition(next === 'yaml' ? toYaml(parsedRules) : JSON.stringify(parsedRules, null, 2));
    setFormat(next);
  };
  const exportRules = () => {
    if (!parsedRules) return;
    const body = format === 'yaml' ? toYaml(parsedRules) : JSON.stringify(parsedRules, null, 2);
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `auto-investigation-${scopeKey.replace(/[^A-Za-z0-9_-]/g, '-').toLowerCase()}.${format}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const addRule = (rule: Record<string, unknown>) => {
    const current = parsedRules ?? { rules: [] };
    const rules = Array.isArray(current.rules) ? current.rules : [];
    const next = { ...current, rules: [...rules, rule] };
    setDefinition(format === 'yaml' ? toYaml(next) : JSON.stringify(next, null, 2));
  };
  return (
    <div className="space-y-3 py-3">
      <form className="space-y-3" onReset={() => setResets(count => count + 1)}>
        <input type="hidden" name="scopeKey" value={scopeKey} />
        <input type="hidden" name="expectedRevision" value={value?.revision ?? 0} />
        <fieldset key={`mode-${resets}`} className="space-y-1" disabled={disabled}>
          <legend className="text-sm font-medium">Mode</legend>
          <div className="flex flex-wrap gap-4">
            {modes.map(option => (
              <label key={option.value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="mode"
                  value={option.value}
                  checked={mode === option.value}
                  onChange={() => setMode(option.value)}
                />
                {option.label}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {MODES.find(option => option.value === mode)?.help}
          </p>
        </fieldset>
        {canInherit ? (
          <label
            htmlFor={`${id}-inherit`}
            className="flex cursor-pointer items-start gap-2.5 text-sm"
          >
            <Checkbox
              id={`${id}-inherit`}
              name="inheritParent"
              defaultChecked={value?.inheritParent ?? true}
              disabled={disabled}
              className="mt-0.5 shrink-0"
            />
            <span>
              <span className="font-medium">Fall back to the parent scope</span>
              <span className="block text-muted-foreground">
                When no rule here matches, the team’s and then the workspace’s rules apply.
              </span>
            </span>
          </label>
        ) : (
          <input type="hidden" name="inheritParent" value="on" />
        )}
        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`${id}-definition`} className="text-sm font-medium">
              Rules ({format === 'yaml' ? 'YAML' : 'JSON'}, first match wins)
            </label>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Format">
              {(['json', 'yaml'] as const).map(option => (
                <Button
                  key={option}
                  type="button"
                  size="sm"
                  variant={format === option ? 'secondary' : 'outline'}
                  aria-pressed={format === option}
                  disabled={!parsedRules}
                  onClick={() => switchFormat(option)}
                >
                  {option.toUpperCase()}
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!parsedRules}
                onClick={exportRules}
              >
                Export
              </Button>
            </div>
            {canManage && templates.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {templates.map(template => (
                  <Button
                    key={template.id}
                    type="button"
                    size="sm"
                    variant="outline"
                    title={template.description}
                    onClick={() => setDefinition(template.json)}
                  >
                    {template.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <textarea
            key={`definition-${resets}`}
            id={`${id}-definition`}
            name="definition"
            value={definition}
            onChange={event => setDefinition(event.target.value)}
            readOnly={!canManage}
            spellCheck={false}
            rows={14}
            aria-invalid={Boolean(jsonError)}
            className="w-full rounded-md border border-input bg-background p-3 font-mono text-xs"
          />
          {jsonError && <p className="text-xs text-destructive">{jsonError}</p>}
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              formAction={save}
              size="sm"
              disabled={disabled || Boolean(jsonError)}
            >
              {saving ? 'Saving…' : 'Save'}
            </Button>
            <div className="flex items-center gap-2 text-sm">
              <label htmlFor={`${id}-replay-days`}>Replay the last</label>
              <SettingsSelect
                id={`${id}-replay-days`}
                name="days"
                defaultValue="7"
                className="w-[105px] h-8"
                options={[1, 7, 14, 30].map(days => ({
                  value: String(days),
                  label: `${days} day${days === 1 ? '' : 's'}`,
                }))}
              />
            </div>
            <Button
              type="submit"
              formAction={simulate}
              size="sm"
              variant="outline"
              disabled={disabled || Boolean(jsonError)}
            >
              {simulating ? 'Simulating…' : 'Simulate'}
            </Button>
          </div>
        )}
        <Status state={saveState} />
        <Status state={simState.ok ? { ok: true, message: '' } : simState} />
      </form>
      {simState.simulation && <SimulationTable result={simState.simulation} />}
      {canManage && <RuleBuilder onAdd={addRule} />}
      {canManage && value && scopeKey !== 'WORKSPACE' && (
        <form action={remove} className="flex items-center gap-2">
          <input type="hidden" name="scopeKey" value={scopeKey} />
          <input type="hidden" name="expectedRevision" value={value.revision} />
          <Button type="submit" size="sm" variant="outline" disabled={removing}>
            {removing ? 'Removing…' : 'Remove this policy'}
          </Button>
          <Status state={deleteState} />
        </form>
      )}
    </div>
  );
}

const DEPTH_LABEL: Record<string, string> = {
  NONE: 'Nothing',
  EVIDENCE: 'Evidence only',
  SUMMARY: 'Summary',
  INVESTIGATE: 'Investigate',
  ESCALATING: 'Summary, then investigate',
};

export function SimulationTable({ result }: { result: SimulationResult }) {
  return (
    <div className="space-y-2 rounded-md border border-border p-3 text-sm" role="status">
      <p>
        {result.incidents} incident{result.incidents === 1 ? '' : 's'} in the last {result.days} day
        {result.days === 1 ? '' : 's'}
        {result.truncated ? ' (newest 2,000 only)' : ''}: {result.unmatched} matched no rule,{' '}
        {result.outOfScope} belong to other scopes. Estimated model spend{' '}
        <span className="font-medium">${result.estimatedUsd.toFixed(2)}</span>.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Rule</th>
              <th className="py-1 pr-3 font-medium">Scope</th>
              <th className="py-1 pr-3 font-medium">Depth</th>
              <th className="py-1 pr-3 text-right font-medium">Incidents</th>
              <th className="py-1 text-right font-medium">Est. spend</th>
            </tr>
          </thead>
          <tbody>
            {result.rules.map(rule => (
              <tr key={`${rule.scopeKey}:${rule.ruleId}`} className="border-t border-border">
                <td className="py-1 pr-3">{rule.label}</td>
                <td className="py-1 pr-3 text-muted-foreground">{rule.scopeKey}</td>
                <td className="py-1 pr-3">{DEPTH_LABEL[rule.depth] ?? rule.depth}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{rule.matched}</td>
                <td className="py-1 text-right tabular-nums">${rule.estimatedUsd.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export interface BindingFormValue {
  id: string;
  connectionId: string;
  environment: string;
  service: string;
  env: string;
  matchers: string;
  logGroup?: string;
  pipelineId?: string;
  entity: string;
  recipes: string;
  enabled: boolean;
  revision: number;
  reviewed: boolean;
}

/** Adds or edits one binding; saving a discovered suggestion accepts it. */
export function TelemetryBindingForm({
  serviceId,
  connections,
  value,
  canManage,
}: {
  serviceId: string;
  connections: ReadonlyArray<{ id: string; label: string }>;
  value: BindingFormValue | null;
  canManage: boolean;
}) {
  const [state, action, pending] = useActionState(saveTelemetryBindingAction, initial);
  const [removeState, remove, removing] = useActionState(deleteTelemetryBindingAction, initial);
  const id = useId();
  const disabled = !canManage || pending;
  const field = (name: keyof BindingFormValue, label: string, hint: string, placeholder = '') => (
    <label htmlFor={`${id}-${name}`} className="space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      <input
        id={`${id}-${name}`}
        name={name}
        // eslint-disable-next-line security/detect-object-injection -- name is a key of the closed form type
        defaultValue={(value?.[name] as string | undefined) ?? ''}
        placeholder={placeholder}
        disabled={disabled}
        className="w-full rounded-md border border-input bg-background px-2 py-1.5 font-mono text-xs"
      />
      <span className="block text-xs text-muted-foreground">{hint}</span>
    </label>
  );
  return (
    <div className="space-y-2 py-3">
      <form action={action} className="space-y-3">
        <input type="hidden" name="serviceId" value={serviceId} />
        {value && <input type="hidden" name="id" value={value.id} />}
        <input type="hidden" name="expectedRevision" value={value?.revision ?? 0} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 text-sm">
            <label htmlFor={`${id}-connection`} className="block font-medium">
              Connection
            </label>
            <SettingsSelect
              id={`${id}-connection`}
              name="connectionId"
              defaultValue={value?.connectionId ?? connections[0]?.id ?? ''}
              disabled={disabled}
              options={connections.map(connection => ({
                value: connection.id,
                label: connection.label,
              }))}
            />
          </div>
          {field('environment', 'Applies to environment', 'Blank = every environment.', 'prod')}
          {field(
            'service',
            'Vendor service name',
            'OTel service.name or Datadog service tag. Blank = the alert’s own.',
            'checkout'
          )}
          {field(
            'env',
            'Vendor environment',
            'Blank = the environment the alert names.',
            'production'
          )}
          {field(
            'matchers',
            'Label matchers',
            'Prometheus, Loki, Grafana, or exact Kubernetes workload label matchers.',
            'job="checkout"'
          )}
          {field(
            'pipelineId',
            'Azure pipeline ID',
            'Optional exact pipeline within the configured Azure project.',
            '42'
          )}
          {field(
            'logGroup',
            'CloudWatch log group',
            'Exact service log group in this connection’s account and region.',
            '/aws/lambda/checkout'
          )}
          {field(
            'entity',
            'Entity id',
            'Vendor entity, exact repository path, Kubernetes namespace, or Azure resource id.'
          )}
        </div>
        <label htmlFor={`${id}-recipes`} className="block space-y-1 text-sm">
          <span className="font-medium">Recipe overrides (JSON, optional)</span>
          <textarea
            id={`${id}-recipes`}
            name="recipes"
            defaultValue={value?.recipes ?? ''}
            rows={3}
            disabled={disabled}
            spellCheck={false}
            placeholder='[{"id":"errors","label":"5xx rate","signal":"golden","capability":"metrics","query":"…","baseline":true}]'
            className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
          />
          <span className="block text-xs text-muted-foreground">
            Blank uses the vetted defaults for this kind of connection.
          </span>
        </label>
        <label
          htmlFor={`${id}-enabled`}
          className="flex cursor-pointer items-center gap-2.5 text-sm"
        >
          <Checkbox
            id={`${id}-enabled`}
            name="enabled"
            defaultChecked={value?.enabled ?? true}
            disabled={disabled}
            className="shrink-0"
          />
          <span>Enabled</span>
        </label>
        {canManage && (
          <Button type="submit" size="sm" disabled={pending || connections.length === 0}>
            {pending ? 'Saving…' : value && !value.reviewed ? 'Accept suggestion' : 'Save binding'}
          </Button>
        )}
        <Status state={state} />
      </form>
      {canManage && value && (
        <TestBindingsButton
          serviceId={serviceId}
          bindingId={value.id}
          environment={value.environment}
        />
      )}
      {canManage && value && (
        <form action={remove} className="flex items-center gap-2">
          <input type="hidden" name="id" value={value.id} />
          <input type="hidden" name="serviceId" value={serviceId} />
          <input type="hidden" name="expectedRevision" value={value.revision} />
          <Button type="submit" size="sm" variant="outline" disabled={removing}>
            {removing ? 'Removing…' : value.reviewed ? 'Remove' : 'Dismiss suggestion'}
          </Button>
          <Status state={removeState} />
        </form>
      )}
    </div>
  );
}

export function TestBindingsButton({
  serviceId,
  bindingId,
  environment = '',
}: {
  serviceId: string;
  bindingId?: string;
  environment?: string;
}) {
  const [state, action, pending] = useActionState(testTelemetryBindingsAction, initial);
  return (
    <div className="space-y-3">
      <form action={action} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="serviceId" value={serviceId} />
        {bindingId && <input type="hidden" name="bindingId" value={bindingId} />}
        <label className="text-xs text-muted-foreground">
          Environment
          <input
            name="environment"
            defaultValue={environment}
            maxLength={64}
            placeholder="Any environment"
            className="ml-2 rounded-md border border-border bg-background px-2 py-1 text-foreground"
          />
        </label>
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {pending ? 'Reading…' : 'Test bindings now'}
        </Button>
      </form>
      <Status state={state.evidence ? { ok: true, message: '' } : state} />
      {state.evidence && <EvidencePackView pack={state.evidence} />}
    </div>
  );
}

export function DiscoverBindingsButton() {
  const [state, action, pending] = useActionState(discoverTelemetryBindingsAction, initial);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? 'Looking…' : 'Suggest bindings'}
      </Button>
      <Status state={state} />
    </form>
  );
}

const fieldClass = 'w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm';

/** Multi-select as checkboxes: what a rule matches, without writing JSON. */
function Choices({
  legend,
  name,
  options,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  options: readonly string[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-xs font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {options.map(option => (
          <label key={option} className="flex cursor-pointer items-center gap-1.5 text-xs">
            <Checkbox
              name={name}
              checked={value.includes(option)}
              onCheckedChange={checked =>
                onChange(
                  checked === true ? [...value, option] : value.filter(item => item !== option)
                )
              }
              className="shrink-0"
            />
            <span>{option}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const SAMPLE = {
  title: 'Checkout 500s',
  verdict: '1. **Release 42 broke payment calls** — confidence 75%',
  confidence: '75%',
  signals: '- Request errors (Datadog): 20 (+300% vs last week)',
  link: '/incidents/inc_123?insights=why',
  depth: 'investigate',
};

/**
 * Builds one rule from choices (urgency, priority, severity, source, depth, delivery, budget, delay) and appends it
 * to the rules above, with a live preview of the message template. Everything else stays editable as text.
 */
export function RuleBuilder({ onAdd }: { onAdd: (rule: Record<string, unknown>) => void }) {
  const [label, setLabel] = useState('');
  const [urgency, setUrgency] = useState<string[]>([]);
  const [priority, setPriority] = useState<string[]>([]);
  const [severity, setSeverity] = useState<string[]>([]);
  const [source, setSource] = useState<string[]>([]);
  const [depth, setDepth] = useState<string>('SUMMARY');
  const [targets, setTargets] = useState<string[]>(['ALERT_THREAD']);
  const [delay, setDelay] = useState(String(START_DELAY_SECONDS));
  const [dailyUsd, setDailyUsd] = useState('');
  const [template, setTemplate] = useState('');
  const id = useId();
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const add = () => {
    const match: Record<string, unknown> = {};
    if (urgency.length) match.urgency = { in: urgency };
    if (priority.length) match.priority = { in: priority };
    if (severity.length) match.severity = { in: severity };
    if (source.length) match.source = { in: source };
    onAdd({
      id: slug || `rule-${Date.now().toString(36)}`,
      label: label.trim() || 'New rule',
      match,
      action: {
        depth,
        startDelaySeconds: Math.max(0, Math.min(3_600, Number(delay) || 0)),
        ...(dailyUsd ? { budget: { dailyUsd: Number(dailyUsd) } } : {}),
        delivery: {
          targets: targets.filter(
            target => target !== 'WEBHOOK' && target !== 'EMAIL' && target !== 'CHANNEL'
          ),
          ...(template.trim() ? { template: template.trim() } : {}),
        },
      },
    });
  };
  return (
    <details className="rounded-md border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">
        Add a rule without writing JSON
      </summary>
      <div className="mt-3 space-y-3">
        <label htmlFor={`${id}-label`} className="block space-y-1 text-xs font-medium">
          Name
          <input
            id={`${id}-label`}
            value={label}
            onChange={event => setLabel(event.target.value)}
            className={fieldClass}
            placeholder="P1 or high urgency"
          />
        </label>
        <Choices
          legend="Urgency (none = any)"
          name="urgency"
          options={URGENCIES}
          value={urgency}
          onChange={setUrgency}
        />
        <Choices
          legend="Priority (none = any)"
          name="priority"
          options={PRIORITY_TOKENS}
          value={priority}
          onChange={setPriority}
        />
        <Choices
          legend="Severity (none = any)"
          name="severity"
          options={SEVERITIES}
          value={severity}
          onChange={setSeverity}
        />
        <Choices
          legend="Alert source (none = any)"
          name="source"
          options={ALERT_SOURCES}
          value={source}
          onChange={setSource}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1 text-xs font-medium">
            <label htmlFor={`${id}-depth`} className="block">
              Depth
            </label>
            <SettingsSelect
              id={`${id}-depth`}
              value={depth}
              onValueChange={setDepth}
              options={DEPTHS.map(option => ({
                value: option,
                // eslint-disable-next-line security/detect-object-injection -- a member of the closed DEPTHS list
                label: DEPTH_LABEL[option] ?? option,
              }))}
            />
          </div>
          <label htmlFor={`${id}-delay`} className="space-y-1 text-xs font-medium">
            Start delay (seconds)
            <input
              id={`${id}-delay`}
              type="number"
              min={0}
              max={3600}
              value={delay}
              onChange={event => setDelay(event.target.value)}
              className={fieldClass}
            />
          </label>
          <label htmlFor={`${id}-usd`} className="space-y-1 text-xs font-medium">
            Daily budget (USD, blank = none)
            <input
              id={`${id}-usd`}
              type="number"
              min={0}
              step="0.01"
              value={dailyUsd}
              onChange={event => setDailyUsd(event.target.value)}
              className={fieldClass}
            />
          </label>
        </div>
        <Choices
          legend="Post to (webhook, email and channel need details: add them in the text after)"
          name="targets"
          options={DELIVERY_TARGETS}
          value={targets}
          onChange={setTargets}
        />
        <label htmlFor={`${id}-template`} className="block space-y-1 text-xs font-medium">
          Message template (optional): {TEMPLATE_PLACEHOLDERS.map(name => `{{${name}}}`).join(' ')}
          <textarea
            id={`${id}-template`}
            rows={3}
            value={template}
            onChange={event => setTemplate(event.target.value)}
            className={`${fieldClass} font-mono`}
            placeholder={'**{{title}}**\n{{verdict}}\n{{signals}}\n{{link}}'}
          />
        </label>
        {template.trim() && (
          <div className="space-y-1">
            <p className="text-xs font-medium">Preview (sample incident)</p>
            <pre className="whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">
              {renderDeliveryTemplate(template, SAMPLE)}
            </pre>
          </div>
        )}
        <Button type="button" size="sm" variant="outline" onClick={add}>
          Add rule
        </Button>
      </div>
    </details>
  );
}

export interface PolicyVersionRow {
  revision: number;
  mode: string;
  rules: number;
  createdAt: string;
}

/** Saved revisions of one policy; any earlier one can be restored as a new revision. */
export function PolicyHistory({
  scopeKey,
  currentRevision,
  versions,
  canManage,
}: {
  scopeKey: string;
  currentRevision: number;
  versions: readonly PolicyVersionRow[];
  canManage: boolean;
}) {
  const [state, action, pending] = useActionState(rollbackAutoInvestigationPolicyAction, initial);
  if (!versions.length) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">History ({versions.length})</summary>
      <ul className="mt-2 divide-y divide-border">
        {versions.map(version => (
          <li
            key={version.revision}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <span className="text-xs">
              Revision {version.revision} · {version.mode} · {version.rules} rule
              {version.rules === 1 ? '' : 's'} · {new Date(version.createdAt).toLocaleString()}
            </span>
            {canManage && version.revision !== currentRevision && (
              <form action={action}>
                <input type="hidden" name="scopeKey" value={scopeKey} />
                <input type="hidden" name="revision" value={version.revision} />
                <input type="hidden" name="expectedRevision" value={currentRevision} />
                <Button type="submit" size="sm" variant="outline" disabled={pending}>
                  Restore
                </Button>
              </form>
            )}
          </li>
        ))}
      </ul>
      <Status state={state} />
    </details>
  );
}
