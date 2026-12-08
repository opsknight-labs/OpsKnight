'use client';

import { useRef, useState } from 'react';
import { Input } from '@/components/ui/shadcn/input';
import { Button } from '@/components/ui/shadcn/button';

export const POLICY_REPEAT_COUNT_ERROR = 'Repeat policy must be a whole number from 0 to 9.';

/** The repeat field's rule (matches the server's): a whole number from 0 to 9, never empty. */
export function policyRepeatCountError(value: string): string | null {
  return /^[0-9]$/.test(value.trim()) ? null : POLICY_REPEAT_COUNT_ERROR;
}

const REPEAT_PRESETS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Stop after last (0)' },
  { value: 1, label: '1×' },
  { value: 2, label: '2×' },
  { value: 3, label: '3×' },
];

/**
 * The policy's repeat count with inline validation and quick presets.
 */
export default function PolicyRepeatCountInput({ defaultValue }: { defaultValue: number }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(String(defaultValue));
  const [error, setError] = useState<string | null>(null);

  const check = (input: HTMLInputElement) => {
    const message = input.validity.badInput
      ? POLICY_REPEAT_COUNT_ERROR
      : policyRepeatCountError(input.value);
    input.setCustomValidity(message ?? '');
    setError(message);
  };

  const applyPreset = (preset: number) => {
    const next = String(preset);
    setValue(next);
    setError(null);
    if (inputRef.current) {
      inputRef.current.setCustomValidity('');
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={inputRef}
          id="policy-repeat-count"
          name="repeatCount"
          type="number"
          inputMode="numeric"
          min={0}
          max={9}
          step={1}
          required
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'policy-repeat-count-error' : 'policy-repeat-count-help'}
          className="h-9 w-20 text-xs tabular-nums"
          onChange={event => {
            setValue(event.currentTarget.value);
            check(event.currentTarget);
          }}
          onInvalid={event => {
            event.preventDefault();
            check(event.currentTarget);
            event.currentTarget.focus();
          }}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {REPEAT_PRESETS.map(preset => {
            const active = value.trim() === String(preset.value);
            return (
              <Button
                key={preset.value}
                type="button"
                size="sm"
                variant={active ? 'default' : 'outline'}
                onClick={() => applyPreset(preset.value)}
                className="h-8 rounded-md px-2.5 text-xs"
              >
                {preset.label}
              </Button>
            );
          })}
        </div>
      </div>

      {error ? (
        <p id="policy-repeat-count-error" role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
