import { correlationLines } from './correlate';
import { connectionGaps, gapLines, type EvidencePack, type EvidenceSection } from './evidence';

/** A bounded cross-signal projection; identities are kept whole or the entire section is omitted. */
export function investigationEvidence(
  pack: EvidencePack,
  incidentId: string,
  maxBytes = 4400,
  sectionNumber?: number
) {
  const output = {
    incidentId,
    generatedAt: pack.generatedAt,
    window: pack.window,
    resolution: pack.resolution,
    sectionRefs: {} as Record<string, string[]>,
    sections: [] as Array<
      EvidenceSection & { ref: string; connectionId?: string; connectionName?: string }
    >,
    correlations: [] as string[],
    gaps: [...gapLines(pack.sections), ...connectionGaps(pack)]
      .slice(0, 5)
      .map(s => s.slice(0, 160)),
    omittedSections: pack.sections.length,
    compacted: true,
    detailNotice:
      'Summaries are excerpts; large structured results may be omitted. Use sectionRefs for a focused read or the approved connection tool for full details.',
  };
  // Reserve each server-minted section handle before selecting rows, so enrichment cannot cut the result.
  const fits = () =>
    Buffer.byteLength(JSON.stringify(output), 'utf8') + output.sections.length * 96 <= maxBytes;
  const groups = new Map<string, Array<{ section: EvidenceSection; index: number }>>();
  pack.sections.forEach((section, index) => {
    const refs = (Reflect.get(output.sectionRefs, section.signal) as string[] | undefined) ?? [];
    refs.push(`s${index + 1}`);
    Reflect.set(output.sectionRefs, section.signal, refs);
    if (sectionNumber !== undefined && sectionNumber !== index + 1) return;
    const group = groups.get(section.signal) ?? [];
    group.push({ section, index });
    groups.set(section.signal, group);
  });
  // Each signal gets a turn before a verbose backend consumes the result envelope.
  while ([...groups.values()].some(group => group.length)) {
    for (const group of groups.values()) {
      const item = group.shift();
      if (!item) continue;
      const { section, index } = item;
      const summaryLimit = sectionNumber === undefined ? 240 : 1200;
      const projected = {
        ...section,
        ref: `s${index + 1}`,
        summary:
          section.summary.length > summaryLimit
            ? `${section.summary.slice(0, summaryLimit - 55)}… [excerpt; read this section for details]`
            : section.summary,
        // Keep numeric aggregates; unbounded log/MCP objects remain available through a scoped follow-up.
        structured:
          section.structured &&
          JSON.stringify(section.structured).length <= (sectionNumber === undefined ? 400 : 800)
            ? section.structured
            : undefined,
        ...(section.connection
          ? { connectionId: section.connection.id, connectionName: section.connection.name }
          : {}),
      };
      output.sections.push(projected);
      output.omittedSections -= 1;
      if (!fits()) {
        output.sections.pop();
        output.omittedSections += 1;
      }
    }
  }
  // Never describe a join whose observations did not survive projection.
  for (const line of correlationLines({ sections: output.sections, openedAt: pack.openedAt }).slice(
    0,
    3
  )) {
    output.correlations.push(line);
    if (!fits()) output.correlations.pop();
  }
  return output;
}
