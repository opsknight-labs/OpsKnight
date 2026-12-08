import { getUserPermissions } from '@/lib/rbac';
import { forbidden, redirect } from 'next/navigation';
import prisma from '@/lib/prisma';
import { SettingsPageHeader } from '@/components/settings/layout/SettingsPageHeader';
import { ServiceIntegrationsLink } from '@/components/settings/integrations/ServiceIntegrationsLink';
import { IntegrationStatusBadge } from '@/components/settings/integrations/IntegrationStatus';
import { SlackLogo } from '@/components/common/BrandLogos';
import { ShieldCheck, Hash, Lock, AlertTriangle } from 'lucide-react';
import { SLACK_BOT_SCOPES } from '@/lib/slack/app-manifest';
import { computeSlackScopeHealth } from '@/lib/slack/health';
import SlackIntegrationPage from '@/components/settings/SlackIntegrationPage';
import { getAppUrl } from '@/lib/app-url';
import { currentLoginRedirectUrl, requirePageAccess } from '@/lib/access/server';
import { toneClasses } from '@/components/patterns';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function GlobalSlackIntegrationPage(props: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await requirePageAccess('/settings/integrations/slack');
  const [rawSearch, permissions] = await Promise.all([props.searchParams, getUserPermissions()]);
  const search = rawSearch || {};
  const oauthError = typeof search.error === 'string' ? search.error : null;
  const oauthMessage = typeof search.message === 'string' ? search.message : null;

  if (!permissions) {
    redirect(await currentLoginRedirectUrl());
  }

  if (!permissions.isAdmin) {
    forbidden();
  }

  // Load global Slack integration, OAuth configuration, and app URL in parallel.
  const [globalIntegration, oauthConfig, appUrl] = await Promise.all([
    prisma.slackIntegration.findFirst({
      where: {
        services: { none: {} }, // Global integration
        restoreServiceIds: { isEmpty: true }, // not a disconnected service-level workspace
      },
      orderBy: { updatedAt: 'desc' }, // same row the disconnect route removes
      select: {
        id: true,
        workspaceId: true,
        workspaceName: true,
        enabled: true,
        disconnectedAt: true,
        createdAt: true,
        updatedAt: true,
        scopes: true,
        installer: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    }),
    // Check if OAuth is configured (database only - no env vars for UI-driven setup)
    prisma.slackOAuthConfig.findFirst({
      where: { enabled: true },
      orderBy: { updatedAt: 'desc' },
    }),
    getAppUrl(),
  ]);

  const isClientIdValid =
    Boolean(oauthConfig?.clientId) &&
    !oauthConfig!.clientId.startsWith('T') &&
    !oauthConfig!.clientId.startsWith('A') &&
    oauthConfig!.clientId !== 'workspace-credentials';

  const isOAuthConfigured = Boolean(isClientIdValid && oauthConfig?.clientSecret);
  const isSigningSecretConfigured =
    !!oauthConfig?.signingSecret || !!process.env.SLACK_SIGNING_SECRET;

  const isConnected = Boolean(globalIntegration?.enabled);
  const scopeHealth = computeSlackScopeHealth(globalIntegration?.scopes);
  const missingScopeCount = scopeHealth.missingRequired.length + scopeHealth.missingOptional.length;

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        eyebrow="Collaboration Engine"
        icon={SlackLogo}
        title="Slack Integration"
        description="Connect your Slack workspace for incident alerts, bi-directional triage, slash commands, and video war rooms."
        badges={
          <IntegrationStatusBadge
            onDark
            state={isConnected ? 'connected' : 'not_connected'}
            label={
              isConnected ? 'Connected' : isOAuthConfigured ? 'Ready to connect' : 'Setup required'
            }
          />
        }
        statsPlacement="bottom"
        stats={[
          {
            label: 'Workspace',
            value:
              globalIntegration?.workspaceName ??
              (isOAuthConfigured ? 'Not Connected' : 'Unconfigured'),
            icon: <SlackLogo className="h-4 w-4" />,
            tooltip: globalIntegration?.workspaceName ?? undefined,
            valueClassName: globalIntegration?.workspaceName
              ? 'text-primary-foreground font-semibold text-sm sm:text-base truncate'
              : 'text-primary-foreground/70',
            subtext: globalIntegration?.enabled ? 'Active integration' : 'OAuth needed',
          },
          {
            label: 'Bot Permissions',
            value: globalIntegration
              ? missingScopeCount === 0
                ? `All ${SLACK_BOT_SCOPES.length} Granted`
                : `${missingScopeCount} Missing`
              : 'OAuth required',
            icon: <ShieldCheck className="h-4 w-4" />,
            valueClassName:
              globalIntegration && missingScopeCount === 0
                ? 'text-emerald-300 font-semibold text-sm sm:text-base'
                : 'text-amber-300 font-semibold text-sm sm:text-base',
            subtext:
              scopeHealth.missingRequired.length > 0
                ? 'Required scopes missing'
                : missingScopeCount > 0
                  ? 'Feature scopes missing'
                  : 'Bot token scopes',
          },
          {
            label: 'Channel Routing',
            value: globalIntegration?.enabled ? 'Available' : 'Disabled',
            icon: <Hash className="h-4 w-4" />,
            valueClassName: globalIntegration?.enabled
              ? 'text-emerald-300 font-semibold text-sm sm:text-base'
              : 'text-primary-foreground/70',
            subtext: 'Incident channels',
          },
          {
            label: 'Security & Verification',
            value: isSigningSecretConfigured ? 'HMAC Verified' : 'Secret Missing',
            icon: <Lock className="h-4 w-4" />,
            valueClassName: isSigningSecretConfigured
              ? 'text-emerald-300 font-semibold text-sm sm:text-base'
              : 'text-amber-300 font-semibold text-sm sm:text-base',
            subtext: 'Request signature',
          },
        ]}
      />

      {oauthError && (
        <div
          className={cn(
            'rounded-lg border p-4 sm:p-5 text-xs space-y-1.5',
            toneClasses('critical').soft
          )}
          role="alert"
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {oauthMessage === 'bad_client_secret'
                ? 'Slack Connection Failed: Bad Client Secret'
                : 'Slack Connection Error'}
            </span>
          </div>
          <p className="leading-relaxed">
            {oauthMessage === 'bad_client_secret'
              ? 'The Client Secret entered in OpsKnight does not match your Slack App Client Secret. In https://api.slack.com/apps under Basic Information > App Credentials, click "Show" next to Client Secret and copy that distinct value into OpsKnight (it is different from the Signing Secret).'
              : oauthMessage || oauthError}
          </p>
        </div>
      )}

      <SlackIntegrationPage
        integration={globalIntegration}
        isOAuthConfigured={isOAuthConfigured}
        isSigningSecretConfigured={isSigningSecretConfigured}
        isAdmin={permissions.isAdmin}
        appUrl={appUrl}
      />
      <ServiceIntegrationsLink description="Each service can post to its own Slack channel. Set it on the service's Notifications tab." />
    </div>
  );
}
