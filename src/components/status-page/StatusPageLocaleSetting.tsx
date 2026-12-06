'use client';

import { STATUS_LOCALES, STATUS_LOCALE_LABELS, normalizeLocale } from '@/lib/status-pages/i18n';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';

/** Language select for the public status page chrome. Mount in the admin presentation settings. */
export default function StatusPageLocaleSetting({
  value,
  onChange,
  id = 'status-page-locale',
}: {
  value?: string | null;
  onChange: (locale: (typeof STATUS_LOCALES)[number]) => void;
  id?: string;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        Public page language
      </label>
      <Select value={normalizeLocale(value)} onValueChange={val => onChange(normalizeLocale(val))}>
        <SelectTrigger id={id} className="w-full text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STATUS_LOCALES.map(locale => (
            <SelectItem key={locale} value={locale}>
              {/* eslint-disable-next-line security/detect-object-injection -- key is a closed typed union / internal name, never request input */}
              {STATUS_LOCALE_LABELS[locale]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        Translates page chrome only. Incident and maintenance text stays as written.
      </p>
    </div>
  );
}
