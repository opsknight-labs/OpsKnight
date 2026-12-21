'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Boxes,
  Check,
  Crosshair,
  FoldVertical,
  MessageCircleQuestion,
  Network,
  Power,
  Route,
  Server,
  UnfoldVertical,
  Unlink,
  Waypoints,
  X,
} from 'lucide-react';
import { RelativeTime, SeverityBadge } from '@/components/patterns';
import { Button } from '@/components/ui/shadcn/button';
import type { ImpactReason } from '@/lib/business-services/contract';
import { formatGraphFocus } from '@/lib/service-graph/focus';
import { openSquire, type SquireEvidenceHandle } from '@/components/squire/squire-bus';
import type { GraphNodeDetails } from '@/app/(app)/services/graph/actions';
import TierBadge from '@/components/business-service/TierBadge';
import GraphHealthBadge, { GRAPH_STATUS_META } from './GraphHealthBadge';
import type { GraphItem, GraphLink, ImpactMode } from './model';

export type PanelRelation = { link: GraphLink; other: GraphItem | null };

/** What the highlighted blast radius or root-cause path reaches. */
export type ImpactSummary = {
  affected: number;
  /** Items per hop, index 0 = one hop away. */
  perHop: number[];
  /** Reached items the filters hide (shown muted on the canvas). */
  hidden: number;
};

export type SquireAsk = { label: string; question: string; evidence?: SquireEvidenceHandle };

type Props = {
  item: GraphItem;
  dependsOn: readonly PanelRelation[];
  usedBy: readonly PanelRelation[];
  /** undefined while loading; null when it could not be loaded. */
  details: GraphNodeDetails | null | undefined;
  nameOf: (key: string) => string;
  canEdit: boolean;
  onClose: () => void;
  onDisconnect: (link: GraphLink) => void;
  onReview: (link: GraphLink, decision: 'APPROVE' | 'REJECT') => void;
  /** Move focus to the heading when the selection changes. Off while arrow keys walk the canvas. */
  focusOnSelect?: boolean;
  impactMode?: ImpactMode | null;
  onImpactMode?: (mode: ImpactMode | null) => void;
  /** Start or end a path between two nodes. */
  onPathPoint?: (end: 'from' | 'to') => void;
  /** Opens the failure simulation for this (technical) service. */
  onWhatIf?: () => void;
  /** How many of the node's open incidents the panel lists before linking to the full list. */
  incidentsHref?: string | null;
  /** Selects a related node on the canvas. */
  onSelectRelation?: (key: string) => void;
  impactSummary?: ImpactSummary | null;
  /** Business services: fold the members into this node, or show them again. */
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  /** The in-app assistant, when it is enabled for this viewer: its name and prefilled questions. */
  squire?: { name: string; asks: readonly SquireAsk[] } | null;
};

const MAX_QUESTION = 400;

function reasonText(reason: ImpactReason, nameOf: (key: string) => string): string {
  const label = GRAPH_STATUS_META[reason.status]?.label ?? reason.status;
  switch (reason.kind) {
    case 'DIRECT':
      return `${label}: open incident on ${nameOf(`svc:${reason.serviceId}`)}`;
    case 'DEPENDENCY':
      return `${label}: ${nameOf(`svc:${reason.viaServiceId}`)} depends on ${nameOf(`svc:${reason.serviceId}`)}, which has an open incident`;
    case 'NESTED':
      return `${label}: supporting service ${nameOf(`bs:${reason.childBusinessServiceId}`)} is impacted`;
    case 'MANUAL':
      return `${label}: marked impacted on an incident`;
    case 'MAINTENANCE':
      return 'Under maintenance';
    case 'CUSTOMER_REPORTS':
      return `${label}: customers reported problems (${reason.reportCount} in ${reason.windowMinutes} minutes)`;
  }
}

/** The right-hand panel for the selected node. Focus moves to its heading when it opens. */
export default function GraphSidePanel({
  item,
  dependsOn,
  usedBy,
  details,
  nameOf,
  canEdit,
  onClose,
  onDisconnect,
  onReview,
  focusOnSelect = true,
  impactMode = null,
  onImpactMode,
  onPathPoint,
  onWhatIf,
  incidentsHref = null,
  onSelectRelation,
  impactSummary = null,
  collapsed = false,
  onToggleCollapse,
  squire = null,
}: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnSelect) heading.current?.focus();
  }, [item.key, focusOnSelect]);
  const overview = item.kind === 'bs' ? `/services/business/${item.id}` : `/services/${item.id}`;
  const manage =
    item.kind === 'bs'
      ? `/services/business/${item.id}?tab=dependencies`
      : `/services/${item.id}?tab=intelligence`;

  const KindIcon = item.kind === 'bs' ? Boxes : Server;

  const relationList = (title: string, relations: readonly PanelRelation[]) => (
    <section className="space-y-1.5">
      <h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title} <span className="tabular-nums">({relations.length})</span>
      </h3>
      {relations.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/75 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
          None
        </p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/80 bg-muted/20">
          {relations.map(({ link, other }) => (
            <li key={link.key} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate" title={other?.name}>
                {other && onSelectRelation ? (
                  <button
                    type="button"
                    className="max-w-full truncate rounded-sm text-left font-medium underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onSelectRelation(other.key)}
                  >
                    {other.name}
                  </button>
                ) : (
                  (other?.name ?? 'Hidden service')
                )}
                {link.kind === 'member' && (
                  <span className="text-xs text-muted-foreground"> · member</span>
                )}
                {link.kind === 'support' && (
                  <span className="text-xs text-muted-foreground"> · supporting</span>
                )}
                {link.suggested && (
                  <span className="text-xs text-muted-foreground"> · suggested</span>
                )}
                {link.kind === 'dependency' && link.dependencyType === 'SOFT' && (
                  <span className="text-xs text-muted-foreground"> · soft</span>
                )}
              </span>
              {canEdit && link.kind === 'dependency' && link.suggested && (
                <>
                  <Button
                    size="sm"
                    className="h-7 px-2 text-xs"
                    variant="outline"
                    onClick={() => onReview(link, 'APPROVE')}
                    aria-label={`Accept suggested dependency with ${other?.name ?? 'service'}`}
                  >
                    <Check className="h-3 w-3" aria-hidden="true" /> Accept
                  </Button>
                  <Button
                    size="sm"
                    className="h-7 px-2 text-xs"
                    variant="outline"
                    onClick={() => onReview(link, 'REJECT')}
                    aria-label={`Reject suggested dependency with ${other?.name ?? 'service'}`}
                  >
                    Reject
                  </Button>
                </>
              )}
              {canEdit && link.kind === 'dependency' && !link.suggested && (
                <Button
                  size="sm"
                  className="h-7 w-7 px-0 text-muted-foreground hover:text-destructive"
                  variant="ghost"
                  onClick={() => onDisconnect(link)}
                  aria-label={`Remove dependency with ${other?.name ?? 'service'}`}
                >
                  <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <aside
      aria-labelledby="graph-panel-title"
      // Below lg it docks cleanly inside the graph canvas above the bottom edge.
      className="absolute inset-x-0 bottom-0 z-20 flex max-h-[62vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border/90 bg-card/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] shadow-xl lg:static lg:z-auto lg:max-h-full lg:w-full lg:shrink-0 lg:rounded-xl lg:pb-0 lg:shadow-xl"
      onKeyDown={event => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <div
        className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border/80 lg:hidden"
        aria-hidden="true"
      />
      <header className="shrink-0 border-b border-border/80 px-4 py-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border/75 bg-muted/70 text-muted-foreground">
            <KindIcon className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
              {item.kind === 'bs' ? 'Business service' : 'Technical service'}
            </p>
            <h2
              id="graph-panel-title"
              ref={heading}
              tabIndex={-1}
              className="truncate text-base font-semibold tracking-tight focus-visible:outline-hidden"
              title={item.name}
            >
              {item.name}
            </h2>
          </div>
          <Button
            size="icon"
            className="h-8 w-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 [@media(hover:none)_and_(pointer:coarse)]:min-w-11 shrink-0 rounded-lg"
            variant="ghost"
            onClick={onClose}
            aria-label="Close details"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <GraphHealthBadge status={item.status} />
          {item.criticality && <TierBadge tier={item.criticality} size="xs" showHint />}
        </div>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg border border-border/75 bg-muted/25 px-3 py-2 text-xs">
          <dt className="text-muted-foreground">{item.kind === 'bs' ? 'Owner' : 'Team'}</dt>
          <dd className="truncate font-medium text-foreground">
            {details?.owner?.name ?? item.teamName ?? 'Unassigned'}
          </dd>
          <dt className="text-muted-foreground">On call now</dt>
          <dd className="min-w-0 font-medium text-foreground">
            {details === undefined ? (
              <span className="font-normal text-muted-foreground">Loading…</span>
            ) : details?.onCall && details.onCall.names.length ? (
              <span className="truncate" title={details.onCall.label}>
                {details.onCall.names.join(', ')}
              </span>
            ) : (
              <span className="font-normal text-muted-foreground">No one</span>
            )}
          </dd>
        </dl>
        {item.reasons.length > 0 && (
          <section className="space-y-1.5">
            <h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
              Why
            </h3>
            <ul className="list-disc space-y-1 rounded-lg border border-border/75 bg-muted/20 py-2 pl-6 pr-3 text-xs">
              {item.reasons.slice(0, 5).map((reason, index) => (
                <li key={index}>{reasonText(reason, nameOf)}</li>
              ))}
            </ul>
          </section>
        )}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
              Open incidents <span className="tabular-nums">({item.openIncidents})</span>
            </h3>
            {incidentsHref && item.openIncidents > 0 && (
              <Link
                href={incidentsHref}
                className="text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                Show all incidents
              </Link>
            )}
          </div>
          {details === undefined ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : details && details.incidents.length > 0 ? (
            <ul className="divide-y divide-border/60 rounded-lg border border-border/80 bg-card">
              {details.incidents.map(incident => (
                <li key={incident.id} className="flex items-center gap-2 px-2.5 py-2 text-xs">
                  <SeverityBadge
                    urgency={incident.urgency}
                    size="sm"
                    className="h-6 px-1.5 text-2xs"
                    abbreviate
                  />
                  <Link
                    href={`/incidents/${incident.id}`}
                    className="min-w-0 flex-1 truncate font-medium hover:underline"
                  >
                    {incident.title}
                  </Link>
                  <RelativeTime date={incident.createdAt} format="narrow" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed border-border/75 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
              {item.openIncidents > 0 ? 'None you can open.' : 'None.'}
            </p>
          )}
        </section>
        {onImpactMode && (
          <section className="space-y-1.5" aria-label="Impact view">
            <h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
              Highlight
            </h3>
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                size="sm"
                className="h-8 justify-start gap-1.5 px-2 text-xs"
                variant={impactMode === 'blast' ? 'default' : 'outline'}
                aria-pressed={impactMode === 'blast'}
                onClick={() => onImpactMode(impactMode === 'blast' ? null : 'blast')}
              >
                <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">Blast radius</span>
              </Button>
              <Button
                size="sm"
                className="h-8 justify-start gap-1.5 px-2 text-xs"
                variant={impactMode === 'root' ? 'default' : 'outline'}
                aria-pressed={impactMode === 'root'}
                onClick={() => onImpactMode(impactMode === 'root' ? null : 'root')}
              >
                <Route className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">Root-cause path</span>
              </Button>
              {onPathPoint && (
                <>
                  <Button
                    size="sm"
                    className="h-8 justify-start gap-1.5 px-2 text-xs"
                    variant="outline"
                    onClick={() => onPathPoint('from')}
                  >
                    <Waypoints className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">Path from here</span>
                  </Button>
                  <Button
                    size="sm"
                    className="h-8 justify-start gap-1.5 px-2 text-xs"
                    variant="outline"
                    onClick={() => onPathPoint('to')}
                  >
                    <Waypoints className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">Path to here</span>
                  </Button>
                </>
              )}
            </div>
            {impactMode && impactSummary && (
              <p className="text-xs text-muted-foreground" aria-live="polite">
                <span className="font-semibold tabular-nums text-foreground">
                  {impactSummary.affected}
                </span>{' '}
                {impactMode === 'blast' ? 'affected' : 'upstream'}
                {impactSummary.perHop.length > 0 &&
                  ` · ${impactSummary.perHop
                    .map((count, hop) => `${count} at ${hop + 1} hop${hop ? 's' : ''}`)
                    .join(', ')}`}
                {impactSummary.hidden > 0 &&
                  ` · ${impactSummary.hidden} hidden by filters, shown muted`}
              </p>
            )}
          </section>
        )}
        {((onToggleCollapse && item.kind === 'bs') ||
          (squire && squire.asks.length > 0) ||
          (onWhatIf && item.kind === 'svc')) && (
          <section className="space-y-1.5" aria-label="Service actions">
            <h3 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
              Tools
            </h3>
            <div className="flex flex-col gap-1.5">
              {onToggleCollapse && item.kind === 'bs' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 justify-start px-2.5 text-xs"
                  aria-pressed={collapsed}
                  onClick={onToggleCollapse}
                >
                  {collapsed ? (
                    <UnfoldVertical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <FoldVertical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {collapsed ? 'Show member services' : 'Collapse into one node'}
                </Button>
              )}
              {onWhatIf && item.kind === 'svc' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 justify-start px-2.5 text-xs"
                  onClick={onWhatIf}
                >
                  <Power className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> What if this goes
                  down?
                </Button>
              )}
              {squire &&
                squire.asks.length > 0 &&
                squire.asks.map(ask => (
                  <Button
                    key={ask.label}
                    size="sm"
                    variant="outline"
                    className="h-8 justify-start px-2.5 text-xs"
                    onClick={() =>
                      openSquire({
                        question: ask.question.slice(0, MAX_QUESTION),
                        evidence: ask.evidence,
                      })
                    }
                  >
                    <MessageCircleQuestion className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      Ask {squire.name} {ask.label}
                    </span>
                  </Button>
                ))}
            </div>
          </section>
        )}
        {relationList('Depends on', dependsOn)}
        {relationList('Used by', usedBy)}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border/80 bg-card/95 px-4 py-2.5 backdrop-blur-md">
        <Button asChild size="sm" variant="outline" className="h-8">
          <Link href={overview}>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            {item.kind === 'bs' ? 'Overview' : 'Service page'}
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-8">
          <Link href={`/services/graph?focus=${formatGraphFocus(item)}`}>
            <Network className="h-3.5 w-3.5" aria-hidden="true" />
            Focus
          </Link>
        </Button>
        {canEdit && (
          <Button asChild size="sm" variant="ghost" className="h-8">
            <Link href={manage}>Manage dependencies</Link>
          </Button>
        )}
      </div>
    </aside>
  );
}
