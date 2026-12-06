'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  BellRing,
  Clock3,
  Download,
  ExternalLink,
  Loader2,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import HelpHint from '@/components/settings/authentication/HelpHint';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/shadcn/table';
import { logger } from '@/lib/logger';
import { notify as toast } from '@/lib/toast';
import Link from 'next/link';
import { exportToCsv } from '@/lib/export-csv';
import ConfirmDialog from '@/components/ConfirmDialog';
import {
  TwilioLogo,
  WhatsAppLogo,
  WebPushLogo,
  SmtpLogo,
} from '@/components/settings/ProviderBrandLogos';
import { SlackLogo, MicrosoftTeamsLogo } from '@/components/common/BrandLogos';
import TablePaginationFooter from '@/components/ui/TablePaginationFooter';

type Props = {
  canRetry: boolean;
  /** Controlled from the parent (NotificationOperationsPage). */
  autoRefresh?: boolean;
  /** Pre-select a status filter — driven by Overview tab card clicks. */
  initialStatus?: string;
  /** Callback: parent receives latest stats so Overview cards reflect live data. */
  onStatsChange?: (stats: Record<string, number>) => void;
};

const CHANNEL_OPTIONS = [
  { value: 'EMAIL', label: 'Email' },
  { value: 'SMS', label: 'SMS' },
  { value: 'VOICE', label: 'Voice' },
  { value: 'PUSH', label: 'Web Push' },
  { value: 'SLACK', label: 'Slack' },
  { value: 'MICROSOFT_TEAMS', label: 'Microsoft Teams' },
  { value: 'WEBHOOK', label: 'Webhook' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
] as const;
/** Requests in flight at once during "Retry all failed". */
const BULK_RETRY_CONCURRENCY = 5;
const STATUS_OPTIONS = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'SENT', label: 'Accepted' },
  { value: 'DELIVERED', label: 'Delivered' },
  { value: 'FAILED', label: 'Failed' },
  { value: 'SKIPPED', label: 'Skipped' },
  { value: 'UNKNOWN', label: 'Unknown' },
] as const;
const CATEGORY_OPTIONS = [
  { value: 'INCIDENT', label: 'Incident' },
  { value: 'SECURITY', label: 'Security' },
  { value: 'STATUS_PAGE', label: 'Status Page' },
  { value: 'SLA', label: 'SLA' },
  { value: 'ADMINISTRATION', label: 'Administration' },
  { value: 'SYSTEM', label: 'System' },
] as const;

function formatChannelLabel(channel: string): string {
  return CHANNEL_OPTIONS.find(c => c.value === channel.toUpperCase())?.label ?? channel;
}

function formatCategoryLabel(category: string): string {
  return CATEGORY_OPTIONS.find(c => c.value === category.toUpperCase())?.label ?? category;
}

const PAGE_SIZE = 20;
// The operations API returns at most 100 rows per request (notification-operations.ts).
const SERVER_PAGE_LIMIT = 100;

type Operation = {
  id: string;
  channel: string;
  status: string;
  category: string;
  recipientDisplay: string | null;
  templateKey: string | null;
  sourceType: string | null;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  sentAt: string | null;
  failedAt: string | null;
  errorMsg: string | null;
  createdAt: string;
  incident: { id: string; title: string } | null;
  lastAttempt: { outcome: string; latencyMs: number; startedAt: string } | null;
};

type OperationsResponse = {
  notifications: Operation[];
  stats: {
    byStatus: Record<string, number>;
    byCategory: Record<string, number>;
  };
  pagination: { nextCursor: string | null; hasMore: boolean };
};

function getChannelIcon(channel: string) {
  switch (channel.toUpperCase()) {
    case 'EMAIL':
      return <SmtpLogo size={14} />;
    case 'SMS':
    case 'VOICE':
      return <TwilioLogo size={14} />;
    case 'PUSH':
      return <WebPushLogo size={14} />;
    case 'WHATSAPP':
      return <WhatsAppLogo size={14} />;
    case 'SLACK':
      return <SlackLogo className="h-3.5 w-3.5 shrink-0" />;
    case 'MICROSOFT_TEAMS':
    case 'TEAMS':
      return <MicrosoftTeamsLogo className="h-3.5 w-3.5 shrink-0" />;
    case 'WEBHOOK':
    default:
      return <Radio className="h-3.5 w-3.5 text-amber-500" />;
  }
}

function formatTimestamp(value: string | null) {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export default function NotificationOperations({
  canRetry,
  autoRefresh = false,
  initialStatus = 'all',
  onStatsChange,
}: Props) {
  const [rows, setRows] = useState<Operation[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [channel, setChannel] = useState('all');
  const [status, setStatus] = useState(initialStatus);
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [bulkRetrying, setBulkRetrying] = useState(false);
  const [confirmBulkRetry, setConfirmBulkRetry] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [page, setPage] = useState(1);
  const requestSequence = useRef(0);

  // Sync status from parent (Overview card click)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- parent overview card drives the status filter; the user can still change it locally
    setStatus(initialStatus);
    setPage(1);
  }, [initialStatus]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  const loadedExtraPages = useRef(false);
  const fetchOperations = useCallback(
    async (nextCursor?: string) => {
      const sequence = ++requestSequence.current;
      if (nextCursor) setLoadingMore(true);
      else setLoading(true);
      setError('');
      const params = new URLSearchParams({ limit: String(SERVER_PAGE_LIMIT) }); // page client-side
      if (channel !== 'all') params.set('channel', channel);
      if (status !== 'all') params.set('status', status);
      if (category !== 'all') params.set('category', category);
      if (debouncedQuery) params.set('q', debouncedQuery);
      if (from) params.set('from', new Date(`${from}T00:00:00`).toISOString());
      if (to) params.set('to', new Date(`${to}T23:59:59.999`).toISOString());
      if (nextCursor) params.set('cursor', nextCursor);

      try {
        const response = await fetch(`/api/admin/notifications/operations?${params}`, {
          cache: 'no-store',
        });
        const body = (await response.json()) as OperationsResponse & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Unable to load delivery operations');
        if (sequence !== requestSequence.current) return;
        setRows(current => (nextCursor ? [...current, ...body.notifications] : body.notifications));
        loadedExtraPages.current = Boolean(nextCursor);
        onStatsChange?.(body.stats.byStatus || {});
        setCursor(body.pagination.nextCursor);
        setHasMore(body.pagination.hasMore);
      } catch (caught) {
        if (sequence !== requestSequence.current) return;
        const message =
          caught instanceof Error ? caught.message : 'Unable to load delivery operations';
        setError(message);
        logger.error('settings.notification_operations.load_failed', { error: message });
      } finally {
        if (sequence === requestSequence.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [category, channel, debouncedQuery, from, onStatsChange, status, to]
  );

  // Reset to page 1 when filters change
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- filters change in many handlers (and via the debounced query); resetting here keeps one source of truth
    setPage(1);
  }, [channel, status, category, debouncedQuery, from, to]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on filter change; loading state is set before the request starts
    void fetchOperations();
  }, [fetchOperations]);

  // External auto-refresh polling — driven by parent's toggle
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = window.setInterval(() => {
      // A hidden tab need not poll, and a refresh would drop the pages loaded with "Load more".
      if (document.visibilityState === 'hidden' || loadedExtraPages.current) return;
      void fetchOperations();
    }, 15000);
    return () => window.clearInterval(interval);
  }, [autoRefresh, fetchOperations]);

  const retry = async (id: string) => {
    setRetryingId(id);
    setError('');
    try {
      const response = await fetch(`/api/admin/notifications/operations/${id}/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error || 'Unable to requeue notification');
      await fetchOperations();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to requeue notification');
    } finally {
      setRetryingId(null);
    }
  };

  const applyDatePreset = (preset: 'today' | '7d' | '30d') => {
    const today = new Date();
    const toStr = today.toISOString().slice(0, 10);
    let fromStr = toStr;
    if (preset === '7d') {
      const d = new Date(today);
      d.setDate(d.getDate() - 6);
      fromStr = d.toISOString().slice(0, 10);
    } else if (preset === '30d') {
      const d = new Date(today);
      d.setDate(d.getDate() - 29);
      fromStr = d.toISOString().slice(0, 10);
    }
    if (from === fromStr && to === toStr) {
      setFrom('');
      setTo('');
    } else {
      setFrom(fromStr);
      setTo(toStr);
    }
  };

  const sortedRows = [...rows].sort((a, b) => {
    let av: string | number = '';
    let bv: string | number = '';
    if (sortBy === 'createdAt') {
      av = a.createdAt || '';
      bv = b.createdAt || '';
    } else if (sortBy === 'channel') {
      av = a.channel;
      bv = b.channel;
    } else if (sortBy === 'status') {
      av = a.status;
      bv = b.status;
    } else if (sortBy === 'attempts') {
      av = a.attempts;
      bv = b.attempts;
    }
    if (av < bv) return sortDir === 'asc' ? -1 : 1;
    if (av > bv) return sortDir === 'asc' ? 1 : -1;
    return 0;
  });

  // Paginate the sorted rows
  const totalCount = sortedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const pagedRows = sortedRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const bulkRetry = async () => {
    const failedRows = rows.filter(r => r.status === 'FAILED');
    if (failedRows.length === 0) return;
    setBulkRetrying(true);
    setError('');
    try {
      // fetch resolves on 4xx/5xx (an expired row answers 409), so read each response.
      // A few at a time: hundreds of exhausted rows must not become hundreds of concurrent requests.
      const outcomes: Array<string | null> = [];
      for (let i = 0; i < failedRows.length; i += BULK_RETRY_CONCURRENCY) {
        outcomes.push(
          ...(await Promise.all(
            failedRows.slice(i, i + BULK_RETRY_CONCURRENCY).map(r =>
              fetch(`/api/admin/notifications/operations/${r.id}/retry`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
              })
                .then(async response =>
                  response.ok
                    ? null
                    : (((await response.json().catch(() => null)) as { error?: string } | null)
                        ?.error ?? 'Unable to requeue notification')
                )
                .catch(() => 'Unable to requeue notification')
            )
          ))
        );
      }
      const refusals = outcomes.filter((reason): reason is string => reason !== null);
      const failedCount = refusals.length;
      // fetchOperations clears the error banner, so report only after the reload.
      await fetchOperations();
      if (failedCount > 0) {
        setError(
          `${failedCount} of ${outcomes.length} retries could not be requeued. ${refusals[0]} The rest were requeued.`
        );
      } else {
        toast.success(`Requeued ${outcomes.length} failed notifications.`);
      }
    } finally {
      setBulkRetrying(false);
    }
  };

  const exportCsv = async () => {
    setIsExporting(true);
    try {
      // Start from what we already have, then fetch remaining pages if hasMore
      let allRows = [...rows];
      let nextPageCursor = cursor;
      let morePages = hasMore;

      while (morePages && nextPageCursor) {
        const params = new URLSearchParams({ limit: String(SERVER_PAGE_LIMIT) });
        if (channel !== 'all') params.set('channel', channel);
        if (status !== 'all') params.set('status', status);
        if (category !== 'all') params.set('category', category);
        if (debouncedQuery) params.set('q', debouncedQuery);
        if (from) params.set('from', new Date(`${from}T00:00:00`).toISOString());
        if (to) params.set('to', new Date(`${to}T23:59:59.999`).toISOString());
        params.set('cursor', nextPageCursor);

        const response = await fetch(`/api/admin/notifications/operations?${params}`, {
          cache: 'no-store',
        });
        if (!response.ok) {
          throw new Error(`Export fetch failed with status ${response.status}`);
        }
        const body = await response.json();
        allRows = [...allRows, ...body.notifications];
        nextPageCursor = body.pagination.nextCursor;
        morePages = body.pagination.hasMore;
      }

      // exportToCsv neutralises spreadsheet formulas (=, +, -, @) in untrusted cells such as incident titles.
      exportToCsv(
        `notification-operations-${new Date().toISOString().slice(0, 10)}`,
        [
          { header: 'ID', accessor: r => r.id },
          { header: 'Channel', accessor: r => r.channel },
          { header: 'Status', accessor: r => r.status },
          { header: 'Category', accessor: r => r.category },
          { header: 'Template', accessor: r => r.templateKey || '' },
          { header: 'Destination', accessor: r => r.recipientDisplay || '' },
          { header: 'Source', accessor: r => r.incident?.title || r.sourceType || '' },
          { header: 'Attempts', accessor: r => r.attempts },
          { header: 'Latency(ms)', accessor: r => r.lastAttempt?.latencyMs ?? '' },
          { header: 'Timestamp', accessor: r => r.createdAt },
          { header: 'Error', accessor: r => r.errorMsg || '' },
        ],
        allRows
      );
      toast.success(`Exported ${allRows.length} notification operations to CSV.`);
    } catch (err) {
      logger.error('notification_operations.export_failed', { error: String(err) });
      toast.error('Export failed; no file was generated.');
    } finally {
      setIsExporting(false);
    }
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
    setPage(1);
  };

  // Load next batch from API if we've paged to the end of the current batch
  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    if (nextPage === totalPages && hasMore && cursor) {
      void fetchOperations(cursor);
    }
  };

  const hasActiveFilters =
    channel !== 'all' ||
    status !== 'all' ||
    category !== 'all' ||
    Boolean(query.trim()) ||
    Boolean(from) ||
    Boolean(to);

  const resetFilters = () => {
    setChannel('all');
    setStatus('all');
    setCategory('all');
    setQuery('');
    setDebouncedQuery('');
    setFrom('');
    setTo('');
    setPage(1);
  };

  return (
    <div className="space-y-0">
      {/* Filters & Operations Table Card */}
      <Card className="border-border/80 shadow-2xs bg-card overflow-hidden">
        <CardHeader className="p-4 sm:p-5 pb-4 border-b border-border/60">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-primary" />
                <span>Delivery Telemetry &amp; Queue Log</span>
                <HelpHint
                  title="About this delivery log"
                  label="About Delivery Telemetry & Queue Log"
                >
                  Inspect recent outbound alerts across Email, SMS, Push, Slack, Teams, and
                  Webhooks. Failed rows show the provider reason and can be safely requeued with one
                  click.
                </HelpHint>
              </CardTitle>
              <CardDescription className="text-xs mt-0.5">
                Inspect delivery attempts, troubleshoot provider errors, and retry failed alerts.
              </CardDescription>
            </div>

            <div className="flex items-center gap-2 self-end lg:self-auto flex-wrap">
              {canRetry && status === 'FAILED' && rows.some(r => r.status === 'FAILED') && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmBulkRetry(true)}
                  disabled={bulkRetrying}
                  className="text-xs font-semibold h-8 gap-1.5 border-rose-500/30 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400"
                >
                  {bulkRetrying ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  Retry All Failed
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={exportCsv}
                disabled={rows.length === 0 || isExporting}
                className="text-xs font-semibold h-8 gap-1.5 border-border/80 hover:bg-accent"
              >
                {isExporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {isExporting ? 'Exporting...' : 'Export CSV'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void fetchOperations()}
                disabled={loading}
                className="text-xs font-semibold h-8 gap-1.5 border-border/80 hover:bg-accent"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            </div>
          </div>

          {/* Filter Toolbar */}
          <div className="space-y-2.5 pt-3">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  aria-label="Search delivery operations"
                  className="h-9 pl-8 text-xs sm:text-sm"
                  placeholder="Search source, incident, or masked recipient..."
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:flex lg:shrink-0 lg:items-center">
                <div className="lg:w-[146px]">
                  <Select value={channel} onValueChange={setChannel}>
                    <SelectTrigger aria-label="Filter by channel" className="h-9 text-xs">
                      <SelectValue placeholder="All Channels" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Channels</SelectItem>
                      {CHANNEL_OPTIONS.map(opt => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="lg:w-[142px]">
                  <Select
                    value={status}
                    onValueChange={v => {
                      setStatus(v);
                      setPage(1);
                    }}
                  >
                    <SelectTrigger aria-label="Filter by status" className="h-9 text-xs">
                      <SelectValue placeholder="All Statuses" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Statuses</SelectItem>
                      {STATUS_OPTIONS.map(opt => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="lg:w-[148px]">
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger aria-label="Filter by category" className="h-9 text-xs">
                      <SelectValue placeholder="All Categories" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Categories</SelectItem>
                      {CATEGORY_OPTIONS.map(opt => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'today', label: 'Today', days: 0 },
                  { id: '7d', label: 'Last 7d', days: 6 },
                  { id: '30d', label: 'Last 30d', days: 29 },
                ].map(preset => {
                  const todayStr = new Date().toISOString().slice(0, 10);
                  let expectedFrom = todayStr;
                  if (preset.days > 0) {
                    const d = new Date();
                    d.setDate(d.getDate() - preset.days);
                    expectedFrom = d.toISOString().slice(0, 10);
                  }
                  const isActive = from === expectedFrom && to === todayStr;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyDatePreset(preset.id as 'today' | '7d' | '30d')}
                      className={`h-8 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                        isActive
                          ? 'border-primary/40 bg-primary/10 text-primary'
                          : 'border-border/80 bg-background text-muted-foreground hover:border-border hover:text-foreground'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                <div className="flex items-center gap-1.5">
                  <Input
                    aria-label="From date"
                    type="date"
                    className="h-8 w-[142px] text-xs"
                    value={from}
                    onChange={event => setFrom(event.target.value)}
                  />
                  <span className="text-xs text-muted-foreground">to</span>
                  <Input
                    aria-label="To date"
                    type="date"
                    className="h-8 w-[142px] text-xs"
                    value={to}
                    onChange={event => setTo(event.target.value)}
                  />
                </div>
              </div>

              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={resetFilters}
                  className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="h-3 w-3" />
                  Clear filters
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {error && (
            <div className="p-4 border-b border-border/60">
              <Alert variant="destructive" className="py-2.5">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle className="text-xs font-bold">Telemetry Unavailable</AlertTitle>
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            </div>
          )}

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-b border-border/60 hover:bg-transparent bg-muted/30">
                  <TableHead className="text-xs font-bold text-foreground py-3">
                    <span className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => toggleSort('status')}
                        className="inline-flex items-center gap-1 hover:text-primary transition-colors"
                      >
                        Status <ArrowUpDown className="h-3 w-3" />
                      </button>
                      <HelpHint
                        title="Delivery status meaning"
                        label="About delivery status column"
                      >
                        <strong>Accepted:</strong> Received by provider. <strong>Delivered:</strong>{' '}
                        Confirmed received. <strong>Pending:</strong> Queued for retry.{' '}
                        <strong>Failed:</strong> Reached max attempts.
                      </HelpHint>
                    </span>
                  </TableHead>
                  <TableHead className="text-xs font-bold text-foreground py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('channel')}
                      className="inline-flex items-center gap-1 hover:text-primary transition-colors"
                    >
                      Channel &amp; Category <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead className="text-xs font-bold text-foreground py-3">
                    <span className="inline-flex items-center gap-1">
                      <span>Masked Destination</span>
                      <HelpHint title="Privacy protection" label="About masked destinations">
                        Addresses and phone numbers are masked automatically in telemetry logs so
                        personally identifiable information stays protected.
                      </HelpHint>
                    </span>
                  </TableHead>
                  <TableHead className="text-xs font-bold text-foreground py-3">
                    Trigger Source
                  </TableHead>
                  <TableHead className="text-xs font-bold text-foreground py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('attempts')}
                      className="inline-flex items-center gap-1 hover:text-primary transition-colors"
                    >
                      Attempts &amp; Latency <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead className="text-xs font-bold text-foreground py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('createdAt')}
                      className="inline-flex items-center gap-1 hover:text-primary transition-colors"
                    >
                      Timestamp <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  {canRetry && (
                    <TableHead className="text-xs font-bold text-foreground py-3 text-right">
                      Action
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={canRetry ? 7 : 6} className="h-36 text-center">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <Loader2 className="h-5 w-5 animate-spin text-primary" />
                        <span className="text-xs text-muted-foreground">
                          Loading delivery telemetry...
                        </span>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : pagedRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={canRetry ? 7 : 6} className="h-44 text-center">
                      <div className="mx-auto flex max-w-sm flex-col items-center justify-center gap-2 text-muted-foreground">
                        <Activity className="h-5 w-5 opacity-40" />
                        <p className="text-xs font-semibold text-foreground">
                          {hasActiveFilters
                            ? 'No deliveries match these filters'
                            : 'No notifications dispatched yet'}
                        </p>
                        <p className="text-2xs">
                          {hasActiveFilters
                            ? 'Try broadening your search, status, channel, or date range.'
                            : 'Once incidents page responders or status updates go out, every attempt appears here.'}
                        </p>
                        <div className="pt-1">
                          {hasActiveFilters ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={resetFilters}
                              className="h-8 gap-1.5 text-xs"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Clear filters
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              asChild
                              className="h-8 gap-1.5 text-xs"
                            >
                              <Link href="/settings/notifications">
                                <BellRing className="h-3.5 w-3.5" />
                                Configure Providers
                              </Link>
                            </Button>
                          )}
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  pagedRows.map(row => {
                    const isDelivered = row.status === 'DELIVERED';
                    const isAccepted = row.status === 'SENT';
                    const isPending = row.status === 'PENDING';
                    const isFailed = row.status === 'FAILED';

                    return (
                      <TableRow
                        key={row.id}
                        className="border-b border-border/40 hover:bg-muted/30"
                      >
                        <TableCell className="py-3">
                          {isDelivered ? (
                            <Badge
                              variant="outline"
                              className="text-2xs font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 inline-flex items-center gap-1"
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              {row.status}
                            </Badge>
                          ) : isAccepted ? (
                            <Badge
                              variant="outline"
                              className="border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400 font-semibold"
                            >
                              Accepted
                            </Badge>
                          ) : isPending ? (
                            <Badge
                              variant="outline"
                              className="text-2xs font-bold uppercase tracking-wider bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 inline-flex items-center gap-1"
                            >
                              <Clock3 className="h-3 w-3 animate-pulse" />
                              {row.status}
                            </Badge>
                          ) : isFailed ? (
                            <Badge
                              variant="outline"
                              className="text-2xs font-bold uppercase tracking-wider bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20 inline-flex items-center gap-1"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              {row.status}
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="text-2xs font-bold uppercase tracking-wider bg-muted text-muted-foreground border-border/80"
                            >
                              {row.status}
                            </Badge>
                          )}
                        </TableCell>

                        <TableCell className="py-2.5">
                          <div className="flex items-center gap-1.5">
                            {getChannelIcon(row.channel)}
                            <span className="text-xs font-bold text-foreground">
                              {formatChannelLabel(row.channel)}
                            </span>
                          </div>
                          <div className="text-2xs text-muted-foreground flex items-center gap-1 mt-0.5">
                            <span>{formatCategoryLabel(row.category)}</span>
                            <span>·</span>
                            <code className="text-2xs font-mono bg-muted/60 px-1 rounded border border-border/40">
                              {row.templateKey || 'direct_dispatch'}
                            </code>
                          </div>
                          {row.errorMsg && (
                            <div
                              className="mt-1 max-w-xs truncate text-2xs text-rose-600 dark:text-rose-400 bg-rose-500/10 px-1.5 py-0.5 rounded border border-rose-500/20 flex items-center gap-1"
                              title={row.errorMsg}
                            >
                              <AlertTriangle className="h-3 w-3 shrink-0 text-rose-500" />
                              <span className="truncate">{row.errorMsg}</span>
                            </div>
                          )}
                        </TableCell>

                        <TableCell className="font-mono text-xs py-2.5 whitespace-nowrap">
                          <span className="bg-muted/50 text-foreground px-2 py-0.5 rounded-md border border-border/50 text-2xs inline-block">
                            {row.recipientDisplay || 'Encrypted Recipient'}
                          </span>
                        </TableCell>

                        <TableCell className="py-2.5">
                          {row.incident ? (
                            <Link
                              href={`/incidents/${row.incident.id}`}
                              className="text-xs font-semibold text-foreground hover:text-primary transition-colors flex items-center gap-1 max-w-xs truncate"
                            >
                              <span className="truncate">{row.incident.title}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                            </Link>
                          ) : (
                            <div className="max-w-xs truncate text-xs font-semibold text-foreground">
                              {row.sourceType || 'System Event'}
                            </div>
                          )}
                          <div className="text-2xs text-muted-foreground">
                            {row.sourceType || 'Internal Trigger'}
                          </div>
                        </TableCell>

                        <TableCell className="py-2.5">
                          <div className="text-xs font-mono tabular-nums font-semibold text-foreground">
                            {row.attempts} / {row.maxAttempts}
                          </div>
                          {row.lastAttempt && (
                            <div className="text-2xs text-muted-foreground font-mono">
                              {row.lastAttempt.latencyMs}ms latency
                            </div>
                          )}
                        </TableCell>

                        <TableCell className="whitespace-nowrap text-xs py-2.5 text-muted-foreground">
                          <div>{formatTimestamp(row.createdAt)}</div>
                          {row.status === 'PENDING' && (
                            <div className="text-2xs text-amber-600 dark:text-amber-400">
                              Next: {formatTimestamp(row.nextAttemptAt)}
                            </div>
                          )}
                        </TableCell>

                        {canRetry && (
                          <TableCell className="text-right py-2.5">
                            {(row.status === 'FAILED' || row.status === 'UNKNOWN') && (
                              <Button
                                variant="outline"
                                size="sm"
                                title={
                                  row.status === 'UNKNOWN'
                                    ? 'Delivery outcome is unconfirmed; requeueing may send a duplicate.'
                                    : undefined
                                }
                                disabled={retryingId === row.id}
                                onClick={() => void retry(row.id)}
                                className="h-7 text-xs font-semibold gap-1 border-rose-500/30 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400"
                              >
                                {retryingId === row.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="h-3 w-3" />
                                )}
                                Requeue
                              </Button>
                            )}
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {/* Pagination footer */}
          {!loading && totalCount > 0 && (
            <TablePaginationFooter
              page={page}
              pageSize={PAGE_SIZE}
              totalCount={totalCount}
              totalIsLowerBound={hasMore}
              onPageChange={handlePageChange}
            />
          )}

          {/* Load more from API if there are additional cursor pages */}
          {hasMore && cursor && !loading && page === totalPages && (
            <div className="flex justify-center border-t border-border/60 py-3">
              <Button
                variant="outline"
                size="sm"
                disabled={loadingMore}
                onClick={() => void fetchOperations(cursor)}
                className="text-xs font-semibold gap-1.5 border-border/80"
              >
                {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Load More from Server
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      <ConfirmDialog
        isOpen={confirmBulkRetry}
        title="Retry all failed notifications?"
        message={`Requeue ${rows.filter(r => r.status === 'FAILED').length} failed notification(s) for another delivery attempt. Recipients may receive them now.`}
        confirmText="Retry all"
        cancelText="Cancel"
        variant="warning"
        onConfirm={() => {
          setConfirmBulkRetry(false);
          void bulkRetry();
        }}
        onCancel={() => setConfirmBulkRetry(false)}
      />
    </div>
  );
}
