import { notFound, redirect } from 'next/navigation';
import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import { assertAdmin } from '@/lib/rbac';
import prisma from '@/lib/prisma';
import { SettingsPageHeader } from '@/components/settings/layout/SettingsPageHeader';
import { IntegrationStatusBadge } from '@/components/settings/integrations/IntegrationStatus';
import { pageHeaderBadgeClass } from '@/components/patterns/PageHeader';
import { Button } from '@/components/ui/shadcn/button';
import { Globe, Layers, Users, Megaphone, Key, ExternalLink } from 'lucide-react';
import StatusPageWorkspace from '@/components/status-page/StatusPageWorkspace';
import { getStatusPageSnapshot, buildStatusPageSnapshot } from '@/lib/status-pages/snapshot';
import type { StatusAnnouncementType } from '@/lib/validation';
import { currentLoginRedirectUrl, requirePageAccess } from '@/lib/access/server';
import { getBaseUrl } from '@/lib/env-validation';
import { getStatusPagePublicBaseUrl } from '@/lib/status-page-url';
import {
  publicationBadge,
  readStatusPagePublicationState,
} from '@/lib/status-pages/publish-configuration';

function normalizeAnnouncementType(value: string): StatusAnnouncementType {
  switch (value) {
    case 'INCIDENT':
    case 'MAINTENANCE':
    case 'UPDATE':
    case 'WARNING':
    case 'INFO':
      return value;
    default:
      return 'INFO';
  }
}

export default async function StatusPageWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ pageId: string }>;
  searchParams: Promise<{ announce?: string | string[] }>;
}) {
  await requirePageAccess('/settings/status-pages/[pageId]');
  const session = await getServerSession(await getAuthOptions());
  if (!session) redirect(await currentLoginRedirectUrl());
  try {
    await assertAdmin();
  } catch {
    redirect('/');
  }

  const { pageId } = await params;
  // From an incident's "Post status update"; the draft loader re-checks the incident.
  const { announce } = await searchParams;
  const draftIncidentId =
    typeof announce === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(announce) ? announce : undefined;
  const [statusPage, allServices, liveSnapshotResult, publication] = await Promise.all([
    prisma.statusPage.findUnique({
      where: { id: pageId },
      include: {
        services: { include: { service: true } },
        businessServices: {
          select: {
            businessServiceId: true,
            order: true,
            displayName: true,
            showOnPage: true,
            showMembers: true,
            statusOverride: true,
            statusOverrideUntil: true,
          },
        },
        announcements: { orderBy: { startDate: 'desc' }, take: 20 },
        // The token hash never leaves the server: this payload is sent to a client component.
        apiTokens: { omit: { tokenHash: true }, orderBy: { createdAt: 'desc' }, take: 50 },
        _count: {
          select: {
            subscriptions: { where: { verified: true, unsubscribedAt: null } },
            announcements: true,
            apiTokens: { where: { revokedAt: null } },
          },
        },
      },
    }),
    prisma.service.findMany({ orderBy: { name: 'asc' } }),
    getStatusPageSnapshot(pageId).catch(() => null),
    readStatusPagePublicationState(pageId).catch(() => null),
  ]);
  const allBusinessServices = (
    await prisma.businessService.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        members: { select: { serviceId: true } },
        // Edges where this service is the child: the business services it supports.
        supports: { select: { parentId: true } },
      },
    })
  ).map(item => ({
    id: item.id,
    name: item.name,
    memberServiceIds: item.members.map(member => member.serviceId),
    parentIds: item.supports.map(edge => edge.parentId),
  }));
  if (!statusPage) notFound();

  const liveSnapshot =
    liveSnapshotResult?.snapshot ??
    (await buildStatusPageSnapshot(pageId, 'preview').catch(() => null));

  const formattedStatusPage = {
    ...statusPage,
    allowedCustomFields: Array.isArray(statusPage.allowedCustomFields)
      ? statusPage.allowedCustomFields.filter((value): value is string => typeof value === 'string')
      : [],
    announcements: (statusPage.announcements ?? []).map(announcement => ({
      ...announcement,
      type: normalizeAnnouncementType(announcement.type),
      startDate: announcement.startDate.toISOString(),
      endDate: announcement.endDate?.toISOString() || null,
      publishAt: announcement.publishAt?.toISOString() || null,
      createdAt: announcement.createdAt?.toISOString() || null,
      updatedAt: announcement.updatedAt?.toISOString() || null,
      affectedServiceIds: Array.isArray(announcement.affectedServiceIds)
        ? (announcement.affectedServiceIds as string[])
        : null,
    })),
    apiTokens: statusPage.apiTokens.map(token => ({
      ...token,
      createdAt: token.createdAt.toISOString(),
      lastUsedAt: token.lastUsedAt?.toISOString() || null,
      revokedAt: token.revokedAt?.toISOString() || null,
    })),
  };
  const publicHref = `/status${statusPage.slug ? `/${statusPage.slug}` : ''}`;
  const visibleServicesCount = statusPage.services.filter(s => s.showOnPage).length;
  const subscriberCount = statusPage._count.subscriptions;

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        title={statusPage.name}
        trail={[{ label: statusPage.name }]}
        description={
          statusPage.customDomain || statusPage.subdomain
            ? `${statusPage.customDomain || new URL(getStatusPagePublicBaseUrl(statusPage)).host} · ${publicHref}`
            : `Public URL ${publicHref}`
        }
        icon={Globe}
        badges={
          <>
            <IntegrationStatusBadge
              onDark
              {...publicationBadge(
                publication?.status ?? (statusPage.enabled ? 'PUBLISHING' : 'DISABLED')
              )}
            />
            {statusPage.isDefault && <span className={pageHeaderBadgeClass}>Default page</span>}
            <span className={pageHeaderBadgeClass}>
              {statusPage.requireAuth ? 'Sign-in required' : 'Public'}
            </span>
          </>
        }
        primaryAction={
          statusPage.enabled && !statusPage.requireAuth ? (
            <Button asChild size="sm" className="gap-2">
              <a href={publicHref} target="_blank" rel="noopener noreferrer">
                Open live page
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </Button>
          ) : undefined
        }
        stats={[
          {
            label: 'Mapped Services',
            value: `${visibleServicesCount}`,
            icon: <Layers className="h-3.5 w-3.5" />,
            subtext: `${statusPage.services.length} total assigned`,
          },
          {
            label: 'Subscribers',
            value: `${subscriberCount}`,
            icon: <Users className="h-3.5 w-3.5" />,
            subtext: 'Active verified',
          },
          {
            label: 'Announcements',
            value: `${statusPage._count.announcements}`,
            icon: <Megaphone className="h-3.5 w-3.5" />,
            subtext: 'All notices',
          },
          {
            label: 'API Tokens',
            value: `${statusPage._count.apiTokens}`,
            icon: <Key className="h-3.5 w-3.5" />,
            subtext: 'Active credentials',
          },
        ]}
      />
      <div className="overflow-hidden rounded-lg border border-border bg-card shadow-xs">
        <StatusPageWorkspace
          key={statusPage.id}
          statusPage={formattedStatusPage}
          allServices={allServices}
          allBusinessServices={allBusinessServices}
          liveSnapshot={liveSnapshot}
          draftIncidentId={draftIncidentId}
          appHost={new URL(getBaseUrl()).host}
        />
      </div>
    </div>
  );
}
