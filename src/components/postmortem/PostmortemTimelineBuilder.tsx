'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Label } from '@/components/ui/shadcn/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/shadcn/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { useTimezone } from '@/contexts/TimezoneContext';
import { formatDateForInput, formatDateTime, parseDateTimeInTimeZone } from '@/lib/timezone';
import { cn } from '@/lib/utils';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { TIMELINE_EVENT_TYPE_CONFIG } from './shared';

export type TimelineEvent = {
  id: string;
  timestamp: string; // ISO string
  type: 'DETECTION' | 'ESCALATION' | 'MITIGATION' | 'RESOLUTION';
  title: string;
  description: string;
  actor?: string;
};

interface PostmortemTimelineBuilderProps {
  events: TimelineEvent[];
  onChange: (events: TimelineEvent[]) => void;
  embedded?: boolean;
}

const sortEvents = (items: TimelineEvent[]) => {
  return [...items].sort((a, b) => {
    const diff = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    if (diff !== 0) return diff;
    return (a.id || '').localeCompare(b.id || '');
  });
};

export default function PostmortemTimelineBuilder({
  events,
  onChange,
  embedded = false,
}: PostmortemTimelineBuilderProps) {
  const { userTimeZone } = useTimezone();
  const baseId = useId();
  const eventSeqRef = useRef(0);
  // Times are entered and shown in the user's preferred zone, not the browser's.
  const toLocalInputValue = (iso: string) => formatDateForInput(iso, userTimeZone);
  const fromLocalInputValue = (value: string) =>
    parseDateTimeInTimeZone(value, userTimeZone)?.toISOString() ?? null;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newEvent, setNewEvent] = useState<Partial<TimelineEvent>>({
    type: 'DETECTION',
    timestamp: '',
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setNewEvent(current =>
        current.timestamp
          ? current
          : { ...current, timestamp: formatDateForInput(new Date().toISOString(), userTimeZone) }
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [userTimeZone]);

  const addEvent = () => {
    const trimmedTitle = newEvent.title?.trim() ?? '';
    const timestamp = newEvent.timestamp ? fromLocalInputValue(newEvent.timestamp) : null;
    // An unparseable time is not saved as "now".
    if (!trimmedTitle || !timestamp) return;

    eventSeqRef.current += 1;
    const event: TimelineEvent = {
      id: `event-${Date.now()}-${eventSeqRef.current}`,
      timestamp,
      type: newEvent.type || 'DETECTION',
      title: trimmedTitle,
      description: newEvent.description || '',
      actor: newEvent.actor?.trim() || undefined,
    };

    const updated = sortEvents([...events, event]);
    onChange(updated);
    setNewEvent({
      type: 'DETECTION',
      timestamp: toLocalInputValue(new Date().toISOString()),
    });
  };

  const updateEvent = (id: string, updates: Partial<TimelineEvent>) => {
    const updated = events.map(e => (e.id === id ? { ...e, ...updates } : e));
    onChange(sortEvents(updated));
  };

  const deleteEvent = (id: string) => {
    onChange(events.filter(e => e.id !== id));
  };

  const composerContent = (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-new-type`}>Event Type</Label>
          <Select
            value={newEvent.type || 'DETECTION'}
            onValueChange={value =>
              setNewEvent({ ...newEvent, type: value as TimelineEvent['type'] })
            }
          >
            <SelectTrigger id={`${baseId}-new-type`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(TIMELINE_EVENT_TYPE_CONFIG).map(([value, config]) => (
                <SelectItem key={value} value={value}>
                  {config.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-new-timestamp`}>Timestamp</Label>
          <Input
            id={`${baseId}-new-timestamp`}
            type="datetime-local"
            value={newEvent.timestamp || ''}
            onChange={e => setNewEvent({ ...newEvent, timestamp: e.target.value })}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-new-title`}>Event title</Label>
          <Input
            id={`${baseId}-new-title`}
            placeholder="e.g., Incident detected by monitoring system"
            value={newEvent.title || ''}
            onChange={e => setNewEvent({ ...newEvent, title: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-new-actor`}>Actor (Optional)</Label>
          <Input
            id={`${baseId}-new-actor`}
            placeholder="Who or what triggered this event?"
            value={newEvent.actor || ''}
            onChange={e => setNewEvent({ ...newEvent, actor: e.target.value })}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${baseId}-new-description`}>Description</Label>
        <Textarea
          id={`${baseId}-new-description`}
          rows={2}
          placeholder="Detailed description of what happened..."
          value={newEvent.description || ''}
          onChange={e => setNewEvent({ ...newEvent, description: e.target.value })}
        />
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={addEvent}
        disabled={!newEvent.title?.trim() || !newEvent.timestamp}
        className="w-fit"
      >
        <Plus className="w-4 h-4 mr-2" />
        Add Event
      </Button>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Add New Event Form */}
      {embedded ? (
        <div className="rounded-lg border border-border bg-muted/25 p-4 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Add Timeline Event
          </p>
          {composerContent}
        </div>
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Add Timeline Event</CardTitle>
          </CardHeader>
          <CardContent>{composerContent}</CardContent>
        </Card>
      )}

      {/* Events List */}
      {events.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-foreground mb-1">
            Timeline Events ({events.length})
          </h3>
          {events.map(event => {
            const config =
              TIMELINE_EVENT_TYPE_CONFIG[event.type as keyof typeof TIMELINE_EVENT_TYPE_CONFIG] ||
              TIMELINE_EVENT_TYPE_CONFIG.DETECTION;
            return (
              <div
                key={event.id}
                className={cn(
                  'rounded-lg border border-border bg-card border-l-[3px] p-4 shadow-2xs',
                  config.borderLeft
                )}
              >
                <div className="flex justify-between items-start gap-2 mb-1">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-md text-xs font-semibold',
                          config.bg,
                          config.color
                        )}
                      >
                        {config.label}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(event.timestamp, userTimeZone, {
                          format: 'datetime',
                          includeTimeZone: true,
                        })}
                      </span>
                    </div>
                    <h4 className="text-sm font-semibold text-foreground mb-1">{event.title}</h4>
                    {event.description && (
                      <p className="text-sm text-muted-foreground mb-1">{event.description}</p>
                    )}
                    {event.actor && (
                      <p className="text-xs text-muted-foreground">Actor: {event.actor}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`Edit ${event.title}`}
                      onClick={() => setEditingId(editingId === event.id ? null : event.id)}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`Delete ${event.title}`}
                      onClick={() => deleteEvent(event.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>

                {/* Edit Form */}
                {editingId === event.id && (
                  <div className="mt-3 p-3 bg-muted/40 border border-border/60 rounded-lg flex flex-col gap-2">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-type-${event.id}`}>Type</Label>
                        <Select
                          value={event.type}
                          onValueChange={value =>
                            updateEvent(event.id, { type: value as TimelineEvent['type'] })
                          }
                        >
                          <SelectTrigger id={`${baseId}-type-${event.id}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(TIMELINE_EVENT_TYPE_CONFIG).map(([value, cfg]) => (
                              <SelectItem key={value} value={value}>
                                {cfg.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-ts-${event.id}`}>Timestamp</Label>
                        <Input
                          id={`${baseId}-ts-${event.id}`}
                          type="datetime-local"
                          value={toLocalInputValue(event.timestamp)}
                          onChange={e => {
                            const timestamp = fromLocalInputValue(e.target.value);
                            if (timestamp) updateEvent(event.id, { timestamp });
                          }}
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`${baseId}-title-${event.id}`}>Title</Label>
                      <Input
                        id={`${baseId}-title-${event.id}`}
                        value={event.title}
                        onChange={e => updateEvent(event.id, { title: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`${baseId}-desc-${event.id}`}>Description</Label>
                      <Textarea
                        id={`${baseId}-desc-${event.id}`}
                        rows={2}
                        value={event.description}
                        onChange={e => updateEvent(event.id, { description: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`${baseId}-actor-${event.id}`}>Actor</Label>
                      <Input
                        id={`${baseId}-actor-${event.id}`}
                        value={event.actor || ''}
                        onChange={e => updateEvent(event.id, { actor: e.target.value })}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
