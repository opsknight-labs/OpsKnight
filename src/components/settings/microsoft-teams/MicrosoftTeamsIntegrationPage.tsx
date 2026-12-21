'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import DetailTabs, { DetailTabContent } from '@/components/ui/DetailTabs';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Badge } from '@/components/ui/shadcn/badge';
import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';
import { notify as toast } from '@/lib/toast';
import { MicrosoftTeamsLogo } from '@/components/common/BrandLogos';
import MicrosoftTeamsSetupWizard from './MicrosoftTeamsSetupWizard';
import WarRoomOperationsSection from './WarRoomOperationsSection';
import {
  TeamsAppUpdateGuide,
  TeamsHealthChecklist,
  TeamsSecretExpiryBanner,
  TeamsTestResultMessage,
} from './TeamsHealthChecklist';
import { describeTeamsTestResult, type TeamsTestResult } from './teams-test-result';
import type { TeamsHealthChecklist as HealthChecklistData } from '@/lib/microsoft-teams/health-checklist';
import type {
  WarRoomOperationalSnapshot,
  IntegrationHealthSummary,
  OperationalHealth,
} from '@/lib/war-room/operations/types';
import {
  AlertTriangle,
  Hash,
  Activity,
  Clock3,
  Download,
  Trash2,
  Shield,
  ArrowUpRight,
  Layers,
  ShieldCheck,
} from 'lucide-react';

type DestinationRow = {
  id: string;
  serviceId: string;
  tenantId: string;
  teamId: string;
  channelId: string;
  channelName?: string | null;
  teamName?: string | null;
  enabled: boolean;
  interactiveEnabled: boolean;
  warRoomEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
  service?: { name: string } | null;
};

type TeamsHealth = {
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  botHealthy: boolean | null;
  permissionsHealthy: boolean | null;
  installations: Array<{
    teamId: string;
    teamName: string | null;
    enabled: boolean;
    destinationCount: number;
    lastDeliveryAt: string | null;
    lastDeliveryStatus: string | null;
    lastErrorMessage: string | null;
  }>;
} | null;

type InstallationPermissionState = {
  teamId: string;
  teamName: string | null;
  missing: string[];
  unknown: boolean;
  error?: string;
};

export type MicrosoftTeamsIntegrationPageProps = {
  config: {
    id: string;
    clientId: string;
    tenantId?: string | null;
    tenantMode: string;
    enabled: boolean;
    interactiveEnabled: boolean;
    warRoomsEnabled: boolean;
    defaultMeetingOrganizerUpn?: string | null;
    clientSecretExpiresAt?: string | Date | null;
    /** Set while a disconnect can still be undone. */
    disconnectedAt?: string | Date | null;
  } | null;
  destinations: DestinationRow[];
  appManifestJson: string;
  isAdmin: boolean;
  health?: TeamsHealth;
  installationCount: number;
  installationPermissions: InstallationPermissionState[];
  warRoomSnapshots?: WarRoomOperationalSnapshot[] | null;
  fleetSummary?: IntegrationHealthSummary | null;
  integrationReadiness?: OperationalHealth;
  operationalFleetHealth?: OperationalHealth;
  totalWarRooms?: number;
  warRoomCleanupPending?: number;
  rscState?: {
    unknown: boolean;
    missing: string[];
    error?: string | null;
  } | null;
  warRoomDiagnosticsError?: string | null;
  healthChecklist?: HealthChecklistData | null;
};

/** The integration name an admin types to confirm a disconnect. */
const TEAMS_DISCONNECT_CONFIRM_NAME = 'Microsoft Teams';

const READINESS_LABEL: Record<string, string> = {
  HEALTHY: 'Healthy',
  DEGRADED: 'Degraded',
  UNKNOWN: 'Not verified',
  UNAVAILABLE: 'Not connected',
  DRIFTED: 'Drifted',
};
const readinessLabel = (value: string) =>
  // eslint-disable-next-line security/detect-object-injection -- read-only lookup in a fixed constant table
  Object.hasOwn(READINESS_LABEL, value) ? READINESS_LABEL[value] : value;

export default function MicrosoftTeamsIntegrationPage({
  config,
  destinations,
  appManifestJson,
  isAdmin,
  health,
  installationCount,
  installationPermissions,
  warRoomSnapshots = [],
  fleetSummary = null,
  integrationReadiness = 'HEALTHY',
  operationalFleetHealth = 'HEALTHY',
  totalWarRooms = 0,
  warRoomCleanupPending = 0,
  rscState,
  warRoomDiagnosticsError,
  healthChecklist = null,
}: MicrosoftTeamsIntegrationPageProps) {
  const router = useRouter();
  const [testing, setTesting] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [confirmRemoveNow, setConfirmRemoveNow] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [destinationSearch, setDestinationSearch] = useState('');
  const [testResults, setTestResults] = useState<Record<string, TeamsTestResult>>({});

  const isConfigured = Boolean(config?.clientId && config?.enabled);
  const isInstalled = installationCount > 0;
  const isReady = isInstalled && destinations.some(destination => destination.enabled);

  const onTest = async (destinationId: string) => {
    setTesting(destinationId);
    try {
      const res = await fetch('/api/microsoft-teams/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destinationId }),
      });
      const data = await res.json().catch(() => ({}));
      const result = describeTeamsTestResult(res.ok, data);
      setTestResults(prev => ({ ...prev, [destinationId]: result }));
      if (result.ok) toast.success(result.message);
      else toast.error(result.message);
    } catch {
      const result = describeTeamsTestResult(false, {
        error: 'OpsKnight could not be reached. Check your connection and try again.',
      });
      setTestResults(prev => ({ ...prev, [destinationId]: result }));
      toast.error(result.message);
    } finally {
      setTesting(null);
    }
  };

  const onToggleInteractive = async (destination: DestinationRow) => {
    setActionBusy(true);
    try {
      const res = await fetch('/api/microsoft-teams/destinations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: destination.serviceId,
          destinationId: destination.id,
          interactiveEnabled: !destination.interactiveEnabled,
        }),
      });
      if (res.ok) {
        toast.success(
          `Interactive actions ${destination.interactiveEnabled ? 'disabled' : 'enabled'}.`
        );
        router.refresh();
      } else toast.error('Failed to update interactive actions.');
    } catch {
      toast.error('Failed to update interactive actions.');
    } finally {
      setActionBusy(false);
    }
  };

  const onToggleWarRooms = async (destination: DestinationRow) => {
    setActionBusy(true);
    try {
      const res = await fetch('/api/microsoft-teams/destinations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: destination.serviceId,
          destinationId: destination.id,
          warRoomEnabled: !destination.warRoomEnabled,
        }),
      });
      if (res.ok) {
        toast.success(`War room routing ${destination.warRoomEnabled ? 'disabled' : 'enabled'}.`);
        router.refresh();
      } else toast.error('Failed to update war room routing.');
    } catch {
      toast.error('Failed to update war room routing.');
    } finally {
      setActionBusy(false);
    }
  };

  const onDisconnect = async (): Promise<{ error?: string } | void> => {
    setDisconnecting(true);
    try {
      const res = await fetch('/api/settings/microsoft-teams', { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return { error: data?.error || 'Failed to disconnect Microsoft Teams' };
      }
      toast.success('Microsoft Teams disconnected', {
        description:
          'Everything is kept for 7 days, so you can restore it; after that it is removed.',
      });
      router.refresh();
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Failed to disconnect Microsoft Teams',
      };
    } finally {
      setDisconnecting(false);
    }
  };

  const onRestore = async () => {
    setActionBusy(true);
    try {
      const res = await fetch('/api/settings/microsoft-teams', { method: 'PUT' });
      if (res.ok) {
        toast.success('Microsoft Teams restored');
        router.refresh();
        return;
      }
      const data = await res.json().catch(() => ({}));
      toast.error(data?.error?.message || data?.error || 'Failed to restore Microsoft Teams');
    } catch {
      toast.error('Failed to restore Microsoft Teams');
    } finally {
      setActionBusy(false);
    }
  };

  const onRemoveNow = async () => {
    setActionBusy(true);
    try {
      const res = await fetch('/api/settings/microsoft-teams?permanent=1', { method: 'DELETE' });
      if (res.ok) {
        setConfirmRemoveNow(false);
        toast.success('Microsoft Teams removed');
        router.refresh();
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data?.error?.message || data?.error || 'Failed to remove Microsoft Teams');
      }
    } catch {
      toast.error('Failed to remove Microsoft Teams');
    } finally {
      setActionBusy(false);
    }
  };

  const filteredDestinations = destinations.filter(d => {
    if (!destinationSearch.trim()) return true;
    const q = destinationSearch.toLowerCase().trim();
    return (
      (d.service?.name?.toLowerCase().includes(q) ?? false) ||
      (d.teamName?.toLowerCase().includes(q) ?? false) ||
      (d.channelName?.toLowerCase().includes(q) ?? false) ||
      d.channelId.toLowerCase().includes(q)
    );
  });

  const tabItems = [
    {
      id: 'setup',
      label: 'Setup & Credentials',
      icon: <Shield className="h-3.5 w-3.5" />,
      badge: isConfigured ? (
        <Badge
          variant="outline"
          className="border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-2xs"
        >
          Configured
        </Badge>
      ) : (
        <Badge
          variant="outline"
          className="border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-2xs"
        >
          Required
        </Badge>
      ),
    },
    {
      id: 'destinations',
      label: 'Channel Routing',
      icon: <Hash className="h-3.5 w-3.5" />,
      count: destinations.length,
    },
    {
      id: 'war-rooms',
      label: 'War Room Operations',
      icon: <Layers className="h-3.5 w-3.5" />,
      count: totalWarRooms > 0 ? totalWarRooms : undefined,
      badge:
        warRoomCleanupPending > 0 ? (
          <Badge
            variant="outline"
            className="border-amber-300 text-amber-700 bg-amber-50 text-2xs dark:border-amber-500/30 dark:text-amber-300 dark:bg-amber-500/10"
          >
            {warRoomCleanupPending} pending
          </Badge>
        ) : undefined,
    },
    {
      id: 'health',
      label: 'Health & Permissions',
      icon: <Activity className="h-3.5 w-3.5" />,
      badge: (
        <Badge
          variant="outline"
          className={`text-2xs ${
            integrationReadiness === 'HEALTHY'
              ? 'border-emerald-300 text-emerald-700 bg-emerald-50 dark:border-emerald-500/30 dark:text-emerald-300 dark:bg-emerald-500/10'
              : integrationReadiness === 'UNKNOWN'
                ? 'border-blue-300 text-blue-700 bg-blue-50 dark:border-blue-500/30 dark:text-blue-300 dark:bg-blue-500/10'
                : 'border-amber-300 text-amber-700 bg-amber-50 dark:border-amber-500/30 dark:text-amber-300 dark:bg-amber-500/10'
          }`}
        >
          {readinessLabel(integrationReadiness)}
        </Badge>
      ),
    },
  ];

  // A disconnect stays undoable for 7 days: offer Restore instead of the settings tabs.
  if (config?.disconnectedAt) {
    const restoreUntil = new Date(new Date(config.disconnectedAt).getTime() + 7 * 86_400_000);
    return (
      <div
        role="status"
        className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40"
      >
        <p className="text-sm font-medium text-amber-900 dark:text-amber-100">
          Microsoft Teams was disconnected. Notifications and cards to Teams are off.
        </p>
        <p className="text-sm text-amber-800 dark:text-amber-200">
          Restore it with its installations, channels and service routing until{' '}
          {restoreUntil.toLocaleString()}. After that it is removed and you set Teams up again.
        </p>
        {isAdmin && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={actionBusy} onClick={() => void onRestore()}>
              Restore Teams
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={actionBusy}
              onClick={() => setConfirmRemoveNow(true)}
            >
              Remove now
            </Button>
          </div>
        )}
        <DeleteConfirmDialog
          open={confirmRemoveNow}
          onOpenChange={setConfirmRemoveNow}
          title="Permanently remove Microsoft Teams?"
          description="This permanently removes Microsoft Teams credentials, installations, and channel mappings immediately instead of waiting 7 days."
          confirmText="Remove now"
          disabled={actionBusy}
          onConfirm={onRemoveNow}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <TeamsSecretExpiryBanner expiresAt={config?.clientSecretExpiresAt} />
      <TeamsAppUpdateGuide checklist={healthChecklist} />
      {/* Top Level Summary Card */}
      <div className="rounded-xl border bg-card p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="h-12 w-12 rounded-xl bg-muted border border-border flex items-center justify-center shrink-0">
              <MicrosoftTeamsLogo className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold">Microsoft Teams Workspace</h3>
                <Badge
                  variant="outline"
                  className={
                    isReady
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-2xs'
                      : isInstalled
                        ? 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400 text-2xs'
                        : isConfigured
                          ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-2xs'
                          : 'border-muted text-muted-foreground text-2xs'
                  }
                >
                  {isReady
                    ? 'Active & Linked'
                    : isInstalled
                      ? 'Bot Installed'
                      : isConfigured
                        ? 'Configured'
                        : 'Not Connected'}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {isReady
                  ? `${destinations.length} channel destination(s) active · Bot Connector ready`
                  : isInstalled
                    ? 'Bot installed in Teams · Link a channel destination in Channel Routing to begin routing'
                    : isConfigured
                      ? 'Credentials saved · Download and install the bot package in Teams'
                      : 'Configure your Azure AD App credentials in the Setup tab below'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isConfigured && (
              <Button asChild variant="outline" size="sm" className="h-8 text-xs">
                <a href="/api/microsoft-teams/package" download>
                  <Download className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                  {healthChecklist?.appUpdateAvailable
                    ? 'Download updated app package'
                    : 'Download App Package'}
                </a>
              </Button>
            )}
            {isAdmin && isConfigured && (
              <Button
                variant="destructive"
                size="sm"
                className="h-8 text-xs"
                onClick={() => setConfirmDisconnect(true)}
                disabled={disconnecting}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" />
                {disconnecting ? 'Disconnecting…' : 'Disconnect'}
              </Button>
            )}
          </div>
        </div>

        {/* Quick telemetry strip */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t text-xs">
          <div>
            <span className="text-muted-foreground block text-2xs">Tenant Mode</span>
            <span className="font-semibold text-foreground">
              {config?.tenantMode ?? 'SINGLE'} Tenant
            </span>
          </div>
          <div>
            <span className="text-muted-foreground block text-2xs">Bot Delivery</span>
            <span className="font-semibold text-foreground">
              {health?.botHealthy ? (
                <span className="text-emerald-600 dark:text-emerald-400">
                  <span aria-hidden="true">●</span> Healthy
                </span>
              ) : isInstalled ? (
                <span className="text-blue-600 dark:text-blue-400">
                  <span aria-hidden="true">●</span> Installed
                </span>
              ) : (
                <span className="text-muted-foreground">
                  <span aria-hidden="true">○</span> Awaiting Install
                </span>
              )}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground block text-2xs">Channel Routing</span>
            <span className="font-semibold text-foreground">
              {destinations.length > 0 ? `${destinations.length} Mapped` : '0 Destinations'}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground block text-2xs">Credentials</span>
            <span className="font-semibold text-foreground flex items-center gap-1">
              <Shield className="h-3 w-3 text-emerald-500" />
              AES-256 Encrypted
            </span>
          </div>
        </div>
      </div>

      {/* DetailTabs: Sub-page style top tabs */}
      <DetailTabs tabs={tabItems} defaultTab="setup" layout="grid">
        {/* SUB-PAGE 1: Setup & Guided Onboarding */}
        <DetailTabContent value="setup" className="space-y-6">
          <MicrosoftTeamsSetupWizard
            config={config}
            isAdmin={isAdmin}
            appManifestJson={appManifestJson}
            installationCount={installationCount}
            installationPermissions={installationPermissions}
            destinations={destinations}
          />
        </DetailTabContent>

        {/* SUB-PAGE 2: Channel Routing & Destinations */}
        <DetailTabContent value="destinations" className="space-y-4">
          <div className="rounded-xl border bg-card p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Service Destinations</h3>
                <p className="text-xs text-muted-foreground">
                  Deliver incident cards and lifecycle updates directly into Microsoft Teams
                  channels.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative w-full sm:w-56">
                  <Input
                    aria-label="Filter destinations"
                    placeholder="Filter destinations…"
                    value={destinationSearch}
                    onChange={e => setDestinationSearch(e.target.value)}
                    className="h-8 px-3 text-xs"
                  />
                </div>
                <Badge variant="outline" className="text-2xs shrink-0">
                  {destinations.length} mapped
                </Badge>
              </div>
            </div>

            {destinations.length === 0 ? (
              <div className="rounded-xl border border-dashed p-8 text-center space-y-3">
                <div className="h-10 w-10 rounded-full bg-muted flex items-center justify-center mx-auto text-muted-foreground">
                  <Hash className="h-5 w-5" />
                </div>
                <div className="max-w-md mx-auto">
                  <p className="text-sm font-medium">No channel destinations linked yet</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    To link a Teams channel: go to{' '}
                    <span className="font-semibold text-foreground">Services → [Your Service]</span>{' '}
                    → <span className="font-semibold text-foreground">Notifications</span> tab, and
                    select your Team and Channel under Microsoft Teams.
                  </p>
                </div>
              </div>
            ) : filteredDestinations.length === 0 ? (
              <div className="text-center py-6 text-xs text-muted-foreground">
                No destinations match &ldquo;{destinationSearch}&rdquo;.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredDestinations.map(d => (
                  <div
                    key={d.id}
                    className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 rounded-lg border p-3.5 bg-muted/20 hover:bg-muted/30 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold truncate">
                          {d.service?.name ?? d.serviceId}
                        </span>
                        <Badge
                          variant="secondary"
                          className="text-2xs font-normal border bg-background"
                        >
                          {d.teamName ?? 'Team'}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <Hash className="h-3 w-3 text-muted-foreground/70" />
                        <span className="font-medium text-foreground">
                          {d.channelName ?? d.channelId}
                        </span>
                        <span className="text-muted-foreground/50">·</span>
                        <span>ChatOps: {d.interactiveEnabled ? 'Active' : 'Disabled'}</span>
                        <span className="text-muted-foreground/50">·</span>
                        <span>War Rooms: {d.warRoomEnabled ? 'Enabled' : 'Disabled'}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        onClick={() => onToggleWarRooms(d)}
                        disabled={!isAdmin || !config?.warRoomsEnabled}
                      >
                        {d.warRoomEnabled ? 'Disable War Rooms' : 'Enable War Rooms'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        onClick={() => onToggleInteractive(d)}
                        disabled={!isAdmin || !config?.interactiveEnabled}
                      >
                        {d.interactiveEnabled ? 'Disable actions' : 'Enable actions'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        onClick={() => onTest(d.id)}
                        disabled={testing === d.id}
                        aria-busy={testing === d.id}
                        aria-label={`Send test card to ${d.channelName ?? d.channelId}`}
                      >
                        {testing === d.id ? 'Sending…' : 'Send test card'}
                      </Button>
                    </div>
                    <div role="status" aria-live="polite" className="sm:basis-full empty:hidden">
                      {testResults[d.id] ? (
                        <TeamsTestResultMessage result={testResults[d.id]} />
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground flex items-center justify-between gap-2">
              <span>
                Want to link more services? Configure notification destinations directly in{' '}
                <strong>Service → Notifications</strong>.
              </span>
              <Link
                href="/services"
                className="inline-flex items-center text-primary hover:underline font-medium shrink-0"
              >
                View Services <ArrowUpRight className="h-3 w-3 ml-0.5" />
              </Link>
            </div>
          </div>
        </DetailTabContent>

        {/* SUB-PAGE 3: War Room Operations (with 15-item pagination) */}
        <DetailTabContent value="war-rooms" className="space-y-4">
          {warRoomDiagnosticsError ? (
            <div
              className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
              role="alert"
            >
              <div className="font-semibold flex items-center gap-2">
                <AlertTriangle className="h-4 w-4" /> War-room diagnostics unavailable
              </div>
              <div className="mt-1 text-xs text-amber-800 dark:text-amber-300">
                Operational evidence could not be loaded — health is reported as UNKNOWN.{' '}
                {warRoomDiagnosticsError}
              </div>
            </div>
          ) : (
            <WarRoomOperationsSection
              snapshots={warRoomSnapshots ?? []}
              fleetSummary={fleetSummary}
            />
          )}
        </DetailTabContent>

        {/* SUB-PAGE 4: Health & Permissions */}
        <DetailTabContent value="health" className="space-y-4">
          {isConfigured ? <TeamsHealthChecklist checklist={healthChecklist} /> : null}
          {/* Integration Health Card */}
          <div className="rounded-xl border bg-card p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary" /> Integration Health Overview
              </h3>
              <div className="flex items-center gap-2">
                <span className="text-2xs text-muted-foreground font-medium">Readiness:</span>
                <Badge
                  variant="outline"
                  className={`text-2xs font-semibold ${
                    integrationReadiness === 'HEALTHY'
                      ? 'border-emerald-300 text-emerald-700 bg-emerald-50 dark:border-emerald-500/30 dark:text-emerald-300 dark:bg-emerald-500/10'
                      : integrationReadiness === 'UNKNOWN'
                        ? 'border-blue-300 text-blue-700 bg-blue-50 dark:border-blue-500/30 dark:text-blue-300 dark:bg-blue-500/10'
                        : 'border-amber-300 text-amber-700 bg-amber-50 dark:border-amber-500/30 dark:text-amber-300 dark:bg-amber-500/10'
                  }`}
                >
                  {readinessLabel(integrationReadiness)}
                </Badge>
                <span className="text-2xs text-muted-foreground font-medium">Fleet:</span>
                <Badge
                  variant="outline"
                  className={`text-2xs font-semibold ${
                    operationalFleetHealth === 'HEALTHY'
                      ? 'border-emerald-300 text-emerald-700 bg-emerald-50 dark:border-emerald-500/30 dark:text-emerald-300 dark:bg-emerald-500/10'
                      : operationalFleetHealth === 'DRIFTED'
                        ? 'border-violet-300 text-violet-700 bg-violet-50 dark:border-violet-500/30 dark:text-violet-300 dark:bg-violet-500/10'
                        : 'border-amber-300 text-amber-700 bg-amber-50 dark:border-amber-500/30 dark:text-amber-300 dark:bg-amber-500/10'
                  }`}
                >
                  {readinessLabel(operationalFleetHealth)}
                </Badge>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg border bg-muted/20 space-y-1">
                <span className="text-2xs text-muted-foreground">Bot Connector</span>
                <div className="font-semibold flex items-center gap-1.5">
                  <span
                    className={`h-2 w-2 rounded-full ${health?.botHealthy ? 'bg-emerald-500' : 'bg-amber-500'}`}
                  />
                  {health?.botHealthy == null
                    ? 'Status Unknown'
                    : health.botHealthy
                      ? 'Healthy & Connected'
                      : 'Degraded / Missing'}
                </div>
              </div>

              <div className="p-3 rounded-lg border bg-muted/20 space-y-1">
                <span className="text-2xs text-muted-foreground">Installations</span>
                <div className="font-semibold text-foreground">
                  {installationCount} Active Team(s)
                </div>
              </div>

              <div className="p-3 rounded-lg border bg-muted/20 space-y-1">
                <span className="text-2xs text-muted-foreground">War Rooms</span>
                <div className="font-semibold text-foreground">
                  {totalWarRooms} Total
                  {warRoomCleanupPending > 0 ? ` (${warRoomCleanupPending} cleanup)` : ''}
                </div>
              </div>

              <div className="p-3 rounded-lg border bg-muted/20 space-y-1">
                <span className="text-2xs text-muted-foreground">RSC Permissions</span>
                <div className="font-semibold text-foreground">
                  {rscState?.unknown
                    ? 'Unknown'
                    : rscState?.missing.length === 0
                      ? 'All Granted'
                      : `${rscState?.missing.length} Missing`}
                </div>
              </div>
            </div>

            {health?.lastSuccessAt && (
              <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                <Clock3 className="h-4 w-4 shrink-0" />
                <span>
                  Last successful delivery: {new Date(health.lastSuccessAt).toLocaleString()}
                </span>
              </div>
            )}

            {health?.lastErrorAt && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                <div className="font-semibold">
                  Last delivery error{health.lastErrorCode ? ` (${health.lastErrorCode})` : ''}
                </div>
                <div className="text-muted-foreground wrap-break-word">
                  {health.lastErrorMessage ?? 'No details available.'}
                </div>
                <div className="text-2xs text-muted-foreground">
                  {new Date(health.lastErrorAt).toLocaleString()}
                </div>
              </div>
            )}
          </div>

          {/* Installations & Permissions List */}
          <div className="rounded-xl border bg-card p-5 sm:p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Installed Teams & Graph RSC Permissions</h3>
              <Badge variant="outline" className="text-2xs">
                {installationPermissions.length} team(s)
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Per-installation correlation is preserved from Microsoft Graph. Each row shows
              destination count and last delivery status.
            </p>

            {installationPermissions.length === 0 ? (
              <p className="text-xs text-muted-foreground py-2">
                No active installations yet — complete Step 3 in the Setup tab to deploy the bot to
                your Team.
              </p>
            ) : (
              <div className="space-y-2">
                {installationPermissions.map(row => {
                  const delivery = health?.installations.find(i => i.teamId === row.teamId);
                  const healthyInst = !row.unknown && row.missing.length === 0;
                  return (
                    <div
                      key={row.teamId}
                      className="flex items-start justify-between gap-3 rounded-lg border p-3 bg-muted/10 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{row.teamName ?? row.teamId}</div>
                        <div className="truncate text-2xs text-muted-foreground font-mono">
                          {row.teamId}
                        </div>
                        <div className="mt-1 text-2xs text-muted-foreground">
                          {row.unknown
                            ? (row.error ?? 'Permission state unavailable')
                            : row.missing.length === 0
                              ? 'All RSC permissions granted'
                              : `Missing consent for: ${row.missing.join(', ')}`}
                        </div>
                        {delivery && (
                          <div className="mt-1 text-2xs text-muted-foreground">
                            {delivery.enabled
                              ? `${delivery.destinationCount} destination(s)`
                              : 'Bot removed'}{' '}
                            {delivery.lastDeliveryAt
                              ? `· last ${delivery.lastDeliveryStatus} ${new Date(delivery.lastDeliveryAt).toLocaleString()}`
                              : '· no delivery history'}
                          </div>
                        )}
                      </div>
                      <Badge
                        variant="outline"
                        className={
                          healthyInst
                            ? 'border-emerald-300 text-emerald-700 bg-emerald-50 text-2xs dark:border-emerald-500/30 dark:text-emerald-300 dark:bg-emerald-500/10'
                            : 'border-amber-300 text-amber-700 bg-amber-50 text-2xs dark:border-amber-500/30 dark:text-amber-300 dark:bg-amber-500/10'
                        }
                      >
                        {healthyInst ? 'Healthy' : row.unknown ? 'Unknown' : 'Consent required'}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Raw Diagnostics Drill-Down (No secrets) */}
          <details className="rounded-xl border bg-card p-4 shadow-xs text-xs">
            <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
              Drill down — raw diagnostic state (tokens redacted)
            </summary>
            <div className="mt-3 space-y-1.5 font-mono text-2xs bg-muted/40 p-3 rounded-lg break-all">
              <div>
                clientId: {config?.clientId ? `${config.clientId.slice(0, 12)}…` : '—'} · tenantId:{' '}
                {config?.tenantId ?? '—'} · enabled: {String(config?.enabled ?? false)} ·
                warRoomsEnabled: {String(config?.warRoomsEnabled ?? false)}
              </div>
              <div>
                rscState:{' '}
                {rscState?.unknown
                  ? `unknown (${rscState?.error ?? 'pending install'})`
                  : `missing=[${rscState?.missing?.join(', ') ?? ''}]`}
              </div>
              <div>
                health: botHealthy={String(health?.botHealthy ?? 'unknown')} permissionsHealthy=
                {String(health?.permissionsHealthy ?? 'unknown')} lastSuccess=
                {health?.lastSuccessAt ?? '—'} lastError={health?.lastErrorCode ?? '—'}
              </div>
            </div>
          </details>
        </DetailTabContent>
      </DetailTabs>

      {/* Disconnect confirmation: lists exactly what is deleted and needs the name typed. */}
      <DeleteConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title="Disconnect Microsoft Teams?"
        confirmText="Disconnect Teams"
        requireMatchText={TEAMS_DISCONNECT_CONFIRM_NAME}
        matchPrompt={`Type ${TEAMS_DISCONNECT_CONFIRM_NAME} to confirm`}
        disabled={disconnecting}
        onConfirm={onDisconnect}
        description={
          // The dialog description renders a paragraph, so the list is made of block spans.
          <span className="block space-y-2">
            <span className="block">
              Services stop routing to Teams and in-flight war rooms are settled. These are kept for
              7 days so you can restore them, then deleted:
            </span>
            <span className="block pl-3">
              • the Azure AD app credentials and Microsoft Teams settings
            </span>
            <span className="block pl-3">
              • {installationCount} bot installation{installationCount === 1 ? '' : 's'}
            </span>
            <span className="block pl-3">
              • {destinations.length} channel mapping{destinations.length === 1 ? '' : 's'}
            </span>
            <span className="block pl-3">
              • the card ledger, which lets OpsKnight update cards it already posted
            </span>
            <span className="block">
              Restore brings them back with the same service routing. Deliveries and war-room steps
              cancelled by the disconnect are not replayed.
            </span>
          </span>
        }
      />
    </div>
  );
}
