'use client';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { SettingsSelect } from '@/components/settings/form-kit';
import {
  diagnosticQuerySchema,
  type DiagnosticQuery,
} from '@/lib/auth-control/diagnostic-contract';

const localDate = (value: string) => {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const inputClass =
  'mt-1 block w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm shadow-2xs transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';
export default function DiagnosticFilters({
  query,
  onApply,
}: {
  query: DiagnosticQuery;
  onApply: (query: DiagnosticQuery) => void;
}) {
  const filterId = useId();
  const [draft, setDraft] = useState(query);
  const [error, setError] = useState('');
  const change = <K extends keyof DiagnosticQuery>(key: K, value: DiagnosticQuery[K]) => {
    setDraft(previous => ({ ...previous, [key]: value }));
    setError('');
  };
  const states =
    query.view === 'sessions'
      ? ['ACTIVE', 'EXPIRED', 'REVOKED']
      : query.view === 'deliveries'
        ? ['FAILED', 'PENDING', 'ACCEPTED', 'DELIVERED', 'CANCELLED']
        : query.view === 'replicas'
          ? ['consistent', 'conflicting']
          : [];
  return (
    <form
      className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3"
      onSubmit={event => {
        event.preventDefault();
        const parsed = diagnosticQuerySchema.safeParse({ ...draft, after: undefined });
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? 'Check the filters.');
          return;
        }
        onApply(parsed.data);
      }}
    >
      <label className="min-w-0 text-sm">
        {query.view === 'sessions'
          ? 'Search name, email or session record prefix'
          : query.view === 'audit'
            ? 'Search event type or identifier prefix'
            : query.view === 'replicas'
              ? 'Search replica identifier prefix'
              : 'Search event title or delivery identifier prefix'}
        <input
          className={inputClass}
          type="search"
          maxLength={100}
          value={draft.q}
          onChange={event => change('q', event.target.value)}
        />
      </label>
      {query.view === 'sessions' && (
        <div className="space-y-1 text-sm">
          <label htmlFor={`${filterId}-method`} className="block font-medium">
            Authentication method
          </label>
          <SettingsSelect
            native
            id={`${filterId}-method`}
            value={draft.method}
            onValueChange={next => change('method', next as DiagnosticQuery['method'])}
            options={[
              { value: 'all', label: 'All methods' },
              { value: 'credentials', label: 'Password' },
              { value: 'oidc', label: 'OIDC' },
            ]}
          />
        </div>
      )}
      {states.length > 0 && (
        <div className="space-y-1 text-sm">
          <label htmlFor={`${filterId}-state`} className="block font-medium">
            Record status
          </label>
          <SettingsSelect
            native
            id={`${filterId}-state`}
            value={draft.state}
            onValueChange={next => change('state', next as DiagnosticQuery['state'])}
            options={[
              { value: 'all', label: 'All statuses' },
              ...states.map(state => ({
                value: state,
                label: state === 'ACCEPTED' ? 'Sent to provider' : state.replaceAll('_', ' '),
              })),
            ]}
          />
        </div>
      )}
      <div className="space-y-1 text-sm">
        <label htmlFor={`${filterId}-range`} className="block font-medium">
          {query.view === 'replicas' ? 'Reports within' : 'Records created within'}
        </label>
        <SettingsSelect
          native
          id={`${filterId}-range`}
          value={draft.range}
          onValueChange={next => change('range', next as DiagnosticQuery['range'])}
          options={[
            { value: '24h', label: 'Last 24 hours' },
            { value: '7d', label: 'Last 7 days' },
            { value: '30d', label: 'Last 30 days' },
            { value: 'all', label: 'All retained records' },
            { value: 'custom', label: 'Custom date range' },
          ]}
        />
      </div>
      {draft.range === 'custom' && (
        <>
          <label className="min-w-0 text-sm">
            Start time
            <input
              type="datetime-local"
              className={inputClass}
              value={draft.from ? localDate(draft.from) : ''}
              onChange={event =>
                change(
                  'from',
                  event.target.value ? new Date(event.target.value).toISOString() : undefined
                )
              }
            />
          </label>
          <label className="min-w-0 text-sm">
            End time
            <input
              type="datetime-local"
              className={inputClass}
              value={draft.to ? localDate(draft.to) : ''}
              onChange={event =>
                change(
                  'to',
                  event.target.value ? new Date(event.target.value).toISOString() : undefined
                )
              }
            />
          </label>
        </>
      )}
      {query.view === 'sessions' && (
        <div className="space-y-1 text-sm">
          <label htmlFor={`${filterId}-sort`} className="block font-medium">
            Sort by
          </label>
          <SettingsSelect
            native
            id={`${filterId}-sort`}
            value={draft.sort}
            onValueChange={next => change('sort', next as DiagnosticQuery['sort'])}
            options={[
              { value: 'activity', label: 'Last activity · newest first' },
              { value: 'created', label: 'Created · newest first' },
              { value: 'expires', label: 'Expiration · latest first' },
            ]}
          />
        </div>
      )}
      {query.view === 'audit' && (
        <>
          <label className="text-sm">
            Exact event type
            <input
              className={inputClass}
              value={draft.eventType}
              maxLength={128}
              placeholder="For example auth.emergency.login.success"
              onChange={event => change('eventType', event.target.value)}
            />
          </label>
          <div className="space-y-1 text-sm">
            <label htmlFor={`${filterId}-outcome`} className="block font-medium">
              Recorded outcome
            </label>
            <SettingsSelect
              native
              id={`${filterId}-outcome`}
              value={draft.outcome}
              onValueChange={next => change('outcome', next)}
              options={[
                { value: '', label: 'All outcomes' },
                ...['success', 'failure', 'denied', 'revoked'].map(value => ({
                  value,
                  label: value,
                })),
              ]}
            />
          </div>
          <label className="text-sm">
            Recorded principal identifier
            <input
              className={inputClass}
              value={draft.actor}
              maxLength={128}
              onChange={event => change('actor', event.target.value)}
            />
          </label>
        </>
      )}
      {query.view === 'replicas' && (
        <div className="space-y-1 text-sm">
          <label htmlFor={`${filterId}-obs`} className="block font-medium">
            Observation window
          </label>
          <SettingsSelect
            native
            id={`${filterId}-obs`}
            value={draft.observation}
            onValueChange={next => change('observation', next as DiagnosticQuery['observation'])}
            options={[
              { value: 'active', label: 'Active · reported within ten minutes' },
              { value: 'historical', label: 'Historical observations' },
              { value: 'all', label: 'All retained observations' },
            ]}
          />
        </div>
      )}
      <div className="space-y-1 text-sm">
        <label htmlFor={`${filterId}-pagesize`} className="block font-medium">
          Page size
        </label>
        <SettingsSelect
          native
          id={`${filterId}-pagesize`}
          value={String(draft.pageSize)}
          onValueChange={next => change('pageSize', Number(next))}
          options={[25, 50, 100].map(size => ({
            value: String(size),
            label: `${size} records`,
          }))}
        />
      </div>
      <div className="flex items-end gap-2">
        <Button type="submit" variant="outline">
          Apply filters
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            const next = diagnosticQuerySchema.parse({ view: query.view });
            setDraft(next);
            onApply(next);
          }}
        >
          Clear filters
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive sm:col-span-2 lg:col-span-3">
          {error}
        </p>
      )}
    </form>
  );
}
