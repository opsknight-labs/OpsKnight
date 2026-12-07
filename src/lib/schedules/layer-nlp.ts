export type LayerPreset = {
  id: string;
  label: string;
  name: string;
  rotationDuration: string;
  shiftDuration: string;
  days: number[];
  startHour: string;
  endHour: string;
};

export type ParsedLayerRule = {
  summary: string;
  suggestedName?: string;
  rotationDuration?: string;
  days?: number[];
  startHour?: string;
  endHour?: string;
};

export const LAYER_PRESETS: readonly LayerPreset[] = [
  {
    id: 'weekly-24-7',
    label: '24/7 Weekly',
    name: 'Primary 24/7',
    rotationDuration: '168',
    shiftDuration: '',
    days: [],
    startHour: '',
    endHour: '',
  },
  {
    id: 'daily-24-7',
    label: '24/7 Daily',
    name: 'Daily Primary',
    rotationDuration: '24',
    shiftDuration: '',
    days: [],
    startHour: '',
    endHour: '',
  },
  {
    id: 'weekday-business',
    label: 'Weekdays 09–17',
    name: 'Business Hours',
    rotationDuration: '24',
    shiftDuration: '',
    days: [1, 2, 3, 4, 5],
    startHour: '9',
    endHour: '17',
  },
  {
    id: 'overnight',
    label: 'Overnight 18–06',
    name: 'Overnight',
    rotationDuration: '24',
    shiftDuration: '',
    days: [],
    startHour: '18',
    endHour: '6',
  },
  {
    id: 'weekends',
    label: 'Weekends',
    name: 'Weekend Coverage',
    rotationDuration: '24',
    shiftDuration: '',
    days: [0, 6],
    startHour: '',
    endHour: '',
  },
];

const DAY_PATTERNS: Array<{ day: number; regex: RegExp }> = [
  { day: 0, regex: /\b(sun|sunday|sundays)\b/i },
  { day: 1, regex: /\b(mon|monday|mondays)\b/i },
  { day: 2, regex: /\b(tue|tues|tuesday|tuesdays)\b/i },
  { day: 3, regex: /\b(wed|wednesday|wednesdays)\b/i },
  { day: 4, regex: /\b(thu|thur|thurs|thursday|thursdays)\b/i },
  { day: 5, regex: /\b(fri|friday|fridays)\b/i },
  { day: 6, regex: /\b(sat|saturday|saturdays)\b/i },
];

const DAY_NAME_TO_INDEX = new Map<string, number>([
  ['sun', 0],
  ['sunday', 0],
  ['sundays', 0],
  ['mon', 1],
  ['monday', 1],
  ['mondays', 1],
  ['tue', 2],
  ['tues', 2],
  ['tuesday', 2],
  ['tuesdays', 2],
  ['wed', 3],
  ['wednesday', 3],
  ['wednesdays', 3],
  ['thu', 4],
  ['thur', 4],
  ['thurs', 4],
  ['thursday', 4],
  ['thursdays', 4],
  ['fri', 5],
  ['friday', 5],
  ['fridays', 5],
  ['sat', 6],
  ['saturday', 6],
  ['saturdays', 6],
]);

const DAY_RANGE_REGEX =
  /\b(sundays?|sun|mondays?|mon|tuesdays?|tues|tue|wednesdays?|wed|thursdays?|thurs|thur|thu|fridays?|fri|saturdays?|sat)(?:\s{0,3}[-–—]\s{0,3}|\s{1,3}(?:to|thru|through|until)\s{1,3})(sundays?|sun|mondays?|mon|tuesdays?|tues|tue|wednesdays?|wed|thursdays?|thurs|thur|thu|fridays?|fri|saturdays?|sat)\b/gi;

function extractExplicitDays(text: string): number[] {
  const daySet = new Set<number>();
  for (const match of text.matchAll(DAY_RANGE_REGEX)) {
    const start = DAY_NAME_TO_INDEX.get(match[1].toLowerCase());
    const end = DAY_NAME_TO_INDEX.get(match[2].toLowerCase());
    if (start === undefined || end === undefined) continue;
    let cursor = start;
    for (let step = 0; step < 7; step += 1) {
      daySet.add(cursor);
      if (cursor === end) break;
      cursor = (cursor + 1) % 7;
    }
  }
  for (const item of DAY_PATTERNS) {
    if (item.regex.test(text)) {
      daySet.add(item.day);
    }
  }
  return [...daySet].sort((a, b) => a - b);
}

function to24Hour(rawHour: number, meridiem?: string): number | null {
  if (!Number.isInteger(rawHour) || rawHour < 0 || rawHour > 24) return null;
  if (!meridiem) return rawHour === 24 ? 0 : rawHour;
  if (rawHour < 1 || rawHour > 12) return null;
  const lower = meridiem.toLowerCase();
  if (lower === 'am') return rawHour === 12 ? 0 : rawHour;
  return rawHour === 12 ? 12 : rawHour + 12;
}

function formatHourRange(startHour: string, endHour: string): string {
  return `${startHour.padStart(2, '0')}:00–${endHour.padStart(2, '0')}:00`;
}

function hasUnsupportedTimePrecision(text: string): boolean {
  const colonTokens = text.match(/\d{1,4}:[\d:]{1,8}/g);
  return Boolean(colonTokens?.some(token => !/^\d{1,2}:00$/.test(token)));
}

const HOUR_RANGE_REGEX =
  /(?:^|[^\w:])(\d{1,2})(:00)? ?(am|pm)?\s{0,3}(?:-|–|to|until)\s{0,3}(\d{1,2})(:00)? ?(am|pm)?(?=$|[^\w:])/i;

function resolveHourRange(match: RegExpMatchArray): [number, number] | null {
  const [, rawStart, startColon, rawStartMeridiem, rawEnd, endColon, rawEndMeridiem] = match;
  const startNum = Number(rawStart);
  const endNum = Number(rawEnd);

  let startMeridiem = rawStartMeridiem;
  let endMeridiem = rawEndMeridiem;

  if (Boolean(startMeridiem) !== Boolean(endMeridiem)) {
    const unmarkedRaw = startMeridiem ? rawEnd : rawStart;
    const unmarkedColon = startMeridiem ? endColon : startColon;
    const shared = startMeridiem ?? endMeridiem;
    const canShare =
      !unmarkedColon &&
      !/^0\d/.test(unmarkedRaw) &&
      startNum >= 1 &&
      startNum <= 12 &&
      endNum >= 1 &&
      endNum <= 12 &&
      ((startNum === 12 && endNum < 12) || (startNum < endNum && endNum < 12));
    if (!canShare) return null;
    startMeridiem = shared;
    endMeridiem = shared;
  }

  const startVal = to24Hour(startNum, startMeridiem);
  const endVal = to24Hour(endNum, endMeridiem);
  if (startVal === null || endVal === null || startVal === endVal) {
    return null;
  }
  return [startVal, endVal];
}

/**
 * Deterministic, zero-token parser for common on-call rotation descriptions like
 * "weekdays 9am to 6pm daily" or "overnight 22:00-07:00 weekly".
 * Returns null if no structured rotation setting can be extracted safely.
 */
export function parseLayerDescription(input: string): ParsedLayerRule | null {
  const text = input.trim();
  if (!text) return null;
  if (hasUnsupportedTimePrecision(text)) return null;

  let days: number[] | undefined;
  let startHour: string | undefined;
  let endHour: string | undefined;
  let rotationDuration: string | undefined;
  const parts: string[] = [];

  if (/\b24\s*\/\s*7\b|\ball hours\b/i.test(text)) {
    days = [];
    startHour = '';
    endHour = '';
    parts.push('24/7');
  }

  // Day extraction
  const explicitDays = extractExplicitDays(text);
  if (explicitDays.length === 7) {
    days = [];
    parts.push('Every day');
  } else if (explicitDays.length > 0) {
    days = explicitDays;
    if (explicitDays.length === 5 && !explicitDays.includes(0) && !explicitDays.includes(6)) {
      parts.push('Weekdays');
    } else if (explicitDays.length === 2 && explicitDays.includes(0) && explicitDays.includes(6)) {
      parts.push('Weekends');
    } else {
      parts.push(`${explicitDays.length} day${explicitDays.length === 1 ? '' : 's'}`);
    }
  } else if (/\b(weekdays?|business days?)\b/i.test(text)) {
    days = [1, 2, 3, 4, 5];
    parts.push('Weekdays');
  } else if (/\bweekends?\b/i.test(text)) {
    days = [0, 6];
    parts.push('Weekends');
  } else if (/\bevery day\b/i.test(text)) {
    days = [];
    parts.push('Every day');
  }

  // Explicit hour range extraction: "9am to 6pm", "09:00-17:00", "22 to 7", "1-5pm"
  const rangeMatch = text.match(HOUR_RANGE_REGEX);
  if (rangeMatch) {
    const resolved = resolveHourRange(rangeMatch);
    if (!resolved) return null;
    const [startVal, endVal] = resolved;
    startHour = String(startVal);
    endHour = String(endVal);
    parts.push(formatHourRange(startHour, endHour));
  } else if (/\b(overnight|nights?|nighttime|after[\s-]?hours)\b/i.test(text)) {
    startHour = '18';
    endHour = '6';
    parts.push('18:00–06:00');
  } else if (/\bbusiness hours\b|\boffice hours\b/i.test(text)) {
    startHour = '9';
    endHour = '17';
    if (!days) days = [1, 2, 3, 4, 5];
    parts.push('09:00–17:00');
  }

  // Cadence extraction
  if (/\b(bi-?weekly|every\s+2\s+weeks?|every\s+two\s+weeks?|fortnight)\b/i.test(text)) {
    rotationDuration = '336';
    parts.push('Bi-weekly handoff');
  } else if (/\b(weekly|every\s+week)\b/i.test(text)) {
    rotationDuration = '168';
    parts.push('Weekly handoff');
  } else if (/\b(daily|every\s+day)\b/i.test(text)) {
    rotationDuration = '24';
    parts.push('Daily handoff');
  } else {
    const normalizedText = text.replace(/\s+/g, ' ');
    const cadenceMatch =
      normalizedText.match(
        /(?:rotate|rotation|handoff|hand-off|switch|swap|every) (?:every )?(\d{1,3}) ?(hours?|hrs?|hr|days?|weeks?|wks?|wk|[hdw])\b/i
      ) || normalizedText.match(/\b(\d{1,3}) ?(hours?|hrs?|hr|h) (?:rotation|shift|handoff)\b/i);
    if (cadenceMatch) {
      const amount = Number(cadenceMatch[1]);
      const unit = cadenceMatch[2].toLowerCase();
      if (amount > 0) {
        const hours = unit.startsWith('w')
          ? amount * 168
          : unit.startsWith('d')
            ? amount * 24
            : amount;
        if (hours >= 1 && hours <= 720) {
          rotationDuration = String(hours);
          parts.push(hours === 24 ? 'Daily handoff' : hours === 168 ? 'Weekly handoff' : `${hours}h handoff`);
        }
      }
    }
  }

  if (
    days === undefined &&
    startHour === undefined &&
    endHour === undefined &&
    rotationDuration === undefined
  ) {
    return null;
  }

  let suggestedName: string | undefined;
  if (days?.length === 2 && days.includes(0) && days.includes(6)) {
    suggestedName = 'Weekend Coverage';
  } else if (startHour === '18' || (startHour !== undefined && Number(startHour) >= 18)) {
    suggestedName = 'Overnight Rotation';
  } else if (days?.length === 5 && !days.includes(0) && !days.includes(6)) {
    suggestedName = 'Weekday Business Hours';
  } else if (days?.length === 0 && startHour === '' && endHour === '') {
    suggestedName = rotationDuration === '24' ? 'Daily Primary 24/7' : 'Primary 24/7';
  } else if (rotationDuration === '168') {
    suggestedName = 'Weekly Rotation';
  } else if (rotationDuration) {
    suggestedName = `${rotationDuration}h Rotation`;
  }

  return {
    summary: parts.join(' · '),
    ...(suggestedName ? { suggestedName } : {}),
    ...(rotationDuration !== undefined ? { rotationDuration } : {}),
    ...(days !== undefined ? { days } : {}),
    ...(startHour !== undefined ? { startHour } : {}),
    ...(endHour !== undefined ? { endHour } : {}),
  };
}
