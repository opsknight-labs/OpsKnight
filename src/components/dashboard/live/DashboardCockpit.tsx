'use client';

import type { ReactNode } from 'react';
import { useViewportFill } from '@/hooks/useViewportFill';
import { useLiveDashboard } from './LiveDashboardProvider';
import { IncidentInspector } from './IncidentInspector';

/**
 * Above-the-fold operations area. On desktop it is sized to exactly the visible viewport so the
 * entire Live Incidents panel (header, list and footer) and the responder rail / inspector are on screen
 * without scrolling the page; their contents scroll internally. Phones/tablets stack naturally.
 */
export default function DashboardCockpit({ feed, rail }: { feed: ReactNode; rail: ReactNode }) {
  const { ref, height } = useViewportFill<HTMLDivElement>();
  const {
    snapshot,
    incidents,
    selectedIncidentId,
    selectedIncident: providerSelectedIncident,
    selectIncident,
    now,
    currentUserId,
    currentUserName,
    canAcknowledge,
    canAcknowledgeIncident,
    canAssignSelf,
    assignableUsers,
    busyMap,
    acknowledgeIncident,
    assignIncidentToMe,
    resolveIncident,
    reassignIncidentToUser,
    addIncidentNote,
  } = useLiveDashboard();

  const selectedIncident =
    providerSelectedIncident ??
    (selectedIncidentId
      ? (incidents.find(i => i.id === selectedIncidentId) ??
        snapshot?.incidents.find(i => i.id === selectedIncidentId) ??
        null)
      : null);

  return (
    <div
      ref={ref}
      data-testid="dashboard-cockpit"
      className="grid grid-cols-1 gap-4 xl:h-[calc(100dvh-17rem)] xl:min-h-90 xl:grid-cols-[minmax(0,1fr)_21rem] 2xl:grid-cols-[minmax(0,1fr)_23rem]"
      style={height ? { height } : undefined}
    >
      <div className="min-h-0 min-w-0">{feed}</div>
      <aside
        aria-label={selectedIncident ? 'Incident inspector' : 'Responder overview'}
        data-testid="responder-rail"
        className="flex min-h-0 min-w-0 flex-col gap-3"
      >
        {selectedIncident ? (
          <IncidentInspector
            key={selectedIncident.id}
            incident={selectedIncident}
            now={now}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            canAcknowledge={canAcknowledge && canAcknowledgeIncident(selectedIncident)}
            canAssignSelf={canAssignSelf}
            assignableUsers={assignableUsers}
            busy={busyMap[selectedIncident.id] ?? null}
            onAcknowledge={acknowledgeIncident}
            onAssignSelf={assignIncidentToMe}
            onResolve={resolveIncident}
            onReassign={reassignIncidentToUser}
            onAddNote={addIncidentNote}
            onClose={() => selectIncident(null)}
          />
        ) : (
          rail
        )}
      </aside>
    </div>
  );
}
