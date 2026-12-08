import { Search, Megaphone, Wrench, CheckCircle2 } from 'lucide-react';

export const POSTMORTEM_STATUS_CONFIG = {
  DRAFT: { label: 'Draft', variant: 'warning' as const },
  IN_REVIEW: { label: 'In review', variant: 'info' as const },
  PUBLISHED: { label: 'Published', variant: 'success' as const },
  ARCHIVED: { label: 'Archived', variant: 'neutral' as const },
};

export const ACTION_ITEM_STATUS_CONFIG = {
  OPEN: {
    color: 'text-status-info-deep dark:text-blue-300',
    bg: 'bg-status-info-soft dark:bg-status-info/15',
    border: 'border-l-status-info',
    label: 'Open',
    variant: 'info' as const,
  },
  IN_PROGRESS: {
    color: 'text-status-elevated-deep dark:text-amber-300',
    bg: 'bg-status-elevated-soft dark:bg-status-elevated/15',
    border: 'border-l-status-elevated',
    label: 'In Progress',
    variant: 'warning' as const,
  },
  COMPLETED: {
    color: 'text-status-ok-deep dark:text-emerald-300',
    bg: 'bg-status-ok-soft dark:bg-status-ok/15',
    border: 'border-l-status-ok',
    label: 'Completed',
    variant: 'success' as const,
  },
  BLOCKED: {
    color: 'text-status-critical-deep dark:text-rose-300',
    bg: 'bg-status-critical-soft dark:bg-status-critical/15',
    border: 'border-l-status-critical',
    label: 'Blocked',
    variant: 'danger' as const,
  },
};

export const ACTION_ITEM_PRIORITY_CONFIG = {
  HIGH: {
    color: 'text-status-critical-deep dark:text-rose-300',
    bg: 'bg-status-critical-soft dark:bg-status-critical/15',
    label: 'High',
  },
  MEDIUM: {
    color: 'text-status-elevated-deep dark:text-amber-300',
    bg: 'bg-status-elevated-soft dark:bg-status-elevated/15',
    label: 'Medium',
  },
  LOW: { color: 'text-muted-foreground', bg: 'bg-muted', label: 'Low' },
};

export const TIMELINE_EVENT_TYPE_CONFIG = {
  DETECTION: {
    color: 'text-blue-500',
    bg: 'bg-blue-500/20',
    solidBg: 'bg-blue-500',
    border: 'border-blue-500/40',
    borderLeft: 'border-l-blue-500',
    label: 'Detection',
    Icon: Search,
  },
  ESCALATION: {
    color: 'text-amber-500',
    bg: 'bg-amber-500/20',
    solidBg: 'bg-amber-500',
    border: 'border-amber-500/40',
    borderLeft: 'border-l-amber-500',
    label: 'Escalation',
    Icon: Megaphone,
  },
  MITIGATION: {
    color: 'text-purple-500',
    bg: 'bg-purple-500/20',
    solidBg: 'bg-purple-500',
    border: 'border-purple-500/40',
    borderLeft: 'border-l-purple-500',
    label: 'Mitigation',
    Icon: Wrench,
  },
  RESOLUTION: {
    color: 'text-emerald-500',
    bg: 'bg-emerald-500/20',
    solidBg: 'bg-emerald-500',
    border: 'border-emerald-500/40',
    borderLeft: 'border-l-emerald-500',
    label: 'Resolution',
    Icon: CheckCircle2,
  },
};
