import type { BsStatus } from '@/lib/business-services/contract';

export type BsStatusTone = 'ok' | 'neutral' | 'info' | 'elevated' | 'orange' | 'critical';

export type BsStatusMeta = {
  label: string;
  tone: BsStatusTone;
  rank: number;
};

/**
 * Pure, icon-free business-service status metadata safe for server-only modules
 * and standalone Node scripts (no React or lucide-react imports).
 */
export const BS_STATUS_INFO: Readonly<Record<BsStatus, BsStatusMeta>> = {
  OPERATIONAL: { label: 'Operational', tone: 'ok', rank: 0 },
  UNKNOWN: { label: 'Unknown', tone: 'neutral', rank: 1 },
  MAINTENANCE: { label: 'Maintenance', tone: 'info', rank: 2 },
  DEGRADED: { label: 'Degraded', tone: 'elevated', rank: 3 },
  PARTIAL_OUTAGE: { label: 'Partial outage', tone: 'orange', rank: 4 },
  MAJOR_OUTAGE: { label: 'Major outage', tone: 'critical', rank: 5 },
};
