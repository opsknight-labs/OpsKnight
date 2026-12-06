import prisma from '@/lib/prisma';
import { getUserPermissions } from '@/lib/rbac';
import { forbidden, redirect } from 'next/navigation';
import { SettingsPageHeader } from '@/components/settings/layout/SettingsPageHeader';
import { IntegrationStatusBadge } from '@/components/settings/integrations/IntegrationStatus';
import { MessageSquare, Video, Archive, Hash } from 'lucide-react';
import ChatOpsSettingsPage from '@/components/settings/ChatOpsSettingsPage';
import { getGlobalWarRoomPolicy } from '@/lib/incident-collaboration/policy';
import { currentLoginRedirectUrl, requirePageAccess } from '@/lib/access/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function GlobalChatOpsIntegrationPage() {
  await requirePageAccess('/settings/integrations/chatops');
  const permissions = await getUserPermissions();
  if (!permissions) redirect(await currentLoginRedirectUrl());
  if (!permissions.isAdmin) forbidden();

  const [config, slackIntegration, teamsConfig, teamsDestinationsCount, globalWarRoomPolicy] =
    await Promise.all([
      prisma.chatOpsConfig.findUnique({
        where: { id: 'default' },
      }),
      prisma.slackIntegration.findFirst({
        where: { services: { none: {} }, enabled: true },
      }),
      prisma.microsoftTeamsConfig.findUnique({
        where: { id: 'default' },
      }),
      prisma.microsoftTeamsDestination.count({
        where: { enabled: true, warRoomEnabled: true },
      }),
      getGlobalWarRoomPolicy(),
    ]);

  const isSlackConnected = !!slackIntegration?.botToken;
  const isTeamsConnected = !!teamsConfig?.enabled;
  const isTeamsWarRoomsEnabled = !!teamsConfig?.warRoomsEnabled;

  const connectedProvidersCount = [isSlackConnected, isTeamsConnected].filter(Boolean).length;
  const channelPrefix = config?.channelPrefix || 'inc';
  const hasTriggers =
    (config?.autoCreateOnPriority?.length ?? 0) > 0 ||
    (config?.autoCreateOnUrgency?.length ?? 0) > 0;
  const triggerSummary = config?.autoCreateOnPriority?.length
    ? config.autoCreateOnPriority.join(', ')
    : hasTriggers
      ? 'Urgency only'
      : 'Manual only';

  const bridgeLabelMap: Record<string, string> = {
    MICROSOFT_TEAMS: 'Teams Meeting',
    JITSI: 'Jitsi Meet',
    ZOOM: 'Zoom',
    GOOGLE_MEET: 'Google Meet',
    NONE: 'Disabled',
  };
  const bridgeDisplay = bridgeLabelMap[config?.defaultVideoBridge ?? 'JITSI'] || 'Teams Meeting';

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        eyebrow="Incident Collaboration"
        icon={MessageSquare}
        title="War Rooms & ChatOps"
        description="Centralize how OpsKnight creates and manages incident collaboration rooms across connected providers."
        badges={
          <IntegrationStatusBadge
            onDark
            state={connectedProvidersCount > 0 ? 'connected' : 'not_connected'}
            label={
              connectedProvidersCount === 0
                ? 'No chat provider connected'
                : `${connectedProvidersCount} ${connectedProvidersCount === 1 ? 'provider' : 'providers'} connected`
            }
          />
        }
        statsPlacement="bottom"
        stats={[
          {
            label: 'Room Name Prefix',
            value: `${channelPrefix}-`,
            icon: <Hash className="h-4 w-4" />,
            valueClassName: 'text-primary-foreground font-mono text-xs',
            subtext: config?.enabled ? 'Provisioning active' : 'Provisioning paused',
          },
          {
            label: 'Auto-Create Triggers',
            value: triggerSummary,
            icon: <MessageSquare className="h-4 w-4" />,
            valueClassName: hasTriggers
              ? 'text-emerald-300 font-mono text-xs'
              : 'text-primary-foreground/70',
            subtext: hasTriggers ? 'Auto-request on incident' : 'No triggers set',
          },
          {
            label: 'Video War Room',
            value: bridgeDisplay,
            icon: <Video className="h-4 w-4" />,
            valueClassName:
              config?.defaultVideoBridge === 'NONE'
                ? 'text-primary-foreground/70'
                : 'text-emerald-300',
            subtext:
              config?.defaultVideoBridge === 'NONE' ? 'Video bridge off' : 'Instant meeting link',
          },
          {
            label: 'Lifecycle Behavior',
            value: config?.archiveOnResolve ? 'Auto-Close' : 'Persistent',
            icon: <Archive className="h-4 w-4" />,
            valueClassName: config?.archiveOnResolve
              ? 'text-emerald-300'
              : 'text-primary-foreground/70',
            subtext: config?.archiveOnResolve ? 'Close on resolution' : 'Retained in channel',
          },
        ]}
      />

      <ChatOpsSettingsPage
        config={config}
        isAdmin={permissions.isAdmin}
        defaultProviders={globalWarRoomPolicy.defaultProviders}
        providerStatus={{
          slack: {
            connected: isSlackConnected,
            workspaceName: slackIntegration?.workspaceName || null,
          },
          teams: {
            connected: isTeamsConnected,
            warRoomsEnabled: isTeamsWarRoomsEnabled,
            destinationsCount: teamsDestinationsCount,
          },
        }}
      />
    </div>
  );
}
