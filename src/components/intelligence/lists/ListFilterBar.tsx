'use client';

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import FilterBar, {
  FilterChip,
  FilterField,
  type FilterChipTone,
} from '@/components/patterns/FilterBar';
import { Button } from '@/components/ui/shadcn/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { cn } from '@/lib/utils';

const ANY_VALUE = '__any__';

export interface ListFilterField {
  name: string;
  label: string;
  /** Selected value; an empty string is the "any" option. */
  value: string;
  /** Label of the empty option, e.g. "All services". Omit when a value is always selected. */
  anyLabel?: string;
  options: ReadonlyArray<{ value: string; label: string }>;
}

/** A field offered as quick-filter chips instead of a select; its value travels in a hidden input. */
export interface ListChipField {
  name: string;
  label: string;
  value: string;
  anyLabel: string;
  options: ReadonlyArray<{ value: string; label: string; tone?: FilterChipTone; icon?: ReactNode }>;
}

const controlClass =
  'h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-2xs transition-colors duration-150 hover:border-foreground/25 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:h-9';

/**
 * Filter card for the alerts and changes lists, in the console's FilterBar look. It is a plain GET form,
 * so it works without JavaScript (Enter in the search box or the Apply button submits it); with
 * JavaScript a change navigates at once. Filters live in the URL, which keeps a filtered view shareable,
 * and changing one always returns to the first page.
 */
export default function ListFilterBar({
  basePath,
  label,
  description,
  fields,
  chips,
  search,
  defaults = {},
  preserve = {},
  compact = false,
}: {
  basePath: string;
  label: string;
  description?: string;
  fields: readonly ListFilterField[];
  chips?: ListChipField;
  /** Free-text search, sent as `q`. */
  search?: { value: string; placeholder: string; label: string };
  /** Values that are the default for a field and therefore left out of the URL. */
  defaults?: Readonly<Record<string, string>>;
  /** URL params that are not filters but must survive a filter change, e.g. the sort. */
  preserve?: Readonly<Record<string, string>>;
  /**
   * One row with no title, description or Apply button: a change navigates at once and Enter in the
   * search box submits, so the form still works without JavaScript for the search.
   */
  compact?: boolean;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const chipInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const searchVal = search?.value ?? '';
  const [queryDraft, setQueryDraft] = useState(searchVal);
  const [syncedQuery, setSyncedQuery] = useState(searchVal);
  if (searchVal !== syncedQuery) {
    setSyncedQuery(searchVal);
    setQueryDraft(searchVal);
  }
  const fieldsKey = fields.map(field => `${field.name}=${field.value}`).join('&');
  const [syncedFieldsKey, setSyncedFieldsKey] = useState(fieldsKey);
  const [draftFields, setDraftFields] = useState<Map<string, string>>(() => new Map());
  if (fieldsKey !== syncedFieldsKey) {
    setSyncedFieldsKey(fieldsKey);
    setDraftFields(new Map());
  }

  const defaultFor = new Map(Object.entries(defaults));
  const active =
    fields.some(field => field.value !== (defaultFor.get(field.name) ?? '')) ||
    Boolean(chips?.value) ||
    Boolean(search?.value);

  const navigate = (overrides?: Record<string, string>) => {
    if (!form.current) return;
    const data = new FormData(form.current);
    if (overrides) {
      for (const [key, value] of Object.entries(overrides)) {
        data.set(key, value);
      }
    }
    const query = new URLSearchParams();
    for (const [key, value] of data.entries()) {
      if (typeof value !== 'string' || !value.trim() || defaultFor.get(key) === value) continue;
      query.set(key, value.trim());
    }
    const text = query.toString();
    startTransition(() => router.push(text ? `${basePath}?${text}` : basePath));
  };

  const skipDebounce = useRef(false);
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  });
  const hasSearch = Boolean(search);

  useEffect(() => {
    if (!hasSearch) return;
    if (skipDebounce.current) {
      skipDebounce.current = false;
      return;
    }
    if (queryDraft.trim() === searchVal.trim()) return;
    const timer = window.setTimeout(() => {
      navigateRef.current({ q: queryDraft });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [hasSearch, queryDraft, searchVal]);

  const pickChip = (value: string) => {
    if (chipInput.current) chipInput.current.value = value;
    navigate();
  };

  return (
    <form
      ref={form}
      method="get"
      action={basePath}
      role="search"
      aria-label={label}
      aria-busy={pending}
      onSubmit={event => {
        event.preventDefault();
        skipDebounce.current = true;
        navigate();
      }}
    >
      {Object.entries(preserve).map(([name, value]) =>
        value ? <input key={name} type="hidden" name={name} value={value} /> : null
      )}
      {chips && (
        <input
          ref={chipInput}
          type="hidden"
          name={chips.name}
          defaultValue={chips.value}
          key={chips.value}
        />
      )}
      <FilterBar
        title={compact ? undefined : label}
        description={compact ? undefined : description}
        chips={
          chips && (
            <>
              <span className="sr-only">{chips.label}:</span>
              <FilterChip active={chips.value === ''} onClick={() => pickChip('')}>
                {chips.anyLabel}
              </FilterChip>
              {chips.options.map(option => (
                <FilterChip
                  key={option.value}
                  active={chips.value === option.value}
                  tone={option.tone}
                  icon={option.icon}
                  onClick={() => pickChip(chips.value === option.value ? '' : option.value)}
                >
                  {option.label}
                </FilterChip>
              ))}
            </>
          )
        }
        filters={
          <>
            {search && (
              <div className="relative col-span-2 w-full sm:w-96 lg:w-[27rem]">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  ref={searchInput}
                  type="search"
                  name="q"
                  value={queryDraft}
                  onChange={event => setQueryDraft(event.target.value)}
                  aria-label={search.label}
                  placeholder={search.placeholder}
                  maxLength={100}
                  className={cn(controlClass, 'pl-9 pr-8 [&::-webkit-search-cancel-button]:hidden')}
                />
                {queryDraft && (
                  <button
                    type="button"
                    onClick={() => {
                      skipDebounce.current = true;
                      if (searchInput.current) searchInput.current.value = '';
                      setQueryDraft('');
                      navigate({ q: '' });
                    }}
                    aria-label="Clear search"
                    className="absolute right-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            {fields.map((field, index) => {
              const id = `list-filter-${field.name}`;
              const fieldValue = draftFields.get(field.name) ?? field.value;
              const selectValue =
                field.anyLabel !== undefined && fieldValue === '' ? ANY_VALUE : fieldValue;
              const isOddLast = fields.length % 2 === 1 && index === fields.length - 1;
              return (
                <FilterField
                  key={field.name}
                  label={field.label}
                  htmlFor={id}
                  className={cn(isOddLast && 'col-span-2', 'sm:w-44')}
                >
                  <input type="hidden" name={field.name} value={fieldValue} />
                  <Select
                    value={selectValue}
                    onValueChange={next => {
                      const resolved = next === ANY_VALUE ? '' : next;
                      setDraftFields(prev => {
                        const updated = new Map(prev);
                        updated.set(field.name, resolved);
                        return updated;
                      });
                      navigate({ [field.name]: resolved });
                    }}
                  >
                    <SelectTrigger
                      id={id}
                      className="h-11 w-full bg-background text-sm shadow-2xs sm:h-9"
                    >
                      <SelectValue placeholder={field.anyLabel} />
                    </SelectTrigger>
                    <SelectContent>
                      {field.anyLabel !== undefined && (
                        <SelectItem value={ANY_VALUE}>{field.anyLabel}</SelectItem>
                      )}
                      {field.options.map(option => (
                        <SelectItem
                          key={option.value}
                          value={option.value === '' ? ANY_VALUE : option.value}
                        >
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FilterField>
              );
            })}
          </>
        }
        actions={
          <>
            {active && (
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="h-11 gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted/70 hover:text-foreground sm:h-9"
              >
                <Link href={basePath}>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear filters
                </Link>
              </Button>
            )}
            {!compact && (
              <Button
                type="submit"
                variant="outline"
                size="sm"
                className={cn(
                  'sr-only h-11 px-3.5 text-xs font-medium shadow-2xs sm:h-9',
                  pending && 'opacity-70'
                )}
              >
                Apply
              </Button>
            )}
          </>
        }
      />
    </form>
  );
}
