'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Gauge,
  Loader2,
  PauseCircle,
  PlayCircle,
  ServerCog,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Switch } from '@/components/ui/shadcn/switch';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import HelpHint from '@/components/settings/authentication/HelpHint';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/shadcn/card';

type Capacity = {
  provider?: string;
  channel: string;
  configuredRatePerSecond: number;
  effectiveRatePerSecond: number;
  bulkRatePerSecond: number;
  maxInFlight: number;
  bulkMaxInFlight?: number;
  adaptiveBackpressure: boolean;
  bulkShare?: number;
  mode?: string;
  source?: string;
  revision?: number | null;
};

type Runtime = {
  bulkQueueLowWatermark: number;
  bulkQueueHighWatermark: number;
  defaultBulkSharePercent: number;
  adaptiveBackpressure: boolean;
  revision: number;
  updatedAt: string;
} | null;

type Watermarks = {
  low: number;
  high: number;
  source: string;
  revision: number | null;
  defaultBulkSharePercent?: number;
  adaptiveBackpressure?: boolean;
};

type QueueHealth = {
  depth: number;
  low: number;
  high: number;
  source: string;
  revision: number | null;
  state: 'NORMAL' | 'PAUSED';
  hasCapacity: boolean;
} | null;

const QUEUE_PRESETS = [
  {
    id: 'standard',
    label: 'Safe Default',
    desc: '5k / 25k · 80%',
    low: '5000',
    high: '25000',
    share: 80,
  },
  {
    id: 'conservative',
    label: 'Strict Guard',
    desc: '1.5k / 8k · 60%',
    low: '1500',
    high: '8000',
    share: 60,
  },
  {
    id: 'high',
    label: 'High Volume',
    desc: '10k / 50k · 85%',
    low: '10000',
    high: '50000',
    share: 85,
  },
] as const;

export default function NotificationCapacityOverview({
  capacities,
  workerCount,
  campaigns,
  initialPaused,
  paused: controlledPaused,
  onPausedChange,
  hideSummaryCards = false,
  canManage,
  watermarks,
  runtime,
  queueHealth,
}: {
  capacities: Capacity[];
  workerCount: number;
  campaigns: Array<{
    id: string;
    sourceType: string;
    status: string;
    materializedTargets: number;
    completedTargets: number;
    failedTargets: number;
  }>;
  initialPaused: boolean;
  paused?: boolean;
  onPausedChange?: (nextPaused: boolean) => void;
  hideSummaryCards?: boolean;
  canManage: boolean;
  watermarks?: Watermarks;
  runtime?: Runtime;
  queueHealth?: QueueHealth;
}) {
  const [localPaused, setLocalPaused] = useState(initialPaused);
  const paused = controlledPaused ?? localPaused;
  const setPaused = (next: boolean) => {
    setLocalPaused(next);
    onPausedChange?.(next);
  };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveShare = watermarks?.defaultBulkSharePercent ?? 80;
  const effectiveAdaptive = watermarks?.adaptiveBackpressure ?? true;
  // Lossless ENV takeover: prefill global runtime form from current effective (ENV) so first save
  // persists effective bulkShare/adaptive rather than the hard-coded 80/true defaults.
  const [low, setLow] = useState<string>(
    runtime ? String(runtime.bulkQueueLowWatermark) : watermarks ? String(watermarks.low) : '5000'
  );
  const [high, setHigh] = useState<string>(
    runtime
      ? String(runtime.bulkQueueHighWatermark)
      : watermarks
        ? String(watermarks.high)
        : '25000'
  );
  const [defaultShare, setDefaultShare] = useState<number>(
    runtime?.defaultBulkSharePercent ?? effectiveShare
  );
  const [adaptive, setAdaptive] = useState<boolean>(
    runtime?.adaptiveBackpressure ?? effectiveAdaptive
  );
  const [currentRevision, setCurrentRevision] = useState<number | null>(
    runtime?.revision ?? watermarks?.revision ?? null
  );
  const [runtimeSaving, setRuntimeSaving] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [runtimeSuccess, setRuntimeSuccess] = useState(false);

  const sourceLabel = (source?: string) => {
    if (source === 'DATABASE') return 'Saved';
    if (source === 'ENV') return 'Env var';
    return 'Default';
  };

  const sourceBadge = (source?: string) => {
    if (!source) return null;
    const variant = source === 'DATABASE' ? 'secondary' : 'outline';
    return (
      <Badge variant={variant as never} className="text-2xs font-semibold">
        {sourceLabel(source)}
      </Badge>
    );
  };

  const togglePause = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/notifications/capacity', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bulkPaused: !paused }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || 'Capacity update failed');
      setPaused(!paused);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Capacity update failed');
    } finally {
      setSaving(false);
    }
  };

  const saveRuntime = async () => {
    setRuntimeSaving(true);
    setRuntimeError(null);
    setRuntimeSuccess(false);
    const parsedLow = Number(low);
    const parsedHigh = Number(high);
    if (!Number.isSafeInteger(parsedLow) || parsedLow < 100 || parsedLow > 1_000_000) {
      setRuntimeError('Low watermark must be 100–1,000,000');
      setRuntimeSaving(false);
      return;
    }
    if (!Number.isSafeInteger(parsedHigh) || parsedHigh < 1_000 || parsedHigh > 1_000_000) {
      setRuntimeError('High watermark must be 1,000–1,000,000');
      setRuntimeSaving(false);
      return;
    }
    if (parsedHigh < parsedLow) {
      setRuntimeError('High watermark must be >= low watermark');
      setRuntimeSaving(false);
      return;
    }
    if (!Number.isInteger(defaultShare) || defaultShare < 5 || defaultShare > 95) {
      setRuntimeError('Default bulk share must be 5–95%');
      setRuntimeSaving(false);
      return;
    }
    try {
      const res = await fetch('/api/admin/notifications/capacity', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bulkQueueLowWatermark: parsedLow,
          bulkQueueHighWatermark: parsedHigh,
          defaultBulkSharePercent: defaultShare,
          adaptiveBackpressure: adaptive,
          ...(currentRevision != null ? { revision: currentRevision } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        data?: { revision?: number; updatedAt?: string };
      } & {
        revision?: number;
        updatedAt?: string;
      };
      if (!res.ok) throw new Error((body as { error?: string }).error || 'Runtime update failed');
      const updated = (body as { data?: { revision?: number } }).data ?? body;
      if (updated && typeof updated.revision === 'number') setCurrentRevision(updated.revision);
      setRuntimeSuccess(true);
      window.setTimeout(() => setRuntimeSuccess(false), 2500);
    } catch (e) {
      setRuntimeError(e instanceof Error ? e.message : 'Runtime update failed');
    } finally {
      setRuntimeSaving(false);
    }
  };

  const effectiveNote = useMemo(() => {
    const dbCount = capacities.filter(c => c.source === 'DATABASE').length;
    const envCount = capacities.filter(c => c.source === 'ENV').length;
    if (dbCount > 0)
      return `${dbCount} custom saved · ${envCount} from environment · workers sync within ~5s.`;
    if (envCount > 0) return `Using environment settings — save to manage directly in OpsKnight.`;
    return 'Using safe defaults out of the box. Override any channel only if your provider plan requires it.';
  }, [capacities]);

  const activeHighLimit = queueHealth?.high ?? (Number(high) || 25000);
  const fillPercent =
    queueHealth && activeHighLimit > 0
      ? Math.min(100, Math.round((queueHealth.depth / activeHighLimit) * 100))
      : 0;

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!hideSummaryCards && (
        <div className="grid gap-3 md:grid-cols-3">
          <Card className="border-border/80 shadow-2xs">
            <CardHeader className="pb-2">
              <CardDescription>Bulk delivery</CardDescription>
              <CardTitle className="flex items-center gap-2 text-base">
                <Gauge className="h-4 w-4 text-primary" />
                Capacity control
              </CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between">
              <Badge variant={paused ? 'destructive' : 'secondary'}>
                {paused ? 'Paused' : 'Running'}
              </Badge>
              {canManage && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void togglePause()}
                >
                  {paused ? (
                    <PlayCircle className="mr-1.5 h-4 w-4" />
                  ) : (
                    <PauseCircle className="mr-1.5 h-4 w-4" />
                  )}
                  {paused ? 'Resume bulk' : 'Pause bulk'}
                </Button>
              )}
            </CardContent>
          </Card>
          <Card className="border-border/80 shadow-2xs">
            <CardHeader className="pb-2">
              <CardDescription>Active worker leases</CardDescription>
              <CardTitle className="flex items-center gap-2 text-2xl">
                <ServerCog className="h-5 w-5 text-emerald-500" />
                {workerCount}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              Expiring distributed provider reservations
            </CardContent>
          </Card>
          <Card className="border-border/80 shadow-2xs">
            <CardHeader className="pb-2">
              <CardDescription>Recent campaigns</CardDescription>
              <CardTitle className="flex items-center gap-2 text-2xl">
                <Users className="h-5 w-5 text-indigo-500" />
                {campaigns.length}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              Resumable status subscriber fanouts
            </CardContent>
          </Card>
        </div>
      )}

      <Card className="border-border/80 shadow-2xs">
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-sm">
                <span>Bulk Queue Protection</span>
                <HelpHint title="How queue protection works" label="About queue protection">
                  Urgent incident alerts always send right away. These limits only hold back large
                  bulk broadcasts (like status-page emails) if the queue builds up, keeping critical
                  paging fast.
                </HelpHint>
              </CardTitle>
              <CardDescription>
                Choose a quick preset or tune when OpsKnight pauses bulk broadcasts to keep urgent
                incident pages fast.
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              {watermarks ? sourceBadge(watermarks.source) : null}
              <Badge variant="outline" className="text-2xs tabular-nums">
                rev {currentRevision ?? runtime?.revision ?? watermarks?.revision ?? '—'}
              </Badge>
              <HelpHint title="Where these settings come from" label="About queue setting source">
                <strong>Default:</strong> Built-in safe thresholds. <strong>Env var:</strong> Read
                from environment variables. <strong>Saved:</strong> Managed in the OpsKnight
                database (takes effect across workers within ~5 seconds without restarting).
              </HelpHint>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {queueHealth && (
            <div
              className={`rounded-xl border p-3 text-xs space-y-2 ${queueHealth.state === 'PAUSED' ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30' : queueHealth.depth >= queueHealth.high * 0.8 ? 'border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/20' : 'border-border/70 bg-muted/25'}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold tabular-nums text-foreground">
                    {queueHealth.depth.toLocaleString()} pending bulk
                  </span>
                  <span className="text-muted-foreground">
                    · resumes &lt; {queueHealth.low.toLocaleString()} · pauses ≥{' '}
                    {queueHealth.high.toLocaleString()}
                  </span>
                </div>
                <Badge
                  variant={
                    queueHealth.state === 'PAUSED'
                      ? 'destructive'
                      : queueHealth.hasCapacity
                        ? 'secondary'
                        : 'outline'
                  }
                  className="text-2xs font-bold uppercase"
                >
                  {queueHealth.state === 'PAUSED'
                    ? 'Paused (Backpressure)'
                    : queueHealth.hasCapacity
                      ? 'Healthy'
                      : 'Throttled'}
                </Badge>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={`h-full transition-all ${queueHealth.state === 'PAUSED' || !queueHealth.hasCapacity ? 'bg-amber-500' : 'bg-primary'}`}
                  style={{ width: `${Math.max(fillPercent, queueHealth.depth > 0 ? 2 : 0)}%` }}
                />
              </div>
            </div>
          )}

          {canManage ? (
            <div className="rounded-xl border border-border/70 bg-muted/20 p-4 space-y-4">
              {/* 1-Click Presets */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <span>Quick Setup Presets</span>
                  <HelpHint title="Quick presets" label="About quick queue presets">
                    Pick a preset to fill recommended limits automatically, then adjust individual
                    numbers below if needed.
                  </HelpHint>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {QUEUE_PRESETS.map(preset => {
                    const isSelected =
                      low === preset.low && high === preset.high && defaultShare === preset.share;
                    return (
                      <Button
                        key={preset.id}
                        type="button"
                        size="sm"
                        variant={isSelected ? 'default' : 'outline'}
                        onClick={() => {
                          setLow(preset.low);
                          setHigh(preset.high);
                          setDefaultShare(preset.share);
                          setAdaptive(true);
                        }}
                        className="h-7 gap-1.5 text-2xs"
                      >
                        <span className="font-semibold">{preset.label}</span>
                        <span className={isSelected ? 'opacity-80' : 'text-muted-foreground'}>
                          {preset.desc}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="wm-low" className="text-xs font-semibold">
                      Resume bulk below
                    </Label>
                    <HelpHint
                      title="Low watermark (resume threshold)"
                      label="About Resume bulk below threshold"
                    >
                      Once bulk sending pauses due to backlog, the queue must drain below this count
                      before bulk broadcasts start again. Prevents rapid pause/resume flickering.
                    </HelpHint>
                  </div>
                  <Input
                    id="wm-low"
                    inputMode="numeric"
                    value={low}
                    onChange={e => setLow(e.target.value)}
                    className="h-9 text-xs font-mono"
                  />
                  <p className="text-2xs text-muted-foreground">Default: 5,000 messages</p>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="wm-high" className="text-xs font-semibold">
                      Pause bulk at
                    </Label>
                    <HelpHint
                      title="High watermark (pause threshold)"
                      label="About Pause bulk at threshold"
                    >
                      When pending bulk broadcasts hit this number, new bulk fanouts pause
                      automatically while critical incident pages continue sending unobstructed.
                    </HelpHint>
                  </div>
                  <Input
                    id="wm-high"
                    inputMode="numeric"
                    value={high}
                    onChange={e => setHigh(e.target.value)}
                    className="h-9 text-xs font-mono"
                  />
                  <p className="text-2xs text-muted-foreground">Default: 25,000 messages</p>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5">
                      <Label htmlFor="wm-share" className="text-xs font-semibold">
                        Bulk share — {defaultShare}%
                      </Label>
                      <HelpHint title="Critical alert reserve" label="About bulk bandwidth share">
                        Limits bulk broadcasts to {defaultShare}% of each provider&apos;s rate limit
                        so at least <strong>{100 - defaultShare}%</strong> always stays free for
                        urgent incident alerts.
                      </HelpHint>
                    </div>
                  </div>
                  <input
                    id="wm-share"
                    type="range"
                    min={5}
                    max={95}
                    value={defaultShare}
                    onChange={e => setDefaultShare(Number(e.target.value))}
                    className="w-full accent-primary pt-1"
                  />
                  <div className="flex justify-between text-2xs text-muted-foreground">
                    <span>{defaultShare}% bulk</span>
                    <span className="font-medium text-foreground">
                      {100 - defaultShare}% urgent reserve
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
                <div className="flex items-center gap-2 text-xs">
                  <Switch id="wm-adaptive" checked={adaptive} onCheckedChange={setAdaptive} />
                  <Label htmlFor="wm-adaptive" className="font-semibold cursor-pointer">
                    Auto slow-down on rate limits
                  </Label>
                  <HelpHint
                    title="Adaptive backpressure"
                    label="About auto slow-down on rate limits"
                  >
                    Automatically cuts sending speed in half if a provider returns HTTP 429 rate
                    limits or Retry-After headers, then gradually speeds back up when errors stop.
                  </HelpHint>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => void saveRuntime()}
                    disabled={runtimeSaving}
                    className="h-8 text-xs font-semibold"
                  >
                    {runtimeSaving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                    {runtimeSaving ? 'Saving…' : 'Save queue settings'}
                  </Button>
                  {runtimeSuccess && (
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      Saved
                    </span>
                  )}
                </div>
              </div>
              {runtimeError && (
                <Alert variant="destructive" className="py-2">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription className="text-xs">{runtimeError}</AlertDescription>
                </Alert>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Auditor view — runtime is read-only.</p>
          )}
        </CardContent>
      </Card>

      <Card className="border-border/80 shadow-2xs">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-sm">
                <span>Channel Speed Limits</span>
                <HelpHint title="Per-channel speed limits" label="About channel speed limits">
                  Each channel has a safe automatic speed limit out of the box. You only need Custom
                  limits if your provider account (like Twilio or SMTP) enforces a lower
                  requests/sec quota.
                </HelpHint>
              </CardTitle>
              <CardDescription>{effectiveNote}</CardDescription>
            </div>
            {canManage && (
              <Button variant="outline" size="sm" asChild className="h-8 text-xs gap-1.5">
                <Link href="/settings/notifications">
                  Tune provider overrides
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {capacities.map(item => (
            <div
              key={`${item.channel}:${item.provider ?? 'default'}`}
              className="rounded-lg border border-border/70 bg-muted/20 p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <strong className="text-sm truncate">{item.channel}</strong>
                  {item.provider && item.provider !== 'default' && (
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
                      {item.provider}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 flex-wrap shrink-0">
                  {item.mode ? (
                    <Badge variant="outline" className="text-2xs font-semibold">
                      {item.mode === 'AUTO' ? 'Auto' : 'Custom'}
                    </Badge>
                  ) : null}
                  {sourceBadge(item.source)}
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <span className="text-muted-foreground">Max speed</span>
                  <div className="font-bold font-mono">{item.effectiveRatePerSecond}/s</div>
                  {item.effectiveRatePerSecond !== item.configuredRatePerSecond ? (
                    <span className="text-2xs text-muted-foreground">
                      cfg {item.configuredRatePerSecond}/s
                    </span>
                  ) : (
                    <span className="text-2xs text-muted-foreground">
                      {item.adaptiveBackpressure ? 'Adaptive' : 'Fixed'}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-muted-foreground">Bulk cap</span>
                  <div className="font-bold font-mono">{item.bulkRatePerSecond}/s</div>
                  <span className="text-2xs text-muted-foreground">
                    {item.bulkShare != null
                      ? `${Math.round(item.bulkShare * 100)}% bulk`
                      : '80% bulk'}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">In flight</span>
                  <div className="font-bold font-mono">{item.maxInFlight}</div>
                  <span className="text-2xs text-muted-foreground">
                    bulk {item.bulkMaxInFlight ?? '—'}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {campaigns.length > 0 && (
        <Card className="border-border/80 shadow-2xs">
          <CardHeader>
            <CardTitle className="text-sm">Fanout progress</CardTitle>
            <CardDescription>Latest durable subscriber campaigns.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {campaigns.map(campaign => {
              const attempted = campaign.materializedTargets + campaign.failedTargets;
              const percent =
                attempted === 0 ? 0 : Math.round((campaign.completedTargets / attempted) * 100);
              return (
                <div key={campaign.id} className="rounded-lg border border-border/70 p-3">
                  <div className="flex justify-between text-sm">
                    <span>{campaign.sourceType.replaceAll('_', ' ')}</span>
                    <Badge variant="outline">{campaign.status}</Badge>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary"
                      style={{ width: `${Math.min(100, percent)}%` }}
                    />
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {campaign.materializedTargets} queued · {campaign.completedTargets} delivered ·{' '}
                    {campaign.failedTargets} failed
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
