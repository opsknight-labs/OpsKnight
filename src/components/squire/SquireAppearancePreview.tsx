'use client';

import { useId, useState } from 'react';
import OpsKnightSquire, { type SquireState } from './OpsKnightSquire';
import SquireAvatar from './SquireAvatar';
import Select from '@/components/ui/Select';

const STATES: ReadonlyArray<{ value: SquireState; label: string; detail: string }> = [
  { value: 'idle', label: 'Ready', detail: 'Waiting for a question.' },
  { value: 'greeting', label: 'Greeting', detail: 'A friendly welcome when a new chat opens.' },
  {
    value: 'listening',
    label: 'Listening',
    detail: 'Responds while someone types their question.',
  },
  {
    value: 'thinking',
    label: 'Thinking',
    detail: 'Investigating evidence or waiting for an answer.',
  },
  { value: 'speaking', label: 'Speaking', detail: 'An answer is arriving.' },
  { value: 'success', label: 'Success', detail: 'A confirmed action completed successfully.' },
  {
    value: 'alert',
    label: 'Needs attention',
    detail: 'An authorized high urgency incident needs attention.',
  },
  { value: 'error', label: 'Error', detail: 'An answer or action could not be completed.' },
  {
    value: 'offline',
    label: 'Sleeping / offline',
    detail: 'AI is off or limited. Basic answers still work while connected.',
  },
];

/** Local-only design preview: switching expressions never calls a provider or changes settings. */
export default function SquireAppearancePreview({
  name,
  animated,
}: {
  name: string;
  animated: boolean;
}) {
  const id = useId();
  const [state, setState] = useState<SquireState>('greeting');
  const selected = STATES.find(item => item.value === state)!;
  return (
    <section
      aria-label="Assistant appearance preview"
      className="rounded-2xl border border-border bg-muted/20 p-4"
    >
      <div className="flex items-center gap-5">
        <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-xl bg-background">
          <OpsKnightSquire state={state} size={96} animated={animated} label="" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            Appearance preview
          </p>
          <p className="mt-1 truncate font-display text-lg font-semibold">
            {name.trim() || 'Squire'}
          </p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{selected.detail}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor={id} className="text-xs font-medium">
          Expression
        </label>
        <div className="min-w-0 flex-1">
          <Select
            id={id}
            fullWidth
            size="md"
            value={state}
            onChange={event => {
              const next = STATES.find(item => item.value === event.target.value);
              if (next) setState(next.value);
            }}
            className="min-h-11 rounded-lg text-sm"
            options={STATES.map(item => ({ value: item.value, label: item.label }))}
          />
        </div>
        <SquireAvatar animated={animated} state={state} size="md" />
      </div>
      <p className="mt-2 text-2xs leading-5 text-muted-foreground">
        Preview only. Save below to apply your appearance settings. Reduced motion is always
        respected.
      </p>
    </section>
  );
}
