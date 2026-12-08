import type { ToneKey } from '@/components/patterns/status-tone';

export type TeamOverviewGap = {
  key: string;
  label: string;
  cta: string;
  href: string;
};

export type TeamOverviewIncident = {
  id: string;
  title: string;
  status: string;
  urgency: string;
  createdAtLabel: string;
  service: {
    id: string;
    name: string;
  };
  assignee: {
    id: string;
    name: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
};

export type TeamOverviewIncidentMetrics = {
  activeCount: number;
  openCount: number;
  acknowledgedCount: number;
  highUrgencyCount: number;
  mediumUrgencyCount: number;
  lowUrgencyCount: number;
  unassignedCount: number;
  resolvedLast7dCount: number;
};

export type TeamOverviewService = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  slaTier: string | null;
  policy: {
    id: string;
    name: string;
  } | null;
  openIncidentCount: number;
};

export type TeamOverviewEscalationStep = {
  id: string;
  stepOrder: number;
  delayMinutes: number;
  targetType: 'USER' | 'TEAM' | 'SCHEDULE';
  targetLabel: string;
  hasLiveShift?: boolean;
};

export type TeamOverviewPolicy = {
  id: string;
  name: string;
  services: Array<{ id: string; name: string }>;
  steps: TeamOverviewEscalationStep[];
};

export type TeamOverviewOnCallShift = {
  id: string;
  userId: string;
  userName: string;
  avatarUrl?: string | null;
  gender?: string | null;
  scheduleId: string;
  scheduleName: string;
  untilLabel: string;
};

export type TeamOverviewMember = {
  id: string;
  userId: string;
  role: string;
  receiveTeamNotifications: boolean;
  user: {
    id: string;
    name: string;
    avatarUrl?: string | null;
    gender?: string | null;
  };
};

export type TeamOverviewActivityItem = {
  id: string;
  action: string;
  createdAtLabel: string;
  actorId?: string | null;
  actorName: string;
  actorAvatarUrl?: string | null;
  actorGender?: string | null;
};

export type ServiceHealthBucket = 'operational' | 'degraded' | 'critical' | 'maintenance';

/** Maps Prisma/UI service status strings into normalized health buckets. */
export function normalizeServiceHealth(status: string): ServiceHealthBucket {
  switch (status.toUpperCase()) {
    case 'CRITICAL':
    case 'MAJOR_OUTAGE':
      return 'critical';
    case 'DEGRADED':
    case 'PARTIAL_OUTAGE':
      return 'degraded';
    case 'MAINTENANCE':
      return 'maintenance';
    default:
      return 'operational';
  }
}

/** Human label and semantic tone key for a service health state. */
export function serviceHealthDisplay(status: string): { label: string; tone: ToneKey } {
  switch (normalizeServiceHealth(status)) {
    case 'critical':
      return { label: 'Critical', tone: 'critical' };
    case 'degraded':
      return { label: 'Degraded', tone: 'elevated' };
    case 'maintenance':
      return { label: 'Maintenance', tone: 'info' };
    case 'operational':
    default:
      return { label: 'Operational', tone: 'ok' };
  }
}

/** Maps team audit action codes into concise, human-scannable titles. */
export function formatTeamActivitySummary(action: string): { label: string; tone: ToneKey } {
  switch (action) {
    case 'team.member.added':
      return { label: 'Added team member', tone: 'ok' };
    case 'team.member.removed':
      return { label: 'Removed team member', tone: 'critical' };
    case 'team.member.role.updated':
      return { label: 'Updated member role', tone: 'info' };
    case 'team.member.notifications.updated':
      return { label: 'Updated alert settings', tone: 'neutral' };
    case 'team.lead_updated':
      return { label: 'Updated team lead', tone: 'info' };
    case 'team.services_assigned':
      return { label: 'Updated service ownership', tone: 'info' };
    case 'team.updated':
      return { label: 'Updated team details', tone: 'neutral' };
    case 'team.created':
      return { label: 'Created team', tone: 'ok' };
    default: {
      const cleaned = action
        .replace(/^team\./i, '')
        .replace(/[._-]+/g, ' ')
        .trim();
      if (!cleaned) return { label: 'Team activity', tone: 'neutral' };
      return {
        label: cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase(),
        tone: 'neutral',
      };
    }
  }
}

/** Formats step escalation delay in compact form (`0m`, `+15m`, `+1h 30m`). */
export function formatStepDelay(delayMinutes: number): string {
  if (delayMinutes <= 0) return '0m';
  if (delayMinutes < 60) return `+${delayMinutes}m`;
  const hours = Math.floor(delayMinutes / 60);
  const mins = delayMinutes % 60;
  return mins === 0 ? `+${hours}h` : `+${hours}h ${mins}m`;
}

/** Formats team membership role code to a concise UI label. */
export function formatTeamRole(role: string): string {
  switch (role.toUpperCase()) {
    case 'OWNER':
      return 'Owner';
    case 'ADMIN':
      return 'Admin';
    case 'MEMBER':
      return 'Member';
    default:
      return role;
  }
}

/** Converts a count/total ratio into a safe 0..100 percentage width. */
export function segmentPercent(count: number, total: number): number {
  if (total <= 0 || count <= 0) return 0;
  return Math.max(4, Math.min(100, Math.round((count / total) * 100)));
}
