import type { EvidenceSection } from './evidence';
import { deploymentCauseVerified } from './correlate';
import { sanitizeUrl } from '@/lib/html-sanitize';
import { redactSecrets } from '../ai/redact';

/** Fixed policy reasons surfaced in verdict metadata and chat briefs (never free-form model prose). */
export const CLAIM_REASON = {
  CONFLICT: 'Cited evidence describes different services or environments.',
  UNVERIFIED_SCOPE: 'The cited scope is not verified.',
  UNVERIFIED_DEPLOYMENT:
    'Deployment causality is unverified; timing or a build alone is insufficient.',
  NO_RUNTIME_OBSERVATION: 'No scoped runtime observation supports this interpretation.',
  SCOPED_OBSERVATION:
    'Scoped runtime observations are available; this interpretation, its causal mechanism and alternatives still need verification.',
  NO_HYPOTHESIS_SUPPORTED: 'No hypothesis was supported by the read evidence.',
  BELOW_THRESHOLD: 'Hypothesis confidence remained below 40% based on available evidence.',
  GENERAL_INCONCLUSIVE: 'The evidence read so far does not establish a cause.',
} as const;

export const INCONCLUSIVE_REASONS: ReadonlySet<string> = new Set([
  CLAIM_REASON.CONFLICT,
  CLAIM_REASON.UNVERIFIED_SCOPE,
  CLAIM_REASON.UNVERIFIED_DEPLOYMENT,
  CLAIM_REASON.NO_RUNTIME_OBSERVATION,
  CLAIM_REASON.NO_HYPOTHESIS_SUPPORTED,
  CLAIM_REASON.BELOW_THRESHOLD,
  CLAIM_REASON.GENERAL_INCONCLUSIVE,
]);

/** Model categories describe intent, never grant authority to validate a claim. */
export const CLAIM_TYPES = ['observation', 'fault_domain', 'cause', 'deployment'] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

/** Model text must not close the renderer's title markers and forge confidence metadata. */
export function markdownClaimText(text: string): string {
  return text.replace(/([\\*_`[\]~])/g, '\\$1');
}

export interface ClaimInput {
  title: string;
  confidence: number;
  claimType?: ClaimType;
}

/** Shared by both depths. These ceilings are evidence policy, not calibrated probabilities. */
export function assessClaim(claim: ClaimInput, sections: readonly EvidenceSection[]) {
  // Legacy responses may omit the category. Inspect only the claim, not incidental/negated prose.
  const deploymentTitle = /\b(deploy(?:ment)?|release|revision|commit|rollout)\b/i.test(
    claim.title
  );
  const type = deploymentTitle ? 'deployment' : (claim.claimType ?? 'cause');
  const usable = sections.filter(s => s.status === 'ok' && s.supportsDiagnosis !== false);
  const scoped = usable.filter(s => s.scopeVerified === true);
  const environments = new Set(
    usable.flatMap(s => (s.identity?.environment ? [s.identity.environment] : []))
  );
  const services = new Set(usable.flatMap(s => (s.identity?.service ? [s.identity.service] : [])));
  const identities = usable.flatMap(s => (s.identity ? [s.identity] : []));
  // A dependency can belong to another service: exact trace/operation lineage can relate them,
  // while a coincident error in an unrelated service cannot strengthen the claim.
  const joined =
    environments.size === 1 &&
    identities.every(identity => Boolean(identity.environment)) &&
    identities.length > 1 &&
    ['traceId', 'operationId'].some(key => {
      const id: unknown = Reflect.get(identities[0], key);
      return (
        typeof id === 'string' &&
        id.length > 0 &&
        identities.every(identity => Reflect.get(identity, key) === id)
      );
    });
  const conflict = environments.size > 1 || (services.size > 1 && !joined);
  const ambiguous = usable.some(
    s => s.scopeVerified === false || (s.connection && s.scopeVerified !== true)
  );
  const runtime = scoped.filter(s => s.connection && s.signal !== 'changes');
  const deploymentJoined =
    type === 'deployment' && !conflict && !ambiguous && deploymentCauseVerified(scoped);
  // Exact revision joins establish a change-related lead, not proof of a code defect or excluded alternatives.
  const supported =
    !conflict && !ambiguous && runtime.length > 0 && (type !== 'deployment' || deploymentJoined);
  const ceiling = supported ? 0.69 : 0.39;
  const reason = conflict
    ? CLAIM_REASON.CONFLICT
    : ambiguous
      ? CLAIM_REASON.UNVERIFIED_SCOPE
      : type === 'deployment' && !deploymentJoined
        ? CLAIM_REASON.UNVERIFIED_DEPLOYMENT
        : !runtime.length
          ? CLAIM_REASON.NO_RUNTIME_OBSERVATION
          : CLAIM_REASON.SCOPED_OBSERVATION;
  return { type, supported, confidence: Math.min(claim.confidence, ceiling), reason };
}

/** Always show actual source observations separately from AI interpretations, including failed reads. */
export function observedEvidence(sections: readonly EvidenceSection[]): EvidenceSection[] {
  const unique = [
    ...new Map(
      sections.map(section => [
        `${section.connection?.id ?? 'builtin'}:${section.recipeId}`,
        section,
      ])
    ).values(),
  ];
  const signals = [...new Set(unique.map(section => section.signal))];
  const first = signals.flatMap(signal => {
    const section = unique.find(s => s.signal === signal && s.status === 'ok');
    return section ? [section] : [];
  });
  return [...new Set([...first, ...unique])].slice(0, 4);
}

/** Source links are descriptive; never fetch targets supplied by an alert. */
export function observationSource(section: EvidenceSection): string {
  if (!section.link || redactSecrets(section.link) !== section.link) return '';
  try {
    const url = new URL(section.link);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    const safe = sanitizeUrl(url.href.replace(/\(/g, '%28').replace(/\)/g, '%29'));
    return ` [Source](${safe})`;
  } catch {
    return '';
  }
}

/** Do not let a free-form headline reintroduce assertions removed by the evidence gate. */
export function claimHeadline(claims: readonly { title: string; confidence: number }[]): string {
  const first = claims[0];
  return first
    ? `Leading interpretation (not a verified cause): ${first.title}`
    : 'Cause not established from the evidence read. Review the observations and collection gaps.';
}
