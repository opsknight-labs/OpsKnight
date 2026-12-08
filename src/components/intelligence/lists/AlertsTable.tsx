'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import {
  DirectoryHeader,
  DirectoryTable,
  useDirectoryColumns,
  type DirectoryColumn,
} from '@/components/patterns/Directory';
import { Button } from '@/components/ui/shadcn/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/shadcn/sheet';
import type { AlertListDecision, AlertListRow } from '@/lib/intelligence/lists/alerts';
import { NOISE_DECISION_TONE } from '@/lib/intelligence/incident-ux/explain';
import { ALERT_DECISION_LABELS, ALERT_SEVERITIES } from '@/lib/intelligence/lists/contract';
import {
  ListChip,
  ListWhen,
  ListWhenCell,
  listLinkClass,
  listSubLinkClass,
  type ChipTone,
} from './shared';

const SEVERITY_TONE: ReadonlyMap<string, ChipTone> = new Map([
  ['critical', 'critical'],
  ['error', 'elevated'],
  ['warning', 'elevated'],
  ['info', 'info'],
]);

export function SeverityChip({ severity }: { severity: string | null }) {
  if (!severity) return null;
  const key = severity.toLowerCase();
  return (
    <ListChip tone={SEVERITY_TONE.get(key) ?? 'neutral'}>
      <span className="sr-only">Severity: </span>
      {key}
    </ListChip>
  );
}

/** What a noise control did with the alert. A shadow decision is marked as such and never coloured. */
export function DecisionChip({ decision }: { decision: AlertListDecision | null }) {
  if (!decision) return null;
  const label = ALERT_DECISION_LABELS[decision.kind];
  return (
    <span className="inline-flex max-w-full flex-col items-start gap-0.5">
      <ListChip tone={decision.applied ? NOISE_DECISION_TONE[decision.kind] : 'outline'}>
        {decision.applied ? label : `Shadow: ${label.toLowerCase()}`}
      </ListChip>
      {decision.sourceName && (
        <span className="wrap-break-word text-xs text-muted-foreground">{decision.sourceName}</span>
      )}
    </span>
  );
}

const EMPTY_CELL = (
  <span className="text-muted-foreground">
    <span aria-hidden="true">—</span>
    <span className="sr-only">None</span>
  </span>
);

/** Labels shown inline before the rest are counted, so a row stays one or two lines tall. */
const SHOWN_LABELS = 2;

function Labels({ row }: { row: AlertListRow }) {
  if (row.labels.length === 0) return EMPTY_CELL;
  const more = Math.max(0, row.labels.length - SHOWN_LABELS) + row.moreLabels;
  return (
    <ul aria-label="Labels" className="flex flex-wrap items-center gap-1">
      {row.labels.slice(0, SHOWN_LABELS).map(label => (
        <li key={label.key} className="min-w-0 max-w-full" title={`${label.key}=${label.value}`}>
          <ListChip>
            <span className="truncate">
              {label.key}={label.value}
            </span>
          </ListChip>
        </li>
      ))}
      {more > 0 && (
        <li className="whitespace-nowrap text-xs text-muted-foreground">+{more} more</li>
      )}
    </ul>
  );
}

function IncidentLink({ row }: { row: AlertListRow }) {
  if (!row.incidentId) return null;
  return (
    <Link
      href={`/incidents/${encodeURIComponent(row.incidentId)}`}
      className={`flex min-h-11 w-fit items-center text-xs text-muted-foreground underline sm:min-h-0 ${listSubLinkClass}`}
    >
      Open incident
    </Link>
  );
}

const severityRank = (severity: string | null) => {
  const index = ALERT_SEVERITIES.findIndex(value => value === severity?.toLowerCase());
  return index === -1 ? null : ALERT_SEVERITIES.length - index;
};

const buildColumns = (timeZone: string): readonly DirectoryColumn<AlertListRow>[] => [
  {
    id: 'alert',
    header: 'Alert',
    sortKey: 'alert',
    sortValue: row => row.summary,
    className: 'min-w-[16rem]',
    cell: row => (
      <div className="min-w-0 py-0.5">
        <Link
          href={`/alerts/${encodeURIComponent(row.id)}`}
          className="line-clamp-2 wrap-break-word font-medium text-foreground underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          {row.summary}
        </Link>
        <IncidentLink row={row} />
      </div>
    ),
  },
  {
    id: 'service',
    header: 'Service',
    hideable: true,
    sortKey: 'service',
    sortValue: row => row.serviceName,
    className: 'w-40',
    cell: row => (
      <Link href={`/services/${encodeURIComponent(row.serviceId)}`} className={listSubLinkClass}>
        {row.serviceName}
      </Link>
    ),
  },
  {
    id: 'severity',
    header: 'Severity',
    hideable: true,
    sortKey: 'severity',
    sortValue: row => severityRank(row.severity),
    className: 'w-28',
    cell: row => (row.severity ? <SeverityChip severity={row.severity} /> : EMPTY_CELL),
  },
  {
    id: 'labels',
    header: 'Labels',
    hideable: true,
    className: 'hidden w-56 lg:table-cell',
    cell: row => <Labels row={row} />,
  },
  {
    id: 'decision',
    header: 'Noise decision',
    hideable: true,
    className: 'w-44',
    cell: row => (row.decision ? <DecisionChip decision={row.decision} /> : EMPTY_CELL),
  },
  {
    id: 'received',
    header: 'Received',
    hideable: true,
    sortKey: 'received',
    sortValue: row => row.receivedAt.getTime(),
    className: 'w-44',
    cell: row => <ListWhenCell value={row.receivedAt} timeZone={timeZone} />,
  },
];

/** Phone row: summary as a 44 px target, then service, severity, time, decision and the incident link. */
function mobileRow(row: AlertListRow, timeZone: string) {
  return (
    <div className="min-w-0 space-y-1">
      <Link href={`/alerts/${encodeURIComponent(row.id)}`} className={listLinkClass}>
        {row.summary}
      </Link>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="wrap-break-word">{row.serviceName}</span>
        <SeverityChip severity={row.severity} />
        <ListWhen value={row.receivedAt} timeZone={timeZone} />
      </div>
      <DecisionChip decision={row.decision} />
      <IncidentLink row={row} />
    </div>
  );
}

/**
 * The alerts list card: directory header (summary, columns, density), the table (stacked rows on phones),
 * quick slide-over inspection drawer, and the page's footer.
 */
export default function AlertsTable({
  rows,
  timeZone,
  summary,
  notice,
  empty,
  footer,
}: {
  rows: readonly AlertListRow[];
  /** The viewer's time zone; times are shown labelled in it. */
  timeZone: string;
  summary?: ReactNode;
  /** A note above the rows (e.g. truncated filter options). */
  notice?: ReactNode;
  /** Shown instead of the table when there are no rows. */
  empty?: ReactNode;
  footer?: ReactNode;
}) {
  const [inspected, setInspected] = useState<AlertListRow | null>(null);
  const tableColumns = useMemo(() => buildColumns(timeZone), [timeZone]);
  const columns = useDirectoryColumns('alerts', tableColumns);

  return (
    <section
      aria-label="Alert list"
      className="overflow-hidden rounded-lg border border-border bg-card shadow-xs"
    >
      <DirectoryHeader title="Alert list" summary={summary} columns={columns} density />
      {notice}
      {rows.length === 0 && empty ? (
        empty
      ) : (
        <DirectoryTable
          rows={rows}
          getRowId={row => row.id}
          columns={tableColumns}
          hiddenColumns={columns.hidden}
          label="Alerts, newest first"
          onInspect={setInspected}
          inspectLabel={row => `Inspect alert ${row.summary}`}
          mobileRow={row => mobileRow(row, timeZone)}
        />
      )}
      {footer}

      <Sheet open={Boolean(inspected)} onOpenChange={open => !open && setInspected(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          {inspected && (
            <>
              <SheetHeader className="border-b border-border px-6 py-5 pr-12 text-left">
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityChip severity={inspected.severity} />
                  {inspected.status && (
                    <ListChip tone="neutral">{inspected.status.toLowerCase()}</ListChip>
                  )}
                </div>
                <SheetTitle className="pt-1 text-base font-semibold leading-snug wrap-break-word">
                  {inspected.summary}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  <ListWhen value={inspected.receivedAt} timeZone={timeZone} />
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm">
                <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/30 p-3.5 text-xs">
                  <div>
                    <dt className="text-muted-foreground">Service</dt>
                    <dd className="mt-1 font-medium text-foreground">
                      <Link
                        href={`/services/${encodeURIComponent(inspected.serviceId)}`}
                        className="hover:underline"
                      >
                        {inspected.serviceName}
                      </Link>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Received</dt>
                    <dd className="mt-1">
                      <ListWhenCell value={inspected.receivedAt} timeZone={timeZone} />
                    </dd>
                  </div>
                </dl>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Noise Control Decision
                  </h3>
                  {inspected.decision ? (
                    <div className="space-y-2 rounded-lg border border-border bg-card p-3.5 text-xs">
                      <DecisionChip decision={inspected.decision} />
                      <p className="leading-relaxed text-muted-foreground">
                        {inspected.decision.reason}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No noise control acted on this alert; handled as received.
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Labels ({inspected.labels.length + inspected.moreLabels})
                  </h3>
                  {inspected.labels.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No labels attached.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {inspected.labels.map(label => (
                        <ListChip key={label.key}>
                          <span className="font-mono">
                            {label.key}={label.value}
                          </span>
                        </ListChip>
                      ))}
                      {inspected.moreLabels > 0 && (
                        <span className="self-center text-xs text-muted-foreground">
                          +{inspected.moreLabels} more on full record
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-6 py-4">
                {inspected.incidentId ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/incidents/${encodeURIComponent(inspected.incidentId)}`}>
                      Open incident
                    </Link>
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">No incident linked</span>
                )}
                <Button asChild size="sm" className="gap-1.5">
                  <Link href={`/alerts/${encodeURIComponent(inspected.id)}`}>
                    Open full alert
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}
