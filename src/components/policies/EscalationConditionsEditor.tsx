'use client';

import { Button } from '@/components/ui/shadcn/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { cn } from '@/lib/utils';
import { Plus, X } from 'lucide-react';

export type EditableEscalationCondition = {
  field: 'PRIORITY' | 'URGENCY' | 'SUPPORT_HOURS_STATE';
  operator: 'IN' | 'NOT_IN' | 'EQUALS' | 'NOT_EQUALS';
  values: string[];
};

const FIELDS: ReadonlyArray<EditableEscalationCondition['field']> = [
  'PRIORITY',
  'URGENCY',
  'SUPPORT_HOURS_STATE',
];

const OPERATORS: ReadonlyArray<EditableEscalationCondition['operator']> = [
  'IN',
  'NOT_IN',
  'EQUALS',
  'NOT_EQUALS',
];

function optionsForField(field: EditableEscalationCondition['field']): readonly string[] {
  switch (field) {
    case 'PRIORITY':
      return ['P1', 'P2', 'P3', 'P4', 'P5'];
    case 'URGENCY':
      return ['HIGH', 'MEDIUM', 'LOW'];
    case 'SUPPORT_HOURS_STATE':
      return ['INSIDE', 'OUTSIDE', 'UNCONFIGURED'];
  }
}

function fieldLabel(field: EditableEscalationCondition['field']): string {
  switch (field) {
    case 'PRIORITY':
      return 'Priority';
    case 'URGENCY':
      return 'Urgency';
    case 'SUPPORT_HOURS_STATE':
      return 'Support hours';
  }
}

function operatorLabel(operator: EditableEscalationCondition['operator']): string {
  switch (operator) {
    case 'IN':
      return 'is one of';
    case 'NOT_IN':
      return 'is not one of';
    case 'EQUALS':
      return 'equals';
    case 'NOT_EQUALS':
      return 'does not equal';
  }
}

export default function EscalationConditionsEditor({
  value,
  onChange,
  disabled,
}: {
  value: EditableEscalationCondition[];
  onChange: (value: EditableEscalationCondition[]) => void;
  disabled?: boolean;
}) {
  const update = (index: number, patch: Partial<EditableEscalationCondition>) =>
    onChange(
      value.map((condition, candidate) =>
        candidate === index ? { ...condition, ...patch } : condition
      )
    );

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold text-foreground">Routing conditions</span>
          <p className="text-[11px] text-muted-foreground">
            Optional rules evaluated before paging this step.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || value.length >= 10}
          onClick={() =>
            onChange([...value, { field: 'PRIORITY', operator: 'IN', values: ['P1'] }])
          }
          className="h-7 gap-1 px-2.5 text-xs"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          Add condition
        </Button>
      </div>

      {value.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          No conditions configured — this step always applies.
        </p>
      ) : (
        <div className="space-y-2.5">
          {value.map((condition, index) => {
            const options = optionsForField(condition.field);
            const isMulti = condition.operator === 'IN' || condition.operator === 'NOT_IN';

            return (
              <div
                key={`${index}-${condition.field}`}
                className="space-y-2 rounded-lg border border-border bg-card p-2.5"
              >
                <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                  <Select
                    value={condition.field}
                    disabled={disabled}
                    onValueChange={field => {
                      const typedField = field as EditableEscalationCondition['field'];
                      update(index, {
                        field: typedField,
                        values: [optionsForField(typedField)[0]],
                      });
                    }}
                  >
                    <SelectTrigger
                      aria-label={`Condition ${index + 1} field`}
                      className="h-8 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FIELDS.map(field => (
                        <SelectItem key={field} value={field} className="text-xs">
                          {fieldLabel(field)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select
                    value={condition.operator}
                    disabled={disabled}
                    onValueChange={operator => {
                      const typedOperator = operator as EditableEscalationCondition['operator'];
                      update(index, {
                        operator: typedOperator,
                        values:
                          typedOperator === 'EQUALS' || typedOperator === 'NOT_EQUALS'
                            ? [condition.values[0]]
                            : condition.values,
                      });
                    }}
                  >
                    <SelectTrigger
                      aria-label={`Condition ${index + 1} operator`}
                      className="h-8 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {OPERATORS.map(operator => (
                        <SelectItem key={operator} value={operator} className="text-xs">
                          {operatorLabel(operator)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={disabled}
                    onClick={() => onChange(value.filter((_, candidate) => candidate !== index))}
                    aria-label={`Remove condition ${index + 1}`}
                    className="h-8 w-8 text-muted-foreground hover:text-destructive"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>

                {isMulti ? (
                  <div
                    role="group"
                    aria-label={`Condition ${index + 1} values`}
                    className="flex flex-wrap gap-1.5"
                  >
                    {options.map(option => {
                      const selected = condition.values.includes(option);
                      const isOnlySelected = selected && condition.values.length === 1;
                      return (
                        <button
                          key={option}
                          type="button"
                          disabled={disabled || isOnlySelected}
                          aria-pressed={selected}
                          onClick={() =>
                            update(index, {
                              values: selected
                                ? condition.values.filter(item => item !== option)
                                : [...new Set([...condition.values, option])],
                            })
                          }
                          className={cn(
                            'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                            selected
                              ? 'border-primary/40 bg-primary text-primary-foreground'
                              : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground',
                            (disabled || isOnlySelected) && 'cursor-not-allowed opacity-70'
                          )}
                        >
                          {option}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <Select
                    value={condition.values[0]}
                    disabled={disabled}
                    onValueChange={selected => update(index, { values: [selected] })}
                  >
                    <SelectTrigger
                      aria-label={`Condition ${index + 1} value`}
                      className="h-8 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {options.map(option => (
                        <SelectItem key={option} value={option} className="text-xs">
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
