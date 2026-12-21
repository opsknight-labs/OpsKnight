import { logger } from '@/lib/logger';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BellRing, ShieldOff } from 'lucide-react';
import { DecisionChip, SeverityChip } from '@/components/intelligence/lists/AlertsTable';
import { ListChip, ListWhen } from '@/components/intelligence/lists/shared';
import { EmptyState, PageHeader } from '@/components/patterns';
import { heroPrimaryActionClass, pageHeaderActionClass } from '@/components/patterns/PageHeader';
import { Button } from '@/components/ui/shadcn/button';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { getCurrentAuthorizationActor, getCurrentUser } from '@/lib/rbac';
import { getUserTimeZone } from '@/lib/timezone';
import { readAlertReference } from '@/lib/intelligence/squire/references';
import { getListedAlert, type AlertListDecision } from '@/lib/intelligence/lists/alerts';
import { ALERT_DECISION_LABELS } from '@/lib/intelligence/lists/contract';
import { getAiPublicStatus } from '@/lib/intelligence/ai/settings';
import { summarizeAlertPayload } from '@/lib/alerts/payload-summary';
import AskSquireQuestion from '@/components/squire/AskSquireQuestion';
import CopyButton from '@/components/common/CopyButton';
import { requirePageAccess } from '@/lib/access/server';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** A titled card in the detail body, in the same anatomy as the overview cards. */
function DetailSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-lg border border-border bg-card shadow-xs"
    >
      <header className="border-b border-border px-4 py-3 sm:px-5">
        <h2 id={id} className="font-display text-base font-semibold tracking-tight">
          {title}
        </h2>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </header>
      <div className="px-4 py-4 sm:px-5">{children}</div>
    </section>
  );
}

function NoiseDecision({ decision }: { decision: AlertListDecision | null }) {
  if (!decision)
    return (
      <EmptyState
        variant="simple"
        size="sm"
        icon={<ShieldOff aria-hidden="true" />}
        title="No noise decision"
        description="No noise control acted on this alert; it was handled as received."
      />
    );
  return (
    <div className="space-y-2 text-sm">
      <DecisionChip decision={decision} />
      <p>
        {decision.applied ? 'Noise decision' : 'Shadow decision (not applied)'}:{' '}
        {ALERT_DECISION_LABELS[decision.kind].toLowerCase()}
        {decision.sourceName ? ` by ${decision.sourceName}` : ''}. {decision.reason}
      </p>
    </div>
  );
}

const statusLabel = (status: string) => status.charAt(0) + status.slice(1).toLowerCase();

export default async function AlertReferencePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess('/alerts/[id]');
  const [user, { id }] = await Promise.all([getCurrentUser(), params]);
  const timeZone = getUserTimeZone(user);
  let alert;
  let listed = null;
  let aiStatus = null;
  let canCreateIncident = false;
  try {
    const actor = await getCurrentAuthorizationActor();
    canCreateIncident =
      hasCapability(actor.role, CAPABILITIES.INCIDENT_CREATE_ALL) ||
      hasCapability(actor.role, CAPABILITIES.INCIDENT_CREATE_SCOPED);
    [alert, listed, aiStatus] = await Promise.all([
      readAlertReference(actor, id),
      // The alerts list also shows alerts that never opened an incident (held back by a noise control);
      // those have no citation record, so they are read through the list's own scoped loader.
      getListedAlert(actor, id),
      getAiPublicStatus().catch(() => null),
    ]);
  } catch (error) {
    logger.error('[Intelligence] Alert source unavailable', {
      error: error instanceof Error ? error.message : 'unknown',
    });
    throw error;
  }
  // A citation record (alert with an incident) wins for the title, status and time; the list row adds
  // the service, severity, labels and the noise decision.
  const { summary, status, receivedAt, incidentId } = alert
    ? {
        summary: alert.summary,
        status: alert.status,
        receivedAt: alert.createdAt,
        incidentId: alert.incidentId,
      }
    : listed
      ? {
          summary: listed.summary,
          status: listed.status,
          receivedAt: listed.receivedAt,
          incidentId: null,
        }
      : notFound();
  const payloadJson = alert?.payloadJson ?? null;
  const decision = listed?.decision ?? null;
  const payloadFields = summarizeAlertPayload(payloadJson);

  return (
    <article className="w-full space-y-4 sm:space-y-6">
      <PageHeader
        breadcrumbs={[{ label: 'Alerts', href: '/alerts' }, { label: summary }]}
        eyebrow="Recorded alert"
        title={summary}
        icon={BellRing}
        badges={
          <>
            <ListChip>{statusLabel(status)}</ListChip>
            {listed && <SeverityChip severity={listed.severity} />}
          </>
        }
        primaryAction={
          <div className="flex flex-wrap items-center gap-2">
            {aiStatus?.squireEnabled && (
              <AskSquireQuestion
                surface="hero"
                assistantName={aiStatus.squireName}
                label={`Investigate with ${aiStatus.squireName}`}
                question={`What caused alert "${summary}"${listed ? ` on ${listed.serviceName}` : ''}, and are there related alerts or recent changes?`}
                subject={summary}
              />
            )}
            {incidentId ? (
              <Button asChild size="sm" className={cn('h-11 sm:h-9', pageHeaderActionClass)}>
                <Link href={`/incidents/${incidentId}`}>Open incident</Link>
              </Button>
            ) : listed ? (
              <>
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className={cn('h-11 sm:h-9', pageHeaderActionClass)}
                >
                  <Link href={`/services/${listed.serviceId}`}>View service</Link>
                </Button>
                {canCreateIncident && (
                  <Button asChild size="sm" className={cn('h-11 sm:h-9', heroPrimaryActionClass)}>
                    <Link href={`/incidents/create?serviceId=${listed.serviceId}`}>
                      Create incident
                    </Link>
                  </Button>
                )}
              </>
            ) : null}
          </div>
        }
        stats={[
          { label: 'Received', value: <ListWhen value={receivedAt} timeZone={timeZone} /> },
          { label: 'Status', value: statusLabel(status) },
          ...(listed
            ? [
                {
                  label: 'Service',
                  value: (
                    <Link
                      href={`/services/${listed.serviceId}`}
                      className="underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {listed.serviceName}
                    </Link>
                  ),
                },
                {
                  label: 'Noise decision',
                  value: decision
                    ? decision.applied
                      ? ALERT_DECISION_LABELS[decision.kind]
                      : `Shadow: ${ALERT_DECISION_LABELS[decision.kind].toLowerCase()}`
                    : 'None',
                },
              ]
            : []),
        ]}
      />

      {listed && (
        <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-2">
          <DetailSection
            id="alert-noise"
            title="Noise decision"
            description="What the noise controls did with this alert before anyone was paged."
          >
            <NoiseDecision decision={decision} />
          </DetailSection>
          <DetailSection
            id="alert-labels"
            title="Labels"
            description="Labels the integration sent with the alert."
          >
            {listed.labels.length > 0 ? (
              <ul aria-label="Labels" className="flex flex-wrap gap-1.5">
                {listed.labels.map(label => (
                  <li key={label.key} className="max-w-full">
                    <ListChip>
                      <span className="break-all">
                        {label.key}={label.value}
                      </span>
                    </ListChip>
                  </li>
                ))}
                {listed.moreLabels > 0 && (
                  <li className="text-xs text-muted-foreground">+{listed.moreLabels} more</li>
                )}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">This alert carried no labels.</p>
            )}
          </DetailSection>
        </div>
      )}

      {payloadFields.length > 0 && (
        <DetailSection
          id="alert-key-fields"
          title="Key payload context"
          description="Operational fields extracted locally from the redacted alert payload."
        >
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {payloadFields.map(field => (
              <div
                key={field.key}
                className="rounded-md border border-border bg-muted/20 px-3 py-2"
              >
                <dt className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                  {field.label}
                </dt>
                <dd className="mt-0.5 break-words font-mono text-xs text-foreground">
                  {field.value}
                </dd>
              </div>
            ))}
          </dl>
        </DetailSection>
      )}

      {payloadJson && (
        <details className="overflow-hidden rounded-lg border border-border bg-card shadow-xs">
          <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/30 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5">
            Raw alert payload (secrets redacted)
          </summary>
          <div className="space-y-2 border-t border-border px-4 py-4 sm:px-5">
            <div className="flex justify-end">
              <CopyButton text={payloadJson} variant="button" label="Copy payload" />
            </div>
            <pre className="max-h-96 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed text-foreground">
              {payloadJson}
            </pre>
          </div>
        </details>
      )}
    </article>
  );
}
