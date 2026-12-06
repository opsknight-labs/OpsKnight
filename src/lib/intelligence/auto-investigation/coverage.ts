import type { EvidencePack } from './evidence';

/** Bounded, text-free diagnostics persisted with the decision, including evidence-only outcomes. */
export function evidenceCoverage(pack: EvidencePack) {
  const count = (status: string) =>
    pack.sections.filter(section => section.status === status).length;
  const reasons = new Set(pack.missing.map(gap => gap.reason as string));
  if (pack.sections.some(s => s.scopeVerified === false)) reasons.add('UNVERIFIED_SCOPE');
  if (pack.sections.some(s => s.coverage === 'partial')) reasons.add('PARTIAL_COVERAGE');
  if (pack.sections.some(s => s.status === 'empty')) reasons.add('EMPTY_READ');
  if (pack.sections.some(s => s.status === 'error')) reasons.add('FAILED_READ');
  if (
    !pack.sections.some(
      s =>
        s.status === 'ok' &&
        s.connection &&
        s.scopeVerified === true &&
        s.supportsDiagnosis !== false
    )
  )
    reasons.add('NO_SCOPED_RUNTIME_EVIDENCE');
  return {
    version: 1,
    digest: pack.digest,
    read: count('ok'),
    empty: count('empty'),
    failed: count('error'),
    skipped: count('skipped'),
    partial: pack.sections.filter(s => s.coverage === 'partial').length,
    unverified: pack.sections.filter(s => s.scopeVerified === false).length,
    reasons: [...reasons].sort(),
  };
}
