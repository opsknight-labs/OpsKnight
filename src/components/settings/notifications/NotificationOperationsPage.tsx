'use client';

import { useCallback, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  FlaskConical,
  Gauge,
  Layers,
  Loader2,
  PauseCircle,
  PlayCircle,
  ServerCog,
  ShieldCheck,
  Users,
  Wrench,
} from 'lucide-react';
import Link from 'next/link';
import { notify as toast } from '@/lib/toast';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { Label } from '@/components/ui/shadcn/label';
import { Switch } from '@/components/ui/shadcn/switch';
import DetailTabs, { DetailTabContent } from '@/components/ui/DetailTabs';
import NotificationCapacityOverview from '@/components/settings/NotificationCapacityOverview';
import ProviderCapacitySettings from '@/components/settings/ProviderCapacitySettings';
import NotificationOperations from '@/components/settings/NotificationOperations';
import DeliveryStatusCards from '@/components/settings/notifications/DeliveryStatusCards';
import HelpHint from '@/components/settings/authentication/HelpHint';

// ─── Types (mirrors page.tsx) ─────────────────────────────────────────────────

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

type SubscriptionState = {
  state: string;
  _count: { _all: number };
};

type FeedbackType = {
  eventType: string;
  count: number;
};

type Campaign = {
  id: string;
  sourceType: string;
  status: string;
  materializedTargets: number;
  completedTargets: number;
  failedTargets: number;
};

export type ConfiguredSummary = {
  email: string[];
  sms: string[];
  push: boolean;
};

export type NotificationOperationsPageProps = {
  capacities: Capacity[];
  workerCount: number;
  campaigns: Campaign[];
  initialPaused: boolean;
  canManage: boolean;
  watermarks: Watermarks;
  runtime: Runtime;
  queueHealth: QueueHealth;
  subscriptionStates: SubscriptionState[];
  feedbackTypes: FeedbackType[];
  configuredSummary?: ConfiguredSummary;
  userRole: 'ADMIN' | 'AUDITOR';
};

function formatSubscriptionLabel(state: string): { label: string; hint: string } {
  switch (state.toUpperCase()) {
    case 'ACTIVE':
      return { label: 'Active Subscribers', hint: 'Verified and receiving updates' };
    case 'PENDING':
      return { label: 'Awaiting Verification', hint: 'Confirmation link not clicked yet' };
    case 'UNSUBSCRIBED':
      return { label: 'Unsubscribed', hint: 'Opted out of status emails' };
    default:
      return { label: state.toLowerCase(), hint: 'Subscription state' };
  }
}

function formatChannelName(channel: string): string {
  switch (channel.toUpperCase()) {
    case 'EMAIL':
      return 'Email';
    case 'SMS':
      return 'SMS';
    case 'WHATSAPP':
      return 'WhatsApp';
    case 'PUSH':
      return 'Web Push';
    case 'VOICE':
      return 'Voice';
    case 'SLACK':
      return 'Slack';
    case 'WEBHOOK':
      return 'Webhook';
    default:
      return channel;
  }
}

// ─── Summary strip ─────────────────────────────────────────────────────────────

function SummaryStrip({
  queueHealth,
  workerCount,
  paused,
  onTogglePause,
  savingPause,
  canManage,
  autoRefresh,
  onAutoRefreshChange,
}: {
  queueHealth: QueueHealth;
  workerCount: number;
  paused: boolean;
  onTogglePause: () => Promise<void>;
  savingPause: boolean;
  canManage: boolean;
  autoRefresh: boolean;
  onAutoRefreshChange: (v: boolean) => void;
}) {
  const queueStateColor =
    queueHealth?.state === 'PAUSED' || paused
      ? 'text-amber-600 dark:text-amber-400'
      : queueHealth?.hasCapacity
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-rose-600 dark:text-rose-400';

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-muted/40 border border-border/80 px-4 py-3 text-xs">
      {/* Left: telemetry strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-muted-foreground">
        {/* Queue depth */}
        {queueHealth && (
          <div className="flex items-center gap-1.5">
            <Gauge className="h-3.5 w-3.5 shrink-0" />
            <span>
              Queue:{' '}
              <strong className={`font-bold tabular-nums ${queueStateColor}`}>
                {queueHealth.depth.toLocaleString()}
              </strong>{' '}
              pending
            </span>
            <Badge
              variant="outline"
              className={`text-2xs font-bold uppercase tracking-wider ${
                queueHealth.state === 'PAUSED' || paused
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : queueHealth.hasCapacity
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {paused
                ? 'Bulk paused'
                : queueHealth.state === 'PAUSED'
                  ? 'Backpressure'
                  : queueHealth.hasCapacity
                    ? 'Healthy'
                    : 'Throttled'}
            </Badge>
            <HelpHint title="Delivery Queue Status" label="About queue status">
              Notifications currently waiting to be sent. Critical incident pages skip ahead of bulk
              status broadcasts.
            </HelpHint>
          </div>
        )}

        {/* Workers */}
        <div className="flex items-center gap-1.5">
          <ServerCog className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
          <span>
            <strong className="font-bold tabular-nums text-foreground">{workerCount}</strong> active{' '}
            {workerCount === 1 ? 'worker' : 'workers'}
          </span>
          <HelpHint title="Background Delivery Workers" label="About delivery workers">
            Workers claim temporary leases while processing outbound alerts. Idle single-server
            instances show 0 until messages enter the queue.
          </HelpHint>
        </div>

        {/* Bulk pause toggle — admin only */}
        {canManage && (
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={savingPause}
              onClick={() => void onTogglePause()}
              className={`h-7 text-2xs font-bold gap-1 ${
                paused
                  ? 'border-emerald-500/30 hover:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/30 hover:bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              {savingPause ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : paused ? (
                <PlayCircle className="h-3 w-3" />
              ) : (
                <PauseCircle className="h-3 w-3" />
              )}
              {paused ? 'Resume Bulk' : 'Pause Bulk'}
            </Button>
            <HelpHint title="What Pause Bulk does" label="About Pause Bulk button">
              Stops non-urgent bulk broadcasts (like status-page emails) while allowing urgent
              incident pages to continue sending normally.
            </HelpHint>
          </div>
        )}

        {/* Privacy assurance */}
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
          <span>Recipients masked</span>
          <HelpHint title="Built-in Privacy Masking" label="About recipient masking">
            Emails, phone numbers, and error payloads are automatically masked in telemetry logs.
            API keys and credentials are never shown.
          </HelpHint>
        </div>
      </div>

      {/* Right: auto-refresh */}
      <div className="flex items-center gap-2 shrink-0">
        <Label
          htmlFor="notif-ops-autorefresh"
          className="text-2xs text-muted-foreground font-normal cursor-pointer"
        >
          Auto-refresh (15s)
        </Label>
        <Switch
          id="notif-ops-autorefresh"
          checked={autoRefresh}
          onCheckedChange={onAutoRefreshChange}
        />
      </div>
    </div>
  );
}

// ─── Main page component ───────────────────────────────────────────────────────

export default function NotificationOperationsPage({
  capacities,
  workerCount,
  campaigns,
  initialPaused,
  canManage,
  watermarks,
  runtime,
  queueHealth,
  subscriptionStates,
  feedbackTypes,
  configuredSummary,
  userRole,
}: NotificationOperationsPageProps) {
  // Shared auto-refresh state: drives polling in NotificationOperations
  const [autoRefresh, setAutoRefresh] = useState(false);

  // Shared bulk pause state between SummaryStrip and Queue & Capacity controls
  const [paused, setPaused] = useState(initialPaused);
  const [savingPause, setSavingPause] = useState(false);

  // Status filter state shared between Overview cards and Delivery Log
  // When a card is clicked on Overview, we switch to the delivery tab with that status pre-set.
  const [activeStatus, setActiveStatus] = useState('all');

  // Pending stats from the delivery log (updated via callback when data loads)
  const [deliveryStats, setDeliveryStats] = useState<Record<string, number>>({});

  const togglePause = useCallback(async () => {
    setSavingPause(true);
    try {
      const res = await fetch('/api/admin/notifications/capacity', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bulkPaused: !paused }),
      });
      if (res.ok) {
        setPaused(v => !v);
      } else {
        const body = await res.json().catch(() => ({}));
        toast.error(body?.error || `Failed to ${paused ? 'resume' : 'pause'} bulk notifications`);
      }
    } catch {
      toast.error(`Failed to ${paused ? 'resume' : 'pause'} bulk notifications`);
    } finally {
      setSavingPause(false);
    }
  }, [paused]);

  const handleStatusCardClick = useCallback((status: string) => {
    setActiveStatus(status);
    // Switch to delivery log tab so the filter takes effect immediately
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      params.set('tab', 'delivery');
      const qs = params.toString();
      const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
      const currentUrl = `${window.location.pathname}${window.location.search}`;
      if (nextUrl !== currentUrl) {
        window.history.pushState(window.history.state, '', nextUrl);
      }
      // Force DetailTabs to re-read URL on client-triggered tab jump
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    }
  }, []);

  const emailReady = (configuredSummary?.email.length ?? 0) > 0;
  const smsReady = (configuredSummary?.sms.length ?? 0) > 0;
  const pushReady = configuredSummary?.push ?? false;

  const tabs = [
    {
      id: 'overview',
      label: 'Overview',
      icon: <BarChart3 className="h-3.5 w-3.5" />,
    },
    {
      id: 'queue',
      label: 'Queue & Capacity',
      icon: <Gauge className="h-3.5 w-3.5" />,
    },
    {
      id: 'delivery',
      label: 'Delivery Log',
      icon: <Activity className="h-3.5 w-3.5" />,
    },
    {
      id: 'diagnostics',
      label: 'Diagnostics',
      icon: <FlaskConical className="h-3.5 w-3.5" />,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Always-visible summary strip */}
      <SummaryStrip
        queueHealth={queueHealth}
        workerCount={workerCount}
        paused={paused}
        onTogglePause={togglePause}
        savingPause={savingPause}
        canManage={canManage}
        autoRefresh={autoRefresh}
        onAutoRefreshChange={setAutoRefresh}
      />

      {/* Tab navigation */}
      <DetailTabs tabs={tabs} defaultTab="overview" syncWithUrl layout="grid">
        {/* ── Overview ─────────────────────────────────────────────────────── */}
        <DetailTabContent
          value="overview"
          className="space-y-6 focus-visible:outline-hidden data-[state=active]:animate-in data-[state=active]:fade-in-50 data-[state=active]:slide-in-from-bottom-1 data-[state=active]:duration-200"
        >
          {/* Channel Setup & Readiness */}
          {configuredSummary && (
            <section
              aria-labelledby="setup-readiness-heading"
              className="rounded-xl border border-border/80 bg-card p-4 shadow-2xs space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 id="setup-readiness-heading" className="text-sm font-bold tracking-tight">
                    Channel Setup &amp; Readiness
                  </h2>
                  <HelpHint title="Easy 2-Step Setup" label="About channel setup and readiness">
                    <strong>Step 1:</strong> Connect Email, SMS, or Web Push in{' '}
                    <strong>Notification Providers</strong>. <strong>Step 2:</strong> Leave Queue
                    &amp; Capacity on <strong>Safe Default</strong> — OpsKnight handles automatic
                    retries and rate limits for you.
                  </HelpHint>
                </div>
                {canManage && (
                  <Link
                    href="/settings/notifications"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                    {emailReady ? 'Manage providers' : 'Set up providers'}
                  </Link>
                )}
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">Email</div>
                    <div className="truncate text-2xs text-muted-foreground">
                      {emailReady ? configuredSummary.email.join(', ') : 'Not connected yet'}
                    </div>
                  </div>
                  <Badge
                    variant={emailReady ? 'secondary' : 'outline'}
                    className="shrink-0 whitespace-nowrap text-2xs"
                  >
                    {emailReady ? 'Ready' : 'Setup'}
                  </Badge>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">SMS &amp; WhatsApp</div>
                    <div className="truncate text-2xs text-muted-foreground">
                      {smsReady ? configuredSummary.sms.join(', ') : 'Optional'}
                    </div>
                  </div>
                  <Badge
                    variant={smsReady ? 'secondary' : 'outline'}
                    className="shrink-0 whitespace-nowrap text-2xs"
                  >
                    {smsReady ? 'Ready' : 'Optional'}
                  </Badge>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">Web Push</div>
                    <div className="truncate text-2xs text-muted-foreground">
                      {pushReady ? 'VAPID enabled' : 'Optional'}
                    </div>
                  </div>
                  <Badge
                    variant={pushReady ? 'secondary' : 'outline'}
                    className="shrink-0 whitespace-nowrap text-2xs"
                  >
                    {pushReady ? 'Ready' : 'Optional'}
                  </Badge>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">Slack &amp; Webhooks</div>
                    <div className="truncate text-2xs text-muted-foreground">
                      Teams &amp; services
                    </div>
                  </div>
                  <Badge variant="secondary" className="shrink-0 whitespace-nowrap text-2xs">
                    Built-in
                  </Badge>
                </div>
              </div>
            </section>
          )}

          {/* Status metric cards — click to navigate to Delivery Log with filter */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-bold tracking-tight">Delivery Summary</h2>
                <HelpHint title="How delivery statuses work" label="About delivery summary cards">
                  Click any status card below to open the <strong>Delivery Log</strong> filtered to
                  those messages. Click any card&apos;s <strong>i</strong> icon to see what that
                  status means.
                </HelpHint>
              </div>
              <p className="text-xs text-muted-foreground">
                Click any card to filter the Delivery Log.
              </p>
            </div>
            <DeliveryStatusCards
              stats={deliveryStats}
              activeStatus={activeStatus}
              onStatusChange={handleStatusCardClick}
            />
          </div>

          {/* Subscriber deliverability + feedback event stats */}
          {(subscriptionStates.length > 0 || feedbackTypes.length > 0) && (
            <section aria-labelledby="deliverability-heading" className="space-y-3">
              <h2
                id="deliverability-heading"
                className="text-sm font-bold tracking-tight flex items-center gap-2"
              >
                <Users className="h-4 w-4 text-primary" />
                <span>Status Page Subscribers</span>
                <HelpHint
                  title="About Status Page Subscribers"
                  label="About status page subscribers"
                >
                  Shows public Status Page email subscribers by verification state, plus any email
                  bounces or complaints reported by providers in the last 24 hours.
                </HelpHint>
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                {subscriptionStates.map(item => {
                  const formatted = formatSubscriptionLabel(item.state);
                  return (
                    <div key={item.state} className="rounded-xl border bg-card p-4">
                      <p className="text-xs font-semibold text-muted-foreground">
                        {formatted.label}
                      </p>
                      <p className="text-2xl font-bold tabular-nums mt-0.5">{item._count._all}</p>
                      <p className="text-2xs text-muted-foreground mt-0.5">{formatted.hint}</p>
                    </div>
                  );
                })}
                {feedbackTypes.map(item => (
                  <div key={item.eventType} className="rounded-xl border bg-card p-4">
                    <p className="text-xs font-semibold text-muted-foreground">
                      24h {item.eventType.toLowerCase().replaceAll('_', ' ')}
                    </p>
                    <p className="text-2xl font-bold tabular-nums mt-0.5">{item.count}</p>
                    <p className="text-2xs text-muted-foreground mt-0.5">Provider feedback</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Fanout campaign progress */}
          {campaigns.length > 0 && (
            <section aria-labelledby="fanout-heading" className="space-y-3">
              <h2
                id="fanout-heading"
                className="text-sm font-bold tracking-tight flex items-center gap-2"
              >
                <Layers className="h-4 w-4 text-primary" />
                <span>Status Page Broadcasts</span>
                <HelpHint title="About Status Page Broadcasts" label="About status page broadcasts">
                  Tracks bulk notifications sent to verified status-page subscribers during
                  incidents or maintenance updates.
                </HelpHint>
              </h2>
              <div className="space-y-2">
                {campaigns.map(campaign => {
                  const attempted = campaign.materializedTargets + campaign.failedTargets;
                  const percent =
                    attempted === 0 ? 0 : Math.round((campaign.completedTargets / attempted) * 100);
                  return (
                    <div
                      key={campaign.id}
                      className="rounded-lg border border-border/70 bg-card p-3.5"
                    >
                      <div className="flex items-center justify-between text-sm font-medium">
                        <span>{campaign.sourceType.replaceAll('_', ' ')}</span>
                        <Badge variant="outline">{campaign.status}</Badge>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full bg-primary transition-all"
                          style={{ width: `${Math.min(100, percent)}%` }}
                        />
                      </div>
                      <div className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                        {campaign.materializedTargets} queued · {campaign.completedTargets}{' '}
                        delivered · {campaign.failedTargets} failed · {percent}%
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </DetailTabContent>

        {/* ── Queue & Capacity ─────────────────────────────────────────────── */}
        <DetailTabContent
          value="queue"
          className="space-y-6 focus-visible:outline-hidden data-[state=active]:animate-in data-[state=active]:fade-in-50 data-[state=active]:slide-in-from-bottom-1 data-[state=active]:duration-200"
        >
          {!canManage && (
            <div className="flex items-center gap-2 rounded-xl bg-muted/40 border border-border/80 px-4 py-3 text-xs text-muted-foreground">
              <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
              <span>
                <strong className="text-foreground">Auditor read-only view.</strong> Queue settings
                and capacity are visible but cannot be modified.
              </span>
            </div>
          )}

          <NotificationCapacityOverview
            capacities={capacities}
            workerCount={workerCount}
            campaigns={campaigns}
            initialPaused={initialPaused}
            paused={paused}
            onPausedChange={setPaused}
            hideSummaryCards
            canManage={canManage}
            watermarks={watermarks}
            queueHealth={queueHealth}
            runtime={runtime}
          />

          {canManage && (
            <section aria-labelledby="channel-capacity-heading" className="space-y-3">
              <div className="space-y-1">
                <h2
                  id="channel-capacity-heading"
                  className="text-sm font-bold tracking-tight flex items-center gap-1.5"
                >
                  <span>Slack &amp; Webhook Rate Limits</span>
                  <HelpHint
                    title="Slack & Webhook rate limits"
                    label="About Slack and Webhook rate limits"
                  >
                    External Slack workspaces and webhook endpoints enforce burst limits. Leave
                    these on Automatic unless you notice HTTP 429 rate-limit errors in your Delivery
                    Log.
                  </HelpHint>
                </h2>
                <p className="text-xs text-muted-foreground">
                  Protect Slack channels and webhook endpoints from rate-limit bursts.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <ProviderCapacitySettings providerKey="slack" />
                <ProviderCapacitySettings providerKey="webhook" />
              </div>
            </section>
          )}
        </DetailTabContent>

        {/* ── Delivery Log ─────────────────────────────────────────────────── */}
        {/* Kept mounted so the Overview cards get their counts without opening this tab. */}
        <DetailTabContent
          value="delivery"
          forceMount
          className="focus-visible:outline-hidden data-[state=inactive]:hidden data-[state=active]:animate-in data-[state=active]:fade-in-50 data-[state=active]:slide-in-from-bottom-1 data-[state=active]:duration-200"
        >
          <NotificationOperations
            canRetry={canManage}
            autoRefresh={autoRefresh}
            initialStatus={activeStatus}
            onStatsChange={setDeliveryStats}
          />
        </DetailTabContent>

        {/* ── Diagnostics ──────────────────────────────────────────────────── */}
        <DetailTabContent
          value="diagnostics"
          className="space-y-6 focus-visible:outline-hidden data-[state=active]:animate-in data-[state=active]:fade-in-50 data-[state=active]:slide-in-from-bottom-1 data-[state=active]:duration-200"
        >
          {/* Pipeline health check */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold tracking-tight flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-primary" />
              <span>Pipeline Health Check</span>
              <HelpHint title="About Pipeline Health" label="About pipeline health check">
                Quick verification of provider readiness, queue backpressure protection, and active
                worker leases.
              </HelpHint>
            </h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Providers Configured
                  </p>
                  <HelpHint title="Provider configuration" label="About configured providers">
                    Shows how many outbound channels have active providers or built-in routes.
                  </HelpHint>
                </div>
                <p className="mt-1 text-2xl font-bold tabular-nums">{capacities.length}</p>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  {capacities.filter(c => c.source === 'DATABASE').length} custom saved · defaults
                  active
                </p>
              </div>
              <div className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-muted-foreground">Active Workers</p>
                  <HelpHint title="Worker Leases" label="About worker leases">
                    Workers renew short-lived TTL leases and pick up rate-limit updates within ~5
                    seconds.
                  </HelpHint>
                </div>
                <p className="mt-1 text-2xl font-bold tabular-nums">{workerCount}</p>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  Distributed leases · syncs within ~5s
                </p>
              </div>
              {queueHealth && (
                <div className="rounded-xl border bg-card p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-muted-foreground">Queue State</p>
                    <HelpHint title="Queue State" label="About queue state">
                      Reflects whether the queue is currently Healthy, Throttled, or Paused due to
                      backpressure ({queueHealth.low.toLocaleString()} low /{' '}
                      {queueHealth.high.toLocaleString()} high).
                    </HelpHint>
                  </div>
                  <p
                    className={`mt-1 text-2xl font-bold ${
                      queueHealth.state === 'PAUSED' || paused
                        ? 'text-amber-600 dark:text-amber-400'
                        : queueHealth.hasCapacity
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {paused
                      ? 'Bulk paused'
                      : queueHealth.state === 'PAUSED'
                        ? 'Paused'
                        : queueHealth.hasCapacity
                          ? 'Healthy'
                          : 'Throttled'}
                  </p>
                  <p className="text-2xs text-muted-foreground mt-0.5">
                    {queueHealth.depth.toLocaleString()} queued · Rev {queueHealth.revision ?? '—'}
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* Provider feedback events */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold tracking-tight flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary" />
              <span>Provider Feedback — Last 24h</span>
              <HelpHint title="What is Provider Feedback?" label="About 24h provider feedback">
                Bounces, invalid addresses, and spam complaints reported automatically by Email/SMS
                providers so bad destinations are suppressed.
              </HelpHint>
            </h2>
            {feedbackTypes.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                {feedbackTypes.map(item => (
                  <div key={item.eventType} className="rounded-xl border bg-card p-4">
                    <p className="text-xs font-semibold text-muted-foreground capitalize">
                      {item.eventType.toLowerCase().replaceAll('_', ' ')}
                    </p>
                    <p className="text-2xl font-bold tabular-nums mt-0.5">{item.count}</p>
                    <p className="text-2xs text-muted-foreground mt-0.5">
                      Provider feedback events
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-2.5 rounded-xl border border-border/80 bg-card px-4 py-3 text-xs text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                <span>
                  No provider bounces, complaints, or delivery rejections recorded in the last 24
                  hours.
                </span>
              </div>
            )}
          </section>

          {/* Effective Channel Rate Limits */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-bold tracking-tight">Effective Channel Rate Limits</h2>
                <HelpHint
                  title="How Effective Rate Limits Work"
                  label="About effective channel rate limits"
                >
                  Database overrides take priority over Environment variables and Built-in Defaults.
                  Workers pick up changes automatically within ~5 seconds.
                </HelpHint>
              </div>
              <span className="text-2xs text-muted-foreground">
                {userRole === 'ADMIN' ? 'Admin read/write' : 'Auditor read-only'}
              </span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-border/80">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-muted/30 border-b border-border/60">
                    <th className="text-left px-4 py-2.5 font-semibold">Channel</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Provider</th>
                    <th className="text-left px-4 py-2.5 font-semibold">
                      <span className="inline-flex items-center gap-1">
                        <span>Config Source</span>
                        <HelpHint title="Configuration Priority" label="About config source column">
                          <strong>Saved</strong> (OpsKnight DB) overrides <strong>Env var</strong>,
                          which overrides built-in <strong>Default</strong> limits.
                        </HelpHint>
                      </span>
                    </th>
                    <th className="text-left px-4 py-2.5 font-semibold">Max Speed</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Bulk Cap</th>
                    <th className="text-left px-4 py-2.5 font-semibold">
                      <span className="inline-flex items-center gap-1">
                        <span>Auto Throttle</span>
                        <HelpHint title="Adaptive Backpressure" label="About auto throttle column">
                          When enabled, OpsKnight cuts speed in half on HTTP 429 rate-limit errors
                          and recovers smoothly.
                        </HelpHint>
                      </span>
                    </th>
                    <th className="text-left px-4 py-2.5 font-semibold">Rev</th>
                  </tr>
                </thead>
                <tbody>
                  {capacities.map((item, idx) => (
                    <tr
                      key={`${item.channel}:${item.provider ?? 'default'}`}
                      className={`border-b border-border/40 last:border-b-0 ${idx % 2 === 0 ? 'bg-card' : 'bg-muted/10'}`}
                    >
                      <td className="px-4 py-2.5 font-medium">{formatChannelName(item.channel)}</td>
                      <td className="px-4 py-2.5 font-mono text-2xs">
                        {item.provider ?? 'default'}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge
                          variant="outline"
                          className={`text-2xs font-semibold ${
                            item.source === 'DATABASE'
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : item.source === 'ENV'
                                ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                : 'border-border/80 bg-muted text-muted-foreground'
                          }`}
                        >
                          {item.source === 'DATABASE'
                            ? 'Saved'
                            : item.source === 'ENV'
                              ? 'Env var'
                              : 'Default'}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">
                        {item.effectiveRatePerSecond}/s
                        {item.effectiveRatePerSecond !== item.configuredRatePerSecond && (
                          <span className="text-muted-foreground ml-1">
                            (cfg: {item.configuredRatePerSecond}/s)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">
                        {item.bulkRatePerSecond}/s
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={
                            item.adaptiveBackpressure
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-muted-foreground'
                          }
                        >
                          {item.adaptiveBackpressure ? 'Enabled' : 'Off'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-muted-foreground tabular-nums">
                        {item.revision ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </DetailTabContent>
      </DetailTabs>
    </div>
  );
}
