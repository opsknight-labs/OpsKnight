export type PayloadField = {
  key: string;
  label: string;
  value: string;
};

const PRIORITY_FIELDS: ReadonlyArray<{ label: string; keys: readonly string[] }> = [
  { label: 'Message', keys: ['message', 'summary', 'description', 'reason', 'error'] },
  { label: 'Environment', keys: ['env', 'environment', 'stage'] },
  { label: 'Service', keys: ['service', 'app', 'application', 'component'] },
  { label: 'Host / Node', keys: ['host', 'hostname', 'node', 'instance', 'server'] },
  { label: 'Cluster / NS', keys: ['cluster', 'namespace', 'k8s_namespace'] },
  { label: 'Pod / Workload', keys: ['pod', 'deployment', 'container', 'workload'] },
  { label: 'Region', keys: ['region', 'az', 'availability_zone', 'datacenter'] },
  { label: 'Monitor / Check', keys: ['monitor', 'check', 'alertname', 'rule', 'metric'] },
];

function collectFlatScalars(
  input: unknown,
  out: Map<string, string>,
  depth = 0
): void {
  if (depth > 3 || !input || typeof input !== 'object' || Array.isArray(input)) return;
  for (const [key, value] of Object.entries(input)) {
    const lower = key.toLowerCase();
    if (
      (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') &&
      !out.has(lower)
    ) {
      const str = String(value).trim();
      if (str && str.length <= 220) {
        out.set(lower, str);
      }
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      collectFlatScalars(value, out, depth + 1);
    }
  }
}

/**
 * Extracts high-signal operational metadata fields from a redacted alert JSON payload (zero AI tokens).
 */
export function summarizeAlertPayload(payloadJson: string | null | undefined): PayloadField[] {
  if (!payloadJson) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadJson);
  } catch {
    return [];
  }
  const flat = new Map<string, string>();
  collectFlatScalars(parsed, flat);

  const fields: PayloadField[] = [];
  for (const spec of PRIORITY_FIELDS) {
    for (const candidateKey of spec.keys) {
      const val = flat.get(candidateKey);
      if (val) {
        fields.push({ key: candidateKey, label: spec.label, value: val });
        break;
      }
    }
    if (fields.length >= 6) break;
  }
  return fields;
}
