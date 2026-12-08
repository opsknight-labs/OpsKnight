'use client';

import { useMemo, useState } from 'react';
import { ArrowLeft, Search } from 'lucide-react';
import { segmentClass } from '@/components/analytics/ChartFrame';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/shadcn/sheet';
import { Switch } from '@/components/ui/shadcn/switch';
import { Textarea } from '@/components/ui/shadcn/textarea';
import Select from '@/components/ui/Select';
import { ANALYTICS_RANGES } from '@/lib/analytics/params';
import {
  CATALOG,
  FAMILIES,
  VIZ_FOR_SHAPE,
  VIZ_LABELS,
  defaultViz,
  getCatalogEntry,
  type CatalogEntry,
  type ReportAccess,
  type ReportViz,
} from '@/lib/reports/catalog';
import {
  type DashboardWidgetView,
  periodLabel,
  type WidgetConfig,
} from '@/lib/reports/dashboard-model';
import { cn } from '@/lib/utils';
import { useWidgetData } from './useWidgetData';
import WidgetCard from './WidgetCard';

type Draft = { metricKey: string; title: string; config: WidgetConfig };

function ownRange(config: WidgetConfig) {
  return new URLSearchParams(config.filters ?? '').get('range') ?? '';
}

function withRange(config: WidgetConfig, range: string): WidgetConfig {
  const params = new URLSearchParams(config.filters ?? '');
  params.delete('from');
  params.delete('to');
  if (range) params.set('range', range);
  else params.delete('range');
  const filters = params.toString();
  return { ...config, filters: filters || undefined };
}

function numberOrUndefined(value: string) {
  if (value.trim() === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function toInput(value: number | undefined, scale: number) {
  return value === undefined ? '' : String(Math.round((value / scale) * 100) / 100);
}

function Preview({ draft, filters }: { draft: Draft; filters: string }) {
  const entry = getCatalogEntry(draft.metricKey)!;
  const widget: DashboardWidgetView = {
    id: 'preview',
    metricKey: draft.metricKey,
    title: draft.title || null,
    position: {
      x: 0,
      y: 0,
      w: entry.size.w,
      h: Math.max(entry.size.h, entry.shape === 'number' ? 2 : 3),
    },
    config: draft.config,
  };
  const requests = useMemo(
    () => [{ id: 'preview', metricKey: draft.metricKey, config: draft.config }],
    [draft]
  );
  const { states, refresh } = useWidgetData(filters, requests);
  const height = entry.shape === 'number' ? 176 : entry.shape === 'note' ? 120 : 300;
  return (
    <div style={{ height }} className="rounded-lg bg-muted/40 p-3">
      <WidgetCard
        widget={widget}
        state={states.preview}
        filters={filters}
        editing={false}
        onRetry={() => void refresh()}
      />
    </div>
  );
}

export default function WidgetDrawer({
  open,
  onOpenChange,
  editing,
  filters,
  access,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The widget being edited; null to add a new one. */
  editing: DashboardWidgetView | null;
  filters: string;
  access: readonly ReportAccess[];
  onSave: (draft: Draft) => void;
}) {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState<string>('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [lastEditing, setLastEditing] = useState<DashboardWidgetView | null | undefined>(undefined);

  // Reset the drawer to the widget being edited each time it opens.
  if (open && lastEditing !== editing) {
    setLastEditing(editing);
    setDraft(
      editing
        ? {
            metricKey: editing.metricKey,
            title: editing.title ?? '',
            config: { ...editing.config },
          }
        : null
    );
    setQuery('');
    setFamily('all');
  }
  if (!open && lastEditing !== undefined) setLastEditing(undefined);

  const visible = useMemo(() => CATALOG.filter(entry => access.includes(entry.access)), [access]);
  const results = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return visible.filter(
      entry =>
        (family === 'all' || entry.family === family) &&
        words.every(word =>
          `${entry.label} ${entry.description} ${entry.family}`.toLowerCase().includes(word)
        )
    );
  }, [visible, query, family]);

  const pick = (entry: CatalogEntry) =>
    setDraft({
      metricKey: entry.id,
      title: '',
      config: {
        viz: defaultViz(entry),
        ...(entry.target !== undefined ? { target: entry.target } : {}),
      },
    });

  const entry = draft ? getCatalogEntry(draft.metricKey) : undefined;
  // Duration thresholds are typed in minutes and stored in milliseconds, like the values.
  const scale = entry?.unit === 'duration' ? 60_000 : 1;
  const update = (patch: Partial<WidgetConfig>) =>
    setDraft(current =>
      current ? { ...current, config: { ...current.config, ...patch } } : current
    );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
        <SheetHeader className="border-b px-5 py-4 text-left">
          <div className="flex items-center gap-2">
            {draft && !editing && (
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Back to all metrics"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
              </button>
            )}
            <SheetTitle>
              {editing ? 'Edit widget' : draft ? entry?.label : 'Add a widget'}
            </SheetTitle>
          </div>
          <SheetDescription>
            {draft
              ? entry?.description
              : `${visible.length - 1} metrics from incidents, on-call, SLOs, business services, alerts, automated insights, runbooks and status pages.`}
          </SheetDescription>
        </SheetHeader>

        {!draft ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="space-y-3 border-b px-5 py-3">
              <div className="relative">
                <Search
                  className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  placeholder="Search metrics, e.g. MTTR, noise, error budget"
                  className="pl-9"
                  aria-label="Search metrics"
                  autoFocus
                />
              </div>
              <div
                className="-mx-1 flex gap-1 overflow-x-auto pb-1"
                role="group"
                aria-label="Metric family"
              >
                {[
                  { id: 'all', label: 'All' },
                  ...FAMILIES.filter(f => visible.some(e => e.family === f.id)),
                ].map(item => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={family === item.id}
                    onClick={() => setFamily(item.id)}
                    className={cn(
                      'shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                      family === item.id
                        ? 'border-foreground bg-foreground text-background'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
              {results.length === 0 ? (
                <div className="space-y-2 py-10 text-center text-sm text-muted-foreground">
                  <p>
                    No metric matches “{query}”{family !== 'all' ? ' in this group' : ''}.
                  </p>
                  {family !== 'all' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setFamily('all')}
                    >
                      Search all metrics
                    </Button>
                  )}
                </div>
              ) : (
                FAMILIES.filter(f => results.some(e => e.family === f.id)).map(group => (
                  <section key={group.id} className="mb-5">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {group.label}
                    </h3>
                    <ul className="grid gap-2 sm:grid-cols-2">
                      {results
                        .filter(e => e.family === group.id)
                        .map(item => (
                          <li key={item.id}>
                            <button
                              type="button"
                              onClick={() => pick(item)}
                              className="h-full w-full rounded-lg border bg-card p-3 text-left transition-colors hover:border-foreground/30 hover:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <span className="flex items-center justify-between gap-2">
                                <span className="text-sm font-medium">{item.label}</span>
                                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                                  {VIZ_LABELS[defaultViz(item)]}
                                </span>
                              </span>
                              <span className="mt-1 line-clamp-2 block text-xs text-muted-foreground">
                                {item.description}
                              </span>
                            </button>
                          </li>
                        ))}
                    </ul>
                  </section>
                ))
              )}
            </div>
          </div>
        ) : entry ? (
          <>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
              <Preview draft={draft} filters={filters} />

              {entry.shape !== 'note' && (
                <div className="space-y-1.5">
                  <Label htmlFor="widget-title">Title</Label>
                  <Input
                    id="widget-title"
                    value={draft.title}
                    maxLength={120}
                    placeholder={entry.label}
                    onChange={event => setDraft({ ...draft, title: event.target.value })}
                  />
                </div>
              )}

              {VIZ_FOR_SHAPE[entry.shape].length > 1 && (
                <fieldset className="space-y-1.5">
                  <legend className="text-sm font-medium">Show as</legend>
                  <div className="inline-flex flex-wrap rounded-md bg-muted p-0.5">
                    {VIZ_FOR_SHAPE[entry.shape].map(viz => (
                      <button
                        key={viz}
                        type="button"
                        aria-pressed={(draft.config.viz ?? defaultViz(entry)) === viz}
                        onClick={() => update({ viz: viz as ReportViz })}
                        className={segmentClass((draft.config.viz ?? defaultViz(entry)) === viz)}
                      >
                        {/* eslint-disable-next-line security/detect-object-injection -- viz comes from the catalog list */}
                        {VIZ_LABELS[viz]}
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}

              {entry.shape === 'note' && (
                <div className="space-y-1.5">
                  <Label htmlFor="widget-text">Text</Label>
                  <Textarea
                    id="widget-text"
                    rows={5}
                    maxLength={4000}
                    value={draft.config.text ?? ''}
                    onChange={event => update({ text: event.target.value })}
                    placeholder={'# Section heading\n\nA short note for readers.'}
                  />
                  <p className="text-xs text-muted-foreground">
                    Start a line with “# ” for a heading or “## ” for a subheading.
                  </p>
                </div>
              )}

              {entry.shape !== 'note' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="widget-range">Period</Label>
                    <Select
                      id="widget-range"
                      value={ownRange(draft.config)}
                      onChange={event =>
                        setDraft({ ...draft, config: withRange(draft.config, event.target.value) })
                      }
                      size="sm"
                      fullWidth
                      className="h-9"
                      options={[
                        { value: '', label: 'Same as dashboard' },
                        ...ANALYTICS_RANGES.map(range => ({
                          value: range,
                          label: periodLabel(range),
                        })),
                      ]}
                    />
                  </div>
                  <div className="flex items-end justify-between gap-3 rounded-md border px-3 py-2">
                    <Label htmlFor="widget-compare" className="text-sm font-normal">
                      Compare with previous period
                    </Label>
                    <Switch
                      id="widget-compare"
                      checked={draft.config.compare ?? true}
                      onCheckedChange={checked => update({ compare: checked })}
                    />
                  </div>
                </div>
              )}

              {entry.shape === 'number' && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Target and thresholds</legend>
                  <p className="text-xs text-muted-foreground">
                    {entry.better === 'up'
                      ? 'Values below a threshold are flagged.'
                      : 'Values above a threshold are flagged.'}{' '}
                    {entry.unit === 'duration'
                      ? 'Enter minutes.'
                      : entry.unit === 'currency'
                        ? 'Enter amounts in cents.'
                        : ''}
                  </p>
                  <div className="grid grid-cols-3 gap-3">
                    {(
                      [
                        ['target', 'Target'],
                        ['warnAt', 'Watch at'],
                        ['badAt', 'Off target at'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key} className="space-y-1">
                        <Label htmlFor={`widget-${key}`} className="text-xs text-muted-foreground">
                          {label}
                        </Label>
                        <Input
                          id={`widget-${key}`}
                          inputMode="decimal"
                          // eslint-disable-next-line security/detect-object-injection -- key is a typed literal
                          defaultValue={toInput(draft.config[key], scale)}
                          onChange={event => {
                            const value = numberOrUndefined(event.target.value);
                            update({ [key]: value === undefined ? undefined : value * scale });
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </fieldset>
              )}

              {(entry.shape === 'table' || entry.shape === 'breakdown') && (
                <div className="space-y-1.5">
                  <Label htmlFor="widget-limit">Rows to show</Label>
                  <Input
                    id="widget-limit"
                    type="number"
                    min={1}
                    max={50}
                    value={draft.config.limit ?? ''}
                    placeholder={entry.shape === 'table' ? '15' : '8'}
                    onChange={event => update({ limit: numberOrUndefined(event.target.value) })}
                    className="w-28"
                  />
                </div>
              )}

              {entry.windowNote && (
                <p className="text-xs text-muted-foreground">{entry.windowNote}</p>
              )}
            </div>
            <SheetFooter className="border-t px-5 py-3">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  const limit = draft.config.limit;
                  onSave({
                    ...draft,
                    config: {
                      ...draft.config,
                      limit: limit ? Math.min(50, Math.max(1, Math.round(limit))) : undefined,
                    },
                  });
                }}
              >
                {editing ? 'Apply' : 'Add to dashboard'}
              </Button>
            </SheetFooter>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
