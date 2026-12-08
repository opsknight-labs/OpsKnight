'use client';

import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import EscalationStepItem from './EscalationStepItem';
import type { PolicyStepStat } from '@/lib/intelligence/ops-insights/policy-intelligence';
import { GripVertical } from 'lucide-react';

type EscalationStep = {
  id: string;
  stepOrder: number;
  delayMinutes: number;
  targetType: 'USER' | 'TEAM' | 'SCHEDULE';
  targetUserId?: string | null;
  targetTeamId?: string | null;
  targetScheduleId?: string | null;
  targetUser: {
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  targetTeam: {
    id: string;
    name: string;
    teamLead?: { id: string; name: string; email: string } | null;
  } | null;
  targetSchedule: { id: string; name: string } | null;
  notifyOnlyTeamLead: boolean;
  notificationChannels: string[];
  conditions?: import('./EscalationConditionsEditor').EditableEscalationCondition[];
};

type SortableEscalationStepItemProps = {
  step: EscalationStep;
  policyId: string;
  canManage: boolean;
  isFirst: boolean;
  isLast: boolean;
  updateStep: (stepId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
  deleteStep: (stepId: string) => Promise<{ error?: string } | undefined>;
  moveStep: (stepId: string, direction: 'up' | 'down') => Promise<{ error?: string } | undefined>;
  countInFlight: () => Promise<number>;
  users?: Array<{
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  }>;
  teams?: Array<{ id: string; name: string }>;
  schedules?: Array<{ id: string; name: string }>;
  stat?: PolicyStepStat;
  suggestedDelayMinutes?: number;
  cumulativeMinutes?: number;
};

export default function SortableEscalationStepItem(props: SortableEscalationStepItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.step.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    position: 'relative' as const,
    zIndex: isDragging ? 20 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={props.canManage ? 'group/sortable relative pl-7' : 'relative'}
    >
      {/* Drag Handle */}
      {props.canManage && (
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Reorder step ${props.step.stepOrder + 1}`}
          className="absolute left-0 top-5 rounded p-1.5 cursor-grab active:cursor-grabbing text-muted-foreground/60 hover:text-foreground transition-colors opacity-70 sm:opacity-0 sm:group-hover/sortable:opacity-100 focus-visible:opacity-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
      )}

      <EscalationStepItem {...props} />
    </div>
  );
}
