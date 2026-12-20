'use client';

import { ReactNode, useId } from 'react';
import { AlertCircle } from 'lucide-react';
import { Textarea } from './shadcn/textarea';
import { cn } from '@/lib/utils';
import Input from './Input';
import Select, { SelectOption } from './Select';
import Switch from './Switch';

type _FormFieldType = 'input' | 'textarea' | 'select' | 'switch';

interface BaseFormFieldProps {
  label: string;
  error?: string;
  helperText?: string;
  required?: boolean;
  fullWidth?: boolean;
}

interface InputFormFieldProps extends BaseFormFieldProps {
  type: 'input';
  inputType?:
    'text' | 'email' | 'password' | 'number' | 'tel' | 'url' | 'search' | 'date' | 'datetime-local';
  placeholder?: string;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  step?: string;
  inputClassName?: string;
}

interface TextareaFormFieldProps extends BaseFormFieldProps {
  type: 'textarea';
  rows?: number;
  placeholder?: string;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
}

interface SelectFormFieldProps extends BaseFormFieldProps {
  type: 'select';
  options: SelectOption[];
  placeholder?: string;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
}

interface SwitchFormFieldProps extends BaseFormFieldProps {
  type: 'switch';
  checked: boolean;
  onChange: (checked: boolean) => void;
}

type FormFieldProps =
  InputFormFieldProps | TextareaFormFieldProps | SelectFormFieldProps | SwitchFormFieldProps;

/**
 * FormField wrapper component for consistent form inputs
 *
 * @example
 * <FormField
 *   type="input"
 *   label="Email"
 *   inputType="email"
 *   required
 *   error={errors.email}
 * />
 */
export default function FormField(props: FormFieldProps) {
  const { label, error, helperText, required, fullWidth } = props;
  const id = useId();

  if (props.type === 'input') {
    return (
      <Input
        label={label}
        type={props.inputType}
        placeholder={props.placeholder}
        value={props.value}
        onChange={props.onChange}
        error={error}
        helperText={helperText}
        required={required}
        fullWidth={fullWidth}
        leftIcon={props.leftIcon}
        rightIcon={props.rightIcon}
        step={props.step}
        className={props.inputClassName}
        id={id}
      />
    );
  }

  if (props.type === 'select') {
    return (
      <Select
        label={label}
        options={props.options}
        placeholder={props.placeholder}
        value={props.value}
        onChange={props.onChange}
        error={error}
        helperText={helperText}
        required={required}
        fullWidth={fullWidth}
        id={id}
      />
    );
  }

  if (props.type === 'textarea') {
    const hasError = !!error;

    return (
      <div className={cn('space-y-2', fullWidth ? 'w-full' : 'w-auto')}>
        <label htmlFor={id} className="block text-sm font-medium text-foreground">
          {label}
          {required && (
            <span className="ml-1 text-destructive" aria-hidden="true">
              *
            </span>
          )}
        </label>
        <Textarea
          id={id}
          required={required}
          rows={props.rows || 4}
          placeholder={props.placeholder}
          value={props.value}
          onChange={props.onChange}
          aria-invalid={hasError || undefined}
          aria-describedby={error ? `${id}-error` : helperText ? `${id}-helper` : undefined}
          className={cn(hasError && 'border-destructive focus-visible:ring-destructive')}
        />
        {error && (
          <p
            id={`${id}-error`}
            role="alert"
            className="flex items-center gap-1 text-sm text-destructive"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
        {helperText && !error && (
          <p id={`${id}-helper`} className="text-sm text-muted-foreground">
            {helperText}
          </p>
        )}
      </div>
    );
  }

  if (props.type === 'switch') {
    return (
      <Switch
        checked={props.checked}
        onChange={props.onChange}
        label={label}
        helperText={helperText}
        error={error}
        fullWidth={fullWidth}
        id={id}
      />
    );
  }

  return null;
}
