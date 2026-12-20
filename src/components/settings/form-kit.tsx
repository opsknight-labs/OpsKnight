'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { notify } from '@/lib/toast';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { cn } from '@/lib/utils';

/**
 * Native controls styled like the shadcn `Input` (same height, border, radius and focus ring), for the
 * server-action forms whose `<select>`/`<input>` post straight into `FormData`. 44 px tall and 16 px
 * text on phones (no iOS zoom), compact from `sm` up.
 */
export const fieldClass =
  'min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base text-foreground ring-offset-background placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive sm:min-h-10 md:text-sm';
export const labelClass = 'text-sm font-medium';

/**
 * Result of a server action. Success is a toast plus a polite status region that is always mounted
 * (screen readers do not reliably announce a region inserted already holding its text). Failures stay
 * inline next to the form as `role="alert"`, so the user sees what to fix where they are.
 */
export function ActionMessage({ state }: { state: { message: string; ok: boolean } }) {
  const success = state.ok && state.message ? state.message : '';
  const failure = !state.ok && state.message ? state.message : '';
  const toasted = useRef<typeof state | null>(null);
  useEffect(() => {
    // Each submission returns a new state object; toast it once.
    if (!success || toasted.current === state) return;
    toasted.current = state;
    notify.success(success);
  }, [state, success]);
  // A conflict ("changed since you opened the page") or a failed save is fixed by reloading: offer it.
  const stale = /refresh|reload/i.test(failure);
  return (
    <>
      {/* Always mounted so screen readers announce it, and visible so a save is never easy to miss. */}
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className={success ? 'flex items-center gap-1.5 text-sm text-muted-foreground' : 'sr-only'}
      >
        {success && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
        {success}
      </p>
      {failure && (
        <p role="alert" className="flex flex-wrap items-center gap-x-3 text-sm text-destructive">
          <span>{failure}</span>
          {stale && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-11 rounded-md px-2 font-medium underline sm:min-h-8"
            >
              Reload the page
            </button>
          )}
        </p>
      )}
    </>
  );
}

/**
 * Shown to people who can read a settings page but not change it. Controls stay visible so they can see how
 * it is set up; this says why they do nothing and who can change it.
 */
export function ViewOnlyNotice({ what = 'these settings' }: { what?: string }) {
  return (
    <p role="note" className="rounded-md border border-border bg-muted p-3 text-sm text-foreground">
      You can look at {what} but not change them. Ask an administrator to make a change.
    </p>
  );
}

/**
 * "You have unsaved changes", for a settings form. Put it inside the form: it listens for edits to the fields
 * around it, shows a quiet line until a save succeeds (pass the form's action state), and warns before the tab is
 * closed while something is unsaved. A save that fails keeps the line, because nothing was saved.
 */
export function UnsavedNotice({ state }: { state: { message: string; ok: boolean } }) {
  const marker = useRef<HTMLSpanElement>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const form = marker.current?.closest('form');
    if (!form) return;
    const edit = () => setDirty(true);
    form.addEventListener('input', edit);
    form.addEventListener('change', edit);
    return () => {
      form.removeEventListener('input', edit);
      form.removeEventListener('change', edit);
    };
  }, []);
  // Only a successful save clears it. A failed one keeps the edits, and React resets the form's own fields after
  // every action, so a reset event is no sign that anything was saved. (Adjusted while rendering, the way React
  // recommends for state that follows a prop.)
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state.ok && state.message) setDirty(false);
  }
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  return (
    <span ref={marker}>
      {dirty && (
        <span
          role="status"
          className="inline-flex items-center gap-1.5 rounded-md border border-status-elevated/30 bg-status-elevated-soft px-2.5 py-1 text-xs font-medium text-status-elevated-deep dark:bg-status-elevated/15 dark:text-amber-300"
        >
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-elevated"
            aria-hidden="true"
          />
          You have unsaved changes.
        </span>
      )}
    </span>
  );
}

const EMPTY_SELECT_SENTINEL = '__opsknight_empty__';

export interface SettingsSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SettingsSelectGroup {
  label: string;
  options: SettingsSelectOption[];
}

function renderSelectOptions(options: SettingsSelectOption[]) {
  return options.map(option => {
    const itemValue = option.value === '' ? EMPTY_SELECT_SENTINEL : option.value;
    return (
      <SelectItem key={itemValue} value={itemValue} disabled={option.disabled}>
        {option.label}
      </SelectItem>
    );
  });
}

/**
 * Accessible select wrapper matching the shared `SelectTrigger` height, radius, and focus ring
 * while supporting both controlled (`value` + `onValueChange`) and uncontrolled `FormData` (`name` +
 * `defaultValue`) forms, including options whose value is `""`. Set `native` for forms or tests
 * that rely on native `<select>` DOM controls (e.g. `selectOption`, `toHaveValue`, `<optgroup>`).
 */
export function SettingsSelect({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  options = [],
  groups,
  placeholder,
  disabled,
  required,
  native = false,
  className,
  submitOnChange = false,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
}: {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  options?: SettingsSelectOption[];
  groups?: SettingsSelectGroup[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  native?: boolean;
  className?: string;
  submitOnChange?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [internalValue, setInternalValue] = useState(defaultValue ?? '');
  const currentValue = value !== undefined ? value : internalValue;
  const flatOptions = groups ? groups.flatMap(group => group.options) : options;
  const hasEmptyOption = flatOptions.some(option => option.value === '');

  useEffect(() => {
    if (value !== undefined) return;
    const form = triggerRef.current?.closest('form');
    if (!form) return;
    const handleReset = () => {
      setInternalValue(defaultValue ?? '');
    };
    form.addEventListener('reset', handleReset);
    return () => form.removeEventListener('reset', handleReset);
  }, [value, defaultValue]);

  if (native) {
    const controlledProps = value !== undefined ? { value } : { defaultValue };
    return (
      <div className="relative flex w-full items-center">
        <select
          id={id}
          name={name}
          {...controlledProps}
          disabled={disabled}
          required={required}
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid}
          onChange={event => {
            const nextValue = event.target.value;
            if (value === undefined) {
              setInternalValue(nextValue);
            }
            onValueChange?.(nextValue);
            if (submitOnChange) {
              const form = event.currentTarget.form;
              requestAnimationFrame(() => {
                form?.requestSubmit();
              });
            }
          }}
          className={cn(
            'flex h-10 sm:h-9 w-full cursor-pointer appearance-none rounded-sm border border-input bg-card dark:bg-background px-3 pr-9 py-1.5 text-sm text-foreground shadow-2xs ring-offset-background transition-colors duration-150 hover:border-foreground/25 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive',
            className
          )}
        >
          {placeholder && !hasEmptyOption && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {groups
            ? groups
                .filter(group => group.options.length > 0)
                .map(group => (
                  <optgroup key={group.label} label={group.label}>
                    {group.options.map(option => (
                      <option key={option.value} value={option.value} disabled={option.disabled}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                ))
            : options.map(option => (
                <option key={option.value} value={option.value} disabled={option.disabled}>
                  {option.label}
                </option>
              ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-3 h-4 w-4 shrink-0 opacity-50"
          aria-hidden="true"
        />
      </div>
    );
  }

  const radixValue = currentValue === '' && hasEmptyOption ? EMPTY_SELECT_SENTINEL : currentValue;

  const handleValueChange = (nextRaw: string) => {
    const nextValue = nextRaw === EMPTY_SELECT_SENTINEL ? '' : nextRaw;
    if (value === undefined) {
      setInternalValue(nextValue);
    }
    onValueChange?.(nextValue);

    if (submitOnChange) {
      requestAnimationFrame(() => {
        triggerRef.current?.closest('form')?.requestSubmit();
      });
    }
  };

  return (
    <>
      {hasEmptyOption && name && <input type="hidden" name={name} value={currentValue} />}
      {hasEmptyOption && required && !disabled && (
        <span className="relative block h-0 overflow-visible" aria-hidden="true">
          <input
            type="text"
            tabIndex={-1}
            aria-hidden="true"
            required
            value={currentValue}
            onChange={() => {}}
            className="sr-only pointer-events-none"
          />
        </span>
      )}
      <Select
        name={hasEmptyOption ? undefined : name}
        value={radixValue}
        onValueChange={handleValueChange}
        disabled={disabled}
        required={required && !hasEmptyOption}
      >
        <SelectTrigger
          ref={triggerRef}
          id={id}
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid}
          aria-required={required || undefined}
          className={cn(className)}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {groups
            ? groups
                .filter(group => group.options.length > 0)
                .map(group => (
                  <SelectGroup key={group.label}>
                    <SelectLabel>{group.label}</SelectLabel>
                    {renderSelectOptions(group.options)}
                  </SelectGroup>
                ))
            : renderSelectOptions(options)}
        </SelectContent>
      </Select>
    </>
  );
}
