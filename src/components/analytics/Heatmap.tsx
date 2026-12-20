/** Incidents by weekday × hour, shaded on the sequential chart ramp. Server- and client-safe. */
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SEQ = [
  '--chart-seq-0',
  '--chart-seq-1',
  '--chart-seq-2',
  '--chart-seq-3',
  '--chart-seq-4',
  '--chart-seq-5',
];

export default function Heatmap({
  counts,
  max,
  fill = false,
}: {
  counts: number[][];
  max: number;
  /**
   * Fit the height it is given (a dashboard widget card): rows share that height and cells stop being square.
   * Without it, cells are square and the grid grows with its width (a page that scrolls).
   */
  fill?: boolean;
}) {
  const step = (value: number) =>
    value === 0
      ? SEQ[0]
      : SEQ[Math.min(SEQ.length - 1, Math.ceil((value / max) * (SEQ.length - 1)))];
  const busiest = counts
    .flatMap((hours, day) => hours.map((count, hour) => ({ day, hour, count })))
    .filter(cell => cell.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  const busiestText = busiest
    .map(cell => `${DAYS[cell.day]} ${String(cell.hour).padStart(2, '0')}:00 (${cell.count})`)
    .join(', ');

  return (
    <div className={fill ? 'flex h-full min-h-0 flex-col' : undefined}>
      <div
        role="img"
        aria-label={
          busiest.length > 0
            ? `Incident heatmap by weekday and hour. Busiest: ${busiestText}`
            : 'Incident heatmap by weekday and hour. No incidents in this period.'
        }
        className={fill ? 'grid min-h-0 flex-1 gap-0.5' : 'grid gap-0.5'}
        style={{
          gridTemplateColumns: '2rem repeat(24, minmax(0, 1fr))',
          // Seven day rows share the height, then one row of hour labels.
          ...(fill ? { gridTemplateRows: 'repeat(7, minmax(0, 1fr)) auto' } : {}),
        }}
      >
        {counts.map((hours, day) => (
          <div key={DAYS.at(day)} className="contents">
            <span
              className="flex items-center pr-1 text-2xs leading-none text-muted-foreground"
              aria-hidden
            >
              {DAYS.at(day)}
            </span>
            {hours.map((count, hour) => (
              <span
                key={hour}
                title={`${DAYS.at(day)} ${String(hour).padStart(2, '0')}:00 — ${count} incident${count === 1 ? '' : 's'}`}
                className={fill ? 'min-h-1 rounded-sm' : 'aspect-square min-h-2 rounded-sm'}
                style={{ background: `var(${step(count)})` }}
              />
            ))}
          </div>
        ))}
        <span aria-hidden />
        {Array.from({ length: 24 }, (_, hour) => (
          <span key={hour} aria-hidden className="text-center text-2xs text-muted-foreground">
            {hour % 6 === 0 ? String(hour).padStart(2, '0') : ''}
          </span>
        ))}
      </div>
      <div
        className={`${fill ? 'mt-2' : 'mt-3'} flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground`}
      >
        <p>
          {busiest.length > 0 ? (
            <>
              Busiest:{' '}
              {busiest.map((cell, index) => (
                <span key={`${cell.day}-${cell.hour}`} className="tabular-nums">
                  {index > 0 && ', '}
                  <span className="font-medium text-foreground">
                    {DAYS[cell.day]} {String(cell.hour).padStart(2, '0')}:00
                  </span>{' '}
                  ({cell.count})
                </span>
              ))}
            </>
          ) : (
            'No incidents in this period'
          )}
        </p>
        <span className="flex items-center gap-1" aria-hidden>
          Fewer
          {SEQ.map(token => (
            <span
              key={token}
              className="h-2.5 w-2.5 rounded-sm"
              style={{ background: `var(${token})` }}
            />
          ))}
          More
        </span>
      </div>
    </div>
  );
}
