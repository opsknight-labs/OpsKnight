'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Plus, Trash2, CheckCircle2, GitBranch, HelpCircle, Target } from 'lucide-react';

export type FiveWhysStep = {
  id: string;
  question: string;
  answer: string;
};

export type FiveWhysBuilderProps = {
  initialSteps?: FiveWhysStep[];
  onChange?: (steps: FiveWhysStep[]) => void;
  isEditable?: boolean;
  className?: string;
};

export default function FiveWhysBuilder({
  initialSteps = [],
  onChange,
  isEditable = false,
  className,
}: FiveWhysBuilderProps) {
  const [steps, setSteps] = useState<FiveWhysStep[]>(initialSteps);

  const handleUpdate = (updated: FiveWhysStep[]) => {
    setSteps(updated);
    onChange?.(updated);
  };

  const handleAddStep = () => {
    const nextIndex = steps.length + 1;
    const newStep: FiveWhysStep = {
      id: `why-${Date.now()}`,
      question: `Why #${nextIndex}?`,
      answer: '',
    };
    handleUpdate([...steps, newStep]);
  };

  const handleRemoveStep = (indexToRemove: number) => {
    const updated = steps.filter((_, idx) => idx !== indexToRemove);
    handleUpdate(updated);
  };

  const handleFieldChange = (index: number, field: 'question' | 'answer', value: string) => {
    const updated = steps.map((step, idx) => (idx === index ? { ...step, [field]: value } : step));
    handleUpdate(updated);
  };

  if (steps.length === 0) {
    if (isEditable) {
      return (
        <div
          className={cn(
            'p-4 border border-dashed border-border rounded-lg text-center space-y-3 bg-muted/20',
            className
          )}
        >
          <div className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <HelpCircle className="h-4 w-4" />
            <span>Document the 5-Whys causal chain to uncover the root cause.</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleAddStep}
            className="h-8 text-xs gap-1.5 font-semibold bg-card"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add First Why Step</span>
          </Button>
        </div>
      );
    }

    return (
      <div
        className={cn(
          'p-3 rounded-lg bg-muted/40 border border-border text-xs text-muted-foreground italic',
          className
        )}
      >
        No 5-Whys root cause analysis recorded for this incident.
      </div>
    );
  }

  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">5-Whys Root Cause Chain</h3>
        </div>
        {isEditable && steps.length < 7 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleAddStep}
            className="h-7 text-xs gap-1"
          >
            <Plus className="h-3 w-3" />
            <span>Add Why Step</span>
          </Button>
        )}
      </div>

      <div className="relative pl-6 space-y-4 before:absolute before:left-[11px] before:top-3 before:bottom-3 before:w-0.5 before:bg-border">
        {steps.map((step, idx) => {
          const isLast = idx === steps.length - 1;

          return (
            <div key={step.id} className="relative group">
              {/* Node Icon */}
              <div
                className={cn(
                  'absolute -left-6 top-1.5 w-5 h-5 rounded-full flex items-center justify-center text-2xs font-bold ring-4 ring-card z-10 transition-colors',
                  isLast ? 'bg-emerald-600 text-white' : 'bg-primary text-primary-foreground'
                )}
              >
                {isLast ? <CheckCircle2 className="h-3 w-3" /> : idx + 1}
              </div>

              {/* Step Card */}
              <div
                className={cn(
                  'p-3 rounded-lg border transition-colors',
                  isLast
                    ? 'bg-emerald-50/50 border-emerald-200/80 shadow-xs dark:bg-emerald-500/10 dark:border-emerald-500/30'
                    : 'bg-card border-border shadow-2xs'
                )}
              >
                {isEditable ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Input
                        value={step.question}
                        onChange={e => handleFieldChange(idx, 'question', e.target.value)}
                        placeholder={`Why #${idx + 1}...`}
                        className="h-8 text-xs font-semibold"
                      />
                      {steps.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRemoveStep(idx)}
                          className="h-8 w-8 p-0 text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                    <Input
                      value={step.answer}
                      onChange={e => handleFieldChange(idx, 'answer', e.target.value)}
                      placeholder="Identified reason / finding..."
                      className="h-8 text-xs bg-muted/40"
                    />
                  </div>
                ) : (
                  <div>
                    <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5',
                          isLast ? 'text-emerald-700 dark:text-emerald-300' : 'text-primary'
                        )}
                      >
                        {isLast ? (
                          <>
                            <Target className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Root Cause Finding</span>
                          </>
                        ) : (
                          `Why #${idx + 1}: ${step.question}`
                        )}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      {step.answer || 'Finding pending investigation.'}
                    </p>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
