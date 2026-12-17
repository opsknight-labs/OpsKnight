/**
 * Which service and environment a vendor query is limited to, read from its `field operator value` pairs
 * (PromQL, LogQL, TraceQL, Datadog, Lucene, NRQL, KQL, X-Ray, Scout and Kubernetes label selectors).
 * Not a parser for any of them: a query it cannot read with certainty is `unclear`, never a match.
 */
export interface QueryScope {
  /** True when every service named is one of the incident's, and at least one is named. */
  service: boolean;
  /** True when the incident's environment is named. */
  env: boolean;
  /** Another service or environment, a negated one, a union, a time shift, or text that cannot be read. */
  unclear: boolean;
}

/** Compared without case and separators, so `service.name`, `service_name` and `serviceName` are one field. */
const SERVICE_FIELDS: ReadonlySet<string> = new Set([
  'service',
  'servicename',
  'appname',
  'approlename',
  'cloudrolename',
  'entityname',
  'entityguid',
  'functionname',
  'resource',
  'project',
  'job',
  'app',
  'appkubernetesioname',
]);
const ENV_FIELDS: ReadonlySet<string> = new Set([
  'env',
  'environment',
  'deploymentenvironment',
  'deploymentenvironmentname',
  'serviceenvironment',
]);
const fieldKey = (field: string) =>
  field
    .toLowerCase()
    .replace(/^@?(?:resource\.)?/, '')
    .replace(/[._/-]/g, '');

const STRING = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\`[^\`]*\``;
/** A grouping clause, a metric name with colons (`job:errors:rate5m{`), a `field operator value` pair, a quoted string, or a brace; scanned left to right. */
// eslint-disable-next-line security/detect-non-literal-regexp -- built from the constants here only
const TOKEN = new RegExp(
  [
    String.raw`\bby\s*\{[^{}]*\}`,
    String.raw`\b\w+:[\w:.]+(?=\{)`,
    String.raw`(?<![\w.@/])(?<negated>(?:NOT\s+|[-!]))?(?<quote>["\`]?)(?<field>[@A-Za-z_][\w./-]*)\k<quote>\s*(?<op>!=|!~|=~|==|<>|=|:)\s*(?<value>${STRING}|\([^()]*\)|[^\s,(){}[\]|"'\`]+)`,
    STRING,
    '[{}]',
  ].join('|'),
  'gi'
);
/** Looked for only outside strings and pairs: these widen a query or move it to another time. */
const WIDENS =
  /\bor\b|\|\||\b(?:union|join)\b|(?:\bnot|[-!])\s*\(|\b(?:offset|since|until|ago|timeshift|compare\s+with|\w+_before)\b|@\s*(?:\d|start|end)|["'`]/i;

export function readQueryScope(
  query: string,
  names: readonly string[],
  env: string | null
): QueryScope {
  const scope: QueryScope = { service: false, env: false, unclear: false };
  // X-Ray names the service as a call: service("checkout").
  const text = query.replace(/\bservice\(\s*("[^"]*")\s*\)/g, 'service=$1');
  let groups = 0;
  let scopedGroups = 0;
  let groupScoped = false;
  const rest = text.replace(TOKEN, (match, ...args) => {
    if (match === '{') {
      groups += 1;
      groupScoped = false;
    } else if (match === '}' && groupScoped) scopedGroups += 1;
    const pair = args.at(-1) as Record<string, string | undefined>;
    if (!pair.field) return ' ';
    const key = fieldKey(pair.field);
    const isService = SERVICE_FIELDS.has(key);
    if (!isService && !ENV_FIELDS.has(key)) return ' ';
    const value = pair.value!.replace(/^(["'`])([\s\S]*)\1$/, '$2').toLowerCase();
    const matches = isService ? names.includes(value) : !env || value === env.toLowerCase();
    if (pair.negated || !['=', '==', ':'].includes(pair.op!) || !matches) scope.unclear = true;
    else if (isService) {
      scope.service = true;
      groupScoped = true;
    } else scope.env = Boolean(env);
    return ' ';
  });
  // With several selectors, each needs the service: errors{service="checkout"} / requests{} reads them all.
  if (WIDENS.test(rest) || (groups > 1 && scopedGroups < groups)) scope.unclear = true;
  return scope;
}
