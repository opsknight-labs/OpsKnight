import { sessionAuthenticationLabel } from '@/lib/session-authentication-label';
import { getAuthenticationPolicy, checkAuthenticationPolicy } from '@/lib/authentication-policy';
import prisma from '@/lib/prisma';
import { getRequestActorContext } from '@/lib/request-actor-context';
import SecurityForm from '@/components/settings/SecurityForm';
import ActiveSessionsSection from '@/components/settings/ActiveSessionsSection';
import SecurityRecentActivity, {
  type SecurityAuditItem,
} from '@/components/settings/SecurityRecentActivity';
import { SettingsPageHeader } from '@/components/settings/layout/SettingsPageHeader';
import { pageHeaderBadgeClass } from '@/components/patterns/PageHeader';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import {
  InlineSectionWorkspace,
  SectionPane,
} from '@/components/settings/layout/SectionTabWorkspace';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import Link from 'next/link';
import { ShieldCheck, KeyRound, Fingerprint, ExternalLink } from 'lucide-react';
import McpConnectEntry from '@/components/settings/mcp/McpConnectEntry';
import { loadMcpInForce } from '@/lib/mcp/core/policy-in-force';
import { requirePageAccess } from '@/lib/access/server';

function formatRole(role: string | null | undefined): string {
  const value = (role || 'USER').toLowerCase();
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export default async function SecuritySettingsPage() {
  await requirePageAccess('/settings/security');
  const context = await getRequestActorContext();
  const session = context?.session ?? null;
  const email = context?.user.email ?? null;
  const userId = context?.user.id ?? null;

  const [user, mcpInForce, passwordPolicy, systemPolicy, auditLogsResult] = await Promise.all([
    email
      ? prisma.user.findUnique({
          where: { email },
          select: {
            id: true,
            email: true,
            role: true,
            tokenVersion: true,
            passwordHash: true,
            lastOidcSync: true,
            createdAt: true,
            updatedAt: true,
            oidcIdentities: {
              select: {
                issuer: true,
                email: true,
                createdAt: true,
              },
            },
          },
        })
      : Promise.resolve(null),
    loadMcpInForce(),
    checkAuthenticationPolicy('PASSWORD_WRITE'),
    getAuthenticationPolicy(),
    userId
      ? prisma.auditLog
          .findMany({
            where: {
              OR: [{ actorId: userId }, { entityId: userId }],
            },
            take: 5,
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              action: true,
              createdAt: true,
              details: true,
            },
          })
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const passwordOperationsAllowed = passwordPolicy.allowed;
  const hasPassword = Boolean(user?.passwordHash);
  const isSsoLinked = Boolean(
    user?.lastOidcSync || (user?.oidcIdentities && user.oidcIdentities.length > 0)
  );
  const isAdmin = user?.role === 'ADMIN';

  const recentAuditLogs: SecurityAuditItem[] = auditLogsResult.map(l => ({
    id: l.id,
    action: l.action,
    timestamp: l.createdAt.toISOString(),
    details:
      typeof l.details === 'object' && l.details !== null
        ? (l.details as Record<string, unknown>)
        : null,
  }));

  // Format issuer for clean presentation (e.g., https://accounts.google.com -> Google)
  const formatIssuerName = (issuerUrl: string) => {
    try {
      const url = new URL(issuerUrl);
      if (url.hostname.includes('google')) return 'Google SSO';
      if (url.hostname.includes('okta')) return 'Okta';
      if (url.hostname.includes('microsoft') || url.hostname.includes('azure'))
        return 'Microsoft Entra ID';
      if (url.hostname.includes('github')) return 'GitHub';
      return url.hostname;
    } catch {
      return issuerUrl;
    }
  };

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        eyebrow="Identity & Protection"
        title="Security & Authentication"
        description="Control how you sign in, manage credentials, and review signed-in sessions across your account."
        icon={ShieldCheck}
        badges={
          <>
            <span className={pageHeaderBadgeClass}>
              {isSsoLinked ? 'SSO identity linked' : 'No SSO identity linked'}
            </span>
            <span className={pageHeaderBadgeClass}>Role: {formatRole(user?.role)}</span>
          </>
        }
        stats={[
          {
            label: 'Token Version',
            value: `v${user?.tokenVersion ?? 1}`,
            icon: <KeyRound className="h-3.5 w-3.5" />,
            subtext: 'Session state',
          },
          {
            label: 'Auth Method',
            value: sessionAuthenticationLabel(session?.authenticationMethod),
            icon: <Fingerprint className="h-3.5 w-3.5" />,
            subtext: 'Current session method',
          },
          {
            label: 'Protection',
            value: hasPassword ? 'Secured' : isSsoLinked ? 'SSO Only' : 'Not set up',
            icon: <ShieldCheck className="h-3.5 w-3.5" />,
            subtext:
              hasPassword || isSsoLinked ? 'Credentials valid' : 'No password or SSO identity yet',
          },
        ]}
      />

      <InlineSectionWorkspace
        label="Security sections"
        defaultSectionId="credentials"
        items={[
          { id: 'credentials', label: 'Password' },
          { id: 'sessions', label: 'Signed-in sessions' },
          { id: 'sso', label: 'SSO & provisioning' },
          { id: 'activity', label: 'Recent activity', count: recentAuditLogs.length },
        ]}
      >
        <SectionPane ids={['credentials']}>
          {/* Section 1: Password & Credentials */}
          <SettingsSection
            title="Password & Credentials"
            description="Update your account password. Modifying your credentials will automatically terminate all other active sessions for your protection."
            footer={
              <p className="text-xs text-muted-foreground">
                Passwords must contain at least 8 characters including uppercase, lowercase,
                numbers, and symbols.
              </p>
            }
          >
            {passwordOperationsAllowed ? (
              <SecurityForm hasPassword={hasPassword} />
            ) : (
              <p className="text-sm text-muted-foreground">
                Password creation and changes are blocked by the system authentication policy. Use
                your organization&apos;s identity provider to manage your sign-in credentials.
              </p>
            )}
          </SettingsSection>
        </SectionPane>

        <SectionPane ids={['sessions']}>
          {/* Section 2: Signed-in Sessions */}
          <SettingsSection
            title="Signed-in Sessions"
            description="Every active browser and device session authenticated to your account. Each entry represents an individual authentication session, not just a device profile."
            footer={
              <p className="text-xs text-muted-foreground">
                Revoke all sessions is the authoritative emergency control: it increments your
                identity token version and invalidates every existing browser session.
              </p>
            }
          >
            <ActiveSessionsSection tokenVersion={user?.tokenVersion ?? 1} />
          </SettingsSection>
        </SectionPane>

        <SectionPane ids={['sso']}>
          {/* Section 3: Identity & Single Sign-On */}
          <SettingsSection
            title="Single Sign-On (SSO)"
            description="Enterprise identity federation and third-party login providers."
            footer={
              isAdmin ? (
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted-foreground">
                    As an administrator, you can configure workspace-wide OIDC providers in System
                    Settings.
                  </p>
                  <Button variant="ghost" size="sm" asChild className="gap-1 text-xs h-8">
                    <Link href="/settings/system?section=sso">
                      Configure Workspace SSO & SCIM
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Single Sign-On configuration is centrally managed by your workspace
                  administrators.
                </p>
              )
            }
          >
            <p className="text-sm">
              System policy: {systemPolicy.mode.replaceAll('_', ' ')}. Current session method:{' '}
              {sessionAuthenticationLabel(session?.authenticationMethod)}.
            </p>
            <div className="divide-y text-sm">
              <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-foreground text-sm">Linked Identity</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {isSsoLinked
                      ? 'Your account is linked to enterprise identity providers (OIDC / OAuth).'
                      : 'You sign in directly using email and password.'}
                  </p>
                </div>
                <div>
                  {isSsoLinked ? (
                    <Badge
                      variant="outline"
                      className="bg-primary/10 text-primary border-primary/20 text-xs"
                    >
                      Identity Linked
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-xs text-muted-foreground">
                      Direct Auth
                    </Badge>
                  )}
                </div>
              </div>

              {user?.lastOidcSync && (
                <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-foreground text-sm">
                      Last Identity Provider Sync
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Synchronized profile claims and authorization tokens
                    </p>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">
                    {new Date(user.lastOidcSync).toLocaleString()}
                  </span>
                </div>
              )}

              {user?.oidcIdentities && user.oidcIdentities.length > 0 && (
                <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-foreground text-sm">Linked Providers</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Third-party authentication connections
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {user.oidcIdentities.map((identity, idx) => (
                      <Badge key={idx} variant="secondary" className="capitalize text-xs">
                        {formatIssuerName(identity.issuer)}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </SettingsSection>

          {/* Section 4: SCIM 2.0 User Provisioning Pointer (Admins only) */}
          {isAdmin && (
            <SettingsSection
              title="SCIM 2.0 User Provisioning"
              description="Automate identity lifecycle management: provision, synchronize, and de-provision users directly from Microsoft Entra ID, Okta, or other identity providers."
              footer={
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted-foreground">
                    OpsKnight implements RFC 7644 SCIM 2.0 for automated user lifecycle operations.
                  </p>
                  <Button variant="ghost" size="sm" asChild className="gap-1 text-xs h-8">
                    <Link href="/settings/system?section=scim">
                      Configure SCIM Provisioning
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </div>
              }
            >
              <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
                <div>
                  <p className="font-medium text-foreground">
                    Centralized Enterprise Identity Control Plane
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    SCIM 2.0 endpoint credentials, tenant URL, and identity provider setup guides
                    are managed alongside Single Sign-On in System Settings.
                  </p>
                </div>
                <Button size="sm" asChild className="shrink-0 gap-1.5 text-xs h-8">
                  <Link href="/settings/system?section=sso">
                    Go to SSO & SCIM Settings
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>
            </SettingsSection>
          )}

          {mcpInForce && <McpConnectEntry />}
        </SectionPane>

        <SectionPane ids={['activity']}>
          {/* Section 5: Recent Security Activity */}
          <SettingsSection
            title="Recent Security Activity"
            description="Audit history of authentication and credential events on your account."
            footer={
              <p className="text-xs text-muted-foreground">
                All security events are immutable and archived in the OpsKnight compliance audit
                trail.
              </p>
            }
          >
            <SecurityRecentActivity events={recentAuditLogs} userEmail={email} />
          </SettingsSection>
        </SectionPane>
      </InlineSectionWorkspace>
    </div>
  );
}
