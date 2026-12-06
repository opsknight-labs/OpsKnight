import Link from 'next/link';
import type { ComponentProps } from 'react';
import { ArrowRight, BookOpen, Layers, Lightbulb, Loader2, Sparkles } from 'lucide-react';
import {
  buildStripChips,
  incidentInsightsForRequest,
  incidentTimeAxisForRequest,
  insightsSections,
  showsFreshnessDot,
} from '@/lib/intelligence/incident-ux/strip';
import { toIntelligenceTimelineEvents } from '@/lib/intelligence/incident-ux/timeline-overlay';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { listEligibleConnections } from '@/lib/intelligence/connectors/service';
import IncidentAiSummary from '@/components/incident/IncidentAiSummary';
import RelativeTime from '@/components/patterns/RelativeTime';
import SquireMarkdown from '@/components/squire/SquireMarkdown';
import IncidentRecurrence from '@/components/incident/IncidentRecurrence';
import AdhocRunbookLauncher from '@/components/incident/runbooks/AdhocRunbookLauncher';
import IncidentTimeline from '@/components/incident/detail/IncidentTimeline';
import InsightsInspectorHost from './InsightsInspectorHost';
import InsightsSections, { runbookTrackRecord } from './InsightsSections';
import IntelligenceStrip from './IntelligenceStrip';
import { RerunInvestigationButton } from './RerunInvestigationButton';
import IntelligenceStateNote from './IntelligenceStateNote';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';

/**
 * Intelligence on the incident page, as four small server components that share ONE per-request read
 * (`incidentInsightsForRequest`): the strip with the inspector behind it, the hero's group line, the suggested
 * runbooks at the top of the Runbooks tab, and the Timeline tab with its intelligence overlay. Each renders
 * nothing when there is nothing to say, when the service's mode is OFF, or on any failure. The caller wraps
 * each in Suspense with an empty (or core-only) fallback so none of them can delay or break the incident.
 */

type Presentation = 'desktop' | 'mobile';

/**
 * The strip under the command bar (or, as variant "card", the AI briefing card beside the description)
 * and the inspector it opens.
 */
export default async function IncidentInsights({
  incidentId,
  presentation = 'desktop',
  variant = 'strip',
}: {
  incidentId: string;
  presentation?: Presentation;
  /** `card`: the compact AI briefing card under the title card (desktop); `strip`: chips (phones). */
  variant?: 'strip' | 'card';
}) {
  const insights = await incidentInsightsForRequest(incidentId);
  if (!insights) return null;
  const sections = insightsSections(insights);
  // Already resolved (cached) by incidentInsightsForRequest; the recurrence loader checks the postmortems switch.
  const actor = await getCurrentAuthorizationActor().catch(() => null);
  const routePrefix = presentation === 'mobile' ? '/m' : '';
  const assistant =
    presentation === 'mobile' ? insights.squire.mobileEnabled : insights.squire.enabled;
  const inspector = (
    <InsightsInspectorHost sections={sections} presentation={presentation}>
      <InsightsSections
        insights={insights}
        sections={sections}
        routePrefix={routePrefix}
        assistantName={assistant ? insights.squire.name : undefined}
        recurrence={actor && <IncidentRecurrence incidentId={incidentId} actor={actor} />}
      />
    </InsightsInspectorHost>
  );

  if (variant === 'card' && presentation === 'desktop') {
    const section = await InsightsSection({ insights, sections, actor });
    return (
      <>
        {section ?? (
          <IntelligenceStateNote
            incidentId={incidentId}
            mode={insights.mode}
            canManage={Boolean(
              actor && hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_MANAGE)
            )}
            canPostNote={insights.canPostNote}
            aiEnabled={insights.ai.summaryEnabled}
          />
        )}
        {inspector}
      </>
    );
  }

  // The strip (phones). A strip with no chips would be a bare freshness dot, so it needs something to open.
  const stripChips = insights.mode === 'OFF' ? [] : buildStripChips(insights);
  const stripFreshness = showsFreshnessDot(insights.analysis) ? insights.analysis : null;
  const showStrip = insights.mode !== 'OFF' && (stripChips.length > 0 || Boolean(stripFreshness));
  return (
    <>
      {showStrip && (
        <IntelligenceStrip
          incidentId={incidentId}
          chips={stripChips}
          freshness={stripFreshness}
          touch={presentation === 'mobile'}
        />
      )}
      {inspector}
    </>
  );
}

const SQUIRE_FAILED = new Set(['FAILED', 'ABANDONED']);

/**
 * The desktop Insights section: one card under the title card. With AI on, the assistant's answer (its
 * investigation, else the AI briefing) sits on top and the plain chips below it. With nothing written yet the
 * card is one compact row (heading, chips, actions), plus a one-line hint when no connection exists for the
 * assistant to read. With AI off there is no assistant block, no summary button and no AI mark: only the chips.
 * Null when off or only watching, so the caller shows its state note instead.
 */
async function InsightsSection({
  insights,
  sections,
  actor,
}: {
  insights: NonNullable<Awaited<ReturnType<typeof incidentInsightsForRequest>>>;
  sections: ReturnType<typeof insightsSections>;
  actor: Awaited<ReturnType<typeof getCurrentAuthorizationActor>> | null;
}) {
  if (insights.mode === 'OFF' || insights.mode === 'SHADOW') return null;
  const aiOn = insights.ai.summaryEnabled;
  const name = insights.squire.name;
  const proactive = insights.proactive;
  const investigation = aiOn ? (proactive?.investigation ?? null) : null;
  const briefing = aiOn && !investigation ? (proactive?.briefing ?? null) : null;
  const ai = briefing?.ai ?? null;
  const decision = proactive?.autoInvestigation?.decisions[0];
  const running =
    aiOn && !investigation && decision?.mode === 'ON' && decision.outcome === 'RUNNING';
  const failed =
    aiOn &&
    !investigation &&
    !running &&
    decision?.mode === 'ON' &&
    (SQUIRE_FAILED.has(decision.outcome) || decision.outcome.endsWith('INVESTIGATION_UNAVAILABLE'));
  const canManage = Boolean(actor && hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_MANAGE));
  const canRerun = canManage && (insights.canRerunInvestigation ?? true);
  // Only asked when nothing else would fill the card: a person with no usable connection learns why.
  const noConnections =
    aiOn && !investigation && !ai && !running && !failed && actor
      ? await listEligibleConnections(actor)
          .then(rows => rows.length === 0)
          .catch(() => false)
      : false;

  const chips = buildStripChips(insights).filter(
    // The answer above already is the briefing; a chip for it would only repeat it.
    chip => !((investigation || ai) && chip.id === 'briefing')
  );
  const freshness = showsFreshnessDot(insights.analysis) ? insights.analysis : null;
  const firstSection = sections[0];
  const answer = investigation || ai || running || failed;
  if (!answer && !noConnections && !aiOn && chips.length === 0 && !freshness) return null;

  const strip = (
    <IntelligenceStrip incidentId={insights.incidentId} chips={chips} freshness={freshness} bare />
  );
  const Mark = aiOn ? Sparkles : Lightbulb;
  return (
    <section
      aria-labelledby="insights-heading"
      className="min-w-0 rounded-xl border border-border/80 bg-card text-card-foreground shadow-2xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2">
        <h2
          id="insights-heading"
          className="flex shrink-0 items-center gap-2 text-xs font-semibold"
        >
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-status-elevated/25 bg-status-elevated-soft text-status-elevated-deep dark:bg-status-elevated/15 dark:text-status-elevated">
            <Mark className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span>Insights</span>
        </h2>
        {/* Nothing written yet: on narrow viewports, drop chips onto row 2 so they never crowd "Open all insights". */}
        {!answer && (
          <div className="order-3 basis-full min-w-0 sm:order-none sm:basis-auto sm:flex-1">
            {strip}
          </div>
        )}
        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
          {firstSection && (
            <a
              href={`?insights=${firstSection}`}
              data-insights-open={firstSection}
              className="inline-flex h-7.5 items-center gap-1 rounded-md border border-transparent px-2 text-xs font-semibold text-muted-foreground transition-colors hover:border-border/70 hover:bg-muted/60 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              Open all insights
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              <kbd
                className="hidden rounded border border-border bg-muted px-1 font-mono text-2xs font-normal lg:inline"
                title="Keyboard shortcut: I"
              >
                I
              </kbd>
            </a>
          )}
          {aiOn && (
            <IncidentAiSummary
              incidentId={insights.incidentId}
              canPostNote={insights.canPostNote}
              bare
            />
          )}
        </div>
      </div>

      {noConnections && (
        <p className="border-t border-border/60 px-4 py-2 text-xs text-muted-foreground">
          {name} has nothing to read yet. Connect a tool like Prometheus, Datadog, CloudWatch or
          GitHub and it checks metrics, logs and changes on new incidents.{' '}
          {canManage ? (
            <Link
              href="/settings/intelligence/ai#connections"
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              Add a connection →
            </Link>
          ) : (
            'Ask an administrator to add one.'
          )}
        </p>
      )}

      {answer && (
        <div className="space-y-1.5 border-t border-border/60 px-4 py-3">
          <p className="flex flex-wrap items-baseline gap-x-2 text-2xs text-muted-foreground">
            <span className="text-xs font-semibold text-foreground">
              {investigation
                ? `${name} investigated this`
                : running
                  ? `${name} is investigating`
                  : failed
                    ? `${name} couldn’t finish`
                    : `${name} briefing`}
            </span>
            {investigation && (
              <span>
                {investigation.revision > 1 ? 'Updated ' : ''}
                <RelativeTime date={investigation.updatedAt} format="long" />
                {investigation.partial ? ' · partial' : ''}
              </span>
            )}
            {(investigation || ai) && <span>· written with AI, check before acting</span>}
          </p>
          {investigation &&
            (investigation.answer ? (
              // Clamped with a fade; the full investigation is one click away in the panel.
              <div className="relative max-h-36 overflow-hidden text-sm mask-[linear-gradient(to_bottom,black_calc(100%-2rem),transparent)]">
                <SquireMarkdown
                  text={investigation.answer}
                  allowed={investigation.citations.map(item => item.href)}
                  references={investigation.citations}
                />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                This investigation used sources you cannot open, so it is not shown.
              </p>
            ))}
          {ai && (
            <>
              <p className="font-display text-base font-semibold leading-snug tracking-tight">
                {ai.headline}
              </p>
              {ai.possibleCauses.length > 0 && (
                <p
                  className="line-clamp-2 text-xs text-muted-foreground"
                  title={ai.possibleCauses.join('; ')}
                >
                  <span className="font-medium text-foreground">Possible causes, to verify:</span>{' '}
                  {ai.possibleCauses.slice(0, 2).join('; ')}
                </p>
              )}
              {(ai.nextSteps[0] ?? briefing?.nextSteps[0]) && (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">Next:</span>{' '}
                  {ai.nextSteps[0] ?? briefing?.nextSteps[0]}
                </p>
              )}
            </>
          )}
          {running && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Reading your connected tools. This usually takes about a minute.
            </p>
          )}
          {failed && (
            <p className="text-sm text-muted-foreground">
              The investigation stopped before it reached an answer. Any evidence it collected is in
              the panel.
            </p>
          )}
          {(investigation || failed) && proactive && (
            <div className="flex flex-wrap items-center gap-3">
              <a
                href="?insights=briefing"
                data-insights-open="briefing"
                className="inline-flex items-center gap-1 text-xs font-semibold text-foreground underline-offset-2 hover:underline"
              >
                {investigation ? 'See full investigation' : 'See evidence'}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
              {canRerun && <RerunInvestigationButton incidentId={insights.incidentId} />}
            </div>
          )}
        </div>
      )}

      {answer && (chips.length > 0 || freshness) && (
        <div className="border-t border-border/60 px-4 py-1.5">{strip}</div>
      )}
    </section>
  );
}

/**
 * One slim line under the title when the incident is a storm parent or child. The full group (mini timeline,
 * ungroup controls) lives in the inspector's Related section, which "View group" opens.
 */
export async function IncidentGroupLine({
  incidentId,
  presentation = 'desktop',
}: {
  incidentId: string;
  presentation?: Presentation;
}) {
  const insights = await incidentInsightsForRequest(incidentId);
  const group = insights && insights.mode !== 'OFF' ? insights.group : null;
  if (!group) return null;
  const routePrefix = presentation === 'mobile' ? '/m' : '';
  const incidents = group.members.filter(member => member.kind === 'INCIDENT').length;
  const alerts = group.members.length - incidents;
  const counted = [
    incidents ? `${incidents} grouped ${incidents === 1 ? 'incident' : 'incidents'}` : null,
    alerts ? `${alerts} grouped ${alerts === 1 ? 'alert' : 'alerts'}` : null,
  ]
    .filter(Boolean)
    .join(' and ');
  return (
    <p
      data-testid="incident-group-line"
      className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground"
    >
      <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {group.role === 'PARENT' ? (
        <span>Parent of {counted || 'a group'}</span>
      ) : group.parent ? (
        <span>
          Grouped under{' '}
          <Link
            href={`${routePrefix}/incidents/${group.parent.id}`}
            className="font-medium text-foreground underline-offset-2 hover:underline focus-visible:underline"
          >
            {group.parent.ref} {group.parent.title}
          </Link>
        </span>
      ) : (
        <span>Grouped under a parent incident you cannot view</span>
      )}
      {!group.parentHidden && (
        <>
          <span aria-hidden="true">·</span>
          <a
            href="?insights=related"
            data-insights-open="related"
            className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-2 sm:min-h-0"
          >
            View group
          </a>
        </>
      )}
    </p>
  );
}

/** "Suggested for this incident" at the top of the core Runbooks tab: recommended runbooks with their record. */
export async function SuggestedRunbooks({ incidentId }: { incidentId: string }) {
  const insights = await incidentInsightsForRequest(incidentId);
  const runbooks = insights && insights.mode !== 'OFF' ? (insights.response?.runbooks ?? []) : [];
  if (!insights || runbooks.length === 0) return null;
  return (
    <section
      id="runbook-suggested"
      aria-labelledby="runbook-suggested-heading"
      className="mb-4 scroll-mt-24 space-y-2 rounded-lg border border-border bg-muted/20 p-4"
    >
      <div className="space-y-1">
        <h3
          id="runbook-suggested-heading"
          className="flex items-center gap-2 text-sm font-semibold"
        >
          <BookOpen className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Suggested for this incident
        </h3>
        <p className="text-xs text-muted-foreground">
          Runbooks that have worked on this service before. A suggestion, not an instruction:
          nothing runs until you start it.
        </p>
      </div>
      <ul className="divide-y divide-border">
        {runbooks.map(item => (
          <li
            key={item.findingId}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <div className="min-w-0">
              <Link
                href={`/runbooks/${item.runbookId}`}
                className="text-sm font-medium hover:underline"
              >
                {item.name}
              </Link>
              <p className="text-xs text-muted-foreground">{runbookTrackRecord(item)}</p>
            </div>
            {insights.canExecuteRunbooks && (
              <AdhocRunbookLauncher
                incidentId={incidentId}
                initialRunbookId={item.runbookId}
                label="Run on this incident"
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

type TimelineProps = ComponentProps<typeof IncidentTimeline>;

/**
 * The core Timeline with intelligence events merged in. Rendered under Suspense with the plain timeline as
 * its fallback, so the core events never wait for (or depend on) the intelligence read.
 */
export async function IncidentTimelineWithIntelligence(
  props: Omit<TimelineProps, 'intelligenceEvents'> & { incidentId: string }
) {
  const [axis, insights] = await Promise.all([
    incidentTimeAxisForRequest(props.incidentId),
    incidentInsightsForRequest(props.incidentId),
  ]);
  const events = toIntelligenceTimelineEvents(
    axis,
    insights && insights.mode !== 'OFF' ? insights.proactive?.briefing : null
  );
  return <IncidentTimeline {...props} intelligenceEvents={events} />;
}
