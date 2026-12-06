import { getCatalogEntry } from '@/lib/reports/catalog';
import type { GridPosition } from '@/lib/reports/dashboard-model';
import { cn } from '@/lib/utils';

/** The layout at a glance: each widget as a block, shaded by what it shows. */
export default function LayoutThumbnail({
  widgets,
}: {
  widgets: Array<{ metricKey: string; position: GridPosition }>;
}) {
  const rows = Math.max(1, ...widgets.map(widget => widget.position.y + widget.position.h));
  return (
    <div
      aria-hidden
      className="grid h-28 gap-1.5 overflow-hidden rounded-lg border border-border/60 bg-muted/35 p-2.5"
      style={{
        gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
        gridRowGap: '5px',
        gridTemplateRows: `repeat(${Math.min(rows, 14)}, minmax(0, 1fr))`,
      }}
    >
      {widgets
        .filter(widget => widget.position.y < 14)
        .map((widget, index) => {
          const shape = getCatalogEntry(widget.metricKey)?.shape;
          return (
            <span
              key={index}
              className={cn(
                'relative overflow-hidden rounded-[4px]',
                shape === 'number'
                  ? 'border border-border/80 bg-card shadow-2xs before:absolute before:left-1.5 before:top-1.5 before:h-1 before:w-5 before:rounded-full before:bg-primary/45'
                  : shape === 'note'
                    ? 'border border-dashed border-border/50 bg-transparent'
                    : 'border border-border/75 bg-card/90 shadow-2xs before:absolute before:inset-x-1.5 before:bottom-1.5 before:top-2 before:rounded-[2px] before:bg-muted/80'
              )}
              style={{
                gridColumn: `${widget.position.x + 1} / span ${widget.position.w}`,
                gridRow: `${widget.position.y + 1} / span ${Math.min(widget.position.h, 14 - widget.position.y)}`,
              }}
            />
          );
        })}
    </div>
  );
}
