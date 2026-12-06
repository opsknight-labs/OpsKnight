import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import RelativeTime from '@/components/patterns/RelativeTime';
import SquireMarkdown from '@/components/squire/SquireMarkdown';
import { toneClasses } from '@/components/patterns/status-tone';
import { EvidencePackView } from './EvidencePackView';
import { AutoInvestigationFeedback } from './AutoInvestigationFeedback';
import { RerunInvestigationButton } from './RerunInvestigationButton';
import type {
  InvestigationView,
  ProactiveNotesView,
} from '@/lib/intelligence/memory/proactive-view';

const modeLabel = (mode: 'BASIC' | 'AI') => (mode === 'AI' ? 'Written with AI' : 'Basic mode');
const LABEL = 'text-2xs font-semibold uppercase tracking-wider text-muted-foreground';
const DELIVERY_TARGET_LABELS: Readonly<Record<string, string>> = {
  WAR_ROOM: 'War room',
  ALERT_THREAD: 'Alert thread',
  CHANNEL: 'Chat channel',
  EMAIL: 'Email',
  JIRA: 'Jira',
  WEBHOOK: 'Webhook',
};
const DELIVERY_STATUS_TONES: Readonly<
  Record<'queued' | 'delivered' | 'suppressed' | 'failed', string>
> = {
  delivered: 'bg-status-ok/15 text-status-ok',
  queued: 'bg-muted text-foreground',
  suppressed: 'bg-muted text-muted-foreground',
  failed: 'bg-status-critical/15 text-status-critical',
};
const DELIVERY_REASON_LABELS: Readonly<Record<string, string>> = {
  rate_limited: 'rate limited',
  destination_changed: 'destination changed',
  superseded: 'superseded',
  policy_disabled: 'policy disabled',
  intelligence_off: 'turned off',
  quiet_hours: 'quiet hours',
  pending_handoff: 'pending',
};

/** "12m before onset", "18h before onset", "3d before onset". */
function beforeOnset(minutes: number): string {
  if (minutes < 60) return `${minutes}m before onset`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h before onset`;
  return `${Math.round(minutes / 1440)}d before onset`;
}

type Digest = InvestigationView['updates'][number];

/** One "What changed" entry: only the lists that have something in them. */
function DigestEntry({ digest }: { digest: Digest }) {
  const lists: Array<[string, string[]]> = [
    ['New hypotheses', digest.added],
    ['More likely', digest.up],
    ['Less likely', digest.down],
    ['Weaker alternatives', digest.ruledOut],
    ['No longer supported', digest.dropped],
    ['New next checks', digest.nextChecks],
  ];
  const changed =
    digest.leading || digest.newEvidence.length || lists.some(([, items]) => items.length);
  return (
    <li className="space-y-1">
      <p className="text-xs text-muted-foreground">
        <RelativeTime date={new Date(digest.at)} format="long" />
        {digest.signals.length ? ` · after ${digest.signals.join(', ')}` : ''}
      </p>
      {digest.leading && (
        <p>
          <span className="font-medium">Leading hypothesis is now: </span>
          {digest.leading}
        </p>
      )}
      {lists.map(([label, items]) =>
        items.length ? (
          <div key={label}>
            <p className="font-medium">{label}</p>
            <ul className="list-disc pl-5">
              {items.map(item => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null
      )}
      {digest.newEvidence.length > 0 && (
        <div>
          <p className="font-medium">New evidence</p>
          <ul className="list-disc pl-5">
            {digest.newEvidence.map(item => (
              <li key={`${item.kind}:${item.id}`}>
                <Link href={item.href} className="hover:underline">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!changed && <p className="text-muted-foreground">No change to the conclusion.</p>}
    </li>
  );
}

/**
 * Squire's proactive notes for one incident: a briefing, a stakeholder-update nudge and a postmortem draft,
 * each only when its service opted in. Presentational: the inspector's Briefing section passes the notes the
 * incident-insights loader already read for this viewer.
 */
export function ProactiveNotes({
  incidentId,
  notes,
  routePrefix = '',
  action,
  assistantName = 'Squire',
  bare = false,
  canManage = false,
  canRerun = canManage,
}: {
  incidentId: string;
  notes: ProactiveNotesView;
  /** `/m` on the mobile route, so incident links stay in the mobile shell. */
  routePrefix?: string;
  /** Optional control shown beside the heading (the inspector's "Ask Squire"). */
  action?: ReactNode;
  /** The configured assistant name (Settings → Assistant). */
  assistantName?: string;
  /** Inside the inspector's trail: the step already has the heading and the action, so no own frame. */
  bare?: boolean;
  /** Administrators may request a manual re-run of automatic investigation. */
  canManage?: boolean;
  /** Whether an applicable policy lets a manager trigger an investigation re-run. */
  canRerun?: boolean;
}) {
  const { briefing, nudge, postmortemDraft, investigation, verification, autoInvestigation } =
    notes;
  const decision = autoInvestigation?.decisions[0];
  const briefDelivery = decision?.delivery.length
    ? decision.delivery
    : (autoInvestigation?.decisions.find(item => item.delivery.length > 0)?.delivery ?? []);
  // Unique per instance: the desktop inspector and the mobile sheet can both render the notes.
  const headingId = useId();
  return (
    <section
      aria-labelledby={bare ? undefined : headingId}
      aria-label={bare ? `${assistantName} notes` : undefined}
      className={bare ? 'space-y-4' : 'space-y-4 rounded-lg border border-border bg-card p-4'}
    >
      {!bare && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <h3 id={headingId} className="text-sm font-semibold">
              {assistantName}
            </h3>
          </div>
          {action}
        </div>
      )}

      {nudge && (
        <div
          role="status"
          className={`space-y-2 rounded-md border p-3 text-sm ${toneClasses('elevated').soft}`}
        >
          <p className="font-medium">
            No stakeholder update for {nudge.minutesSinceUpdate} minutes.
          </p>
          <p className="text-muted-foreground">Suggested update (review before posting):</p>
          <p className="whitespace-pre-wrap wrap-break-word">{nudge.aiDraft ?? nudge.draft}</p>
        </div>
      )}

      {verification && (
        <div
          role="status"
          className={
            verification.holding
              ? 'space-y-1 rounded-md border border-border p-3 text-sm'
              : `space-y-1 rounded-md border p-3 text-sm ${toneClasses('critical').soft}`
          }
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="font-medium">
              {verification.trigger === 'RESOLVE' ? 'Did the fix hold?' : 'After the runbook'}
            </h4>
            <span className="text-xs text-muted-foreground">
              Checked <RelativeTime date={new Date(verification.checkedAt)} format="long" />
            </span>
          </div>
          <p>{verification.headline}</p>
          {verification.related.length > 0 && (
            <ul className="space-y-1">
              {verification.related.map(item => (
                <li key={item.id}>
                  <Link href={`${routePrefix}/incidents/${item.id}`} className="hover:underline">
                    {item.label}
                  </Link>{' '}
                  <span className="text-xs text-muted-foreground">
                    {item.opened
                      ? 'new'
                      : `${item.alerts} new alert${item.alerts === 1 ? '' : 's'}`}{' '}
                    · {item.status.toLowerCase()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {investigation && (
        <div className="space-y-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="font-medium">{assistantName} investigated this</h4>
            <span className="text-xs text-muted-foreground">
              {investigation.revision > 1 ? 'Updated ' : ''}
              <RelativeTime date={investigation.updatedAt} format="long" />
              {investigation.revision > 1
                ? ` · ${investigation.revision - 1} update${investigation.revision === 2 ? '' : 's'}`
                : ''}
              {investigation.partial ? ' · partial' : ''}
            </span>
          </div>
          {investigation.answer ? (
            <SquireMarkdown
              text={investigation.answer}
              allowed={investigation.citations.map(item => item.href)}
              references={investigation.citations}
            />
          ) : (
            <p className="text-muted-foreground">
              This investigation used sources you cannot open, so it is not shown.
            </p>
          )}
          {investigation.updates.length > 0 && (
            <details>
              <summary className="cursor-pointer font-medium">
                Updates ({investigation.updates.length})
              </summary>
              <ol className="mt-2 space-y-3">
                {investigation.updates.map(digest => (
                  <DigestEntry key={`${digest.revision}:${digest.at}`} digest={digest} />
                ))}
              </ol>
            </details>
          )}
        </div>
      )}

      {autoInvestigation && (autoInvestigation.evidence || decision) && (
        <details className="space-y-2 text-sm" open={!investigation}>
          <summary className="cursor-pointer font-medium">Telemetry evidence</summary>
          {decision && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                Auto-investigation
                {decision.ruleId ? ` (rule ${decision.ruleId})` : ''}:{' '}
                {decision.mode === 'SHADOW'
                  ? `would run ${decision.depth.toLowerCase()} (shadow mode)`
                  : decision.outcome === 'WAITING_LINKED' && decision.linkedIncidentId
                    ? 'waiting for a correlated incident’s investigation'
                    : decision.outcome === 'DEDUPED' && decision.linkedIncidentId
                      ? 'linked to a correlated incident’s run'
                      : `${(decision.ranDepth ?? decision.depth).toLowerCase()} · ${decision.outcome.toLowerCase().replace(/_/g, ' ')}`}{' '}
                · <RelativeTime date={decision.createdAt} format="long" />
                {decision.linkedIncidentId && (
                  <>
                    {' '}
                    ·{' '}
                    <Link
                      href={`${routePrefix}/incidents/${decision.linkedIncidentId}`}
                      className="hover:underline"
                    >
                      open the linked incident
                    </Link>
                  </>
                )}
              </p>
              {briefDelivery.length > 0 && (
                <ul className="flex flex-wrap gap-1.5 text-2xs" aria-label="Brief delivery status">
                  {briefDelivery.map(item => {
                    const detail =
                      item.reason && DELIVERY_REASON_LABELS[item.reason]
                        ? ` (${DELIVERY_REASON_LABELS[item.reason]})`
                        : item.status === 'failed'
                          ? ' (retry scheduled)'
                          : '';
                    return (
                      <li
                        key={item.target}
                        className={`rounded-full px-2 py-0.5 font-medium ${DELIVERY_STATUS_TONES[item.status]}`}
                      >
                        {DELIVERY_TARGET_LABELS[item.target] ?? item.target} · {item.status}
                        {detail}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          {autoInvestigation.evidence && <EvidencePackView pack={autoInvestigation.evidence} />}
          {canRerun && <RerunInvestigationButton incidentId={incidentId} />}
          {decision?.mode === 'ON' &&
            decision.outcome !== 'WAITING_LINKED' &&
            decision.completedAt &&
            decision.ranDepth && (
              <AutoInvestigationFeedback incidentId={incidentId} current={decision.feedback} />
            )}
        </details>
      )}
      {!autoInvestigation && investigation && canRerun && (
        <RerunInvestigationButton incidentId={incidentId} />
      )}

      {briefing && (
        <div className="space-y-4 text-sm">
          <div className="space-y-1.5">
            {!bare && (
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className={LABEL}>Briefing</h4>
                <span className="text-2xs text-muted-foreground">{modeLabel(briefing.mode)}</span>
              </div>
            )}
            <p className="text-base font-semibold leading-snug text-foreground">
              {briefing.ai?.headline ?? briefing.headline}
            </p>
            {briefing.ai ? (
              <p className="leading-relaxed text-muted-foreground">{briefing.ai.currentState}</p>
            ) : (
              <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                {briefing.facts.map(fact => (
                  <li key={fact}>{fact}</li>
                ))}
              </ul>
            )}
            {briefing.analysisPending && (
              <p className="text-xs text-muted-foreground">
                Written before the first analysis finished; similar incidents may be missing.
              </p>
            )}
          </div>

          {(briefing.ai?.possibleCauses.length ?? 0) > 0 && (
            <div className="space-y-2">
              <h4 className={LABEL}>Possible causes · to verify</h4>
              <ul className="space-y-1.5">
                {briefing.ai!.possibleCauses.map(cause => (
                  <li
                    key={cause}
                    className="flex gap-2.5 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 leading-snug"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-status-elevated"
                    />
                    <span>{cause}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-2">
            <h4 className={LABEL}>Next steps</h4>
            <ol className="space-y-1.5">
              {(briefing.ai?.nextSteps.length ? briefing.ai.nextSteps : briefing.nextSteps).map(
                (step, index) => (
                  <li key={step} className="flex gap-2.5 leading-snug">
                    <span
                      aria-hidden="true"
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-background text-2xs font-semibold tabular-nums text-muted-foreground"
                    >
                      {index + 1}
                    </span>
                    <span className="pt-px">{step}</span>
                  </li>
                )
              )}
            </ol>
            {briefing.refs.runbooks.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Suggested runbook:{' '}
                <Link
                  href={`${routePrefix}/incidents/${incidentId}?tab=runbooks`}
                  className="font-semibold text-foreground underline-offset-2 hover:underline"
                >
                  {briefing.refs.runbooks[0].label}
                </Link>
              </p>
            )}
          </div>

          {!bare && briefing.refs.changes.length > 0 && (
            <div className="space-y-2">
              <h4 className={LABEL}>Changes before onset · link unconfirmed</h4>
              <ul className="divide-y divide-border/70 rounded-lg border border-border/70">
                {briefing.refs.changes.map(item => (
                  <li key={item.id} className="flex items-baseline justify-between gap-3 px-3 py-2">
                    <Link
                      href={`/changes/${item.id}`}
                      className="min-w-0 font-medium hover:underline"
                    >
                      {item.label}
                    </Link>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {beforeOnset(item.minutesBefore)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!bare && briefing.refs.similar.length > 0 && (
            <div className="space-y-2">
              <h4 className={LABEL}>Similar incidents</h4>
              <ul className="divide-y divide-border/70 rounded-lg border border-border/70">
                {briefing.refs.similar.map(item => (
                  <li key={item.id} className="space-y-0.5 px-3 py-2">
                    <div className="flex items-baseline justify-between gap-3">
                      <Link
                        href={`${routePrefix}/incidents/${item.id}`}
                        className="min-w-0 font-medium hover:underline"
                      >
                        {item.label}
                      </Link>
                      <span className="shrink-0 rounded-full border border-border bg-muted/50 px-1.5 text-2xs font-semibold tabular-nums text-muted-foreground">
                        {item.matchPercent}% match
                      </span>
                    </div>
                    {item.resolution && (
                      <p className="text-xs text-muted-foreground">Fixed by: {item.resolution}</p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {postmortemDraft && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            Postmortem draft{' '}
            <span className="text-xs font-normal text-muted-foreground">
              {modeLabel(postmortemDraft.mode)} · not published
            </span>
          </summary>
          <div className="mt-2 space-y-2">
            <p>
              <span className="font-medium">Summary: </span>
              {postmortemDraft.summary}
            </p>
            <p>
              <span className="font-medium">Impact: </span>
              {postmortemDraft.impact}
            </p>
            <p>
              <span className="font-medium">Root cause: </span>
              {postmortemDraft.rootCause}
            </p>
            <p>
              <span className="font-medium">Resolution: </span>
              {postmortemDraft.resolution}
            </p>
            <p>
              <span className="font-medium">Lessons: </span>
              {postmortemDraft.lessons}
            </p>
            {postmortemDraft.actionItems.length > 0 && (
              <ul className="list-disc pl-5">
                {postmortemDraft.actionItems.map(item => (
                  <li key={item.title}>
                    {item.title}{' '}
                    <span className="text-xs text-muted-foreground">
                      {item.priority.toLowerCase()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link href={`/postmortems/${incidentId}`} className="inline-block underline">
              Open the postmortem editor
            </Link>
          </div>
        </details>
      )}
    </section>
  );
}
