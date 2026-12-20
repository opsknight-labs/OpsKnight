import { Suspense } from 'react';
import { CAPABILITIES, hasCapability, isAdministratorRole } from '@/lib/authorization';
import { getServiceRulePage } from '@/lib/runbooks/service-rule-page';
import { getBindingReadiness, type BindingReadiness } from '@/lib/runbooks/binding-readiness';
import {
  describeBinding,
  type RunbookResource,
} from '@/lib/runbooks/presentation/binding-contract';
import prisma from '@/lib/prisma';
import type { WebhookIntegration, Prisma } from '@prisma/client';

type ClassificationPolicyWithRules = Prisma.IncidentClassificationPolicyGetPayload<{
  include: { rules: true };
}>;
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  LEGACY_TAB_SECTIONS,
  parseServiceSettingsSection,
  serviceSettingsHref,
  type ServiceSettingsSection,
} from '@/components/service/settings/sections';
import {
  ServiceSettingsNav,
  type ServiceSettingStatus,
} from '@/components/service/settings/ServiceSettingsNav';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import ServiceOutboundWebhooks from '@/components/service/ServiceOutboundWebhooks';
import {
  assertCanModifyService,
  assertCanViewService,
  getCurrentAuthorizationActor,
  getCurrentUser,
} from '@/lib/rbac';
import { formatDateTime, getUserTimeZone } from '@/lib/timezone';
import { incidentReadWhere, serviceReadWhere } from '@/lib/authorization-filters';
import { businessServiceReadWhere } from '@/lib/business-services/commands';
import { canReadSharedObjectiveHistory, serviceObjectiveReadWhere } from '@/lib/slo/authorization';
import {
  formatObjectiveTarget,
  formatObjectiveValue,
  formatObjectiveWindow,
  summarizeObjective,
  type ObjectiveHealth,
} from '@/components/settings/serviceObjectiveSummary';
import { deleteService, updateService, deleteIntegration } from '../actions';
import { explainIntegrationsAction } from './integration-helper-actions';
import OnDemandExplain from '@/components/intelligence/OnDemandExplain';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { parsePageParam, calculatePaginationBounds } from '@/lib/pagination-parser';
import { logger } from '@/lib/logger';
import { resolveIntegrationKeysForDisplay } from '@/lib/integrations/display-key';
import { getAppUrl } from '@/lib/app-url';
import { SERVICE_CHANNEL_UNSUPPORTED_MESSAGE } from '@/lib/service-notification-settings';
import {
  getWebhookUrl,
  INTEGRATION_KEY_HEADER,
  URL_ONLY_INTEGRATION_TYPES,
} from '@/lib/integrations/ingest-url';

// UI Components
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/shadcn/card';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import PageHeader, {
  pageHeaderActionClass,
  pageHeaderBadgeClass,
} from '@/components/patterns/PageHeader';
import EmptyState from '@/components/ui/EmptyState';
import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';
import ServiceDetailTabs from '@/components/service/ServiceDetailTabs';
import {
  NoiseModeBadge,
  type NoiseControlBadgeMode,
} from '@/components/service/ServiceIntelligenceBadges';
import { GLOBAL_NOISE_SCOPE_KEY, noiseScopeKey } from '@/lib/intelligence/noise-controls/contract';
import { resolveServiceIntelligenceAccess } from '@/lib/intelligence/surfaces/service-intelligence';
import ServiceIntelligenceTab, {
  ServiceIntelligenceTabSkeleton,
} from './intelligence/ServiceIntelligenceTab';
import ServiceMaintenancePanel, {
  type MaintenanceScheduleView,
  type MaintenanceWindowView,
} from '@/components/service/ServiceMaintenancePanel';
import {
  listServiceMaintenanceOverview,
  maintenanceWindowPhase,
  maintenanceWindowSelect,
} from '@/lib/service-maintenance/windows';
import {
  describeMaintenanceSchedule,
  listMaintenanceSchedules,
} from '@/lib/service-maintenance/schedules';
import ServiceSettingsFlashToast from '@/components/service/ServiceSettingsFlashToast';
import ServiceAckTimeoutSettings from '@/components/service/ServiceAckTimeoutSettings';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import AskSquireAbout from '@/components/incident/intelligence/AskSquireAbout';
import {
  serviceHealthBriefAction,
  serviceSetupSuggestionsAction,
  serviceTuningAction,
} from './helper-actions';
import {
  HeroFigure,
  HeroFigureSkeleton,
  ServiceStatusBadge,
  ServiceStatusBadgeSkeleton,
  type ServiceHeroFigures,
} from '@/components/service/ServiceHeroMetrics';
import { ACTIVE_INCIDENT_STATUSES } from '@/lib/incident-status';
import type { SLAMetrics } from '@/lib/sla';

// Icons
import {
  AlertTriangle,
  BellRing,
  Globe,
  Lock,
  ShieldCheck,
  Flame,
  Zap,
  Users,
  Activity,
  Clock,
  ExternalLink,
  Server,
  Key,
  Terminal,
  Webhook,
  ChevronDown,
  Wrench,
  Plug,
  Plus,
  Settings,
} from 'lucide-react';

// Custom Components
import IncidentList from '@/components/service/IncidentList';
import Pagination from '@/components/service/Pagination';
import CreateIncidentButton from '@/components/incident/CreateIncidentButton';
import { ServiceOverview } from '@/components/service/ServiceOverview';
import { cn } from '@/lib/utils';
import AddIntegrationGrid from '@/components/service/AddIntegrationGrid';
import CopyButton from '@/components/service/CopyButton';
import { CredentialField } from '@/components/service/CredentialField';
import IntegrationStatusToggle from '@/components/service/IntegrationStatusToggle';
import IntegrationSecretControl from '@/components/service/IntegrationSecretControl';
import { UNSIGNABLE_INTEGRATION_TYPES } from '@/lib/integrations/catalog';
import DeleteIntegrationButton from '@/components/service/DeleteIntegrationButton';
import ServiceGeneralSettings from '@/components/service/ServiceGeneralSettings';
import ServiceNotificationSettings from '@/components/service/ServiceNotificationSettings';
import JiraServiceMappingSettings from '@/components/service/JiraServiceMappingSettings';
import ChatOpsWarRoomSettings from '@/components/service/ChatOpsWarRoomSettings';
import { SERVICE_ACCOUNT_DOMAIN } from '@/lib/service-account-identity';
import WarRoomAutoAddCard from '@/components/service/WarRoomAutoAddCard';
import ServiceVisibilitySettings from '@/components/service/ServiceVisibilitySettings';
import ServiceIncidentHygieneSettings from '@/components/service/ServiceIncidentHygieneSettings';
import ServiceResponsePolicyHub from '@/components/service/ServiceResponsePolicyHub';
import { MissingRunbookSuggestions } from '@/components/service/runbooks/MissingRunbookSuggestions';
import ServiceRunbooks, {
  type ServiceRunbookUnattendedWriteDetails,
} from '@/components/service/ServiceRunbooks';
import AutomationShell from '@/components/automation/AutomationShell';
import { getServiceAutomationContextFields } from '@/lib/automation/context-fields';
import { summarizeUnattendedWriteEligibility } from '@/lib/runbooks/bindings';
import IncidentClassificationSettings from '@/components/incident-sla/IncidentClassificationSettings';
import { quickTestCurlBody } from '@/lib/integrations/test-curl';
import {
  getGlobalWarRoomPolicy,
  getServiceWarRoomPolicy,
} from '@/lib/incident-collaboration/policy';
import { INTEGRATION_TYPES, IntegrationType } from '@/components/service/integration-types';
import { resolveEscalationTarget } from '@/lib/escalation/target-resolution';
import {
  denyResourceAccess,
  requirePageAccess,
  redirectWithoutIncidentRead,
} from '@/lib/access/server';

export const revalidate = 0;

const INCIDENTS_PER_PAGE = 20;

/** Formats the header figures, degrading each one to "Unavailable" when its source failed. */
function toHeroFigures(
  serviceId: string,
  sla: PromiseSettledResult<SLAMetrics>,
  uptime: PromiseSettledResult<Record<string, number>>
): ServiceHeroFigures {
  if (sla.status === 'rejected') {
    logger.warn('[Service Detail] Failed to compute SLA metrics', { error: sla.reason });
  }
  if (uptime.status === 'rejected') {
    logger.warn('[Service Detail] Failed to calculate service uptime', { error: uptime.reason });
  }
  const metrics = sla.status === 'fulfilled' && sla.value ? sla.value : null;
  const serviceUptime =
    uptime.status === 'fulfilled'
      ? new Map(Object.entries(uptime.value ?? {})).get(serviceId)
      : undefined;
  const mttrHours = metrics?.mttr ? metrics.mttr / 60 : undefined;
  const windowDays = metrics
    ? (metrics.effectiveEnd.getTime() - metrics.effectiveStart.getTime()) / 86_400_000
    : 0;
  const perMonth =
    metrics && windowDays > 0 ? ((metrics.totalIncidents ?? 0) / windowDays) * 30 : undefined;
  return {
    status: metrics?.dynamicStatus ?? 'UNKNOWN',
    availability:
      typeof serviceUptime === 'number'
        ? `${Math.max(0, Math.min(100, serviceUptime)).toFixed(2)}%`
        : 'Unavailable',
    mttr:
      mttrHours !== undefined
        ? mttrHours < 1
          ? `${Math.round(mttrHours * 60)}m`
          : mttrHours < 24
            ? `${mttrHours.toFixed(1)}h`
            : `${(mttrHours / 24).toFixed(1)}d`
        : metrics
          ? '-'
          : 'Unavailable',
    incidentsPerMonth:
      perMonth !== undefined ? (perMonth < 1 ? '<1' : perMonth.toFixed(1)) : 'Unavailable',
    slaCompliance:
      metrics?.resolveCompliance != null
        ? `${metrics.resolveCompliance.toFixed(1)}%`
        : 'Unavailable',
  };
}

type ServiceDetailPageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{
    page?: string;
    tab?: string;
    section?: string;
    error?: string;
    saved?: string;
    rulesAfter?: string;
    rulesState?: string;
    rulesSearch?: string;
    ruleCatalog?: string;
    ruleTargets?: string;
    rulesCheck?: string;
  }>;
};

const KNOWN_SERVICE_TABS = new Set([
  'overview',
  'incidents',
  'runbooks',
  'automation',
  'intelligence',
  'maintenance',
  'settings',
]);

export default async function ServiceDetailPage({ params, searchParams }: ServiceDetailPageProps) {
  await requirePageAccess('/services/[id]');
  const [, { id }, resolvedSearchParams] = await Promise.all([
    redirectWithoutIncidentRead(),
    params,
    searchParams,
  ]);
  const requestedPage = parsePageParam(resolvedSearchParams?.page);
  const rulesState = resolvedSearchParams?.rulesState === 'archived' ? 'archived' : 'active';
  const rulesSearch = (resolvedSearchParams?.rulesSearch ?? '').slice(0, 100);
  const rulesAfter = resolvedSearchParams?.rulesAfter?.slice(0, 512);
  const catalogQuery = (resolvedSearchParams?.ruleCatalog ?? '').slice(0, 100);
  const targetQuery = (resolvedSearchParams?.ruleTargets ?? '').slice(0, 100);
  // Escalation, Integrations and Notifications were tabs; their links and action redirects now open the
  // matching settings section, keeping ?saved / ?error so the toast and notices still show.
  const legacySection = LEGACY_TAB_SECTIONS[resolvedSearchParams?.tab ?? ''];
  if (legacySection) {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(resolvedSearchParams ?? {})) {
      if (typeof value === 'string' && key !== 'tab' && key !== 'section') next.set(key, value);
    }
    redirect(`${serviceSettingsHref(id, legacySection)}${next.size ? `&${next}` : ''}`);
  }
  const rawTab = resolvedSearchParams?.tab || 'overview';
  const activeTab = KNOWN_SERVICE_TABS.has(rawTab) ? rawTab : 'overview';
  const settingsSection = parseServiceSettingsSection(resolvedSearchParams?.section);
  // Settings data loads only for the section on screen.
  const showsSection = (...sections: ServiceSettingsSection[]) =>
    activeTab === 'settings' && sections.includes(settingsSection);
  const errorCode = resolvedSearchParams?.error;
  const isSaved = resolvedSearchParams?.saved === '1';

  // These checks and lookups are independent, so they run together; the view check still gates the page.
  const [viewResult, actor, user, canManageService, appBaseUrl, actorMetrics] = await Promise.all([
    assertCanViewService(id).then(
      value => ({ ok: true as const, value }),
      () => ({ ok: false as const })
    ),
    getCurrentAuthorizationActor(),
    getCurrentUser(),
    assertCanModifyService(id).then(
      () => true,
      // The service is viewable but this user cannot change its configuration.
      () => false
    ),
    // Settings -> System -> App URL first, then NEXT_PUBLIC_APP_URL / NEXTAUTH_URL. Resolved once.
    getAppUrl(),
    import('@/lib/actor-metrics'),
  ]);
  if (!viewResult.ok) {
    if (await prisma.service.count({ where: { id } }))
      await denyResourceAccess({ resource: 'service', id });
    notFound();
  }
  const currentUser = viewResult.value;
  const userTimeZone = getUserTimeZone(user);
  const canReadRunbooks = hasCapability(actor.role, CAPABILITIES.RUNBOOK_READ_ALL);
  const canReadAutomation = hasCapability(actor.role, CAPABILITIES.AUTOMATION_READ);
  if (activeTab === 'automation' && !canReadAutomation) {
    redirect(`/services/${id}?tab=overview`);
  }
  const canCreateIncident = hasCapability(actor.role, CAPABILITIES.OPERATIONS_MANAGE);
  // The runbook library, agents and rules are heavy, so only the Runbooks tab loads them.
  const loadRunbookView =
    canReadRunbooks && (resolvedSearchParams?.tab ?? 'overview') === 'runbooks';
  const incidentAccess = incidentReadWhere(actor);

  const canManageResponsePolicy = canManageService;
  const { calculateActorSLAMetrics, calculateActorMultiServiceUptime } = actorMetrics;
  const slaWindowDays = 30;
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - slaWindowDays * 24 * 60 * 60 * 1000);
  // Each tab loads only what it shows; the header figures load alongside, not after, the rest.
  const onIncidentsTab = activeTab === 'incidents';
  const onMaintenanceTab = activeTab === 'maintenance';
  // The SLA figures take most of a second on a busy service, so they stream into the header
  // (Suspense) instead of holding up every tab and settings section.
  const heroFigures = Promise.allSettled([
    calculateActorSLAMetrics(actor, { serviceId: id, windowDays: slaWindowDays }),
    calculateActorMultiServiceUptime(actor, [id], thirtyDaysAgo, now),
  ]).then(([sla, uptime]) => toHeroFigures(id, sla, uptime));
  // The tab badge and overview need only this count, which is milliseconds.
  const activeIncidentCountPromise = prisma.incident
    .count({
      where: {
        AND: [incidentAccess, { serviceId: id, status: { in: [...ACTIVE_INCIDENT_STATUSES] } }],
      },
    })
    .catch(error => {
      logger.warn('[Service Detail] Failed to count active incidents', { error });
      return undefined;
    });
  const intelligenceAccessPromise = resolveServiceIntelligenceAccess(actor, id).catch(() => null);
  const aiStatusPromise = getAiPublicStatus().catch(() => null);
  const opsHelpersPromise = opsHelpersOn().catch(() => false);
  const serviceNoiseModePromise: Promise<NoiseControlBadgeMode | null> = hasCapability(
    actor.role,
    CAPABILITIES.INTELLIGENCE_SUGGESTIONS_READ
  )
    ? prisma.noiseControlPolicy
        .findMany({
          where: { scopeKey: { in: [GLOBAL_NOISE_SCOPE_KEY, noiseScopeKey(id)] } },
          take: 2,
          select: { scopeKey: true, mode: true },
        })
        .then(rows => {
          const byKey = new Map(rows.map(row => [row.scopeKey, row.mode]));
          const mode = byKey.get(noiseScopeKey(id)) ?? byKey.get(GLOBAL_NOISE_SCOPE_KEY) ?? 'OFF';
          return mode === 'ON' || mode === 'SHADOW' ? mode : 'OFF';
        })
        .catch(() => null)
    : Promise.resolve(null);
  // Off the Maintenance tab only the active window matters (header badge and tab label).
  const maintenancePromise = onMaintenanceTab
    ? Promise.all([
        listServiceMaintenanceOverview(id, now),
        canManageService
          ? prisma.service.findMany({
              // Only services this user could add to a window (mirrors assertCanModifyService).
              where: hasCapability(user.role, CAPABILITIES.ADMIN_MANAGE)
                ? {}
                : { team: { members: { some: { userId: user.id } } } },
              select: { id: true, name: true },
              orderBy: { name: 'asc' },
              // shortcut: plain filtered checkbox list, so cap it; switch to server search past this.
              take: 2000,
            })
          : Promise.resolve([]),
        listMaintenanceSchedules({ serviceIds: [id], take: 20 }),
      ])
    : Promise.all([
        prisma.maintenanceWindow.findMany({
          where: {
            services: { some: { serviceId: id } },
            startsAt: { lte: now },
            endsAt: { gt: now },
          },
          orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
          take: 1,
          select: maintenanceWindowSelect,
        }),
        [] as { id: string; name: string }[],
        [] as Awaited<ReturnType<typeof listMaintenanceSchedules>>,
      ]);
  // Awaited after other loads; this marks a failure as handled until then (it still surfaces there).
  maintenancePromise.catch(() => {});
  // Same count getServiceRulePage reports, for the tab badge and the setup checklist.
  const runbookRuleCountPromise =
    canReadRunbooks && !loadRunbookView
      ? prisma.serviceAutomationRule
          .count({ where: { serviceId: id, detachedAt: null } })
          .catch(() => undefined)
      : Promise.resolve(undefined);
  const integrationPolicyScopeKeysPromise =
    canManageResponsePolicy && showsSection('integrations')
      ? prisma.integration
          .findMany({ where: { serviceId: id }, select: { id: true } })
          .then(rows => rows.map(row => `integration:${row.id}`))
      : Promise.resolve([] as string[]);

  const totalIncidentCount = onIncidentsTab
    ? await prisma.incident.count({ where: { AND: [incidentAccess, { serviceId: id }] } })
    : 0;
  const pagination = calculatePaginationBounds({
    totalItems: totalIncidentCount,
    page: requestedPage,
    pageSize: INCIDENTS_PER_PAGE,
  });
  const page = pagination.page;
  const totalIncidents = totalIncidentCount;
  const totalPages = pagination.totalPages;

  const serviceRaw = await prisma.service.findFirst({
    where: { AND: [serviceReadWhere(actor), { id }] },
    include: {
      team: {
        select: { id: true, name: true, description: true },
      },
      policy: {
        include: {
          steps: {
            include: {
              targetUser: {
                select: { id: true, name: true, email: true, avatarUrl: true, gender: true },
              },
              targetTeam: { select: { id: true, name: true } },
              targetSchedule: { select: { id: true, name: true } },
            },
            orderBy: { stepOrder: 'asc' },
          },
        },
      },
      integrations: {
        orderBy: { createdAt: 'desc' },
        take: showsSection('integrations') ? undefined : 0,
      },
      webhookIntegrations: {
        orderBy: { createdAt: 'desc' },
        take: showsSection('webhooks') ? undefined : 0,
      },
      jiraServiceMapping: true,
      incidents: {
        where: incidentAccess,
        include: {
          assignee: {
            select: { id: true, name: true, email: true, avatarUrl: true, gender: true },
          },
          team: {
            select: { id: true, name: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: onIncidentsTab ? pagination.take : 0,
      },
      _count: {
        select: {
          integrations: true,
          slackDestinations: { where: { enabled: true } },
          microsoftTeamsDestinations: { where: { enabled: true } },
          webhookIntegrations: { where: { enabled: true } },
        },
      },
    },
  });

  if (!serviceRaw) {
    notFound();
  }

  // Intelligence tab: offered only when AI is enabled and intelligence readers have data to view.
  const [intelligenceAccess, aiPublicStatus, serviceNoiseMode, integrationPolicyScopeKeys] =
    await Promise.all([
      intelligenceAccessPromise,
      aiStatusPromise,
      serviceNoiseModePromise,
      integrationPolicyScopeKeysPromise,
    ]);
  const aiEnabled = Boolean(aiPublicStatus?.aiEnabled);
  // A stale ?tab=intelligence link would otherwise select Overview without loading its content.
  if (activeTab === 'intelligence' && (!aiEnabled || !intelligenceAccess?.visible)) {
    redirect(`/services/${id}`);
  }

  // Load secondary and integration data with isolated error boundaries
  const [
    [
      teamsResult,
      policiesResult,
      slackResult,
      jiraResult,
      chatOpsResult,
      globalWarRoomResult,
      serviceWarRoomResult,
      teamsDestinationResult,
      incidentSlaPolicyResult,
      workspaceIncidentSlaPolicyResult,
      incidentClassificationPolicyResult,
      integrationClassificationPoliciesResult,
      responseSupportHoursPolicyResult,
    ],
  ] = await Promise.all([
    Promise.allSettled([
      canManageService && showsSection('general')
        ? prisma.team.findMany({
            // Offer only teams updateService accepts: a non-admin keeps the current team, or picks one of theirs.
            where: isAdministratorRole(actor.role)
              ? {}
              : serviceRaw.teamId
                ? { id: serviceRaw.teamId }
                : { members: { some: { userId: actor.id } } },
            orderBy: { name: 'asc' },
          })
        : Promise.resolve([]),
      canManageService && showsSection('general')
        ? prisma.escalationPolicy.findMany({
            where: { archivedAt: null },
            select: { id: true, name: true, description: true },
            orderBy: { name: 'asc' },
          })
        : Promise.resolve([]),
      canManageService && showsSection('notifications', 'war-room')
        ? prisma.slackIntegration.findFirst({
            where: { enabled: true, services: { none: {} } },
            select: { id: true, workspaceName: true, workspaceId: true, enabled: true },
            orderBy: { updatedAt: 'desc' },
          })
        : Promise.resolve(null),
      showsSection('jira')
        ? prisma.jiraConfig.findUnique({
            where: { id: 'default' },
            select: { enabled: true },
          })
        : Promise.resolve(null),
      canManageService && showsSection('war-room')
        ? prisma.chatOpsConfig.findUnique({
            where: { id: 'default' },
            select: { enabled: true },
          })
        : Promise.resolve(null),
      canManageService && showsSection('war-room')
        ? getGlobalWarRoomPolicy()
        : Promise.resolve(null),
      canManageService && showsSection('war-room')
        ? getServiceWarRoomPolicy(id)
        : Promise.resolve(null),
      canManageService && showsSection('war-room')
        ? prisma.microsoftTeamsDestination.findFirst({
            where: { serviceId: id, enabled: true, warRoomEnabled: true },
            select: { id: true, teamName: true, channelName: true },
          })
        : Promise.resolve(null),
      showsSection('response')
        ? prisma.incidentSlaPolicy.findFirst({
            where: { scopeKey: `service:${id}`, sealedAt: { not: null } },
            orderBy: { version: 'desc' },
            include: { rules: true },
          })
        : Promise.resolve(null),
      showsSection('response')
        ? prisma.incidentSlaPolicy.findFirst({
            where: { scopeKey: 'workspace', sealedAt: { not: null } },
            orderBy: { version: 'desc' },
            include: { rules: true },
          })
        : Promise.resolve(null),
      showsSection('response')
        ? prisma.incidentClassificationPolicy.findFirst({
            where: { scopeKey: `service:${id}`, sealedAt: { not: null } },
            orderBy: { version: 'desc' },
            include: { rules: true },
          })
        : Promise.resolve(null),
      canManageResponsePolicy && integrationPolicyScopeKeys.length > 0
        ? prisma.incidentClassificationPolicy.findMany({
            where: { scopeKey: { in: integrationPolicyScopeKeys }, sealedAt: { not: null } },
            orderBy: [{ scopeKey: 'asc' }, { version: 'desc' }],
            distinct: ['scopeKey'],
            include: { rules: true },
          })
        : Promise.resolve([] as ClassificationPolicyWithRules[]),
      canManageResponsePolicy && showsSection('response')
        ? prisma.responseSupportHoursPolicy.findFirst({
            where: { scopeKey: `service:${id}`, sealedAt: { not: null } },
            orderBy: { version: 'desc' },
            include: { windows: true, exceptions: true },
          })
        : Promise.resolve(null),
    ]),
  ]);

  const teams = teamsResult.status === 'fulfilled' ? teamsResult.value : [];
  const policies = policiesResult.status === 'fulfilled' ? policiesResult.value : [];
  const globalSlackIntegration = slackResult.status === 'fulfilled' ? slackResult.value : null;
  const jiraConfig = jiraResult.status === 'fulfilled' ? jiraResult.value : null;
  const chatOpsConfig = chatOpsResult.status === 'fulfilled' ? chatOpsResult.value : null;
  const globalWarRoomPolicy =
    globalWarRoomResult.status === 'fulfilled' ? globalWarRoomResult.value : null;
  const serviceWarRoomPolicy =
    serviceWarRoomResult.status === 'fulfilled' ? serviceWarRoomResult.value : null;
  const teamsDestination =
    teamsDestinationResult.status === 'fulfilled' ? teamsDestinationResult.value : null;
  const incidentSlaPolicy =
    incidentSlaPolicyResult.status === 'fulfilled' ? incidentSlaPolicyResult.value : null;
  const workspaceIncidentSlaPolicy =
    workspaceIncidentSlaPolicyResult.status === 'fulfilled'
      ? workspaceIncidentSlaPolicyResult.value
      : null;
  const incidentClassificationPolicy =
    incidentClassificationPolicyResult.status === 'fulfilled'
      ? incidentClassificationPolicyResult.value
      : null;
  const integrationClassificationPolicies =
    integrationClassificationPoliciesResult.status === 'fulfilled'
      ? integrationClassificationPoliciesResult.value
      : [];
  const responseSupportHoursPolicy =
    responseSupportHoursPolicyResult.status === 'fulfilled'
      ? responseSupportHoursPolicyResult.value
      : null;

  if (jiraResult.status === 'rejected') {
    logger.warn('[Service Detail] Failed to load Jira config', { error: jiraResult.reason });
  }
  if (slackResult.status === 'rejected') {
    logger.warn('[Service Detail] Failed to load Slack integration', {
      error: slackResult.reason,
    });
  }
  if (chatOpsResult.status === 'rejected') {
    logger.warn('[Service Detail] Failed to load ChatOps config', {
      error: chatOpsResult.reason,
    });
  }

  const service = serviceRaw;
  // Only people who can edit the service see (and need) the directory; the picker searches the rest.
  const autoAddSelect = { id: true, name: true, email: true } as const;
  // Previously saved machine identities (or deactivated users) are neither shown nor kept selected.
  const loadAutoAdd = canManageService && showsSection('war-room');
  const autoAddSelected = loadAutoAdd
    ? await prisma.user.findMany({
        where: {
          id: { in: service.warRoomAutoAddUserIds ?? [] },
          status: 'ACTIVE',
          NOT: { email: { endsWith: `@${SERVICE_ACCOUNT_DOMAIN}`, mode: 'insensitive' } },
        },
        select: autoAddSelect,
      })
    : [];
  const autoAddPeople = loadAutoAdd
    ? [
        ...autoAddSelected,
        ...(await prisma.user.findMany({
          where: {
            status: 'ACTIVE',
            NOT: { email: { endsWith: `@${SERVICE_ACCOUNT_DOMAIN}`, mode: 'insensitive' } },
          },
          select: autoAddSelect,
          orderBy: { name: 'asc' },
          take: 30,
        })),
      ]
    : [];
  const canDeleteService = currentUser.role === 'ADMIN';

  const [
    serviceAutomationRulesResult,
    availableRunbooksResult,
    availableRunbookAgentsResult,
    availableRunbookAgentPoolsResult,
    automationContextResult,
  ] = await Promise.allSettled([
    loadRunbookView
      ? getServiceRulePage(id, rulesAfter, prisma, { state: rulesState, search: rulesSearch })
      : Promise.resolve({ rules: [], hasNext: false, nextCursor: undefined, total: 0 }),
    loadRunbookView
      ? prisma.runbook.findMany({
          where: {
            archivedAt: null,
            publishedVersionId: { not: null },
            name: { contains: catalogQuery, mode: 'insensitive' },
          },
          take: 50,
          select: {
            id: true,
            name: true,
            description: true,
            publishedVersionId: true,
            publishedVersion: { select: { id: true, version: true, state: true } },
            versions: {
              take: 20,
              where: { state: { in: ['PUBLISHED', 'RETIRED'] } },
              select: { id: true, version: true, state: true },
              orderBy: { version: 'desc' },
            },
          },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([]),
    loadRunbookView
      ? prisma.runbookAgent.findMany({
          where: {
            status: { in: ['ONLINE', 'DEGRADED', 'OFFLINE'] },
            name: { contains: targetQuery, mode: 'insensitive' },
          },
          take: 100,
          select: { id: true, name: true, hostname: true, status: true },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([]),
    loadRunbookView
      ? prisma.runbookAgentPool.findMany({
          where: { name: { contains: targetQuery, mode: 'insensitive' } },
          take: 100,
          select: { id: true, name: true, mode: true, _count: { select: { members: true } } },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([]),
    loadRunbookView && canManageService
      ? getServiceAutomationContextFields(id)
      : Promise.resolve(null),
  ]);

  const serviceAutomationRules =
    serviceAutomationRulesResult.status === 'fulfilled'
      ? serviceAutomationRulesResult.value.rules
      : [];
  const availableRunbooks =
    availableRunbooksResult.status === 'fulfilled' ? availableRunbooksResult.value : [];
  const availableRunbookAgents =
    availableRunbookAgentsResult.status === 'fulfilled' ? availableRunbookAgentsResult.value : [];
  const availableRunbookAgentPools =
    availableRunbookAgentPoolsResult.status === 'fulfilled'
      ? availableRunbookAgentPoolsResult.value
      : [];
  if (automationContextResult.status === 'rejected') {
    logger.warn('[Service Detail] Failed to load automation context fields', {
      error: automationContextResult.reason,
    });
  }
  const runbookAutomationContext =
    automationContextResult.status === 'fulfilled' ? automationContextResult.value : null;
  const canAuthorizeUnattendedWrites =
    canManageService &&
    hasCapability(actor.role, CAPABILITIES.AUTOMATION_PUBLISH) &&
    hasCapability(actor.role, CAPABILITIES.RUNBOOK_READ_ALL);
  const unattendedWriteDetails: ServiceRunbookUnattendedWriteDetails = {};
  for (const rule of serviceAutomationRules) {
    if (rule.mode !== 'AUTOMATIC' || rule.versionStrategy !== 'PINNED') continue;
    unattendedWriteDetails[rule.id] = {
      eligibility:
        canAuthorizeUnattendedWrites && rule.runbookVersion
          ? summarizeUnattendedWriteEligibility(
              rule.runbookVersion.definition,
              rule.runbookVersion.inputs
            )
          : null,
      authorizedAtLabel: rule.unattendedWritesAuthorizedAt
        ? formatDateTime(rule.unattendedWritesAuthorizedAt, userTimeZone, {
            format: 'datetime',
            includeTimeZone: true,
          })
        : null,
    };
  }

  const runbooksLoadErrors: RunbookResource[] = [];
  if (serviceAutomationRulesResult.status === 'rejected') runbooksLoadErrors.push('bindings');
  if (availableRunbooksResult.status === 'rejected') runbooksLoadErrors.push('library');
  if (availableRunbookAgentsResult.status === 'rejected') runbooksLoadErrors.push('agents');
  if (availableRunbookAgentPoolsResult.status === 'rejected') runbooksLoadErrors.push('pools');

  if (serviceAutomationRulesResult.status === 'rejected') {
    logger.warn('[Service Detail] Failed to load service runbook bindings', {
      error: serviceAutomationRulesResult.reason,
    });
  }
  if (availableRunbooksResult.status === 'rejected') {
    logger.warn('[Service Detail] Failed to load available runbooks', {
      error: availableRunbooksResult.reason,
    });
  }

  // Deep target/policy assessment is explicit and bounded to the visible page.
  const runbookReadiness = new Map<string, BindingReadiness>();
  if (loadRunbookView && resolvedSearchParams?.rulesCheck === '1') {
    for (let offset = 0; offset < serviceAutomationRules.length; offset += 8) {
      const batch = await Promise.all(
        serviceAutomationRules
          .slice(offset, offset + 8)
          .map(async binding => [binding.id, await getBindingReadiness(binding)] as const)
      );
      for (const [ruleId, readiness] of batch) runbookReadiness.set(ruleId, readiness);
    }
  }

  const activeIncidentsCount = await activeIncidentCountPromise;

  const boundUpdateService = updateService.bind(null, service.id);
  const boundDeleteService = async () => {
    'use server';
    return deleteService(service.id);
  };

  const runbookRuleCount = !canReadRunbooks
    ? undefined
    : !loadRunbookView
      ? await runbookRuleCountPromise
      : serviceAutomationRulesResult.status === 'fulfilled'
        ? serviceAutomationRulesResult.value.total
        : undefined;

  // --- OVERVIEW: loads its own short lists only while it is the tab being viewed ---
  const overviewIncidentWhere = {
    AND: [
      incidentAccess,
      { serviceId: id, status: { in: ['OPEN' as const, 'ACKNOWLEDGED' as const] } },
    ],
  };
  const canReadChanges = hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_READ);
  const canReadChangeDetail = hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_SUGGESTIONS_READ);
  const canReadSloHistory = canReadSharedObjectiveHistory(actor);

  function objectiveHealthMeta(health: ObjectiveHealth): {
    label: string;
    tone: 'ok' | 'elevated' | 'critical' | 'neutral';
  } {
    switch (health) {
      case 'MEETING':
        return { label: 'Meeting', tone: 'ok' };
      case 'AT_RISK':
        return { label: 'At risk', tone: 'elevated' };
      case 'BREACHED':
        return { label: 'Breached', tone: 'critical' };
      case 'NO_DATA':
        return { label: 'No data', tone: 'neutral' };
      case 'PARTIAL':
        return { label: 'Partial window', tone: 'neutral' };
      case 'UNAVAILABLE':
        return { label: 'Unavailable', tone: 'neutral' };
      case 'NOT_MEASURED':
        return { label: 'Not measured yet', tone: 'neutral' };
      case 'RESTRICTED':
        return { label: 'Not shared', tone: 'neutral' };
      default:
        return { label: 'Not evaluated', tone: 'neutral' };
    }
  }

  const firstPolicyStep = service.policy?.steps?.[0];
  const integrationTypeLabelMap = new Map(INTEGRATION_TYPES.map(item => [item.value, item.label]));

  const [
    overviewIncidents,
    hasSupportHours,
    overviewActiveCount,
    aiHelpersOn,
    upstreamDependencies,
    downstreamDependencies,
    businessMemberships,
    overviewChanges,
    overviewObjectives,
    overviewUrgencyRows,
    overviewIntegrations,
    overviewLiveResponders,
  ] =
    activeTab === 'overview'
      ? await Promise.all([
          prisma.incident.findMany({
            where: overviewIncidentWhere,
            orderBy: { createdAt: 'desc' },
            take: 5,
            select: {
              id: true,
              title: true,
              status: true,
              urgency: true,
              createdAt: true,
              assignee: {
                select: { id: true, name: true, avatarUrl: true, gender: true },
              },
            },
          }),
          prisma.responseSupportHoursPolicy
            .count({ where: { scopeKey: `service:${id}`, sealedAt: { not: null } } })
            .then(count => count > 0)
            .catch(() => false),
          activeIncidentsCount ?? prisma.incident.count({ where: overviewIncidentWhere }),
          aiEnabled ? opsHelpersOn().catch(() => false) : Promise.resolve(false),
          prisma.serviceDependency
            .findMany({
              where: {
                downstreamServiceId: id,
                status: 'ACTIVE',
                upstream: serviceReadWhere(actor),
              },
              orderBy: { createdAt: 'desc' },
              take: 6,
              select: {
                dependencyType: true,
                upstream: { select: { id: true, name: true, status: true } },
              },
            })
            .catch(() => []),
          prisma.serviceDependency
            .findMany({
              where: {
                upstreamServiceId: id,
                status: 'ACTIVE',
                downstream: serviceReadWhere(actor),
              },
              orderBy: { createdAt: 'desc' },
              take: 6,
              select: {
                dependencyType: true,
                downstream: { select: { id: true, name: true, status: true } },
              },
            })
            .catch(() => []),
          prisma.businessServiceMember
            .findMany({
              where: {
                serviceId: id,
                businessService: businessServiceReadWhere(actor),
              },
              orderBy: { critical: 'desc' },
              take: 6,
              select: {
                critical: true,
                businessService: { select: { id: true, name: true, criticality: true } },
              },
            })
            .catch(() => []),
          canReadChanges
            ? prisma.changeEvent
                .findMany({
                  where: { serviceId: id },
                  orderBy: { occurredAt: 'desc' },
                  take: 5,
                  select: {
                    id: true,
                    kind: true,
                    summary: true,
                    version: true,
                    source: true,
                    occurredAt: true,
                  },
                })
                .catch(() => [])
            : Promise.resolve([]),
          prisma.serviceObjective
            .findMany({
              where: { ...serviceObjectiveReadWhere(actor), serviceId: id, activeTo: null },
              orderBy: { createdAt: 'desc' },
              take: 5,
              select: {
                id: true,
                name: true,
                metricType: true,
                target: true,
                comparator: true,
                windowType: true,
                windowValue: true,
                snapshots: {
                  orderBy: { periodEnd: 'desc' },
                  take: canReadSloHistory ? 1 : 0,
                  select: { value: true, breached: true, dataState: true, periodEnd: true },
                },
              },
            })
            .catch(() => []),
          prisma.incident
            .groupBy({
              by: ['urgency'],
              where: overviewIncidentWhere,
              _count: { _all: true },
            })
            .catch(() => []),
          prisma.integration
            .findMany({
              where: { serviceId: id },
              orderBy: [{ enabled: 'desc' }, { createdAt: 'desc' }],
              take: 25,
              select: { id: true, name: true, type: true, enabled: true },
            })
            .catch(() => []),
          (async () => {
            if (!firstPolicyStep) return [];
            if (firstPolicyStep.targetType === 'USER' && firstPolicyStep.targetUser) {
              return [
                {
                  id: firstPolicyStep.targetUser.id,
                  name: firstPolicyStep.targetUser.name,
                  avatarUrl: firstPolicyStep.targetUser.avatarUrl,
                  gender: firstPolicyStep.targetUser.gender,
                },
              ];
            }
            const targetId =
              firstPolicyStep.targetType === 'TEAM'
                ? firstPolicyStep.targetTeamId
                : firstPolicyStep.targetType === 'SCHEDULE'
                  ? firstPolicyStep.targetScheduleId
                  : null;
            if (!targetId) return [];
            const ids = await resolveEscalationTarget(
              firstPolicyStep.targetType,
              targetId,
              now,
              firstPolicyStep.notifyOnlyTeamLead
            ).catch(() => []);
            if (ids.length === 0) return [];
            return prisma.user
              .findMany({
                where: { id: { in: ids.slice(0, 4) } },
                orderBy: { name: 'asc' },
                select: { id: true, name: true, avatarUrl: true, gender: true },
              })
              .catch(() => []);
          })(),
        ])
      : [[], false, 0, false, [], [], [], [], [], [], [], []];
  const aiStatus = aiPublicStatus;
  const hasNotificationChannel = Boolean(
    service.slackChannel ||
    service.slackWebhookUrl ||
    service.webhookUrl ||
    service._count.slackDestinations ||
    service._count.microsoftTeamsDestinations ||
    service._count.webhookIntegrations
  );
  // Overview section is assembled below once activeMaintenance has resolved.

  // --- TAB: INCIDENTS ---
  const incidentsContent = (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Incidents <span className="font-normal text-muted-foreground">({totalIncidents})</span>
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Every incident on {service.name}, newest first.
          </p>
        </div>
      </div>

      {service.incidents.length > 0 ? (
        <div className="space-y-4">
          <IncidentList
            incidents={service.incidents.map(i => ({
              id: i.id,
              title: i.title,
              status: i.status,
              urgency: i.urgency,
              priority: i.priority,
              createdAt: i.createdAt,
              resolvedAt: i.resolvedAt,
              acknowledgedAt: i.acknowledgedAt,
              escalationStatus: i.escalationStatus,
              currentEscalationStep: i.currentEscalationStep,
              nextEscalationAt: i.nextEscalationAt,
              assignee: i.assignee,
              team: i.team,
            }))}
            serviceId={id}
            serviceName={service.name}
          />
          {totalPages > 1 && (
            <div className="rounded-2xl border border-border bg-card p-3 shadow-2xs">
              <Pagination
                currentPage={page}
                totalPages={totalPages}
                totalItems={totalIncidents}
                itemsPerPage={INCIDENTS_PER_PAGE}
              />
            </div>
          )}
        </div>
      ) : (
        <EmptyState
          icon={<ShieldCheck className="h-8 w-8 text-status-ok" />}
          title="All systems operational"
          description="There are currently no incidents affecting this service."
          action={canCreateIncident ? <CreateIncidentButton serviceId={id} /> : undefined}
        />
      )}
    </div>
  );

  // --- SETTINGS: ESCALATION & ON-CALL ---
  const escalationContent = (
    <SettingsSection
      title="Escalation & on-call"
      icon={<BellRing className="h-4 w-4" />}
      badge={
        service.policy ? (
          <Badge variant="outline" size="xs" className="tabular-nums">
            {service.policy.steps?.length ?? 0}{' '}
            {(service.policy.steps?.length ?? 0) === 1 ? 'step' : 'steps'}
          </Badge>
        ) : (
          <Badge variant="warning" size="xs">
            Needs setup
          </Badge>
        )
      }
      description="Who is paged when this service has an incident, and in what order."
      action={
        <>
          {service.policy && (
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href={`/policies/${service.policy.id}`}>
                Open policy
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
          {canManageService && (
            <Button asChild size="sm" variant={service.policy ? 'ghost' : 'default'}>
              <Link href={serviceSettingsHref(id, 'general')} scroll={false}>
                {service.policy ? 'Change policy' : 'Attach a policy'}
              </Link>
            </Button>
          )}
        </>
      }
      contentClassName="py-4"
    >
      {service.policy ? (
        <div className="space-y-3">
          <div>
            <p className="text-sm font-semibold text-foreground">{service.policy.name}</p>
            {service.policy.description && (
              <p className="mt-0.5 text-sm text-muted-foreground">{service.policy.description}</p>
            )}
          </div>
          <ol
            aria-label="Escalation steps"
            className="divide-y divide-border/80 rounded-lg border border-border/80 bg-muted/15"
          >
            {service.policy.steps?.map((step, idx: number) => (
              <li key={step.id} className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/10 text-xs font-semibold tabular-nums text-primary">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {step.targetUser?.name ||
                        step.targetTeam?.name ||
                        step.targetSchedule?.name ||
                        'No target'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {step.targetUser
                        ? 'Person'
                        : step.targetTeam
                          ? 'Team'
                          : step.targetSchedule
                            ? 'On-call schedule'
                            : 'Nobody is paged at this step'}
                    </p>
                  </div>
                </div>
                <span className="flex shrink-0 items-center gap-1 rounded-md border border-border/70 bg-background/80 px-2 py-0.5 text-2xs font-medium tabular-nums text-muted-foreground">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  {step.delayMinutes === 0 ? 'No delay' : `${step.delayMinutes} min delay`}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <InlineNotice tone="warning" title="No escalation policy">
          Incidents on {service.name} page nobody. Attach a policy so alerts reach on-call
          responders in step order.
        </InlineNotice>
      )}
    </SettingsSection>
  );

  // Keys are stored encrypted; senders need the plaintext. Only managers ever see them.
  const integrationDisplayKeys =
    canManageService && showsSection('integrations')
      ? await resolveIntegrationKeysForDisplay(service.integrations ?? [])
      : new Map<string, string | null>();

  const integrationHelpersOn =
    aiEnabled && showsSection('integrations') && (await opsHelpersPromise);

  // --- SETTINGS: INGEST INTEGRATIONS ---
  const integrationsContent = (
    <div className="space-y-6">
      <SettingsSection
        title="Ingest integrations"
        icon={<Zap className="h-4 w-4" />}
        badge={
          <Badge
            variant={(service.integrations?.length || 0) > 0 ? 'success' : 'warning'}
            size="xs"
            className="tabular-nums"
          >
            {service.integrations?.length || 0} configured
          </Badge>
        }
        description="Monitoring tools, APM providers and other alert sources that open incidents on this service."
        action={
          canManageService ? (
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <a href="#add-integration">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add alert source</span>
              </a>
            </Button>
          ) : undefined
        }
        contentClassName="space-y-4 py-4 md:py-5"
      >
        {integrationHelpersOn && (
          <OnDemandExplain
            variant="inline"
            label="Why no alerts?"
            load={explainIntegrationsAction.bind(null, service.id)}
          />
        )}

        {service.integrations && service.integrations.length > 0 ? (
          <div className="space-y-4">
            {service.integrations.map(integration => {
              const integrationType = integration.type as IntegrationType;
              const typeInfo = INTEGRATION_TYPES.find(t => t.value === integrationType) || {
                label: integration.type,
                icon: <Webhook className="h-4 w-4 text-white" />,
                category: 'Other' as const,
                iconBg: '#475569',
              };
              const displayKey = integrationDisplayKeys.get(integration.id) ?? null;
              const webhookUrl =
                canManageService && displayKey
                  ? getWebhookUrl(appBaseUrl, integrationType, integration.id, displayKey)
                  : null;
              const keylessWebhookUrl =
                canManageService && displayKey
                  ? getWebhookUrl(appBaseUrl, integrationType, integration.id, displayKey, {
                      includeKey: false,
                    })
                  : null;

              return (
                <Card
                  key={integration.id}
                  className="border-border shadow-2xs flex flex-col justify-between overflow-hidden"
                >
                  <CardHeader className="border-b border-border px-4 py-3">
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md"
                          aria-hidden="true"
                          style={{ backgroundColor: typeInfo.iconBg }}
                        >
                          {typeInfo.icon}
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <CardTitle
                              className="truncate text-sm font-semibold"
                              title={integration.name}
                            >
                              {integration.name}
                            </CardTitle>
                            <Badge variant="outline" size="xs" className="shrink-0 font-normal">
                              {typeInfo.category}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-1 text-xs text-muted-foreground">
                            <span>{typeInfo.label}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {formatDateTime(integration.createdAt, userTimeZone, {
                                format: 'date',
                              })}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <IntegrationStatusToggle
                          integrationId={integration.id}
                          serviceId={id}
                          initialEnabled={integration.enabled}
                          canManage={canManageService}
                          integrationName={integration.name}
                        />
                        {canManageService && (
                          <DeleteIntegrationButton
                            action={async () => {
                              'use server';
                              return deleteIntegration(integration.id, id);
                            }}
                            integrationName={integration.name}
                            variant="icon"
                          />
                        )}
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="flex flex-1 flex-col justify-between space-y-3 p-4 text-sm">
                    <div className="space-y-2">
                      {!canManageService ? (
                        <p className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                          Connection details are visible to service managers only.
                        </p>
                      ) : !displayKey ? (
                        <InlineNotice tone="warning">
                          This integration&apos;s key could not be decrypted, so its connection
                          details can&apos;t be shown. Rotate the key to issue a new one, and check
                          that the encryption keyring is configured on every replica.
                        </InlineNotice>
                      ) : integrationType === 'EVENTS_API_V2' && webhookUrl ? (
                        <div className="space-y-3">
                          <div className="grid gap-3 md:grid-cols-2">
                            <CredentialField
                              id={`${integration.id}-endpoint`}
                              label="Events API endpoint"
                              value={webhookUrl}
                            />
                            <CredentialField
                              id={`${integration.id}-routing-key`}
                              label="Routing key"
                              icon={<Key className="h-3.5 w-3.5" aria-hidden="true" />}
                              value={displayKey}
                              hint={
                                <>
                                  Send it as{' '}
                                  <code className="rounded bg-muted px-1 font-mono text-foreground">
                                    Authorization: Token token=&lt;ROUTING_KEY&gt;
                                  </code>
                                </>
                              }
                            />
                          </div>
                          <details className="group overflow-hidden rounded-md border border-border">
                            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-3 text-xs font-medium text-muted-foreground select-none hover:bg-muted/40 hover:text-foreground [&::-webkit-details-marker]:hidden">
                              <span className="flex items-center gap-1.5">
                                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                                Send a test alert with cURL
                              </span>
                              <ChevronDown
                                className="h-4 w-4 transition-transform group-open:rotate-180"
                                aria-hidden="true"
                              />
                            </summary>
                            <div className="space-y-2 border-t border-border bg-muted/40 p-3">
                              <div className="flex justify-end">
                                <CopyButton
                                  text={`curl -X POST ${webhookUrl} \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Token token=${displayKey}" \\\n  -d ${quickTestCurlBody(id, service.name)}`}
                                />
                              </div>
                              <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-foreground select-all">
                                {`curl -X POST ${webhookUrl} \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Token token=${displayKey.substring(0, 10)}..." \\\n  -d ${quickTestCurlBody(id, service.name)}`}
                              </pre>
                            </div>
                          </details>
                        </div>
                      ) : webhookUrl ? (
                        <div className="space-y-3">
                          {URL_ONLY_INTEGRATION_TYPES.has(integration.type) ? (
                            <CredentialField
                              id={`${integration.id}-url`}
                              label="Webhook URL"
                              value={webhookUrl}
                              hint="This sender can't add a header, so the URL carries the key. Treat the whole URL as a secret."
                            />
                          ) : (
                            <>
                              <div className="grid gap-3 md:grid-cols-2">
                                <CredentialField
                                  id={`${integration.id}-url`}
                                  label="Webhook URL"
                                  value={keylessWebhookUrl ?? ''}
                                />
                                <CredentialField
                                  id={`${integration.id}-key-header`}
                                  label="Key header (recommended)"
                                  icon={<Key className="h-3.5 w-3.5" aria-hidden="true" />}
                                  value={`${INTEGRATION_KEY_HEADER}: ${displayKey}`}
                                  hint={
                                    <>
                                      A header keeps the key out of proxy logs and the sender&apos;s
                                      history.{' '}
                                      <code className="font-mono">Authorization: Bearer</code> works
                                      too.
                                    </>
                                  }
                                />
                              </div>
                              <details className="group overflow-hidden rounded-md border border-border">
                                <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-3 text-xs font-medium text-muted-foreground select-none hover:bg-muted/40 hover:text-foreground [&::-webkit-details-marker]:hidden">
                                  <span>Sender can only be given a URL?</span>
                                  <ChevronDown
                                    className="h-4 w-4 transition-transform group-open:rotate-180"
                                    aria-hidden="true"
                                  />
                                </summary>
                                <div className="border-t border-border p-3">
                                  <CredentialField
                                    id={`${integration.id}-url-with-key`}
                                    label="URL with key"
                                    value={webhookUrl}
                                    hint="The key then appears in proxy logs and the sender's history. Treat the whole URL as a secret."
                                  />
                                </div>
                              </details>
                            </>
                          )}

                          {(!UNSIGNABLE_INTEGRATION_TYPES.has(integration.type) ||
                            integration.signatureSecret) && (
                            <div className="border-t border-border pt-3">
                              <IntegrationSecretControl
                                integrationId={integration.id}
                                serviceId={id}
                                hasSecret={Boolean(integration.signatureSecret)}
                                signingSupported={
                                  !UNSIGNABLE_INTEGRATION_TYPES.has(integration.type)
                                }
                                className="w-full"
                              />
                            </div>
                          )}
                        </div>
                      ) : null}
                    </div>
                    {canManageResponsePolicy && (
                      <details className="group border-t border-border pt-1 text-sm">
                        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between text-xs font-medium text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
                          <span>Classification overrides</span>
                          <ChevronDown
                            className="h-4 w-4 transition-transform group-open:rotate-180"
                            aria-hidden="true"
                          />
                        </summary>
                        <div className="mt-2">
                          {(() => {
                            const policy =
                              integrationClassificationPolicies.find(
                                (candidate: ClassificationPolicyWithRules) =>
                                  candidate.scopeKey === `integration:${integration.id}`
                              ) ?? null;
                            return (
                              <IncidentClassificationSettings
                                scopeKey={`integration:${integration.id}`}
                                policy={
                                  policy
                                    ? {
                                        version: policy.version,
                                        derivePriorityFromUrgency: policy.derivePriorityFromUrgency,
                                        priorityFallbackMode: policy.priorityFallbackMode as
                                          'INHERIT' | 'ENABLED' | 'DISABLED',
                                        rules: policy.rules.map(
                                          (
                                            rule: ClassificationPolicyWithRules['rules'][number]
                                          ) => ({
                                            matchValue: rule.matchValue as
                                              'critical' | 'error' | 'warning' | 'info',
                                            priorityMode: rule.priorityMode as
                                              'INHERIT' | 'FALLBACK' | 'SET' | 'CLEAR',
                                            priority: rule.priority as
                                              'P1' | 'P2' | 'P3' | 'P4' | 'P5' | null,
                                            urgencyMode: rule.urgencyMode as
                                              'INHERIT' | 'SET' | 'DEFAULT',
                                            urgency: rule.urgency as
                                              'HIGH' | 'MEDIUM' | 'LOW' | null,
                                          })
                                        ),
                                      }
                                    : null
                                }
                              />
                            );
                          })()}
                        </div>
                      </details>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border/90 bg-muted/15 px-4 py-8 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-background text-primary">
              <Zap className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-foreground">No integrations configured yet</p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              Add a monitoring integration below to begin receiving automated alerts from
              CloudWatch, Datadog, Prometheus, Grafana, and more.
            </p>
          </div>
        )}
      </SettingsSection>

      {canManageService && (
        <SettingsSection
          id="add-integration"
          title="Add an alert source"
          icon={<Plug className="h-4 w-4" />}
          description="Pick a provider to get a webhook endpoint and key for this service."
          contentClassName="py-4 md:py-5"
        >
          <AddIntegrationGrid serviceId={id} />
        </SettingsSection>
      )}
    </div>
  );

  // Sections only service managers may open; others see why instead of a blank form.
  const managersOnly = (title: string, what: string) => (
    <SettingsSection title={title} icon={<Lock className="h-4 w-4" />} contentClassName="py-4">
      <InlineNotice tone="info" title="Managed by the service owners">
        Only people who can manage {service.name} can view or change {what}.
      </InlineNotice>
    </SettingsSection>
  );

  const notificationErrors = (
    <>
      {errorCode === 'stale-settings' && (
        <InlineNotice tone="warning" title="Notification settings changed">
          Someone else changed these settings; reload. The form below now shows the current settings
          and nothing you submitted was saved, so make your change again.
        </InlineNotice>
      )}
      {errorCode === 'unsupported-channel' && (
        <InlineNotice tone="error" title="Channel not supported">
          {SERVICE_CHANNEL_UNSUPPORTED_MESSAGE} Nothing was saved.
        </InlineNotice>
      )}
      {errorCode === 'slack-webhook-encryption' && (
        <InlineNotice tone="error" title="Slack webhook could not be stored">
          The webhook URL is stored encrypted and the encryption key is not available. Nothing was
          saved.
        </InlineNotice>
      )}
      {errorCode === 'invalid-slack-webhook' && (
        <InlineNotice tone="error" title="Invalid Slack webhook URL">
          Use an incoming-webhook URL from Slack (https://hooks.slack.com/...). Nothing was saved.
        </InlineNotice>
      )}
    </>
  );

  const tuningSuggest =
    aiEnabled &&
    canManageService &&
    showsSection('response', 'lifecycle') &&
    (await opsHelpersPromise) ? (
      <OnDemandExplain
        variant="inline"
        label="Suggest targets from history"
        load={serviceTuningAction.bind(null, id)}
      />
    ) : undefined;

  const renderSettingsSection = (section: ServiceSettingsSection) => {
    switch (section) {
      case 'general':
      case 'access':
        return canManageService ? (
          <div className="space-y-6">
            {errorCode === 'duplicate-service' && (
              <InlineNotice tone="error" title="Duplicate service">
                A service with this name already exists. Please choose a unique name.
              </InlineNotice>
            )}
            <ServiceGeneralSettings
              key={`general-${id}`}
              service={{
                id: service.id,
                name: service.name,
                description: service.description,
                region: service.region,
                slaTier: service.slaTier,
                teamId: service.teamId,
                escalationPolicyId: service.escalationPolicyId,
              }}
              teams={teams}
              policies={policies}
              canManageService={canManageService}
              action={boundUpdateService}
            />
            <ServiceVisibilitySettings
              key={`visibility-${id}`}
              serviceId={id}
              defaultIncidentVisibility={service.defaultIncidentVisibility || 'PUBLIC'}
              canManage={canManageService}
            />
          </div>
        ) : (
          <SettingsSection
            title="General & visibility"
            description="View only. The owning team's managers and admins can change these."
            contentClassName="py-2"
          >
            <dl className="divide-y divide-border text-sm">
              {[
                ['Name', service.name],
                ['Team', service.team?.name ?? 'No team'],
                ['Description', service.description || 'No description'],
                ['SLA tier', service.slaTier ?? 'Not set'],
                ['Region', service.region ?? 'Not set'],
                ['Escalation policy', service.policy?.name ?? 'None'],
                [
                  'Incident visibility',
                  service.defaultIncidentVisibility === 'PRIVATE'
                    ? 'Private (team & responders)'
                    : 'Public (workspace)',
                ],
              ].map(([label, value]) => (
                <div key={label} className="grid gap-1 py-3 sm:grid-cols-[180px_1fr]">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </SettingsSection>
        );
      case 'escalation':
        return escalationContent;
      case 'lifecycle':
        return (
          <>
            <ServiceAckTimeoutSettings
              key={`ack-timeout-${id}`}
              serviceId={id}
              ackTimeoutMinutes={service.ackTimeoutMinutes}
              canManage={canManageService}
              suggest={tuningSuggest}
            />
            <ServiceIncidentHygieneSettings
              key={`hygiene-${id}`}
              serviceId={id}
              autoResolveAfterMinutes={service.autoResolveAfterMinutes}
              updateReminderMinutes={service.updateReminderMinutes}
              autoReopenWindowMinutes={service.autoReopenWindowMinutes}
              canManage={canManageService}
            />
          </>
        );
      case 'response':
        return (
          <>
            {canManageResponsePolicy ? (
              <ServiceResponsePolicyHub
                serviceId={id}
                incidentSlaPolicy={incidentSlaPolicy}
                workspaceIncidentSlaPolicy={workspaceIncidentSlaPolicy}
                incidentClassificationPolicy={incidentClassificationPolicy}
                responseSupportHoursPolicy={responseSupportHoursPolicy}
                canManage={canManageService}
                canManageSla={hasCapability(actor.role, CAPABILITIES.ADMIN_MANAGE)}
                suggest={tuningSuggest}
              />
            ) : (
              managersOnly(
                'SLA & response policy',
                'SLA targets, alert classification and support hours'
              )
            )}
          </>
        );
      case 'notifications':
        return canManageService ? (
          <>
            {notificationErrors}
            <ServiceNotificationSettings
              // A new revision (after a save, or a refused stale save) remounts the form with fresh values.
              key={`${id}:${service.revision}`}
              serviceId={id}
              revision={service.revision}
              serviceNotificationChannels={service.serviceNotificationChannels || []}
              slackChannel={service.slackChannel || null}
              slackWebhookConfigured={Boolean(service.slackWebhookUrl?.trim())}
              slackIntegration={globalSlackIntegration}
              serviceNotifyOnTriggered={service.serviceNotifyOnTriggered ?? true}
              serviceNotifyOnAck={service.serviceNotifyOnAck ?? true}
              serviceNotifyOnResolved={service.serviceNotifyOnResolved ?? true}
              serviceNotifyOnSlaBreach={service.serviceNotifyOnSlaBreach ?? false}
            />
          </>
        ) : (
          managersOnly('Notifications', 'notification triggers and chat channels')
        );
      case 'war-room':
        return canManageService ? (
          <>
            <ChatOpsWarRoomSettings
              serviceId={id}
              autoCreateWarRoom={
                serviceWarRoomPolicy?.autoCreate ??
                (service.autoCreateWarRoom || service.microsoftTeamsWarRoomAutoCreate) ??
                false
              }
              warRoomVideoBridge={service.warRoomVideoBridge || null}
              warRoomCustomBridgeUrl={service.warRoomCustomBridgeUrl || null}
              chatOpsEnabled={Boolean(chatOpsConfig?.enabled)}
              canManage={canManageService}
              globalDefaultProviders={globalWarRoomPolicy?.defaultProviders}
              servicePolicy={serviceWarRoomPolicy || undefined}
              slackDestination={{
                configured: Boolean(service.slackChannel || globalSlackIntegration?.enabled),
                channelOrWorkspace:
                  service.slackChannel || globalSlackIntegration?.workspaceName || null,
              }}
              teamsDestination={{
                configured: Boolean(teamsDestination),
                teamOrChannelName:
                  teamsDestination?.channelName || teamsDestination?.teamName || null,
              }}
            />
            <WarRoomAutoAddCard
              serviceId={id}
              teamName={service.team?.name ?? null}
              initialTeam={service.warRoomAutoAddTeam}
              initialUserIds={autoAddSelected.map(person => person.id)}
              people={autoAddPeople}
              canManage={canManageService}
            />
          </>
        ) : (
          managersOnly('War room & ChatOps', 'war room and ChatOps settings')
        );
      case 'integrations':
        return integrationsContent;
      case 'webhooks':
        // Webhook URLs embed secrets (Slack/Discord tokens), so only managers see them.
        if (!canManageService) return managersOnly('Outbound webhooks', 'outbound webhooks');
        return (
          <ServiceOutboundWebhooks
            serviceId={id}
            canManage={canManageService}
            webhooks={(service.webhookIntegrations || []).map((w: WebhookIntegration) => ({
              id: w.id,
              name: w.name,
              type: w.type,
              url: w.url || '',
              enabled: w.enabled,
            }))}
          />
        );
      case 'jira':
        if (!canManageService) return managersOnly('Jira', 'the Jira mapping');
        return jiraConfig?.enabled ? (
          <JiraServiceMappingSettings
            serviceId={id}
            mapping={service.jiraServiceMapping}
            jiraEnabled
            canManage={canManageService}
          />
        ) : (
          <SettingsSection
            title="Jira"
            icon={<Plug className="h-4 w-4" />}
            badge={
              <Badge variant="secondary" size="xs">
                Not connected
              </Badge>
            }
            description="Open Jira issues for this service's incidents and action items."
            contentClassName="py-4"
          >
            <EmptyState
              icon={<Plug className="h-8 w-8 text-muted-foreground" />}
              title="Jira isn't connected"
              description="An administrator connects Jira once for the workspace; then each service picks its project and issue types here."
              action={
                <Button asChild size="sm" variant="outline">
                  <Link href="/settings/integrations/jira">Open Jira settings</Link>
                </Button>
              }
            />
          </SettingsSection>
        );
      case 'danger':
        return canDeleteService ? (
          <SettingsSection
            title="Delete service"
            icon={<AlertTriangle className="h-4 w-4" />}
            tone="danger"
            description={
              <>
                Permanently remove <strong>{service.name}</strong> with its integrations, webhooks,
                routing and configuration. This cannot be undone.
              </>
            }
            action={
              <DeleteConfirmDialog
                title={`Delete Service ${service.name}`}
                description={
                  <span>
                    Are you sure you want to delete <strong>{service.name}</strong>? All associated
                    webhooks and configuration will be permanently removed.
                  </span>
                }
                requireMatchText={service.name}
                onConfirm={boundDeleteService}
                trigger={
                  <Button variant="destructive" size="sm">
                    Delete service
                  </Button>
                }
              />
            }
            contentClassName="py-4 md:py-5"
          >
            <div className="space-y-3">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                What will be permanently deleted
              </p>
              <ul className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
                <li className="flex items-center justify-between rounded-md border border-border/80 bg-muted/20 px-3 py-2">
                  <span>Ingest integrations</span>
                  <span className="font-mono text-xs font-semibold text-foreground">
                    {service._count.integrations}
                  </span>
                </li>
                <li className="flex items-center justify-between rounded-md border border-border/80 bg-muted/20 px-3 py-2">
                  <span>Outbound webhooks</span>
                  <span className="font-mono text-xs font-semibold text-foreground">
                    {service._count.webhookIntegrations}
                  </span>
                </li>
                <li className="flex items-center justify-between rounded-md border border-border/80 bg-muted/20 px-3 py-2">
                  <span>Slack &amp; Teams links</span>
                  <span className="font-mono text-xs font-semibold text-foreground">
                    {service._count.slackDestinations + service._count.microsoftTeamsDestinations}
                  </span>
                </li>
                <li className="flex items-center justify-between rounded-md border border-border/80 bg-muted/20 px-3 py-2">
                  <span>Routing, SLAs &amp; runbook bindings</span>
                  <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    Removed
                  </span>
                </li>
              </ul>
              <p className="text-xs text-muted-foreground">
                You will be asked to type the service name to confirm deletion.
              </p>
            </div>
          </SettingsSection>
        ) : (
          managersOnly('Danger zone', 'deleting this service')
        );
    }
  };

  // Gaps worth flagging on the Settings tab and in its menu.
  const settingsAttention: Partial<Record<ServiceSettingsSection, string>> = {
    ...(!service.escalationPolicyId && { escalation: 'No escalation policy attached' }),
    ...(!service._count.integrations && { integrations: 'No alert sources connected' }),
  };
  const settingsAttentionCount = Object.keys(settingsAttention).length;

  const activeNotifChannelsCount = (service.serviceNotificationChannels || []).filter(ch =>
    ['SLACK', 'MICROSOFT_TEAMS', 'WEBHOOK'].includes(ch)
  ).length;
  const settingsStatuses: Partial<Record<ServiceSettingsSection, ServiceSettingStatus>> = {
    ...(service.slaTier ? { general: { label: service.slaTier, tone: 'neutral' } } : {}),
    ...(service.escalationPolicyId ? { escalation: { label: 'Active', tone: 'positive' } } : {}),
    ...(service.ackTimeoutMinutes ||
    service.autoResolveAfterMinutes ||
    service.autoReopenWindowMinutes
      ? { lifecycle: { label: 'Custom', tone: 'positive' } }
      : {}),
    notifications:
      activeNotifChannelsCount > 0
        ? { label: `${activeNotifChannelsCount} on`, tone: 'positive' }
        : { label: 'Off', tone: 'neutral' },
    ...(service.autoCreateWarRoom || service.microsoftTeamsWarRoomAutoCreate
      ? { 'war-room': { label: 'Auto', tone: 'positive' } }
      : {}),
    ...(service._count.integrations > 0
      ? { integrations: { label: String(service._count.integrations), tone: 'positive' } }
      : {}),
    ...(service._count.webhookIntegrations > 0
      ? { webhooks: { label: String(service._count.webhookIntegrations), tone: 'positive' } }
      : {}),
    ...(service.jiraServiceMapping ? { jira: { label: 'Linked', tone: 'positive' } } : {}),
  };

  const settingsContent =
    activeTab === 'settings' ? (
      <div className="grid gap-5 lg:grid-cols-[248px_minmax(0,1fr)]">
        <aside>
          <ServiceSettingsNav
            serviceId={id}
            active={settingsSection}
            hidden={canDeleteService ? [] : ['danger']}
            attention={settingsAttention}
            statuses={settingsStatuses}
          />
        </aside>
        <div className="min-w-0 space-y-4">
          {isSaved && <ServiceSettingsFlashToast serviceId={id} />}
          {renderSettingsSection(settingsSection)}
        </div>
      </div>
    ) : null;

  const [maintenanceRows, maintenanceServices, maintenanceScheduleRows] = await maintenancePromise;
  // A window can span other teams' services; name only those this viewer can read.
  const readableTeams = 'teamId' in serviceReadWhere(actor) ? new Set(actor.teamIds) : null;
  const readable = <T extends { service: { teamId: string | null } }>(rows: T[]) =>
    rows.filter(
      r => !readableTeams || (r.service.teamId !== null && readableTeams.has(r.service.teamId))
    );
  const maintenanceSchedules: MaintenanceScheduleView[] = maintenanceScheduleRows.map(s => {
    const { summary, nextOccurrence } = describeMaintenanceSchedule(s, now);
    return {
      id: s.id,
      title: s.title,
      summary,
      paused: s.pausedAt !== null,
      nextLabel: nextOccurrence
        ? formatDateTime(nextOccurrence.startsAt, userTimeZone, { format: 'datetime' })
        : null,
      serviceNames: readable(s.services).map(x => x.service.name),
      hiddenServiceCount: s.services.length - readable(s.services).length,
      description: s.description,
      serviceIds: readable(s.services).map(x => x.serviceId),
      frequency: s.frequency,
      interval: s.interval,
      byWeekday: s.byWeekday,
      dayOfMonth: s.dayOfMonth,
      timeZone: s.timeZone,
      startTime: s.startTime,
      durationMinutes: s.durationMinutes,
      startsOn: s.startsOn,
      endsOn: s.endsOn,
      endBehavior: s.endBehavior,
      publishToStatusPage: s.publishToStatusPage,
    };
  });
  const maintenanceWindows: MaintenanceWindowView[] = maintenanceRows.map(w => ({
    id: w.id,
    revision: w.revision,
    title: w.title,
    description: w.description,
    phase: maintenanceWindowPhase(w, now),
    startsAt: w.startsAt.toISOString(),
    endsAt: w.endsAt.toISOString(),
    startsLabel: formatDateTime(w.startsAt, userTimeZone, { format: 'datetime' }),
    endsLabel: formatDateTime(w.endsAt, userTimeZone, { format: 'datetime' }),
    endBehavior: w.endBehavior,
    publishToStatusPage: w.publishToStatusPage,
    serviceNames: readable(w.services).map(s => s.service.name),
    hiddenServiceCount: w.services.length - readable(w.services).length,
    heldCount: w._count.heldIncidents,
    recurring: w.scheduleId !== null,
  }));
  const activeMaintenance = maintenanceWindows.find(w => w.phase === 'ACTIVE');

  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  for (const row of overviewUrgencyRows) {
    if (row.urgency === 'HIGH') highCount += row._count._all;
    else if (row.urgency === 'MEDIUM') mediumCount += row._count._all;
    else if (row.urgency === 'LOW') lowCount += row._count._all;
  }

  const slackCount =
    service._count.slackDestinations > 0
      ? service._count.slackDestinations
      : service.slackChannel || service.slackWebhookUrl
        ? 1
        : 0;
  const teamsCount = service._count.microsoftTeamsDestinations;
  const webhookCount =
    service._count.webhookIntegrations > 0
      ? service._count.webhookIntegrations
      : service.webhookUrl
        ? 1
        : 0;
  const jiraConnected = Boolean(service.jiraServiceMapping);
  const activeIntegrationsCount =
    overviewIntegrations.length > 0
      ? overviewIntegrations.filter(item => item.enabled).length
      : service._count.integrations;

  const overviewContent =
    activeTab === 'overview' ? (
      <ServiceOverview
        serviceName={service.name}
        canManage={canManageService}
        setup={[
          {
            id: 'escalation',
            label: 'Escalation policy attached',
            description: 'Decides who is paged, and in what order, when an incident opens.',
            done: Boolean(service.escalationPolicyId),
            href: serviceSettingsHref(id, 'escalation'),
          },
          {
            id: 'integrations',
            label: 'Alert source connected',
            description: 'Send alerts from monitoring tools so incidents open on their own.',
            done: service._count.integrations > 0,
            href: serviceSettingsHref(id, 'integrations'),
          },
          {
            id: 'notifications',
            label: 'Team channel connected',
            description: 'Post incident updates to Slack, Microsoft Teams or a webhook.',
            done: hasNotificationChannel,
            href: serviceSettingsHref(id, 'notifications'),
          },
          {
            id: 'support-hours',
            label: 'Support hours defined',
            description: 'Set when this service is supported. Until then, workspace hours apply.',
            done: hasSupportHours,
            href: serviceSettingsHref(id, 'response'),
          },
          {
            id: 'runbooks',
            label: 'Runbook attached',
            description: 'Give responders a tested first step for the incidents this service has.',
            done: (runbookRuleCount ?? 0) > 0,
            href: `/services/${id}?tab=runbooks`,
          },
        ]}
        incidents={overviewIncidents.map(incident => ({
          id: incident.id,
          title: incident.title,
          status: incident.status,
          urgency: incident.urgency,
          openedLabel: formatDateTime(incident.createdAt, userTimeZone, { format: 'relative' }),
          assignee: incident.assignee,
        }))}
        activeIncidentCount={overviewActiveCount}
        incidentSummary={{ highCount, mediumCount, lowCount }}
        incidentsHref={`/services/${id}?tab=incidents`}
        escalationHref={serviceSettingsHref(id, 'escalation')}
        policy={
          service.policy
            ? {
                href: `/policies/${service.policy.id}`,
                name: service.policy.name,
                liveResponders: overviewLiveResponders,
                steps: (service.policy.steps ?? []).slice(0, 4).map(step => ({
                  id: step.id,
                  target:
                    step.targetUser?.name ||
                    step.targetTeam?.name ||
                    step.targetSchedule?.name ||
                    'No target',
                  kind: step.targetUser
                    ? 'person'
                    : step.targetTeam
                      ? 'team'
                      : step.targetSchedule
                        ? 'on-call schedule'
                        : 'nobody paged',
                  delayMinutes: step.delayMinutes,
                })),
              }
            : null
        }
        wiring={{
          integrations: {
            totalCount: service._count.integrations,
            activeCount: activeIntegrationsCount,
            items: overviewIntegrations.slice(0, 5).map(item => ({
              id: item.id,
              name: item.name,
              typeLabel: integrationTypeLabelMap.get(item.type as IntegrationType) ?? item.type,
              enabled: item.enabled,
            })),
            href: serviceSettingsHref(id, 'integrations'),
          },
          notifications: {
            channelCount: slackCount + teamsCount + webhookCount + (jiraConnected ? 1 : 0),
            slackCount,
            teamsCount,
            webhookCount,
            jiraConnected,
            href: serviceSettingsHref(id, 'notifications'),
          },
          safeguards: {
            runbookCount: runbookRuleCount ?? 0,
            canReadRunbooks,
            runbooksHref: `/services/${id}?tab=runbooks`,
            supportHoursDefined: hasSupportHours,
            supportHoursHref: serviceSettingsHref(id, 'response'),
            maintenance: activeMaintenance
              ? {
                  title: activeMaintenance.title,
                  endsLabel: activeMaintenance.endsLabel,
                  href: `/services/${id}?tab=maintenance`,
                }
              : null,
            maintenanceHref: `/services/${id}?tab=maintenance`,
            autoWarRoom: Boolean(
              service.autoCreateWarRoom || service.microsoftTeamsWarRoomAutoCreate
            ),
            ackTimeoutMinutes: service.ackTimeoutMinutes,
            autoResolveAfterMinutes: service.autoResolveAfterMinutes,
          },
        }}
        serviceMeta={{
          serviceId: service.id,
          team: service.team ? { id: service.team.id, name: service.team.name } : null,
          visibilityLabel:
            service.defaultIncidentVisibility === 'PRIVATE'
              ? 'Private (team & responders)'
              : 'Public (workspace)',
          settingsHref: serviceSettingsHref(id, 'general'),
        }}
        about={[
          ...(service.team ? [{ label: 'Team', value: service.team.name }] : []),
          ...(service.slaTier ? [{ label: 'Tier', value: service.slaTier }] : []),
          ...(service.region ? [{ label: 'Region', value: service.region }] : []),
          { label: 'Ack target', value: `${service.targetAckMinutes} min` },
          { label: 'Resolve target', value: `${service.targetResolveMinutes} min` },
          {
            label: 'Created',
            value: formatDateTime(service.createdAt, userTimeZone, { format: 'date' }),
          },
        ]}
        dependencies={{
          graphHref: `/services/graph?focus=svc:${id}`,
          upstream: upstreamDependencies.map(dep => ({
            id: dep.upstream.id,
            name: dep.upstream.name,
            status: dep.upstream.status,
            dependencyType: dep.dependencyType,
          })),
          downstream: downstreamDependencies.map(dep => ({
            id: dep.downstream.id,
            name: dep.downstream.name,
            status: dep.downstream.status,
            dependencyType: dep.dependencyType,
          })),
          businessServices: businessMemberships.map(member => ({
            id: member.businessService.id,
            name: member.businessService.name,
            critical: member.critical,
            criticality: member.businessService.criticality,
          })),
        }}
        changes={
          canReadChanges
            ? {
                href: `/changes?serviceId=${id}`,
                items: overviewChanges.map(change => ({
                  id: change.id,
                  kind: change.kind,
                  summary: change.summary,
                  version: change.version,
                  source: change.source,
                  occurredLabel: formatDateTime(change.occurredAt, userTimeZone, {
                    format: 'relative',
                  }),
                  canOpen: canReadChangeDetail,
                })),
              }
            : undefined
        }
        objectives={{
          manageHref: `/settings/service-objectives`,
          items: overviewObjectives.map(objective => {
            const summary = summarizeObjective({
              metricType: objective.metricType,
              target: objective.target,
              comparator: objective.comparator,
              snapshot: objective.snapshots[0] ?? null,
              canReadHistory: canReadSloHistory,
            });
            const meta = objectiveHealthMeta(summary.health);
            return {
              id: objective.id,
              name: objective.name,
              targetLabel: formatObjectiveTarget(
                objective.metricType,
                objective.comparator,
                objective.target
              ),
              windowLabel: formatObjectiveWindow(objective.windowType, objective.windowValue),
              currentLabel: formatObjectiveValue(objective.metricType, summary.value),
              healthLabel: meta.label,
              healthTone: meta.tone,
              budgetRemainingPct:
                summary.budgetRemaining !== null ? Math.round(summary.budgetRemaining * 100) : null,
            };
          }),
        }}
        insight={
          aiHelpersOn ? (
            <OnDemandExplain
              variant="inline"
              fullWidthExpand
              label="Explain service health"
              load={serviceHealthBriefAction.bind(null, id)}
            />
          ) : undefined
        }
        setupSuggest={
          aiHelpersOn && canManageService ? (
            <OnDemandExplain
              variant="inline"
              label="Suggest setup"
              load={serviceSetupSuggestionsAction.bind(null, id)}
            />
          ) : undefined
        }
        insightAction={
          aiStatus?.squireEnabled ? (
            <AskSquireAbout
              variant="outline"
              assistantName={aiStatus.squireName}
              subject={service.name}
              question={`How is ${service.name} doing, and what should we fix first?`}
              evidence={{ kind: 'service', id: service.id, label: service.name }}
            />
          ) : undefined
        }
      />
    ) : null;

  return (
    <div className="w-full space-y-6">
      {/* Centralized Hero Header */}
      <PageHeader
        eyebrow="Service"
        title={service.name}
        icon={Server}
        breadcrumbs={[{ label: 'Services', href: '/services' }, { label: service.name }]}
        secondaryActions={
          <>
            {canManageService && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className={cn('gap-1.5', pageHeaderActionClass)}
              >
                <Link href={`/services/${id}?tab=maintenance`} scroll={false}>
                  <Wrench className="h-4 w-4" aria-hidden="true" />
                  <span className="max-sm:sr-only">Schedule maintenance</span>
                </Link>
              </Button>
            )}
            <Button
              asChild
              variant="outline"
              size="icon"
              className={cn('h-9 w-9', pageHeaderActionClass)}
            >
              <Link
                href={serviceSettingsHref(id, 'general')}
                scroll={false}
                aria-label="Service settings"
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </>
        }
        primaryAction={
          canCreateIncident ? (
            <CreateIncidentButton
              serviceId={id}
              size="sm"
              className="h-9 gap-1.5 bg-zinc-100 px-3.5 text-xs font-semibold text-zinc-950 shadow-2xs transition-colors hover:bg-white dark:bg-zinc-200 dark:text-zinc-950 dark:hover:bg-zinc-100"
            >
              <Flame className="h-4 w-4" aria-hidden="true" />
              Create incident
            </CreateIncidentButton>
          ) : undefined
        }
        badges={
          <>
            <Suspense fallback={<ServiceStatusBadgeSkeleton />}>
              <ServiceStatusBadge figures={heroFigures} />
            </Suspense>

            {activeMaintenance && (
              <Badge variant="info" size="xs" className="gap-1 font-semibold">
                <Wrench className="h-3 w-3" aria-hidden="true" />
                In maintenance until {activeMaintenance.endsLabel}
              </Badge>
            )}

            {aiEnabled &&
              (serviceNoiseMode === 'ON' || serviceNoiseMode === 'SHADOW') &&
              (intelligenceAccess?.visible ? (
                <Link
                  href={`/services/${id}?tab=intelligence#service-noise`}
                  scroll={false}
                  className="rounded-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 hover:brightness-110 transition-all"
                >
                  <NoiseModeBadge mode={serviceNoiseMode} />
                </Link>
              ) : (
                <NoiseModeBadge mode={serviceNoiseMode} />
              ))}

            {service.team && (
              <span className={pageHeaderBadgeClass}>
                <Users className="h-3 w-3" aria-hidden="true" />
                {service.team.name}
              </span>
            )}

            {service.slaTier && <span className={pageHeaderBadgeClass}>{service.slaTier}</span>}

            {service.region && (
              <span className={pageHeaderBadgeClass}>
                <Globe className="h-3 w-3" aria-hidden="true" />
                {service.region}
              </span>
            )}
          </>
        }
        description={service.description || undefined}
        stats={(
          [
            ['Availability', Activity, heroFigures.then(f => f.availability)],
            ['MTTR', Clock, heroFigures.then(f => f.mttr)],
            ['Incidents/mo', Flame, heroFigures.then(f => f.incidentsPerMonth)],
            ['SLA Compliance', ShieldCheck, heroFigures.then(f => f.slaCompliance)],
          ] as const
        ).map(([label, Icon, figure]) => ({
          label,
          icon: <Icon className="h-3.5 w-3.5" />,
          value: (
            <Suspense fallback={<HeroFigureSkeleton />}>
              <HeroFigure value={figure} />
            </Suspense>
          ),
        }))}
      />

      {/* Tabbed Workspace */}
      <ServiceDetailTabs
        defaultTab={
          activeTab === 'intelligence' && (!aiEnabled || !intelligenceAccess?.visible)
            ? 'overview'
            : activeTab === 'automation' && !canReadAutomation
              ? 'overview'
              : activeTab
        }
        showAutomationTab={canReadAutomation}
        automationContent={
          canReadAutomation && activeTab === 'automation' ? (
            <AutomationShell serviceId={service.id} />
          ) : undefined
        }
        showIntelligenceTab={aiEnabled && Boolean(intelligenceAccess?.visible)}
        intelligenceContent={
          aiEnabled && intelligenceAccess?.visible && activeTab === 'intelligence' ? (
            <Suspense fallback={<ServiceIntelligenceTabSkeleton />}>
              <ServiceIntelligenceTab access={intelligenceAccess} timeZone={userTimeZone} />
            </Suspense>
          ) : undefined
        }
        activeIncidentCount={activeIncidentsCount ?? 0}
        runbooksCount={runbookRuleCount}
        overviewContent={overviewContent}
        settingsBadge={settingsAttentionCount > 0 ? settingsAttentionCount : undefined}
        maintenanceActive={Boolean(activeMaintenance)}
        maintenanceContent={
          <ServiceMaintenancePanel
            serviceId={service.id}
            canManage={canManageService}
            windows={maintenanceWindows}
            schedules={maintenanceSchedules}
            services={maintenanceServices}
            userTimeZone={userTimeZone}
          />
        }
        incidentsContent={incidentsContent}
        runbooksContent={
          !canReadRunbooks ? (
            <p className="p-4 text-sm text-muted-foreground">
              Runbook access requires additional permission.
            </p>
          ) : (
            <div className="space-y-4">
              <Suspense fallback={null}>
                <MissingRunbookSuggestions
                  serviceId={service.id}
                  actor={actor}
                  canManage={hasCapability(actor.role, CAPABILITIES.RUNBOOK_MANAGE)}
                />
              </Suspense>
              <ServiceRunbooks
                serviceId={service.id}
                rulesState={rulesState}
                rulesSearch={rulesSearch}
                pagination={{
                  after: rulesAfter,
                  hasNext:
                    serviceAutomationRulesResult.status === 'fulfilled' &&
                    serviceAutomationRulesResult.value.hasNext,
                  nextCursor:
                    serviceAutomationRulesResult.status === 'fulfilled'
                      ? serviceAutomationRulesResult.value.nextCursor
                      : undefined,
                }}
                catalogQuery={catalogQuery}
                targetQuery={targetQuery}
                bindings={serviceAutomationRules.map(binding => ({
                  ...binding,
                  presentation: describeBinding(
                    binding,
                    availableRunbookAgents,
                    availableRunbookAgentPools,
                    runbooksLoadErrors
                  ),
                  readiness: runbookReadiness.get(binding.id),
                }))}
                availableRunbooks={availableRunbooks.map(workflow => ({
                  ...workflow,
                  versions: workflow.versions.map(version => ({ ...version, metadataOnly: true })),
                  publishedVersion: workflow.publishedVersion
                    ? { ...workflow.publishedVersion, metadataOnly: true }
                    : null,
                }))}
                availableAgents={availableRunbookAgents}
                availableAgentPools={availableRunbookAgentPools}
                canManage={
                  canManageService && hasCapability(actor.role, CAPABILITIES.RUNBOOK_MANAGE)
                }
                loadErrors={runbooksLoadErrors}
                userTimeZone={userTimeZone}
                automationContext={runbookAutomationContext}
                unattendedWriteDetails={unattendedWriteDetails}
                canAuthorizeUnattendedWrites={canAuthorizeUnattendedWrites}
              />
            </div>
          )
        }
        settingsContent={settingsContent}
      />
    </div>
  );
}
