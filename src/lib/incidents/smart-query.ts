export interface SmartFilterEntity {
  id: string;
  name: string;
}

export interface ParsedIncidentSmartQuery {
  filters: Record<string, string>;
  chips: string[];
  structuredCount: number;
}

const PRIORITY_ALIASES: ReadonlyArray<readonly [string, string, string]> = [
  ['p1', 'P1', 'P1 Critical'],
  ['sev1', 'P1', 'P1 Critical'],
  ['critical', 'P1', 'P1 Critical'],
  ['p2', 'P2', 'P2 High'],
  ['sev2', 'P2', 'P2 High'],
  ['p3', 'P3', 'P3 Medium'],
  ['sev3', 'P3', 'P3 Medium'],
  ['p4', 'P4', 'P4 Low'],
  ['sev4', 'P4', 'P4 Low'],
  ['p5', 'P5', 'P5 Info'],
  ['sev5', 'P5', 'P5 Info'],
];

const URGENCY_ALIASES: ReadonlyArray<readonly [string, string, string]> = [
  ['high', 'HIGH', 'High urgency'],
  ['urgent', 'HIGH', 'High urgency'],
  ['medium', 'MEDIUM', 'Medium urgency'],
  ['med', 'MEDIUM', 'Medium urgency'],
  ['low', 'LOW', 'Low urgency'],
];

const STATUS_ALIASES: ReadonlyArray<readonly [string, string, string]> = [
  ['open', 'all_open', 'Active'],
  ['active', 'all_open', 'Active'],
  ['firing', 'all_open', 'Active'],
  ['unresolved', 'all_open', 'Active'],
  ['triggered', 'open', 'Triggered'],
  ['acknowledged', 'acknowledged', 'Acknowledged'],
  ['acked', 'acknowledged', 'Acknowledged'],
  ['ack', 'acknowledged', 'Acknowledged'],
  ['resolved', 'resolved', 'Resolved'],
  ['closed', 'resolved', 'Resolved'],
  ['snoozed', 'snoozed', 'Snoozed'],
  ['suppressed', 'suppressed', 'Suppressed'],
  ['muted', 'muted', 'Muted'],
  ['mine', 'mine', 'Assigned to me'],
];

const FILLER_WORDS = new Set([
  'in',
  'on',
  'for',
  'with',
  'of',
  'the',
  'to',
  'and',
  'incidents',
  'incident',
  'alerts',
]);

function isWordBoundaryChar(ch: string | undefined): boolean {
  if (!ch) return true;
  return !/[a-z0-9]/i.test(ch);
}

/**
 * Strips exact multi-word phrase matches cleanly without dynamic RegExp compilation, keeping
 * ESLint security rules satisfied while supporting arbitrary team/service names.
 */
function consumePhrase(text: string, phrase: string): { matched: boolean; rest: string } {
  const haystack = text.toLowerCase();
  const needle = phrase.trim().toLowerCase();
  if (!needle) return { matched: false, rest: text };

  let fromIndex = 0;
  while (fromIndex <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) break;
    const before = idx > 0 ? haystack.charAt(idx - 1) : undefined;
    const after = idx + needle.length < haystack.length ? haystack.charAt(idx + needle.length) : undefined;
    if (isWordBoundaryChar(before) && isWordBoundaryChar(after)) {
      const rest = `${text.slice(0, idx)} ${text.slice(idx + needle.length)}`
        .replace(/\s+/g, ' ')
        .trim();
      return { matched: true, rest };
    }
    fromIndex = idx + needle.length;
  }
  return { matched: false, rest: text };
}

/**
 * Zero-token deterministic parser turning short natural-language incident queries (e.g.
 * "p1 unassigned checkout" or "high active payment") into typed /incidents URL parameters.
 */
export function parseIncidentSmartQuery(
  rawInput: string,
  catalog: {
    teams?: SmartFilterEntity[];
    services?: SmartFilterEntity[];
  } = {}
): ParsedIncidentSmartQuery {
  let working = rawInput.replace(/\s+/g, ' ').trim();
  const filters: Record<string, string> = {};
  const chips: string[] = [];

  if (!working) {
    return { filters, chips, structuredCount: 0 };
  }

  // Multi-word aliases first so "my teams" or "no owner" match before single tokens.
  const multiWordStatuses: ReadonlyArray<
    readonly [string, { key: string; value: string; label: string }]
  > = [
    ['assigned to me', { key: 'filter', value: 'mine', label: 'Assigned to me' }],
    ['my incidents', { key: 'filter', value: 'mine', label: 'Assigned to me' }],
    ['my teams', { key: 'teamId', value: 'mine', label: 'My teams' }],
    ['my team', { key: 'teamId', value: 'mine', label: 'My teams' }],
    ['no owner', { key: 'assignee', value: 'unassigned', label: 'Unassigned' }],
    ['no assignee', { key: 'assignee', value: 'unassigned', label: 'Unassigned' }],
  ];

  for (const [phrase, spec] of multiWordStatuses) {
    const hit = consumePhrase(working, phrase);
    if (hit.matched) {
      if (spec.key === 'filter' && !filters.filter) {
        filters.filter = spec.value;
        chips.push(spec.label);
      } else if (spec.key === 'teamId' && !filters.teamId) {
        filters.teamId = spec.value;
        chips.push(spec.label);
      } else if (spec.key === 'assignee' && !filters.assignee) {
        filters.assignee = spec.value;
        chips.push(spec.label);
      }
      working = hit.rest;
    }
  }

  // Match known services and teams by full name (longest first so specific names win).
  const servicesSorted = [...(catalog.services ?? [])].sort(
    (a, b) => b.name.length - a.name.length
  );
  for (const service of servicesSorted) {
    const hit = consumePhrase(working, service.name);
    if (hit.matched) {
      filters.serviceId = service.id;
      chips.push(`Service: ${service.name}`);
      working = hit.rest;
      break;
    }
  }

  if (!filters.teamId) {
    const teamsSorted = [...(catalog.teams ?? [])].sort((a, b) => b.name.length - a.name.length);
    for (const team of teamsSorted) {
      const hit = consumePhrase(working, team.name);
      if (hit.matched) {
        filters.teamId = team.id;
        chips.push(`Team: ${team.name}`);
        working = hit.rest;
        break;
      }
    }
  }

  // Single-token matching on remaining words while preserving unmatched search keywords in order.
  const remainingWords: string[] = [];
  for (const token of working.split(/\s+/)) {
    const clean = token.toLowerCase().replace(/^[,.;:!?]+|[,.;:!?]+$/g, '');
    if (!clean) continue;

    if ((clean === 'unassigned' || clean === 'unowned') && !filters.assignee) {
      filters.assignee = 'unassigned';
      chips.push('Unassigned');
      continue;
    }
    if ((clean === 'major' || clean === 'sev0') && !filters.major) {
      filters.major = 'true';
      chips.push('Major only');
      continue;
    }

    const priorityHit = PRIORITY_ALIASES.find(([alias]) => alias === clean);
    if (priorityHit && !filters.priority) {
      filters.priority = priorityHit[1];
      chips.push(priorityHit[2]);
      continue;
    }

    const urgencyHit = URGENCY_ALIASES.find(([alias]) => alias === clean);
    if (urgencyHit && !filters.urgency) {
      filters.urgency = urgencyHit[1];
      chips.push(urgencyHit[2]);
      continue;
    }

    const statusHit = STATUS_ALIASES.find(([alias]) => alias === clean);
    if (statusHit && !filters.filter) {
      filters.filter = statusHit[1];
      chips.push(statusHit[2]);
      continue;
    }

    if (FILLER_WORDS.has(clean)) continue;
    remainingWords.push(token);
  }

  const structuredCount = chips.length;
  const search = remainingWords.join(' ').trim();
  if (search.length >= 2) {
    filters.search = search.slice(0, 100);
    chips.push(`Search: ${filters.search}`);
  } else if (search.length === 1 && structuredCount === 0) {
    filters.search = search;
    chips.push(`Search: ${filters.search}`);
  }

  return { filters, chips, structuredCount };
}

export function buildIncidentSmartJumpHref(filters: Record<string, string>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const qs = params.toString();
  return qs ? `/incidents?${qs}` : '/incidents';
}
