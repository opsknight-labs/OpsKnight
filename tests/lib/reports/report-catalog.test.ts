import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));

import {
  CATALOG,
  LEGACY_METRIC_KEYS,
  VIZ_FOR_SHAPE,
  defaultViz,
  getCatalogEntry,
  resolveMetricKey,
} from '@/lib/reports/catalog';
import {
  GRID_COLUMNS,
  compactLayout,
  firstFreeSpot,
  mergeFilterQuery,
  normalizeWidget,
  widgetInputSchema,
  widgetPeriodLabel,
} from '@/lib/reports/dashboard-model';
import { DASHBOARD_TEMPLATES } from '@/lib/reports/dashboard-templates';
import { dashboardCsv, summarizeDashboard } from '@/lib/reports/summary';
import { hasPicker } from '@/lib/reports/resolve';

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe('report metric catalog', () => {
  it('has unique ids, a resolver for every metric and a default visualisation it allows', () => {
    const ids = CATALOG.map(entry => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of CATALOG) {
      expect(hasPicker(entry.id), entry.id).toBe(true);
      expect(VIZ_FOR_SHAPE[entry.shape]).toContain(defaultViz(entry));
      expect(entry.size.w).toBeLessThanOrEqual(GRID_COLUMNS);
    }
  });

  it('covers the features shipped since the Analytics rebuild', () => {
    const families = new Set(CATALOG.map(entry => entry.family));
    for (const family of [
      'noise',
      'business',
      'ai',
      'automation',
      'comms',
      'change',
      'platform',
      'reliability',
    ]) {
      expect(families.has(family as never), family).toBe(true);
    }
  });

  it('maps every pre-catalog SLA-engine key onto a catalog metric', () => {
    for (const key of Object.keys(LEGACY_METRIC_KEYS)) {
      expect(resolveMetricKey(key), key).not.toBeNull();
    }
    for (const key of [
      'unassignedActive',
      'mttd',
      'mtbfMs',
      'coverageGapDays',
      'statusMix',
      'ackBreaches',
    ])
      expect(resolveMetricKey(key), key).toBeNull();
    expect(resolveMetricKey('ackCompliance')?.viz).toBe('gauge');
    expect(resolveMetricKey('trendSeries', { chartType: 'mttaVsMttr' })?.entry.id).toBe(
      'responseTimes'
    );
    expect(resolveMetricKey('nope')).toBeNull();
  });
});

describe('ready-made dashboards', () => {
  it.each(DASHBOARD_TEMPLATES.map(template => [template.id, template] as const))(
    '%s uses catalog metrics on the grid without overlaps',
    (_id, template) => {
      for (const widget of template.widgets) {
        expect(getCatalogEntry(widget.metricKey), widget.metricKey).toBeDefined();
        expect(widget.position.x + widget.position.w).toBeLessThanOrEqual(GRID_COLUMNS);
        expect(widgetInputSchema.safeParse(widget).success).toBe(true);
      }
      for (const [i, a] of template.widgets.entries()) {
        for (const b of template.widgets.slice(i + 1))
          expect(overlaps(a.position, b.position)).toBe(false);
      }
    }
  );
});

describe('dashboard model', () => {
  it('rejects unknown metrics and visualisations the metric cannot show', () => {
    const base = { position: { x: 0, y: 0, w: 3, h: 2 }, config: {} };
    expect(widgetInputSchema.safeParse({ ...base, metricKey: 'bogus' }).success).toBe(false);
    expect(
      widgetInputSchema.safeParse({ ...base, metricKey: 'mttaP50', config: { viz: 'donut' } })
        .success
    ).toBe(false);
    expect(
      widgetInputSchema.safeParse({ ...base, metricKey: 'mttaP50', config: { viz: 'gauge' } })
        .success
    ).toBe(true);
    expect(
      widgetInputSchema.safeParse({
        ...base,
        metricKey: 'incidents',
        position: { x: 11, y: 0, w: 3, h: 2 },
      }).success
    ).toBe(false);
  });

  it('lets a legacy window= widget period replace the dashboard period', () => {
    expect(mergeFilterQuery('range=90d&team=t1', 'window=7')).toBe('team=t1&window=7');
    expect(mergeFilterQuery('from=2026-11-01&to=2026-11-07', 'window=7')).toBe('window=7');
  });

  it('labels a widget period the way the resolver reads it', () => {
    expect(widgetPeriodLabel({})).toBeNull();
    expect(widgetPeriodLabel({ filters: 'team=t1' })).toBeNull();
    expect(widgetPeriodLabel({ filters: 'range=7d' })).toBe('Last 7 days');
    // Legacy day counts and bad values normalise exactly as the data does.
    expect(widgetPeriodLabel({ filters: 'range=30' })).toBe('Last 30 days');
    expect(widgetPeriodLabel({ filters: 'range=bogus' })).toBe('Last 30 days');
    expect(widgetPeriodLabel({ filters: 'from=2026-11-01' })).toBe('Last 30 days');
    expect(widgetPeriodLabel({ filters: 'from=2026-11-01&to=2026-11-07' })).toBe(
      '2026-11-01 – 2026-11-07'
    );
  });

  it('accepts duration targets in milliseconds (a 30-minute MTTR gauge)', () => {
    const widget = {
      metricKey: 'mttrP50',
      position: { x: 0, y: 0, w: 3, h: 2 },
      config: { viz: 'gauge', target: 30 * 60_000 },
    };
    expect(widgetInputSchema.safeParse(widget).success).toBe(true);
  });

  it('normalizes stored widgets: legacy keys, clamped positions, invalid viz dropped', () => {
    const widget = normalizeWidget({
      id: 'w1',
      metricKey: 'ackCompliance',
      title: '  ',
      position: { x: 20, y: -3, w: 40, h: 99 },
      config: { viz: 'gauge' },
    });
    expect(widget).toMatchObject({
      metricKey: 'ackSla',
      title: null,
      position: { x: 0, y: 0, w: 12, h: 12 },
      config: { viz: 'gauge' },
    });
    expect(
      normalizeWidget({ id: 'x', metricKey: 'gone', title: null, position: {}, config: {} })
    ).toBeNull();
  });

  it('places new widgets in the first free spot and compacts overlaps', () => {
    const placed = [{ position: { x: 0, y: 0, w: 6, h: 2 } }];
    expect(firstFreeSpot(placed, 6, 2)).toEqual({ x: 6, y: 0, w: 6, h: 2 });
    expect(firstFreeSpot(placed, 12, 2)).toEqual({ x: 0, y: 2, w: 12, h: 2 });

    const layout = compactLayout(
      [
        { id: 'a', position: { x: 0, y: 0, w: 6, h: 2 } },
        { id: 'b', position: { x: 0, y: 0, w: 6, h: 2 } },
        { id: 'c', position: { x: 6, y: 9, w: 6, h: 2 } },
      ],
      'b'
    );
    for (const [i, a] of layout.entries()) {
      for (const b of layout.slice(i + 1)) expect(overlaps(a.position, b.position)).toBe(false);
    }
    expect(layout.find(w => w.id === 'b')!.position.y).toBe(0);
    // Empty rows above a widget collapse.
    expect(layout.find(w => w.id === 'c')!.position.y).toBe(0);
  });

  it('lays widget filters over dashboard filters; a widget period replaces the dashboard period', () => {
    expect(mergeFilterQuery('range=7d&team=a', 'team=b')).toBe('range=7d&team=b');
    expect(mergeFilterQuery('from=2026-01-01&to=2026-01-31&team=a', 'range=90d')).toBe(
      'team=a&range=90d'
    );
    expect(mergeFilterQuery('range=7d', undefined)).toBe('range=7d');
  });
});

describe('summaries and CSV', () => {
  const widgets = [
    {
      id: 'n',
      metricKey: 'incidents',
      title: null,
      position: { x: 0, y: 0, w: 3, h: 2 },
      config: {},
    },
    {
      id: 't',
      metricKey: 'recurringIncidents',
      title: null,
      position: { x: 0, y: 2, w: 6, h: 4 },
      config: {},
    },
    {
      id: 'f',
      metricKey: 'mttrP50',
      title: 'Fix time',
      position: { x: 3, y: 0, w: 3, h: 2 },
      config: {},
    },
  ];
  const results = {
    n: {
      ok: true as const,
      unit: 'count' as const,
      asOf: '',
      data: { kind: 'number' as const, value: 12, previous: 8 },
    },
    t: {
      ok: true as const,
      unit: 'count' as const,
      asOf: '',
      data: {
        kind: 'table' as const,
        columns: [
          { key: 'title', label: 'Title', unit: 'text' as const },
          { key: 'count', label: 'Times', unit: 'count' as const },
        ],
        rows: [{ id: '1', cells: { title: '=HYPERLINK("http://evil")', count: 3 } }],
      },
    },
    f: { ok: false as const, code: 'failed' as const, error: 'x' },
  };

  it('summarizes numbers with deltas, tables as rows, and lists what failed', () => {
    const summary = summarizeDashboard(widgets, results);
    expect(summary.kpis[0]).toMatchObject({
      label: 'Incidents',
      value: '12',
      delta: { direction: 'up', tone: 'bad' },
    });
    expect(summary.sections[0].rows[0][0]).toBe('=HYPERLINK("http://evil")');
    expect(summary.skipped).toEqual(['Fix time']);
  });

  it('neutralises spreadsheet formulas in CSV cells', () => {
    const csv = dashboardCsv('Ops', widgets, results, 'range=7d');
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(csv).toContain('Period,Last 7 days');
    expect(csv).toContain('Filters,none');
  });
});
