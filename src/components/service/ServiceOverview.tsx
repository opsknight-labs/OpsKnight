import { Activity } from 'lucide-react';
import { cn } from '@/lib/utils';
import { OverviewChangesCard } from './overview/OverviewChangesCard';
import { OverviewEscalationCard } from './overview/OverviewEscalationCard';
import { OverviewIncidentsCard } from './overview/OverviewIncidentsCard';
import { OverviewReadinessStrip } from './overview/OverviewReadinessStrip';
import { OverviewSidebar } from './overview/OverviewSidebar';
import { OverviewTopologyCard } from './overview/OverviewTopologyCard';
import type { ServiceOverviewProps } from './overview/types';

export type {
  OverviewBusinessService,
  OverviewChangeEvent,
  OverviewDependencyNode,
  OverviewEscalationStep,
  OverviewIncident,
  OverviewIncidentSummary,
  OverviewIntegrationItem,
  OverviewObjective,
  OverviewResponder,
  OverviewServiceMeta,
  OverviewWiringSummary,
  ServiceOverviewProps,
  SetupStep,
} from './overview/types';

/**
 * Service overview workspace combining operational readiness signals, live incidents,
 * escalation routing, service topology, changes, and right-rail governance metadata.
 */
export function ServiceOverview({
  serviceName,
  setup,
  canManage,
  incidents,
  activeIncidentCount,
  incidentsHref,
  incidentSummary,
  policy,
  escalationHref,
  about,
  dependencies,
  changes,
  objectives,
  wiring,
  serviceMeta,
  insight,
  insightAction,
  setupSuggest,
}: ServiceOverviewProps) {
  const setupComplete = setup.every(step => step.done);
  // Active incidents always claim top billing on narrow screens; setup steps lead only when clear and incomplete.
  const prioritizeSetupOnMobile = activeIncidentCount === 0 && !setupComplete;

  return (
    <div className="space-y-6">
      <OverviewReadinessStrip
        setup={setup}
        policy={policy}
        escalationHref={escalationHref}
        wiring={wiring}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div
          className={cn(
            'min-w-0 space-y-6',
            prioritizeSetupOnMobile ? 'order-2 lg:order-1' : 'order-1'
          )}
        >
          {(insight || insightAction) && (
            <section
              aria-label="Service health brief"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-2xs"
            >
              <div className="flex min-w-[200px] flex-1 items-center gap-2 text-muted-foreground">
                <Activity className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="font-medium text-foreground">Service brief</span>
                <span className="truncate tabular-nums">
                  {activeIncidentCount > 0
                    ? `${activeIncidentCount} open (${incidentSummary?.highCount ?? 0} high)`
                    : 'No open incidents'}
                  {policy ? ` · ${policy.name}` : ' · No escalation policy'}
                </span>
              </div>
              {insight}
              {insightAction}
            </section>
          )}

          <OverviewIncidentsCard
            serviceName={serviceName}
            incidents={incidents}
            activeIncidentCount={activeIncidentCount}
            incidentSummary={incidentSummary}
            incidentsHref={incidentsHref}
          />

          <OverviewEscalationCard
            serviceName={serviceName}
            canManage={canManage}
            escalationHref={escalationHref}
            policy={policy}
          />

          {dependencies && (
            <OverviewTopologyCard
              serviceName={serviceName}
              graphHref={dependencies.graphHref}
              upstream={dependencies.upstream}
              downstream={dependencies.downstream}
              businessServices={dependencies.businessServices}
            />
          )}

          {changes && (
            <OverviewChangesCard
              serviceName={serviceName}
              href={changes.href}
              items={changes.items}
            />
          )}
        </div>

        <aside
          aria-label="Service governance and metadata"
          className={cn('min-w-0', prioritizeSetupOnMobile ? 'order-1 lg:order-2' : 'order-2')}
        >
          <OverviewSidebar
            serviceName={serviceName}
            canManage={canManage}
            setup={setup}
            setupSuggest={setupSuggest}
            objectives={objectives}
            about={about}
            serviceMeta={serviceMeta}
          />
        </aside>
      </div>
    </div>
  );
}
