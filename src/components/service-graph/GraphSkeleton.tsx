/** Placeholder while the canvas code loads or the layout is computed. */
export default function GraphSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="grid h-full grid-cols-1 content-center gap-6 bg-background p-10 sm:grid-cols-2 lg:grid-cols-3"
    >
      {Array.from({ length: 9 }, (_, index) => (
        <div
          key={index}
          className="flex h-20 flex-col justify-between rounded-xl border border-l-[3.5px] border-border/80 bg-card px-3.5 py-2.5 shadow-2xs"
          style={{ marginTop: (index % 3) * 10 }}
        >
          <div className="flex items-start gap-2.5">
            <div className="h-6 w-6 shrink-0 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="h-3.5 w-3/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              <div className="h-2.5 w-1/2 animate-pulse rounded bg-muted/70 motion-reduce:animate-none" />
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-border/50 pt-1.5">
            <div className="h-4 w-20 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
            <div className="h-3 w-12 animate-pulse rounded bg-muted/70 motion-reduce:animate-none" />
          </div>
        </div>
      ))}
    </div>
  );
}
