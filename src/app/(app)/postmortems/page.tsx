import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { getAllPostmortems } from './actions';
import { postmortemThemesAction } from './helper-actions';
import OnDemandExplain from '@/components/intelligence/OnDemandExplain';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { getCurrentAuthorizationActor, getUserPermissions } from '@/lib/rbac';
import {
  incidentReadWhere,
  postmortemReadWhere,
  serviceReadWhere,
} from '@/lib/authorization-filters';
import prisma from '@/lib/prisma';
import Link from 'next/link';
import DetailHeroBanner from '@/components/ui/DetailHeroBanner';
import { FileText, CheckCircle2, Clock, Archive, Plus, Settings2 } from 'lucide-react';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import { Button } from '@/components/ui/shadcn/button';
import PostmortemsListTable from '@/components/postmortem/PostmortemsListTable';

import PostmortemsFilters from '@/components/postmortem/PostmortemsFilters';
import { parsePageParam, parseEnumValue } from '@/lib/pagination-parser';
import { currentLoginRedirectUrl, requirePageAccess } from '@/lib/access/server';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability } from '@/lib/authorization-policy';

export default async function PostmortemsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    visibility?: string;
    search?: string;
    serviceId?: string;
    page?: string;
  }>;
}) {
  await requirePageAccess('/postmortems');
  const session = await getServerSession(await getAuthOptions());
  if (!session) {
    redirect(await currentLoginRedirectUrl());
  }

  const params = await searchParams;
  const requestedStatus = parseEnumValue(params.status, [
    'DRAFT',
    'PUBLISHED',
    'ARCHIVED',
  ] as const);
  const requestedVisibility = parseEnumValue(params.visibility, ['PUBLIC', 'PRIVATE'] as const);
  const search = params.search;
  const serviceId = params.serviceId;
  const page = parsePageParam(params.page);
  const [permissions, actor] = await Promise.all([
    getUserPermissions(),
    getCurrentAuthorizationActor(),
  ]);

  // Drafts and archived rows are working material: only draft readers see them, their counts or tabs.
  const canViewDrafts = actorHasCapability(actor, CAPABILITIES.POSTMORTEM_DRAFT_READ);
  const status = canViewDrafts || requestedStatus === 'PUBLISHED' ? requestedStatus : undefined;

  const [{ postmortems, pagination }, services] = await Promise.all([
    getAllPostmortems({ status, visibility: requestedVisibility, search, serviceId, page }),
    prisma.service.findMany({
      where: serviceReadWhere(actor),
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  const canCreate = permissions.isResponderOrAbove;
  const canManageAi = actorHasCapability(actor, CAPABILITIES.INTELLIGENCE_MANAGE);
  const [helpersOn, aiStatus] = await Promise.all([
    opsHelpersOn().catch(() => false),
    getAiPublicStatus().catch(() => null),
  ]);

  // Badge count of resolved incidents still missing a postmortem (a count, so it is never capped).
  const incidentsWithoutPostmortem = canCreate
    ? await prisma.incident.count({
        where: {
          AND: [incidentReadWhere(actor), { status: 'RESOLVED', postmortem: null }],
        },
      })
    : 0;

  // Fetch counts for metrics and quick-filter chips
  const postmortemAccess = postmortemReadWhere(actor);
  const [totalCount, publishedCount, draftCount, archivedCount, publicCount, privateCount] =
    await Promise.all([
      prisma.postmortem.count({ where: postmortemAccess }),
      prisma.postmortem.count({ where: { AND: [postmortemAccess, { status: 'PUBLISHED' }] } }),
      prisma.postmortem.count({ where: { AND: [postmortemAccess, { status: 'DRAFT' }] } }),
      prisma.postmortem.count({ where: { AND: [postmortemAccess, { status: 'ARCHIVED' }] } }),
      prisma.postmortem.count({ where: { AND: [postmortemAccess, { isPublic: true }] } }),
      prisma.postmortem.count({ where: { AND: [postmortemAccess, { isPublic: false }] } }),
    ]);

  return (
    <div className="w-full space-y-5">
      {/* Centralized Hero Header */}
      <DetailHeroBanner
        tag="Incident Learning"
        title="Postmortems"
        icon={
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 text-primary-foreground ring-1 ring-inset ring-primary-foreground/20">
            <FileText className="h-6 w-6" aria-hidden="true" />
          </div>
        }
        subtitle={
          <p className="text-xs text-primary-foreground/85 leading-relaxed">
            Learn from incidents, document root-cause analyses, track incident timelines, and build
            resilient systems.
          </p>
        }
        statsPlacement="bottom"
        actions={
          canCreate && incidentsWithoutPostmortem > 0 ? (
            <Button
              asChild
              size="sm"
              className="h-9 gap-1.5 bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 shadow-2xs transition-colors hover:bg-white dark:bg-zinc-200 dark:text-zinc-950 dark:hover:bg-zinc-100 shrink-0"
            >
              <Link href="/postmortems/create">
                <Plus className="h-4 w-4" />
                Create Postmortem
              </Link>
            </Button>
          ) : undefined
        }
        stats={[
          {
            label: 'Total',
            value: totalCount,
            icon: <FileText className="h-3.5 w-3.5" />,
            href: '/postmortems',
            active: !status,
          },
          {
            label: 'Published',
            value: publishedCount,
            icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-200" />,
            valueClassName: publishedCount > 0 ? 'text-emerald-200' : undefined,
            href: '/postmortems?status=PUBLISHED',
            active: status === 'PUBLISHED',
          },
          ...(canViewDrafts
            ? [
                {
                  label: 'Drafts',
                  value: draftCount,
                  icon: <Clock className="h-3.5 w-3.5 text-amber-200" />,
                  valueClassName: draftCount > 0 ? 'text-amber-200' : undefined,
                  href: '/postmortems?status=DRAFT',
                  active: status === 'DRAFT',
                },
                {
                  label: 'Archived',
                  value: archivedCount,
                  icon: <Archive className="h-3.5 w-3.5 text-slate-200" />,
                  valueClassName: archivedCount > 0 ? 'text-slate-200' : undefined,
                  href: '/postmortems?status=ARCHIVED',
                  active: status === 'ARCHIVED',
                },
              ]
            : []),
        ]}
      />

      <div className="space-y-4 md:space-y-6">
        {(helpersOn || aiStatus?.squireEnabled || totalCount > 0) && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-2xs"
            data-testid="postmortems-ai-bar"
          >
            <span className="min-w-[200px] flex-1 truncate text-muted-foreground tabular-nums">
              {publishedCount} published
              {canViewDrafts ? ` · ${draftCount} draft${draftCount === 1 ? '' : 's'}` : ''}
              {incidentsWithoutPostmortem > 0
                ? ` · ${incidentsWithoutPostmortem} resolved awaiting review`
                : ''}
            </span>

            {!helpersOn && canManageAi && (
              <Link
                href="/settings/intelligence"
                className="inline-flex h-8 shrink-0 items-center gap-1 px-1.5 text-2xs font-medium text-muted-foreground hover:text-foreground"
              >
                <Settings2 className="h-3 w-3" aria-hidden="true" />
                <span>Enable AI helpers</span>
              </Link>
            )}

            {helpersOn && (
              <OnDemandExplain
                variant="inline"
                fullWidthExpand
                label="Find recurring themes"
                load={postmortemThemesAction}
              />
            )}

            {aiStatus?.squireEnabled && (
              <AskSquireQuestion
                assistantName={aiStatus.squireName}
                label={`Ask ${aiStatus.squireName}`}
                question="What recurring failure themes or open follow-up action items stand out across recent postmortems?"
                subject="postmortems"
                className="h-8 shrink-0 px-2.5 text-xs"
              />
            )}
          </div>
        )}

        {/* Unified Search & Filters Toolbar */}
        <PostmortemsFilters
          currentStatus={status}
          currentVisibility={requestedVisibility}
          canViewDrafts={canViewDrafts}
          currentSearch={search}
          currentServiceId={serviceId}
          services={services}
          counts={{
            all: totalCount,
            published: publishedCount,
            drafts: draftCount,
            archived: archivedCount,
            public: publicCount,
            private: privateCount,
          }}
          postmortemsData={postmortems}
        />

        {/* Postmortems List */}
        <PostmortemsListTable
          postmortems={postmortems}
          pagination={pagination}
          canManage={canCreate}
        />
      </div>
    </div>
  );
}
