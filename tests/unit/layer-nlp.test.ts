import { describe, expect, it } from 'vitest';
import { LAYER_PRESETS, parseLayerDescription } from '@/lib/schedules/layer-nlp';

describe('layer-nlp zero-token parser', () => {
  it('ships valid presets with matching hour strings', () => {
    expect(LAYER_PRESETS.length).toBeGreaterThanOrEqual(4);
    const weekday = LAYER_PRESETS.find(preset => preset.id === 'weekday-business');
    expect(weekday).toMatchObject({
      days: [1, 2, 3, 4, 5],
      startHour: '9',
      endHour: '17',
    });
  });

  it('parses weekdays with 12-hour times and daily rotation', () => {
    expect(parseLayerDescription('weekdays 9am to 6pm rotate daily')).toMatchObject({
      days: [1, 2, 3, 4, 5],
      startHour: '9',
      endHour: '18',
      rotationDuration: '24',
      suggestedName: 'Weekday Business Hours',
    });
  });

  it('parses overnight 24-hour range and weekly handoff', () => {
    expect(parseLayerDescription('overnight 22:00-07:00 weekly')).toMatchObject({
      startHour: '22',
      endHour: '7',
      rotationDuration: '168',
      suggestedName: 'Overnight Rotation',
    });
  });

  it('parses 24/7 and explicit hour cadence without confusing times', () => {
    expect(parseLayerDescription('24/7 rotate every 12h')).toMatchObject({
      days: [],
      startHour: '',
      endHour: '',
      rotationDuration: '12',
    });
  });

  it('parses weekends and specific days', () => {
    expect(parseLayerDescription('weekends bi-weekly')).toMatchObject({
      days: [0, 6],
      rotationDuration: '336',
      suggestedName: 'Weekend Coverage',
    });
    expect(parseLayerDescription('mon and wed 10:00 to 16:00')).toMatchObject({
      days: [1, 3],
      startHour: '10',
      endHour: '16',
    });
  });

  it('expands inclusive day ranges including through, dash, and wraparound spans', () => {
    expect(parseLayerDescription('Mon–Thu 9am to 5pm daily')).toMatchObject({
      days: [1, 2, 3, 4],
      startHour: '9',
      endHour: '17',
      rotationDuration: '24',
    });
    expect(parseLayerDescription('Monday through Thursday 09:00-17:00 weekly')).toMatchObject({
      days: [1, 2, 3, 4],
      startHour: '9',
      endHour: '17',
      rotationDuration: '168',
    });
    expect(parseLayerDescription('Fri to Mon overnight')).toMatchObject({
      days: [0, 1, 5, 6],
      startHour: '18',
      endHour: '6',
    });
    expect(parseLayerDescription('Mon-Wed and Fri')).toMatchObject({
      days: [1, 2, 3, 5],
    });
  });

  it('infers shared meridiem safely and rejects ambiguous or invalid hour ranges', () => {
    expect(parseLayerDescription('Mon-Fri 1-5pm daily')).toMatchObject({
      days: [1, 2, 3, 4, 5],
      startHour: '13',
      endHour: '17',
      rotationDuration: '24',
    });
    expect(parseLayerDescription('12-4pm')).toMatchObject({
      startHour: '12',
      endHour: '16',
    });
    expect(parseLayerDescription('1pm-5')).toMatchObject({
      startHour: '13',
      endHour: '17',
    });
    expect(parseLayerDescription('Mon-Fri 9-5pm daily')).toBeNull();
    expect(parseLayerDescription('Mon-Fri 09:00-5pm daily')).toBeNull();
    expect(parseLayerDescription('Mon-Fri 13-5pm daily')).toBeNull();
    expect(parseLayerDescription('weekdays 9am-9am daily')).toBeNull();
    expect(parseLayerDescription('weekdays 25:00-17:00 daily')).toBeNull();
  });

  it('returns null on unparseable free text', () => {
    expect(parseLayerDescription('')).toBeNull();
    expect(parseLayerDescription('checkout service')).toBeNull();
  });

  it('rejects nonzero-minute or second-level ranges instead of partial hour matching', () => {
    expect(parseLayerDescription('weekdays 09:15-17:00 daily')).toBeNull();
    expect(parseLayerDescription('09:00-17:30')).toBeNull();
    expect(parseLayerDescription('9:30am to 5:00pm')).toBeNull();
    expect(parseLayerDescription('09:00:30 to 17:00')).toBeNull();
  });

  it('accepts whole-hour colon ranges including 12-hour meridiem forms', () => {
    expect(parseLayerDescription('weekdays 09:00-17:00 daily')).toMatchObject({
      days: [1, 2, 3, 4, 5],
      startHour: '9',
      endHour: '17',
      rotationDuration: '24',
    });
    expect(parseLayerDescription('9:00am to 5:00pm')).toMatchObject({
      startHour: '9',
      endHour: '17',
    });
    expect(parseLayerDescription('9:00 am - 5:00 pm')).toMatchObject({
      startHour: '9',
      endHour: '17',
    });
  });
});
