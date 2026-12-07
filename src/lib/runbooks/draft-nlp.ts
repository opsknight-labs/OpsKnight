import { newBuilderStep } from './builder';
import { flattenSteps } from './shared-definition';
import type { RunbookDefinition, RunbookStepDefinition, RunbookStepType } from './types';

export type RunbookDraftPreset = {
  id: string;
  label: string;
  description: string;
  steps: Array<{
    type: RunbookStepType;
    name: string;
    waitSeconds?: number;
    config?: Record<string, unknown>;
    riskClass?: RunbookStepDefinition['riskClass'];
    requiresApproval?: boolean;
  }>;
};

export const RUNBOOK_DRAFT_PRESETS: readonly RunbookDraftPreset[] = [
  {
    id: 'linux-triage',
    label: 'Linux triage',
    description: 'Host diagnostics, service status, and operator sign-off',
    steps: [
      { type: 'LINUX_DIAGNOSTICS', name: 'Capture host CPU, memory, and disk summary' },
      { type: 'SYSTEMD', name: 'Check systemd unit status' },
      { type: 'MANUAL', name: 'Review host logs and confirm root cause' },
    ],
  },
  {
    id: 'service-restart',
    label: 'Service restart',
    description: 'Diagnostics -> approval -> restart -> wait -> verify',
    steps: [
      { type: 'LINUX_DIAGNOSTICS', name: 'Capture baseline host diagnostics' },
      { type: 'APPROVAL', name: 'Approve service restart' },
      {
        type: 'SYSTEMD',
        name: 'Restart target service',
        riskClass: 'NON_IDEMPOTENT',
        requiresApproval: true,
        config: { action: 'restart', unit: 'api.service' },
      },
      { type: 'WAIT', name: 'Wait for process warm-up', waitSeconds: 15 },
      { type: 'HTTP', name: 'Verify service health endpoint' },
    ],
  },
  {
    id: 'k8s-pod-check',
    label: 'K8s pod check',
    description: 'Inspect pods, evaluate condition, and escalate if unhealthy',
    steps: [
      { type: 'KUBERNETES', name: 'Inspect failing pods in namespace' },
      { type: 'DOCKER', name: 'Check container state and recent events' },
      { type: 'MANUAL', name: 'Verify workload recovery in cluster' },
    ],
  },
  {
    id: 'http-probe',
    label: 'HTTP health check',
    description: 'HTTP probe, wait interval, and follow-up verification',
    steps: [
      { type: 'HTTP', name: 'Query upstream health endpoint' },
      { type: 'WAIT', name: 'Pause before re-checking', waitSeconds: 10 },
      { type: 'MANUAL', name: 'Confirm dependency latency returned to normal' },
    ],
  },
];

function nextUniqueKey(usedKeys: Set<string>, base = 'step'): string {
  let index = usedKeys.size + 1;
  while (usedKeys.has(`${base}_${index}`)) {
    index++;
  }
  const key = `${base}_${index}`;
  usedKeys.add(key);
  return key;
}

function capitalizeClause(clause: string): string {
  const cleaned = clause.replace(/^[\d.)\s-]+/, '').trim();
  if (!cleaned) return 'Run step';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).slice(0, 79);
}

function classifyClause(clause: string): {
  type: RunbookStepType;
  waitSeconds?: number;
  method?: string;
  systemdAction?: 'status' | 'restart';
} {
  const lower = clause.toLowerCase().replace(/\s+/g, ' ').trim();
  if (/\b(approve|approval|confirm|sign[\s-]?off|authorize)\b/.test(lower)) {
    return { type: 'APPROVAL' };
  }
  const waitMatch = lower.match(/\b(?:wait|pause|sleep|delay) (?:for )?(\d{1,4}) ?([a-z]{0,7})\b/);
  if (waitMatch) {
    const qty = Number(waitMatch[1]);
    const unit = waitMatch[2] || 's';
    const seconds = unit.startsWith('m')
      ? Math.min(3600, qty * 60)
      : Math.min(3600, Math.max(1, qty));
    return { type: 'WAIT', waitSeconds: seconds };
  }
  if (/\b(kubernetes|k8s|kubectl|pod|pods|deployment|rollout|namespace)\b/.test(lower)) {
    return { type: 'KUBERNETES' };
  }
  if (/\b(docker|container|containers)\b/.test(lower)) {
    return { type: 'DOCKER' };
  }
  if (/\b(systemd|systemctl|daemon|restart|service status|nginx|postgres)\b/.test(lower)) {
    return {
      type: 'SYSTEMD',
      systemdAction: /\b(restart|reload)\b/.test(lower) ? 'restart' : 'status',
    };
  }
  if (/\b(diagnostic|diagnostics|cpu|memory|disk|uptime|top|iostat)\b/.test(lower)) {
    return { type: 'LINUX_DIAGNOSTICS' };
  }
  if (/\b(http|curl|endpoint|webhook|healthcheck|health check|ping|api)\b/.test(lower)) {
    return { type: 'HTTP', method: /\bpost\b/.test(lower) ? 'POST' : 'GET' };
  }
  if (/\b(condition|if\s+|check priority|branch)\b/.test(lower)) {
    return { type: 'CONDITION' };
  }
  if (/\b(bash|shell|script|run command)\b/.test(lower)) {
    return { type: 'BASH' };
  }
  return { type: 'MANUAL' };
}

export function buildPresetSteps(
  preset: RunbookDraftPreset,
  existingKeys: Iterable<string>
): RunbookStepDefinition[] {
  const used = new Set(existingKeys);
  return preset.steps.map(spec => {
    const step = newBuilderStep(spec.type, nextUniqueKey(used));
    const config = { ...step.config, ...spec.config };
    if (spec.type === 'WAIT' && spec.waitSeconds) {
      config.durationSeconds = spec.waitSeconds;
    }
    return {
      ...step,
      name: spec.name,
      ...(spec.riskClass ? { riskClass: spec.riskClass } : {}),
      ...(spec.requiresApproval !== undefined ? { requiresApproval: spec.requiresApproval } : {}),
      config,
    };
  });
}

/**
 * Deterministic, zero-token step drafter for runbook authors. Splits plain descriptions into
 * validated editable builder steps without saving anything automatically.
 */
export function draftRunbookStepsFromText(
  description: string,
  existingKeys: Iterable<string>
): RunbookStepDefinition[] {
  const rawClauses = description
    .split(/(?:\r?\n|;|->|=>|\bthen\b|,\s+)/i)
    .map(part => part.trim())
    .filter(Boolean)
    .slice(0, 8);

  if (rawClauses.length === 0) return [];
  const used = new Set(existingKeys);

  return rawClauses.map(clause => {
    const classified = classifyClause(clause);
    const step = newBuilderStep(classified.type, nextUniqueKey(used));
    const config = { ...step.config };
    if (classified.type === 'WAIT' && classified.waitSeconds) {
      config.durationSeconds = classified.waitSeconds;
    }
    if (classified.type === 'HTTP' && classified.method) {
      config.method = classified.method;
    }
    if (classified.type === 'SYSTEMD' && classified.systemdAction === 'restart') {
      config.action = 'restart';
    }
    return {
      ...step,
      name: capitalizeClause(clause),
      ...(classified.systemdAction === 'restart'
        ? { riskClass: 'NON_IDEMPOTENT' as const, requiresApproval: true }
        : {}),
      config,
    };
  });
}

export function existingRunbookStepKeys(definition: RunbookDefinition): string[] {
  return flattenSteps(definition).map(step => step.key);
}
