import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import { redirect } from 'next/navigation';
import PostmortemForm from '@/components/PostmortemForm';
import { getCurrentAuthorizationActor, getUserPermissions } from '@/lib/rbac';
import { dashboardUserReadWhere, incidentReadWhere } from '@/lib/authorization-filters';
import prisma from '@/lib/prisma';
import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/patterns';
import { Button } from '@/components/ui/shadcn/button';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { AlertTriangle, FileWarning } from 'lucide-react';
import { getJiraCapabilities } from '@/lib/jira-capabilities';
import { serializeJiraIssueReference } from '@/lib/jira-references';
import { getAiSettings } from '@/lib/intelligence/ai/settings';
import { currentLoginRedirectUrl, requirePageAccess } from '@/lib/access/server';

export default async function CreatePostmortemPage() {
  await requirePageAccess('/postmortems/create');
  // AI drafting is offered only while an administrator has enabled AI.
  const aiDraftAvailable = await getAiSettings()
    .then(settings => settings.enabled)
    .catch(() => false);
  const session = await getServerSession(await getAuthOptions());
  if (!session) {
    redirect(await currentLoginRedirectUrl());
  }

  const [permissions, actor] = await Promise.all([
    getUserPermissions(),
    getCurrentAuthorizationActor(),
  ]);
  const canCreate = permissions.isResponderOrAbove;

  if (!canCreate) {
    return (
      <div className="p-6">
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>You don&apos;t have permission to create postmortems.</AlertDescription>
        </Alert>
      </div>
    );
  }

  const resolvedIncidentRows = await prisma.incident.findMany({
    where: {
      AND: [incidentReadWhere(actor), { status: 'RESOLVED', postmortem: null }],
    },
    include: {
      service: {
        select: {
          name: true,
        },
      },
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
    orderBy: { resolvedAt: 'desc' },
    take: 100,
  });

  const resolvedIncidents = resolvedIncidentRows.map(incident => ({
    id: incident.id,
    title: incident.title,
    resolvedAt: incident.resolvedAt,
    service: incident.service,
    jiraIssues: incident.externalIssueLinks.map(serializeJiraIssueReference),
  }));

  const users = await prisma.user.findMany({
    where: { AND: [{ status: 'ACTIVE' }, dashboardUserReadWhere(actor)] },
    select: { id: true, name: true, email: true },
    orderBy: { name: 'asc' },
  });

  // No incident has been selected/persisted yet, so action-item Jira mutations
  // deliberately stay non-operational. Incident Jira references are still
  // inherited read-only as soon as the user selects an incident above.
  const jiraCapability = await getJiraCapabilities({
    serviceId: null,
    canManage: canCreate,
  });

  return (
    <div className="w-full space-y-6">
      <PageHeader
        eyebrow="Learning & Reliability"
        title="Create Postmortem"
        description="Select a resolved incident and document what happened, why it occurred, and follow-up actions."
        icon={FileWarning}
        breadcrumbs={[{ label: 'Postmortems', href: '/postmortems' }, { label: 'Create' }]}
        stats={[
          {
            label: 'Eligible incidents',
            value: resolvedIncidents.length,
            icon: <FileWarning className="h-3.5 w-3.5" aria-hidden />,
          },
        ]}
      />

      {resolvedIncidents.length === 0 ? (
        <EmptyState
          variant="dashed"
          icon={<FileWarning />}
          title="No Resolved Incidents Available"
          description="There are no resolved incidents without postmortems. Resolve an incident first to create a postmortem."
          action={
            <Button asChild size="sm">
              <Link href="/incidents">View Incidents</Link>
            </Button>
          }
        />
      ) : (
        <PostmortemForm
          aiDraftAvailable={aiDraftAvailable}
          incidentId=""
          users={users}
          resolvedIncidents={resolvedIncidents}
          jiraCapability={jiraCapability}
        />
      )}
    </div>
  );
}
