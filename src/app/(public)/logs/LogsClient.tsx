'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';

type LogEntry = {
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  timestamp: string;
  context?: Record<string, unknown>;
  component?: string;
  requestId?: string;
  userId?: string;
  duration?: number;
  error?: {
    message: string;
    name?: string;
  };
};

const REFRESH_MS = 5000;
const DEFAULT_LIMIT = 200;

function formatTime(timestamp: string) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toLocaleTimeString();
}

export default function LogsClient() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [levelFilter, setLevelFilter] = useState<'all' | LogEntry['level']>('all');

  const fetchLogs = useCallback(async () => {
    try {
      const response = await fetch(`/api/public-logs?limit=${DEFAULT_LIMIT}`, {
        cache: 'no-store',
      });
      if (!response.ok) {
        throw new Error(`Failed to load logs (${response.status})`);
      }
      const data = await response.json();
      setError(null);
      setEntries(Array.isArray(data?.data) ? data.data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load logs');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => {
      void fetchLogs();
    }, 0);
    const interval = setInterval(() => {
      void fetchLogs();
    }, REFRESH_MS);
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [fetchLogs]);

  const filteredEntries = useMemo(() => {
    if (levelFilter === 'all') return entries;
    return entries.filter(entry => entry.level === levelFilter);
  }, [entries, levelFilter]);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <label htmlFor="log-level-filter" className="text-sm font-semibold text-foreground">
            Level
          </label>
          <Select
            value={levelFilter}
            onValueChange={val => setLevelFilter(val as 'all' | LogEntry['level'])}
          >
            <SelectTrigger id="log-level-filter" className="h-9 w-[120px] bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="error">Error</SelectItem>
              <SelectItem value="warn">Warn</SelectItem>
              <SelectItem value="info">Info</SelectItem>
              <SelectItem value="debug">Debug</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground tabular-nums">
            {filteredEntries.length} entries
          </span>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={fetchLogs}>
          Refresh
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {loading && !entries.length ? (
        <div className="text-sm text-muted-foreground">Loading logs...</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full border-collapse text-sm">
            <thead className="border-b border-border bg-muted/45 text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 text-left font-medium">Time</th>
                <th className="px-3 py-2.5 text-left font-medium">Level</th>
                <th className="px-3 py-2.5 text-left font-medium">Message</th>
                <th className="px-3 py-2.5 text-left font-medium">Context</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredEntries.map((entry, index) => (
                <tr key={`${entry.timestamp}-${index}`} className="align-top">
                  <td className="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground tabular-nums">
                    {formatTime(entry.timestamp)}
                  </td>
                  <td className="px-3 py-3 text-xs font-semibold uppercase text-foreground">
                    {entry.level}
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-semibold text-foreground">{entry.message}</div>
                    {entry.error?.message && (
                      <div className="mt-0.5 text-xs text-destructive">
                        {entry.error.name ? `${entry.error.name}: ` : ''}
                        {entry.error.message}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-xs text-muted-foreground">
                    {entry.component && <div>component: {entry.component}</div>}
                    {entry.requestId && <div>requestId: {entry.requestId}</div>}
                    {entry.userId && <div>userId: {entry.userId}</div>}
                    {entry.duration !== undefined && <div>duration: {entry.duration}ms</div>}
                    {entry.context && Object.keys(entry.context).length > 0 && (
                      <pre className="mt-1.5 whitespace-pre-wrap break-words font-mono text-xs text-foreground/90">
                        {JSON.stringify(entry.context, null, 2)}
                      </pre>
                    )}
                  </td>
                </tr>
              ))}
              {filteredEntries.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-sm text-muted-foreground">
                    No log entries available yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
