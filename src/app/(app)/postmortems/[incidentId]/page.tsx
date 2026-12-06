import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import { notFound, redirect } from 'next/navigation';
import { getPostmortem } from '../actions';
import PostmortemForm from '@/components/PostmortemForm';
import PostmortemDetailView from '@/components/postmortem/PostmortemDetailView';
import { getCurrentAuthorizationActor, getUserPermissions } from '@/lib/rbac';
import { postmortemEditWhere } from '@/lib/postmortems/authorization';
import { dashboardUserReadWhere, incidentReadWhere } from '@/lib/authorization-filters';
import prisma from '@/lib/prisma';
import Link from 'next/link';
import { PageHeader } from '@/components/patterns';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Button } from '@/components/ui/shadcn/button';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { AlertTriangle, FileWarning } from 'lucide-react';
import { getJiraCapabilities } from '@/lib/jira-capabilities';
import { serializeJiraIssueReference } from '@/lib/jira-references';
import { getAiSettings } from '@/lib/intelligence/ai/settings';
import { currentLoginRedirectUrl, requirePageAccess } from '@/lib/access/server';
import { decodeHtmlEntities } from '@/lib/html-sanitize';

export default async function PostmortemPage({
  params,
  searchParams,
}: {
  params: Promise<{ incidentId: string }>;
  searchParams?: Promise<{ edit?: string }>;
}) {
  await requirePageAccess('/postmortems/[incidentId]');
  // AI drafting is offered only while an administrator has enabled AI.
  const aiDraftAvailable = await getAiSettings()
    .then(settings => settings.enabled)
    .catch(() => false);
  const session = await getServerSession(await getAuthOptions());
  if (!session) {
    redirect(await currentLoginRedirectUrl());
  }

  const { incidentId } = await params;
  const searchParamsData = await searchParams;
  const editMode = searchParamsData?.edit === 'true';

  const postmortem = await getPostmortem(incidentId);
  const [permissions, actor] = await Promise.all([
    getUserPermissions(),
    getCurrentAuthorizationActor(),
  ]);
  // Saving is limited to administrators, the author, the assignee and the service team, so the
  // Edit button follows the same rule instead of every responder.
  const canEdit =
    permissions.isResponderOrAbove &&
    (!postmortem ||
      (await prisma.postmortem.count({
        where: { AND: [{ incidentId }, postmortemEditWhere(actor)] },
      })) > 0);
  const canView = postmortem ? postmortem.status === 'PUBLISHED' || canEdit : canEdit;

  // Resolve the incident once through the authorization boundary. Jira links
  // owned by the incident are inherited as read-only context by the postmortem
  // and its action items; they are not duplicated into ActionItem link rows.
  const incidentContext = await prisma.incident.findFirst({
    where: { AND: [incidentReadWhere(actor), { id: incidentId }] },
    select: {
      id: true,
      title: true,
      status: true,
      serviceId: true,
      externalIssueLinks: {
        where: { provider: 'JIRA' },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          provider: true,
          externalKey: true,
          externalUrl: true,
          externalStatus: true,
          externalAssignee: true,
          syncState: true,
        },
      },
    },
  });

  if (!incidentContext) notFound();

  const incidentJiraIssues = incidentContext.externalIssueLinks.map(serializeJiraIssueReference);
  const jiraCapability = await getJiraCapabilities({
    serviceId: incidentContext.serviceId,
    canManage: canEdit,
  });

  const users = await prisma.user.findMany({
    where: { AND: [{ status: 'ACTIVE' }, dashboardUserReadWhere(actor)] },
    select: { id: true, name: true, email: true, avatarUrl: true, gender: true },
    orderBy: { name: 'asc' },
  });

  if (!postmortem) {
    // A draft the person cannot read is still there: offering "Create" would only fail on save.
    if (await prisma.postmortem.count({ where: { incidentId } })) {
      return (
        <div className="w-full py-2">
          <Card className="text-center">
            <CardContent className="py-8">
              <h2 className="text-xl font-semibold mb-2">Postmortem not visible</h2>
              <p className="text-muted-foreground mb-4">
                This incident already has a postmortem, but you can&apos;t view it. Ask its author
                or an administrator.
              </p>
              <Button asChild>
                <Link href={`/incidents/${incidentId}`}>View Incident</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      );
    }
    if (incidentContext.status !== 'RESOLVED') {
      return (
        <div className="w-full py-2">
          <Card className="text-center">
            <CardContent className="py-8">
              <h2 className="text-xl font-semibold mb-2">Incident Not Resolved</h2>
              <p className="text-muted-foreground mb-4">
                Postmortems can only be created for resolved incidents.
              </p>
              <Button asChild>
                <Link href={`/incidents/${incidentId}`}>View Incident</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      );
    }

    return (
      <div className="w-full space-y-6">
        <PageHeader
          eyebrow="Learning & Reliability"
          title="Create Postmortem"
          description={`Incident: ${decodeHtmlEntities(incidentContext.title)}`}
          icon={FileWarning}
          breadcrumbs={[{ label: 'Postmortems', href: '/postmortems' }, { label: 'Create' }]}
        />

        {canEdit ? (
          <PostmortemForm
            aiDraftAvailable={aiDraftAvailable}
            incidentId={incidentId}
            users={users}
            jiraCapability={jiraCapability}
            incidentJiraIssues={incidentJiraIssues}
          />
        ) : (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>
              You don&apos;t have permission to create postmortems.
            </AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  const displayTitle = decodeHtmlEntities(postmortem.title);
  const displayIncidentTitle = decodeHtmlEntities(postmortem.incident.title);

  return (
    <div className="w-full space-y-6">
      <PageHeader
        eyebrow="Learning & Reliability"
        title={displayTitle}
        description={
          <>
            Postmortem for{' '}
            <Link
              href={`/incidents/${incidentId}`}
              className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
            >
              {displayIncidentTitle}
            </Link>
          </>
        }
        icon={FileWarning}
        breadcrumbs={[{ label: 'Postmortems', href: '/postmortems' }, { label: displayTitle }]}
      />

      {canView ? (
        editMode && canEdit ? (
          <PostmortemForm
            aiDraftAvailable={aiDraftAvailable}
            incidentId={incidentId}
            initialData={postmortem}
            users={users}
            jiraCapability={jiraCapability}
            incidentJiraIssues={incidentJiraIssues}
          />
        ) : (
          <PostmortemDetailView
            postmortem={postmortem}
            users={users}
            canEdit={canEdit}
            incidentId={incidentId}
            jiraCapability={jiraCapability}
            incidentJiraIssues={incidentJiraIssues}
          />
        )
      ) : (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            You don&apos;t have permission to view this postmortem. Only published postmortems are
            publicly viewable.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
