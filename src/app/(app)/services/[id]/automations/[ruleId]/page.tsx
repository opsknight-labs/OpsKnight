import Link from 'next/link';
import UserAvatar from '@/components/UserAvatar';
import { notFound } from 'next/navigation';
import { formatDistanceToNow } from 'date-fns';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ClipboardCheck,
  FlaskConical,
  Gauge,
  GitBranch,
  Hand,
  History,
  PauseCircle,
  Play,
  PlayCircle,
  Radio,
  Route,
  ScrollText,
  Server,
  Settings2,
  ShieldCheck,
  Lightbulb,
  Zap,
} from 'lucide-react';
import { z } from 'zod/v3';
import prisma from '@/lib/prisma';
import {
  assertCanViewService,
  assertCanModifyService,
  assertCapability,
  getCurrentUser,
  getUserPermissions,
} from '@/lib/rbac';
import { getUserTimeZone } from '@/lib/timezone';
import { CAPABILITIES } from '@/lib/authorization';
import { getBindingReadiness } from '@/lib/runbooks/binding-readiness';
import { describeBinding } from '@/lib/runbooks/presentation/binding-contract';
import PageHeader, { pageHeaderActionClass } from '@/components/patterns/PageHeader';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import RuleConfigurationCheck from '@/components/runbooks/RuleConfigurationCheck';
import RunbookExecutionPreview from '@/components/runbooks/RunbookExecutionPreview';
import { ActionForm, SubmitButton } from '@/components/runbooks/RunbookControls';
import { RuleActionTile, RuleSection } from '@/components/service/automation-rule/RuleSection';
import { AutomationRuleTabs } from '@/components/service/automation-rule/AutomationRuleTabs';
import { RuleStatusPill } from '@/components/service/automation-rule/RuleStatusPill';
import { RuleAtAGlance } from '@/components/service/automation-rule/RuleAtAGlance';
import { RuleLifecycleStepper } from '@/components/service/automation-rule/RuleLifecycleStepper';
import { RuleReadiness } from '@/components/service/automation-rule/RuleReadiness';
import { RuleTrigger } from '@/components/service/automation-rule/RuleTrigger';
import { RuleVersionInputs } from '@/components/service/automation-rule/RuleVersionInputs';
import { RuleExecutionHistory } from '@/components/service/automation-rule/RuleExecutionHistory';
import { RulePolicyEvidence } from '@/components/service/automation-rule/RulePolicyEvidence';
import { RuleTimestamp } from '@/components/service/automation-rule/RuleTimestamp';
import {
  MODE_LABELS,
  TONE_DOT,
  TONE_TEXT,
  formatAbsolute,
  formatDuration,
  readinessPresentation,
  ruleInputRows,
  ruleStatusKind,
  strategyLabel,
  successRate,
} from '@/components/service/automation-rule/rule-presentation';
import {
  activateRuleAction,
  validateRuleConfigurationAction,
  checkRulePolicyAction,
  previewServiceRuleAction,
  executeServiceRuleAction,
} from '../../runbook-actions';
import { redactRunbookConfiguration } from '@/lib/runbooks/display-name';
import { cn } from '@/lib/utils';
import { requirePageAccess } from '@/lib/access/server';

export const dynamic = 'force-dynamic';

function timestamp(date: Date, timeZone: string) {
  return {
    iso: date.toISOString(),
    relative: formatDistanceToNow(date, { addSuffix: true }),
    absolute: formatAbsolute(date, timeZone),
  };
}

export default async function AutomationRulePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; ruleId: string }>;
  searchParams?: Promise<{ tab?: string }>;
}) {
  await requirePageAccess('/services/[id]/automations/[ruleId]');
  const [rawParams, resolvedSearch] = await Promise.all([params, searchParams]);
  const input = z.object({ id: z.string().cuid(), ruleId: z.string().cuid() }).parse(rawParams);
  const [user, , , permissions, canModifyService] = await Promise.all([
    getCurrentUser(),
    assertCanViewService(input.id),
    assertCapability(CAPABILITIES.RUNBOOK_READ_ALL),
    getUserPermissions(),
    assertCanModifyService(input.id).then(
      () => true,
      () => false
    ),
  ]);
  const userTimeZone = getUserTimeZone(user);
  const canManage =
    canModifyService && permissions.capabilities.includes(CAPABILITIES.RUNBOOK_MANAGE);
  const rule = await prisma.serviceAutomationRule.findFirst({
    where: { id: input.ruleId, serviceId: input.id },
    include: {
      runbook: { include: { publishedVersion: { include: { inputs: true } } } },
      runbookVersion: { include: { inputs: true } },
      triggers: { include: { conditions: true } },
      defaultAgent: { select: { id: true, name: true } },
      defaultAgentPool: { select: { id: true, name: true } },
      createdBy: { select: { id: true, name: true, avatarUrl: true, gender: true } },
      service: { select: { name: true } },
      executions: {
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          status: true,
          createdAt: true,
          startedAt: true,
          completedAt: true,
          incidentId: true,
          definitionChecksum: true,
          runbookVersionId: true,
        },
      },
    },
  });
  if (!rule) notFound();

  const selectedVersion =
    rule.versionStrategy === 'PINNED' ? rule.runbookVersion : rule.runbook.publishedVersion;
  const presentation = describeBinding(
    rule,
    rule.defaultAgent ? [rule.defaultAgent] : [],
    rule.defaultAgentPool ? [rule.defaultAgentPool] : []
  );
  const [readiness, checks] = await Promise.all([
    getBindingReadiness(rule.detachedAt ? rule : { ...rule, enabled: true }),
    prisma.runbookPolicyCheck.findMany({
      where: { ruleId: rule.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        agentId: true,
        versionId: true,
        checksum: true,
        status: true,
        checkedAt: true,
        expiresAt: true,
        policyHash: true,
        agent: { select: { name: true } },
      },
    }),
  ]);
  const certifiedAgents = readiness.checks.filter(
    check => check.code.startsWith('AGENT_POLICY_') && check.state === 'passed'
  ).length;

  const ruleName = rule.name || rule.runbook.name;
  const configureHref = `/services/${input.id}?tab=runbooks`;
  const canRun = rule.enabled && permissions.capabilities.includes(CAPABILITIES.RUNBOOK_EXECUTE);
  const statusKind = ruleStatusKind(rule);
  const readinessView = readinessPresentation(readiness.state);
  const strategy = strategyLabel(rule.versionStrategy);
  const lastRun = rule.executions[0];
  const matchesEverything = rule.triggers.some(
    trigger => trigger.enabled && trigger.conditions.length === 0
  );
  const showActivation =
    canManage && !rule.detachedAt && !rule.enabled && rule.mode === 'AUTOMATIC';

  const blockedChecks = readiness.checks.filter(c => c.state === 'blocked');
  const warningChecks = readiness.checks.filter(c => c.state === 'deferred');
  const configValid =
    selectedVersion !== null &&
    !blockedChecks.some(c => !c.code.startsWith('AGENT_') && !c.code.startsWith('TARGET_'));
  const execSuccessRate = successRate(rule.executions);

  const ModeIcon = rule.mode === 'AUTOMATIC' ? Zap : rule.mode === 'SUGGESTED' ? Lightbulb : Hand;

  const sidebar = (
    <aside aria-label="Rule summary" className="min-w-0 space-y-6 lg:sticky lg:top-6">
      <div className="overflow-hidden rounded-xl border border-border/90 bg-card shadow-2xs">
        <div className="flex items-center gap-3 border-b border-border/80 bg-muted/25 px-4 py-3.5 md:px-5 dark:bg-muted/15">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-background/90 text-muted-foreground shadow-2xs">
            <Gauge className="h-4 w-4" aria-hidden />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold tracking-tight text-foreground">At a glance</h3>
            <p className="text-xs text-muted-foreground">Live posture and execution stats.</p>
          </div>
        </div>
        <div className="px-4 py-3 md:px-5">
          <RuleAtAGlance
            glance={{
              mode: MODE_LABELS[rule.mode] ?? rule.mode,
              status: statusKind,
              trigger: presentation.trigger,
              target: presentation.target,
              version: selectedVersion
                ? `v${selectedVersion.version} · ${strategy}`
                : `Unavailable · ${strategy}`,
              readiness: readinessView,
              eligibleAgents: readiness.eligibleAgents,
              certifiedAgents,
              lastRun: lastRun
                ? {
                    status: lastRun.status,
                    ...timestamp(lastRun.startedAt ?? lastRun.createdAt, userTimeZone),
                  }
                : null,
              successRate: execSuccessRate,
              recentRuns: rule.executions.length,
            }}
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border/90 bg-card shadow-2xs">
        <div className="flex items-center gap-3 border-b border-border/80 bg-muted/25 px-4 py-3.5 md:px-5 dark:bg-muted/15">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-background/90 text-muted-foreground shadow-2xs">
            <Route className="h-4 w-4" aria-hidden />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold tracking-tight text-foreground">Lifecycle</h3>
            <p className="text-xs text-muted-foreground">Configure, validate, activate, monitor.</p>
          </div>
        </div>
        <div className="px-4 py-4 md:px-5">
          <RuleLifecycleStepper
            id={rule.id}
            serviceId={input.id}
            version={selectedVersion?.version ?? null}
            readinessState={readiness.state}
            detached={Boolean(rule.detachedAt)}
            enabled={rule.enabled}
            mode={rule.mode}
            eligibleAgents={readiness.eligibleAgents}
            certifiedAgents={certifiedAgents}
            executionCount={rule.executions.length}
          />
        </div>
      </div>
    </aside>
  );

  const runContent = (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
      <div className="min-w-0 space-y-5">
        {blockedChecks.length > 0 && (
          <div className="flex flex-col gap-3 rounded-xl border border-rose-500/30 bg-rose-500/[0.05] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-sm text-rose-900 dark:text-rose-200">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
                aria-hidden
              />
              <div>
                <p className="font-medium">
                  {blockedChecks.length} readiness{' '}
                  {blockedChecks.length === 1 ? 'blocker needs' : 'blockers need'} attention
                </p>
                <p className="text-xs text-rose-800/80 dark:text-rose-300/85">
                  {blockedChecks[0]?.message ||
                    'Execution on target hosts may fail until resolved.'}
                </p>
              </div>
            </div>
            <Button asChild variant="outline" size="sm" className="shrink-0 gap-1.5">
              <Link
                href={`/services/${input.id}/automations/${rule.id}?tab=readiness`}
                scroll={false}
              >
                <span>Inspect readiness</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </Button>
          </div>
        )}

        <RuleSection
          id="checks"
          icon={PlayCircle}
          title="Run & validate"
          description="Follow in order. Configuration and policy checks never execute commands on hosts."
        >
          <ol aria-label="Run and validate checklist">
            <RuleActionTile
              step={1}
              icon={ClipboardCheck}
              title="Validate configuration"
              description="Re-checks trigger, version, inputs, and target schema without running actions."
            >
              <RuleConfigurationCheck
                action={validateRuleConfigurationAction.bind(null, input.id, rule.id)}
              />
            </RuleActionTile>

            <RuleActionTile
              step={2}
              icon={ShieldCheck}
              title="Check Agent policy"
              description="Asks each eligible Agent to evaluate its local allowlist against the frozen plan."
              last={!canRun && !showActivation}
            >
              {canManage && !rule.detachedAt ? (
                <ActionForm
                  action={checkRulePolicyAction.bind(null, input.id, rule.id)}
                  successMessage="Agent policy check requested"
                >
                  <SubmitButton variant="outline" size="sm" pendingLabel="Requesting…">
                    Check Agent policy · No execution
                  </SubmitButton>
                </ActionForm>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {rule.detachedAt
                    ? 'Unavailable for archived rules.'
                    : 'Requesting policy checks requires permission to manage this service.'}
                </p>
              )}
            </RuleActionTile>

            {canRun && (
              <>
                <RuleActionTile
                  step={3}
                  icon={FlaskConical}
                  title="Read-only test"
                  description="Executes the full workflow and rejects if any step attempts to write."
                >
                  <RunbookExecutionPreview
                    previewLabel="Preview read-only test"
                    executeLabel="Execute read-only test"
                    previewAction={previewServiceRuleAction.bind(null, input.id, rule.id, true)}
                    executeAction={executeServiceRuleAction.bind(null, input.id, rule.id, true)}
                  />
                </RuleActionTile>

                <RuleActionTile
                  id="run-now"
                  step={4}
                  icon={Play}
                  title="Run now"
                  description="Previews the execution plan first; write operations require explicit confirmation."
                  last={!showActivation}
                >
                  <RunbookExecutionPreview
                    previewLabel="Run now · Preview plan"
                    previewAction={previewServiceRuleAction.bind(null, input.id, rule.id, false)}
                    executeAction={executeServiceRuleAction.bind(null, input.id, rule.id, false)}
                  />
                </RuleActionTile>
              </>
            )}

            {showActivation && (
              <RuleActionTile
                step={canRun ? 5 : 3}
                icon={AlertTriangle}
                tone="warning"
                title="Activate Automatic rule"
                description="Requires valid configuration and accepted policy evidence for eligible Agents. Approval gates still apply."
                last
              >
                <ActionForm
                  action={activateRuleAction.bind(null, input.id, rule.id)}
                  successMessage="Automatic rule activated"
                  className="space-y-3"
                >
                  {matchesEverything && (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="confirmMatchAll"
                        value="true"
                        required
                        className="mt-0.5 h-4 w-4 shrink-0 accent-amber-600"
                      />
                      <span>
                        I confirm this rule can match every new incident for this service.
                      </span>
                    </label>
                  )}
                  <SubmitButton pendingLabel="Activating…">Activate Automatic rule</SubmitButton>
                </ActionForm>
              </RuleActionTile>
            )}
          </ol>

          {!canRun && rule.enabled && (
            <p className="text-xs text-muted-foreground">
              Running this rule requires the runbook execute capability.
            </p>
          )}
          {!rule.enabled && !rule.detachedAt && (
            <p className="flex items-start gap-2 rounded-lg border border-border/80 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <PauseCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              This rule is paused. Review its checks and activation controls before dispatching.
            </p>
          )}
        </RuleSection>
      </div>

      {sidebar}
    </div>
  );

  const readinessContent = (
    <div className="space-y-6">
      <RuleSection
        id="overview"
        icon={Activity}
        title="Readiness"
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 font-medium',
                TONE_TEXT[readinessView.tone]
              )}
            >
              <span
                aria-hidden
                className={cn('h-1.5 w-1.5 rounded-full', TONE_DOT[readinessView.tone])}
              />
              {readinessView.label}
            </span>
            <span aria-hidden>·</span>
            <span>
              Checked <RuleTimestamp {...timestamp(new Date(readiness.checkedAt), userTimeZone)} />
            </span>
          </span>
        }
      >
        <RuleReadiness
          checks={readiness.checks}
          serviceId={input.id}
          runbookId={rule.runbookId}
          emptyMessage={
            readiness.state === 'PAUSED'
              ? 'Readiness is not evaluated for archived rules.'
              : undefined
          }
        />
      </RuleSection>

      <RuleSection
        id="policy"
        icon={ShieldCheck}
        title="Policy evidence · latest 20"
        description="Read-only host allowlist checks. These do not verify runtime network reachability or credentials."
      >
        <RulePolicyEvidence
          checks={checks.map(check => ({
            id: check.id,
            status: check.status,
            agent: check.agent?.name ?? `Agent ${check.agentId}`,
            checked: check.checkedAt ? timestamp(check.checkedAt, userTimeZone) : null,
            pendingUntil: formatAbsolute(check.expiresAt, userTimeZone),
            policyHash: check.policyHash,
            checksum: check.checksum,
          }))}
        />
      </RuleSection>
    </div>
  );

  const configContent = (
    <div className="space-y-6">
      <RuleSection
        id="trigger"
        icon={Radio}
        title="Trigger conditions"
        description={presentation.trigger}
      >
        <RuleTrigger triggers={rule.triggers} />
      </RuleSection>

      <RuleSection
        id="target"
        icon={Server}
        title="Execution target"
        description="Agent or pool assigned to execute this automated workflow."
      >
        <div className="space-y-3 rounded-lg border border-border/80 bg-card p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-muted/40 text-muted-foreground">
                <Server className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {presentation.target}
                  </p>
                  <Badge variant="secondary" size="xs" className="font-mono">
                    {rule.defaultAgent
                      ? 'Dedicated Agent'
                      : rule.defaultAgentPool
                        ? 'Agent Pool'
                        : 'Dynamic'}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {rule.defaultAgent
                    ? `Bound to agent node ${rule.defaultAgentId?.slice(0, 8)}`
                    : rule.defaultAgentPool
                      ? `Dispatching across pool ${rule.defaultAgentPoolId?.slice(0, 8)}`
                      : 'Target resolved from incident topology at runtime'}
                </p>
              </div>
            </div>
            {rule.defaultAgentId && (
              <Button asChild size="sm" variant="outline" className="shrink-0 gap-1.5">
                <Link href={`/runbooks/agents?agentId=${rule.defaultAgentId}`}>
                  <Server className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                  <span>Inspect agent</span>
                </Link>
              </Button>
            )}
          </div>

          {readiness.eligibleAgents === 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/[0.05] px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" aria-hidden />
              <span>
                No online agents match this target. Runs will block until an eligible agent checks
                in.
              </span>
            </div>
          )}

          <p className="flex items-start gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <ShieldCheck
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
              aria-hidden
            />
            <span>
              Eligible online hosts still require matching local allowlist policy before executing
              steps.
            </span>
          </p>
        </div>
      </RuleSection>

      <RuleSection
        id="version"
        icon={GitBranch}
        title="Version & inputs"
        description="Bound runbook revision, dispatch strategy, and masked parameters."
      >
        <RuleVersionInputs
          runbookId={rule.runbookId}
          version={selectedVersion?.version ?? null}
          strategy={strategy}
          checksum={selectedVersion?.checksum ?? null}
          inputs={ruleInputRows(selectedVersion?.inputs ?? [], rule.inputValues)}
          rawInputs={JSON.stringify(redactRunbookConfiguration(rule.inputValues), null, 2)}
        />
      </RuleSection>
    </div>
  );

  const historyContent = (
    <div className="space-y-6">
      <RuleSection
        id="history"
        icon={History}
        title="Execution history · latest 50"
        description="Outcomes of runs started by this rule."
      >
        <RuleExecutionHistory
          executions={rule.executions.map(execution => ({
            id: execution.id,
            status: execution.status,
            ...timestamp(execution.startedAt ?? execution.createdAt, userTimeZone),
            duration: formatDuration(execution.startedAt, execution.completedAt, execution.status),
            incidentId: execution.incidentId,
            checksum: execution.definitionChecksum,
          }))}
        />
      </RuleSection>

      <RuleSection
        id="audit"
        icon={ScrollText}
        title="Audit log"
        description="Configuration changes, policy checks, and execution dispatches for this runbook."
        actions={
          permissions.capabilities.includes(CAPABILITIES.AUDIT_READ) ? (
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <Link href={`/audit?entityType=RUNBOOK&entityId=${rule.runbookId}`}>
                <ScrollText className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                <span>View audit log</span>
              </Link>
            </Button>
          ) : undefined
        }
      >
        <p className="text-xs text-muted-foreground">
          {permissions.capabilities.includes(CAPABILITIES.AUDIT_READ)
            ? 'Every binding change, version pin, and approval decision is recorded in the workspace audit trail.'
            : 'Audit access requires the audit.read capability.'}
        </p>
      </RuleSection>
    </div>
  );

  return (
    <div className="w-full space-y-6">
      <PageHeader
        eyebrow="Automation rule"
        breadcrumbs={[
          { label: 'Services', href: '/services' },
          { label: rule.service?.name ?? 'Service', href: `/services/${input.id}` },
          { label: 'Runbooks', href: configureHref },
          { label: ruleName },
        ]}
        title={ruleName}
        icon={ModeIcon}
        badges={
          <>
            <RuleStatusPill kind={statusKind} />
            <Badge
              variant="outline"
              size="xs"
              className="border-white/20 bg-white/5 font-mono text-slate-300"
            >
              {selectedVersion ? `v${selectedVersion.version}` : 'No version'} · {strategy}
            </Badge>
            {matchesEverything && (
              <Badge
                variant="outline"
                size="xs"
                className="gap-1 border-amber-500/40 bg-amber-500/10 text-amber-300"
              >
                <AlertTriangle className="h-3 w-3" aria-hidden />
                Wildcard trigger
              </Badge>
            )}
          </>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-400">
            <span>
              Runs{' '}
              <Link
                href={`/runbooks/${rule.runbookId}`}
                className="font-medium text-white underline-offset-2 hover:underline"
              >
                {rule.runbook.name}
              </Link>
            </span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1.5">
              <span>Created by</span>
              {rule.createdBy && (
                <UserAvatar
                  userId={rule.createdBy.id}
                  avatarUrl={rule.createdBy.avatarUrl}
                  name={rule.createdBy.name}
                  gender={rule.createdBy.gender}
                  size="xs"
                  className="h-4 w-4"
                  aria-hidden
                />
              )}
              <span className="text-ink-200">{rule.createdBy?.name ?? 'OpsKnight Admin'}</span>
            </span>
            <span aria-hidden>·</span>
            <RuleTimestamp {...timestamp(rule.createdAt, userTimeZone)} className="text-ink-400" />
          </span>
        }
        statsPlacement="bottom"
        stats={[
          {
            label: 'Target',
            value: presentation.target,
            icon: <Server className="h-3.5 w-3.5 text-ink-400" />,
            subtext: rule.defaultAgent
              ? 'Dedicated Agent'
              : rule.defaultAgentPool
                ? 'Agent Pool'
                : 'Dynamic target',
          },
          {
            label: 'Trigger',
            value: presentation.trigger,
            icon: <Radio className="h-3.5 w-3.5 text-ink-400" />,
            subtext: matchesEverything
              ? 'Matches all incidents'
              : rule.triggers.length === 1
                ? '1 trigger condition'
                : `${rule.triggers.length} triggers`,
          },
          {
            label: 'Fleet readiness',
            value: (
              <span
                className={cn('inline-flex items-center gap-1.5', TONE_TEXT[readinessView.tone])}
              >
                <span
                  aria-hidden
                  className={cn('h-2 w-2 shrink-0 rounded-full', TONE_DOT[readinessView.tone])}
                />
                {readinessView.label}
              </span>
            ),
            icon: <ShieldCheck className="h-3.5 w-3.5 text-ink-400" />,
            subtext:
              blockedChecks.length > 0
                ? `${blockedChecks.length} blocking ${blockedChecks.length === 1 ? 'issue' : 'issues'}`
                : `${readiness.checks.length} checks evaluated`,
          },
          {
            label: 'Executions',
            value: `${rule.executions.length} runs`,
            icon: <Activity className="h-3.5 w-3.5 text-ink-400" />,
            subtext:
              execSuccessRate !== null ? `${execSuccessRate}% success rate` : 'No runs recorded',
          },
        ]}
        secondaryActions={
          <>
            <Button
              asChild
              size="sm"
              variant="outline"
              className={cn('gap-1.5', pageHeaderActionClass)}
            >
              <Link href={`/runbooks/${rule.runbookId}`}>
                <BookOpen className="h-4 w-4" aria-hidden />
                <span className="max-sm:sr-only">Master runbook</span>
              </Link>
            </Button>
            <Button
              asChild
              size="sm"
              variant="outline"
              className={cn('gap-1.5', pageHeaderActionClass)}
            >
              <Link href={configureHref}>
                <Settings2 className="h-4 w-4" aria-hidden />
                <span>Configure</span>
              </Link>
            </Button>
          </>
        }
        primaryAction={
          canRun ? (
            <Button
              asChild
              size="sm"
              className="h-9 gap-1.5 bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 shadow-2xs transition-colors hover:bg-white dark:bg-zinc-200 dark:text-zinc-950 dark:hover:bg-zinc-100"
            >
              <Link href={`/services/${input.id}/automations/${rule.id}?tab=run#run-now`}>
                <Play className="h-4 w-4" aria-hidden />
                <span>Run now</span>
              </Link>
            </Button>
          ) : undefined
        }
      />

      {/* Calm 4-Gate Operational Evidence Strip */}
      <section
        aria-label="What the evidence establishes"
        className="grid grid-cols-1 divide-y divide-border/80 overflow-hidden rounded-xl border border-border/90 bg-card shadow-2xs sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x"
      >
        <div className="space-y-1 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">Configuration</span>
            <Badge variant={configValid ? 'success' : 'warning'} size="xs">
              {configValid ? 'Valid' : 'Review'}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {selectedVersion
              ? `v${selectedVersion.version} (${strategy}) schema checked.`
              : 'No published workflow version selected.'}
          </p>
        </div>

        <div className="space-y-1 px-4 py-3 sm:border-l sm:border-border/80">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">Agent policy</span>
            <Badge
              variant={certifiedAgents > 0 ? 'success' : 'danger'}
              size="xs"
              className="tabular-nums"
            >
              {certifiedAgents} / {readiness.eligibleAgents ?? 0} certified
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Signed allowlist check per eligible agent.
          </p>
        </div>

        <div className="space-y-1 px-4 py-3 sm:border-t sm:border-border/80 lg:border-t-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">Plan preview</span>
            <Badge variant="secondary" size="xs">
              Frozen
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Dry-run and approval gates apply before writes.
          </p>
        </div>

        <div className="space-y-1 px-4 py-3 sm:border-t sm:border-l sm:border-border/80 lg:border-t-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">Target verification</span>
            <Badge variant="secondary" size="xs">
              Enforced
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Post-action health check confirms final state.
          </p>
        </div>
      </section>

      {rule.detachedAt && (
        <div className="flex items-start gap-3 rounded-xl border border-dashed border-border bg-muted/25 px-4 py-3 text-sm">
          <Archive className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <p className="text-muted-foreground">
            This rule was detached and archived. Configuration and execution history remain
            viewable, and the rule cannot be run or reactivated.
          </p>
        </div>
      )}

      <AutomationRuleTabs
        defaultTab={resolvedSearch?.tab || 'run'}
        readinessBlockedCount={blockedChecks.length}
        readinessWarningCount={warningChecks.length}
        versionLabel={selectedVersion ? `v${selectedVersion.version}` : undefined}
        executionsCount={rule.executions.length}
        runContent={runContent}
        readinessContent={readinessContent}
        configContent={configContent}
        historyContent={historyContent}
      />

      <div className="pt-1">
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="gap-2 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <Link href={configureHref}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
            <span>Back to service runbooks</span>
          </Link>
        </Button>
      </div>
    </div>
  );
}
