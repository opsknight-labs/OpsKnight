import { useId } from 'react';
import type {
  NeighbourEdge,
  NeighbourNode,
  ServiceDependencyNeighbourhood,
} from '@/lib/intelligence/surfaces/service-intelligence';
import { OVERVIEW_CHART_VARS } from '@/components/intelligence/overview/primitives';
import { cn } from '@/lib/utils';

/**
 * The service between what depends on it (left) and what it depends on (right), the same left-to-right
 * order as the service graph canvas, with arrowheads pointing at the dependency. Plain server-rendered
 * SVG: no client JavaScript. Follows the chart kit's emphasis form: one accent for the focused service,
 * gray for context, and the reserved status tokens only for a service with open incidents, always with
 * the count in text. A suggested edge is dashed and labelled "Suggested", so it never relies on the stroke alone.
 *
 * The diagram is decorative for assistive technology (`aria-hidden`): the list rendered beside it by
 * `DependenciesPanel` carries every edge, and is the only form shown on narrow screens.
 */

const WIDTH = 720;
const NODE_W = 196;
const NODE_H = 36;
const ROW = 52;
const TOP = 34;
/** Per side; further neighbours are summarised as "+N more" and remain in the list. */
export const GRAPH_MAX_PER_SIDE = 7;

const COLUMN_X = { DOWNSTREAM: 0, FOCUS: (WIDTH - NODE_W) / 2, UPSTREAM: WIDTH - NODE_W } as const;

const clip = (name: string, max = 22) => (name.length > max ? `${name.slice(0, max - 1)}…` : name);

function incidentTone(node: NeighbourNode): string {
  return node.highestOpenUrgency === 'HIGH' ? 'fill-status-critical' : 'fill-status-elevated';
}

function Node({
  node,
  x,
  y,
  focus = false,
  href,
}: {
  node: NeighbourNode;
  x: number;
  y: number;
  focus?: boolean;
  href?: string;
}) {
  const body = (
    <g>
      <title>
        {node.name}
        {node.openIncidents > 0
          ? ` · ${node.openIncidents} open incident${node.openIncidents === 1 ? '' : 's'}`
          : ' · no open incidents'}
      </title>
      <rect
        x={x}
        y={y}
        width={NODE_W}
        height={NODE_H}
        rx={8}
        className={cn(
          'fill-card',
          focus ? 'stroke-(--overview-accent)' : 'stroke-(--overview-context)'
        )}
        strokeWidth={focus ? 2 : 1}
      />
      {node.openIncidents > 0 && (
        <circle cx={x + 14} cy={y + NODE_H / 2} r={4} className={incidentTone(node)} />
      )}
      <text
        x={x + (node.openIncidents > 0 ? 26 : 12)}
        y={y + NODE_H / 2 + 4}
        className={cn('fill-foreground text-xs', focus && 'font-semibold')}
      >
        {clip(node.name, node.openIncidents > 0 ? 17 : 22)}
      </text>
      {node.openIncidents > 0 && (
        <text
          x={x + NODE_W - 10}
          y={y + NODE_H / 2 + 4}
          textAnchor="end"
          className="fill-muted-foreground text-2xs"
        >
          {node.openIncidents} open
        </text>
      )}
    </g>
  );
  // Mouse shortcut only: the diagram is aria-hidden, so keyboard users reach these through the list.
  return href ? (
    <a href={href} tabIndex={-1}>
      {body}
    </a>
  ) : (
    body
  );
}

export default function ServiceDependencyGraph({ data }: { data: ServiceDependencyNeighbourhood }) {
  const markerId = useId();
  const byId = new Map(data.neighbours.map(node => [node.id, node]));
  const side = (direction: NeighbourEdge['direction']) => {
    const seen = new Set<string>();
    const edges = data.edges.filter(edge => {
      if (edge.direction !== direction || seen.has(edge.neighbourId)) return false;
      seen.add(edge.neighbourId);
      return true;
    });
    return { shown: edges.slice(0, GRAPH_MAX_PER_SIDE), more: edges.length - GRAPH_MAX_PER_SIDE };
  };
  const upstream = side('UPSTREAM');
  const downstream = side('DOWNSTREAM');
  const rows = Math.max(upstream.shown.length, downstream.shown.length, 1);
  const height = TOP + rows * ROW + 18;
  const focusY = TOP + ((rows - 1) * ROW) / 2;
  const rowY = (index: number, count: number) => TOP + index * ROW + ((rows - count) * ROW) / 2;

  const column = (
    direction: 'UPSTREAM' | 'DOWNSTREAM',
    group: ReturnType<typeof side>,
    heading: string
  ) => {
    const upstream = direction === 'UPSTREAM';
    const x = upstream ? COLUMN_X.UPSTREAM : COLUMN_X.DOWNSTREAM;
    const focusEdgeX = upstream ? COLUMN_X.FOCUS + NODE_W : COLUMN_X.FOCUS;
    const nodeEdgeX = upstream ? x : x + NODE_W;
    return (
      <g data-graph-column={direction.toLowerCase()}>
        <text
          x={upstream ? x + NODE_W : x}
          y={14}
          textAnchor={upstream ? 'end' : 'start'}
          className="fill-muted-foreground text-2xs font-medium"
        >
          {heading}
        </text>
        {group.shown.map((edge, index) => {
          const node = byId.get(edge.neighbourId);
          if (!node) return null;
          const y = rowY(index, group.shown.length);
          const suggested = edge.status === 'SUGGESTED';
          const midX = (focusEdgeX + nodeEdgeX) / 2;
          return (
            <g key={edge.id} data-edge-status={edge.status.toLowerCase()}>
              <line
                x1={upstream ? focusEdgeX : nodeEdgeX}
                y1={upstream ? focusY + NODE_H / 2 : y + NODE_H / 2}
                x2={upstream ? nodeEdgeX : focusEdgeX}
                y2={upstream ? y + NODE_H / 2 : focusY + NODE_H / 2}
                markerEnd={`url(#${markerId})`}
                className="stroke-(--overview-context)"
                strokeWidth={suggested ? 1.5 : 2}
                strokeDasharray={suggested ? '5 4' : undefined}
              />
              {suggested && (
                <text
                  x={midX}
                  y={(y + focusY) / 2 + NODE_H / 2 - 5}
                  textAnchor="middle"
                  className="fill-muted-foreground text-2xs"
                >
                  Suggested
                </text>
              )}
              <Node
                node={node}
                x={x}
                y={y}
                href={`/services/${encodeURIComponent(node.id)}?tab=intelligence`}
              />
            </g>
          );
        })}
        {group.more > 0 && (
          <text
            x={upstream ? x + NODE_W : x}
            y={height - 4}
            textAnchor={upstream ? 'end' : 'start'}
            className="fill-muted-foreground text-2xs"
          >
            +{group.more} more in the list
          </text>
        )}
      </g>
    );
  };

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${height}`}
      aria-hidden="true"
      data-testid="service-dependency-graph"
      className={cn('hidden h-auto w-full max-w-3xl sm:block', OVERVIEW_CHART_VARS)}
    >
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path d="M0 0L10 5L0 10z" className="fill-(--overview-context)" />
        </marker>
      </defs>
      {column('DOWNSTREAM', downstream, 'Depended on by')}
      {column('UPSTREAM', upstream, 'Depends on')}
      <Node node={data.focus} x={COLUMN_X.FOCUS} y={focusY} focus />
    </svg>
  );
}
