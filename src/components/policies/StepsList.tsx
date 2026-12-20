'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import SortableEscalationStepItem from '@/components/policies/SortableEscalationStepItem';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/shadcn/card';
import EmptyState from '@/components/ui/EmptyState';
import { Clock, ShieldAlert } from 'lucide-react';
import { notify } from '@/lib/toast';
import PolicyStepCreateForm from '@/components/PolicyStepCreateForm';
import { useInFlightEscalationGuard } from './useInFlightEscalationGuard';
import type { PolicyStepStat } from '@/lib/intelligence/ops-insights/policy-intelligence';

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

type StepsListProps = {
  initialSteps: EscalationStep[];
  policyId: string;
  canManage: boolean;
  updateStep: (stepId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
  deleteStep: (stepId: string) => Promise<{ error?: string } | undefined>;
  moveStep: (stepId: string, direction: 'up' | 'down') => Promise<{ error?: string } | undefined>;
  reorderSteps: (
    policyId: string,
    newOrder: Array<string | { id: string; delayMinutes?: number }>
  ) => Promise<{ error?: string } | undefined>;
  addStep: (policyId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
  /** Open incidents mid-escalation on the policy; a failed read counts as none (the server still moves their cursors). */
  countMidEscalation: (policyId: string) => Promise<{ count?: number; error?: string }>;
  users: Array<{
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  }>;
  teams: Array<{ id: string; name: string }>;
  schedules: Array<{ id: string; name: string }>;
  /** Per-step outcomes keyed by step id, from escalation insights. */
  stepStats?: Readonly<Record<string, PolicyStepStat>>;
  /** A suggested wait from an insight's "Apply suggestion": opens that step's editor pre-filled. */
  suggestion?: { stepId: string; delayMinutes: number };
};

export default function StepsList({
  initialSteps,
  policyId,
  canManage,
  updateStep,
  deleteStep,
  moveStep,
  reorderSteps,
  addStep,
  countMidEscalation,
  users,
  teams,
  schedules,
  stepStats,
  suggestion,
}: StepsListProps) {
  const dndId = useId();
  const [steps, setSteps] = useState(initialSteps);
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [syncedInitialSteps, setSyncedInitialSteps] = useState(initialSteps);
  if (syncedInitialSteps !== initialSteps) {
    setSyncedInitialSteps(initialSteps);
    setSteps(initialSteps);
  }

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const countInFlight = async () =>
    (await countMidEscalation(policyId).catch(() => undefined))?.count ?? 0;
  const { guard, dialog: inFlightDialog } = useInFlightEscalationGuard(countInFlight);

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const previous = steps;
    const oldIndex = previous.findIndex(item => item.id === active.id);
    const newIndex = previous.findIndex(item => item.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;

    // Responders move to new positions, but the timeline delays stay positional so Step 1 always maintains Immediate (0m).
    const delays = previous.map(item => item.delayMinutes);
    const reordered = arrayMove(previous, oldIndex, newIndex).map((item, index) => ({
      ...item,
      delayMinutes: delays.at(index) ?? item.delayMinutes,
    }));
    setSteps(reordered);

    // Persist both order and positional delays, once the operator confirms when incidents are mid-escalation.
    const persist = () =>
      startTransition(async () => {
        try {
          const result = await reorderSteps(
            policyId,
            reordered.map(item => ({ id: item.id, delayMinutes: item.delayMinutes }))
          );
          if (result?.error) {
            setSteps(previous);
            notify.error(result.error);
            router.refresh();
          }
        } catch (error) {
          setSteps(previous);
          notify.error(error instanceof Error ? error.message : 'Failed to reorder steps.');
          router.refresh();
        }
      });
    void guard('reorder', persist, () => setSteps(previous));
  }

  return (
    <Card className="border-border bg-card shadow-2xs">
      <CardHeader className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base font-bold">
            <Clock className="h-4 w-4 text-primary" />
            Escalation Steps
          </CardTitle>
          <CardDescription className="mt-1 text-xs">
            Defines the order and timing of notifications when an incident is triggered. Drag
            handles to reorder responders (delays stay pinned by position) or click delays to edit.
          </CardDescription>
        </div>
        {canManage && (
          <PolicyStepCreateForm
            policyId={policyId}
            users={users}
            teams={teams}
            schedules={schedules}
            addStep={addStep}
          />
        )}
      </CardHeader>
      <CardContent className="p-5 sm:p-6">
        {steps.length === 0 ? (
          <EmptyState
            icon={<ShieldAlert className="h-6 w-6 text-muted-foreground/60" />}
            title="No steps defined yet"
            description="Add an escalation step to configure notification delays and responder targets."
            size="sm"
          />
        ) : (
          <DndContext
            id={dndId}
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={steps} strategy={verticalListSortingStrategy}>
              <div className="space-y-4">
                {
                  steps.reduce<{ items: React.ReactNode[]; elapsed: number }>(
                    (acc, step, index) => {
                      const nextElapsed = acc.elapsed + step.delayMinutes;
                      acc.items.push(
                        <SortableEscalationStepItem
                          key={step.id}
                          step={{
                            ...step,
                            // Re-mapping stepOrder based on current index for display correctness during drag
                            stepOrder: index,
                            targetTeam: step.targetTeam ?? null,
                          }}
                          policyId={policyId}
                          canManage={canManage}
                          updateStep={updateStep}
                          deleteStep={deleteStep}
                          moveStep={moveStep}
                          countInFlight={countInFlight}
                          users={users}
                          teams={teams}
                          schedules={schedules}
                          isFirst={index === 0}
                          isLast={index === steps.length - 1}
                          cumulativeMinutes={nextElapsed}
                          stat={stepStats?.[step.id]}
                          suggestedDelayMinutes={
                            suggestion?.stepId === step.id ? suggestion.delayMinutes : undefined
                          }
                        />
                      );
                      acc.elapsed = nextElapsed;
                      return acc;
                    },
                    { items: [], elapsed: 0 }
                  ).items
                }
              </div>
            </SortableContext>
          </DndContext>
        )}

        {inFlightDialog}
      </CardContent>
    </Card>
  );
}
