import { Suspense } from 'react';
import PolicyDependencies from '@/components/policies/PolicyDependencies';
import prisma from '@/lib/prisma';
import { assertCanViewPolicy, getCurrentAuthorizationActor, getUserPermissions } from '@/lib/rbac';
import { loadPolicyIntelligence } from '@/lib/intelligence/ops-insights/policy-intelligence';
import { parseEscalationDelayMinutes } from '@/lib/escalation/policy-validation';
import InsightsPanel from '@/components/intelligence/insights/InsightsPanel';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import { logger } from '@/lib/logger';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import StepsList from '@/components/policies/StepsList';
import type { EditableEscalationCondition } from '@/components/policies/EscalationConditionsEditor';
import DeletePolicyCard from './DeletePolicyCard';
import PolicyActivityTimeline from '@/components/policies/PolicyActivityTimeline';
import PolicyDetailTabs from '@/components/policies/PolicyDetailTabs';
import {
  updatePolicy,
  deletePolicy,
  addPolicyStep,
  updatePolicyStep,
  deletePolicyStep,
  movePolicyStep,
  reorderPolicySteps,
  countPolicyIncidentsMidEscalation,
} from '../actions';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import DetailHeroBanner from '@/components/ui/DetailHeroBanner';
import PolicyHealthBanner from '@/components/policies/PolicyHealthBanner';
import { pageHeaderBadgeClass } from '@/components/patterns/PageHeader';
import { TableRowsSkeleton, toneClasses } from '@/components/patterns';
import { cn } from '@/lib/utils';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { explainPolicyAction } from '../helper-actions';
import { ViewOnlyNotice } from '@/components/settings/form-kit';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/shadcn/card';
import { Button } from '@/components/ui/shadcn/button';
import {
  ShieldAlert,
  Settings,
  AlertTriangle,
  Server,
  Activity,
  Plus,
  ExternalLink,
  Layers,
  Clock,
  Lightbulb,
} from 'lucide-react';
import { Input } from '@/components/ui/shadcn/input';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { requirePageAccess } from '@/lib/access/server';
import PolicySaveButton from '@/components/policies/PolicySaveButton';
import PolicyRepeatCountInput from '@/components/policies/PolicyRepeatCountInput';
import { PEOPLE_ONLY_USER_WHERE } from '@/lib/service-account-identity';
import ServiceSettingsFlashToast from '@/components/service/ServiceSettingsFlashToast';

export const revalidate = 0;

export default async function PolicyDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{
    error?: string;
    saved?: string;
    tab?: string;
    depPage?: string;
    suggestStep?: string;
    suggestDelay?: string;
  }>;
}) {
  await requirePageAccess('/policies/[id]');
  const [{ id }, resolvedSearchParams] = await Promise.all([params, searchParams]);
  const [, currentActor] = await Promise.all([
    assertCanViewPolicy(id),
    getCurrentAuthorizationActor(),
  ]);
  const errorCode = resolvedSearchParams?.error;
  const defaultTab = resolvedSearchParams?.tab;

  const [policy, users, teams, schedules, services, auditLogs, permissions, helpersOn, squire] =
    await Promise.all([
      prisma.escalationPolicy.findUnique({
        where: { id },
        include: {
          steps: {
            include: {
              // StepsList is a client component: select only rendered fields so user
              // rows (passwordHash, phone numbers, token state) never reach the payload.
              targetUser: {
                select: { id: true, name: true, email: true, avatarUrl: true, gender: true },
              },
              targetTeam: {
                select: {
                  id: true,
                  name: true,
                  teamLead: { select: { id: true, name: true, email: true } },
                },
              },
              targetSchedule: { select: { id: true, name: true } },
              conditions: true,
            },
            orderBy: { stepOrder: 'asc' },
          },
          services: {
            include: { team: true },
            orderBy: { name: 'asc' },
          },
        },
      }),
      prisma.user.findMany({
        // People only: a service account cannot answer a page, so it is never offered as a target
        // (nor, by being first alphabetically, the new step's default).
        where: {
          status: 'ACTIVE',
          role: { in: ['ADMIN', 'RESPONDER'] },
          ...PEOPLE_ONLY_USER_WHERE,
        },
        select: { id: true, name: true, email: true, avatarUrl: true, gender: true },
        orderBy: { name: 'asc' },
      }),
      prisma.team.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.onCallSchedule.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.service.findMany({
        where: { escalationPolicyId: id },
        include: { team: true },
        orderBy: { name: 'asc' },
      }),
      prisma.auditLog.findMany({
        where: {
          entityType: 'ESCALATION_POLICY',
          entityId: id,
        },
        include: {
          actor: {
            select: {
              id: true,
              name: true,
              email: true,
              avatarUrl: true,
              gender: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 12,
      }),
      getUserPermissions(),
      opsHelpersOn().catch(() => false),
      getAiPublicStatus().catch(() => null),
    ]);

  if (!policy) notFound();

  const canManagePolicies = permissions.isAdmin;
  const intelligence = await loadPolicyIntelligence(currentActor, policy).catch(
    (error: unknown) => {
      logger.warn('[Intelligence] Policy insights not shown', {
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  );
  const canManageAi = hasCapability(currentActor.role, CAPABILITIES.INTELLIGENCE_MANAGE);
  // "Apply suggestion" links here with a step and a wait; the editor opens pre-filled and saves nothing.
  const suggestedDelay = parseEscalationDelayMinutes(resolvedSearchParams?.suggestDelay);
  const suggestion =
    resolvedSearchParams?.suggestStep &&
    suggestedDelay &&
    policy.steps.some(step => step.id === resolvedSearchParams.suggestStep)
      ? { stepId: resolvedSearchParams.suggestStep, delayMinutes: suggestedDelay }
      : undefined;
  const totalDuration = policy.steps.reduce((acc, s) => acc + s.delayMinutes, 0);

  // Tab 1: Escalation Steps Content
  const stepsContent = (
    <div className="space-y-4">
      <PolicyHealthBanner
        policyId={policy.id}
        policyName={policy.name}
        repeatCount={policy.repeatCount}
        steps={policy.steps.map(step => ({
          id: step.id,
          delayMinutes: step.delayMinutes,
          targetType: step.targetType,
          targetUserId: step.targetUserId,
          targetTeamId: step.targetTeamId,
          targetScheduleId: step.targetScheduleId,
        }))}
        services={policy.services.map(svc => ({
          id: svc.id,
          name: svc.name,
          targetAckMinutes: svc.targetAckMinutes,
        }))}
        totalDurationMinutes={totalDuration}
        helpersOn={helpersOn}
        squireEnabled={Boolean(squire?.squireEnabled)}
        assistantName={squire?.squireName ?? 'Squire'}
        canManageAi={canManageAi}
        explainAction={explainPolicyAction.bind(null, id)}
      />
      <StepsList
        initialSteps={policy.steps.map(step => ({
          ...step,
          conditions: step.conditions as EditableEscalationCondition[],
        }))}
        policyId={policy.id}
        canManage={canManagePolicies}
        updateStep={updatePolicyStep}
        deleteStep={deletePolicyStep}
        moveStep={movePolicyStep}
        reorderSteps={reorderPolicySteps}
        addStep={addPolicyStep}
        countMidEscalation={countPolicyIncidentsMidEscalation}
        users={users}
        teams={teams}
        schedules={schedules}
        stepStats={intelligence?.stepStats}
        suggestion={suggestion}
      />
    </div>
  );

  // Escalation insights: same card as the Activity tab, the list itself from the shared InsightsPanel.
  const insightsContent = intelligence && intelligence.insights.length > 0 && (
    <Card className="border-border bg-card shadow-2xs">
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-bold flex items-center gap-2">
          <Lightbulb className="h-4 w-4 text-primary" />
          Insights
        </CardTitle>
        <CardDescription className="text-xs">
          What OpsKnight noticed about this policy over the last 30 days. Applying a suggestion
          opens the step editor with the change filled in; nothing changes until you save.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <InsightsPanel
          insights={intelligence.insights}
          canDecide={intelligence.canDecide}
          squireName={squire?.squireEnabled ? squire.squireName : null}
          draftLabel="Apply suggestion"
          label="Escalation policy insights"
        />
      </CardContent>
    </Card>
  );

  // Tab 2: Linked Services Content
  const servicesContent = (
    <Card className="border-border bg-card shadow-2xs">
      <CardHeader className="pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle className="text-base font-bold flex items-center gap-2">
              <Server className="h-4 w-4 text-primary" />
              Attached Services ({services.length})
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              Services currently routing incident notifications and alerts through this escalation
              policy.
            </CardDescription>
          </div>
          {canManagePolicies && (
            <Button asChild variant="outline" size="sm" className="text-xs gap-1.5 h-8">
              <Link href="/services">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Manage Service Links
              </Link>
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {services.length === 0 ? (
          <div className="p-8 text-center rounded-xl border border-dashed border-border bg-muted/20 space-y-2">
            <Server className="h-8 w-8 text-muted-foreground/60 mx-auto" />
            <h4 className="text-sm font-semibold text-foreground">No services attached</h4>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Attach services to this escalation policy so that when alerts fire on a service,
              responders are notified in the configured step order.
            </p>
            {canManagePolicies && (
              <div className="pt-2">
                <Button asChild size="sm" className="text-xs">
                  <Link href="/services">Browse Services</Link>
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {services.map(service => (
              <Link key={service.id} href={`/services/${service.id}`} className="block group">
                <div className="p-4 rounded-xl border border-border bg-card hover:border-primary/50 hover:bg-primary/5 transition-all flex items-start justify-between shadow-2xs">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-semibold text-xs text-foreground group-hover:text-primary transition-colors flex items-center gap-1.5 truncate">
                      <Server className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary shrink-0 transition-colors" />
                      <span className="truncate">{service.name}</span>
                    </div>
                    {service.team ? (
                      <p className="text-xs text-muted-foreground truncate">
                        Team:{' '}
                        <span className="font-medium text-foreground">{service.team.name}</span>
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground italic">No team assigned</p>
                    )}
                  </div>
                  <ExternalLink className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary shrink-0 ml-2 transition-colors" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );

  // Tab 3: Policy Activity History Content
  const activityContent = (
    <Card className="border-border bg-card shadow-2xs">
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-bold flex items-center gap-2">
          <Activity className="h-4 w-4 text-primary" />
          Audit & Modification History
        </CardTitle>
        <CardDescription className="text-xs">
          Real-time record of all updates, step changes, and configuration modifications made to
          this policy.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <PolicyActivityTimeline logs={auditLogs} />
      </CardContent>
    </Card>
  );

  // Tab 4: Policy Settings & Danger Zone Content
  const settingsContent = (
    <div className="space-y-6">
      {/* General Information Card */}
      <Card className="overflow-hidden border-border/70 shadow-2xs">
        <CardHeader className="border-b bg-muted/20 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
              <Settings className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm font-semibold">General Information</CardTitle>
              <CardDescription className="text-xs">
                Update the escalation policy name and description
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-4 sm:p-5">
          {resolvedSearchParams?.saved === '1' && (
            <ServiceSettingsFlashToast serviceId={`policy:${policy.id}`} message="Policy saved" />
          )}
          {canManagePolicies ? (
            <form action={updatePolicy.bind(null, policy.id)} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Policy Name <span className="text-destructive">*</span>
                </label>
                <Input name="name" defaultValue={policy.name} required className="text-xs h-9" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Description</label>
                <Textarea
                  name="description"
                  defaultValue={policy.description || ''}
                  className="resize-none text-xs"
                  rows={4}
                  placeholder="Describe the operational purpose of this escalation policy..."
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="policy-repeat-count"
                  className="text-xs font-semibold text-foreground"
                >
                  Repeat policy
                </label>
                <PolicyRepeatCountInput defaultValue={policy.repeatCount} />
                <p id="policy-repeat-count-help" className="text-xs text-muted-foreground">
                  If nobody acknowledges after the last level, start again at level 1 this many
                  times (0 to 9). 0 stops after the last level.
                </p>
              </div>
              <div className="flex justify-end pt-2">
                <PolicySaveButton />
              </div>
            </form>
          ) : (
            <ViewOnlyNotice what="this escalation policy" />
          )}
        </CardContent>
      </Card>

      {/* Danger Zone Card */}
      {canManagePolicies && (
        <DeletePolicyCard
          policyId={policy.id}
          policyName={policy.name}
          servicesUsingPolicy={services.map(s => ({ id: s.id, name: s.name }))}
          deletePolicyAction={deletePolicy}
        />
      )}
    </div>
  );

  return (
    <div className="w-full space-y-6">
      {/* Centralized Hero Header */}
      <DetailHeroBanner
        breadcrumb={{
          label: 'Escalation Policies',
          href: '/policies',
          current: policy.name,
        }}
        tag="Incident Response Routing"
        title={policy.name}
        icon={
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 text-primary-foreground ring-1 ring-inset ring-primary-foreground/20">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>
        }
        subtitle={
          <p className="text-xs text-primary-foreground/85 leading-relaxed">
            {policy.description || 'No description provided for this escalation policy.'}
          </p>
        }
        badges={
          <>
            <span className={pageHeaderBadgeClass}>
              {policy.archivedAt ? 'Archived' : 'Active'}
            </span>
            <span className={pageHeaderBadgeClass}>
              {policy.repeatCount > 0 ? `Repeats ${policy.repeatCount}×` : 'Single pass'}
            </span>
          </>
        }
        stats={[
          {
            label: 'Steps',
            value: policy.steps.length,
            icon: <Layers className="h-3.5 w-3.5" />,
          },
          {
            label: 'Services',
            value: services.length,
            icon: <Server className="h-3.5 w-3.5" />,
          },
          {
            label: 'Cycle Time',
            value: `~${totalDuration}m`,
            icon: <Clock className="h-3.5 w-3.5" />,
          },
        ]}
        alert={
          errorCode === 'duplicate-policy' ? (
            <div
              className={cn(
                'flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium',
                toneClasses('critical').soft
              )}
            >
              <AlertTriangle className="h-4 w-4" />
              An escalation policy with this name already exists.
            </div>
          ) : errorCode === 'invalid-repeat' ? (
            <div
              className={cn(
                'flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium',
                toneClasses('critical').soft
              )}
            >
              <AlertTriangle className="h-4 w-4" />
              Repeat policy must be a whole number from 0 to 9.
            </div>
          ) : undefined
        }
      />

      {/* Clean Tabbed Workspace Layout */}
      <PolicyDetailTabs
        defaultTab={defaultTab}
        stepCount={policy.steps.length}
        serviceCount={services.length}
        activityCount={auditLogs.length}
        steps={stepsContent}
        services={servicesContent}
        activity={activityContent}
        insightCount={intelligence?.insights.length ?? 0}
        insights={insightsContent || undefined}
        settings={settingsContent}
        dependencies={
          <Suspense
            fallback={
              <TableRowsSkeleton
                rows={3}
                columns={2}
                showHeader={false}
                label="Loading dependencies"
              />
            }
          >
            <PolicyDependencies
              page={Number(resolvedSearchParams?.depPage ?? 1)}
              policyId={id}
              archived={!!policy.archivedAt}
              canManage={permissions.isAdmin}
            />
          </Suspense>
        }
      />
    </div>
  );
}
