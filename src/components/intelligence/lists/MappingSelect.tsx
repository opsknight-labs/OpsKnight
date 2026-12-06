'use client';

import { useState } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';

type MappingOption = {
  value: string;
  label: string;
};

export default function MappingSelect({
  id,
  name,
  placeholder,
  options,
  required = false,
}: {
  id: string;
  name: string;
  placeholder: string;
  options: MappingOption[];
  required?: boolean;
}) {
  const [value, setValue] = useState('');

  return (
    <div className="relative">
      <input type="hidden" name={name} value={value} />
      {required && (
        <input
          type="text"
          value={value}
          onChange={() => {}}
          required
          tabIndex={-1}
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0 w-full opacity-0"
        />
      )}
      <Select value={value} onValueChange={setValue}>
        <SelectTrigger
          id={id}
          aria-required={required || undefined}
          className="h-11 w-full bg-background text-sm shadow-2xs sm:h-9"
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map(option => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
