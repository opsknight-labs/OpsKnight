'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Clock, X } from 'lucide-react';
import { useToast } from '@/hooks/use-product-notification';
import { trapFocus } from '@/lib/focus-trap';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { cn } from '@/lib/utils';

type SnoozeDurationDialogProps = {
  incidentId: string;
  onClose: () => void;
  onSnooze: (incidentId: string, durationMinutes: number, reason?: string) => Promise<void>;
};

export function formatSnoozeDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round((minutes / 60) * 100) / 100;
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

export default function SnoozeDurationDialog({
  incidentId,
  onClose,
  onSnooze,
}: SnoozeDurationDialogProps) {
  const [duration, setDuration] = useState<number>(60); // Default 1 hour
  const [customDuration, setCustomDuration] = useState<string>('');
  const [durationType, setDurationType] = useState<'preset' | 'custom'>('preset');
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const router = useRouter();
  const { showToast } = useToast();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (dialogRef.current) {
      const cleanup = trapFocus(dialogRef.current, () => onCloseRef.current());
      return cleanup;
    }
  }, []);

  const presetDurations = [
    { label: '15 minutes', minutes: 15 },
    { label: '30 minutes', minutes: 30 },
    { label: '1 hour', minutes: 60 },
    { label: '2 hours', minutes: 120 },
    { label: '4 hours', minutes: 240 },
    { label: '8 hours', minutes: 480 },
    { label: '12 hours', minutes: 720 },
    { label: '24 hours', minutes: 1440 },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      let finalDuration = duration;
      if (durationType === 'custom') {
        // Fractional hours are allowed ("1.5"); an empty field is an error, not the preset.
        const minutes = Math.round(Number(customDuration.trim() || Number.NaN) * 60);
        if (!Number.isFinite(minutes) || minutes <= 0) {
          showToast('Please enter a valid number of hours', 'error');
          setIsSubmitting(false);
          return;
        }
        finalDuration = minutes;
      }

      await onSnooze(incidentId, finalDuration, reason || undefined);
      showToast(`Incident snoozed for ${formatSnoozeDuration(finalDuration)}`, 'success');
      onClose();
      router.refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to snooze incident', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs sm:p-6"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="snooze-dialog-title"
        className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-card-foreground shadow-xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
              <Clock className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h3 id="snooze-dialog-title" className="text-lg font-semibold leading-tight">
                Snooze Incident
              </h3>
              <p className="text-xs text-muted-foreground">
                Pause notifications temporarily and resume automatically.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close snooze dialog"
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-3">
            <Label className="block text-sm font-medium">Duration</Label>

            <div className="flex items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <input
                  type="radio"
                  name="snooze-duration-type"
                  checked={durationType === 'preset'}
                  onChange={() => setDurationType('preset')}
                  className="h-4 w-4 accent-primary"
                />
                <span>Preset</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <input
                  type="radio"
                  name="snooze-duration-type"
                  checked={durationType === 'custom'}
                  onChange={() => setDurationType('custom')}
                  className="h-4 w-4 accent-primary"
                />
                <span>Custom</span>
              </label>
            </div>

            {durationType === 'preset' ? (
              <div className="grid grid-cols-2 gap-2">
                {presetDurations.map(preset => {
                  const selected = duration === preset.minutes;
                  return (
                    <button
                      key={preset.minutes}
                      type="button"
                      onClick={() => setDuration(preset.minutes)}
                      aria-pressed={selected}
                      className={cn(
                        'rounded-lg border px-3 py-2 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                        selected
                          ? 'border-primary bg-primary/10 font-semibold text-foreground ring-1 ring-primary'
                          : 'border-border bg-background text-foreground hover:bg-accent hover:text-accent-foreground'
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <Input
                  id="snooze-custom-duration"
                  aria-label="Custom snooze duration in hours"
                  type="number"
                  min="0.25"
                  step="any"
                  value={customDuration}
                  onChange={e => setCustomDuration(e.target.value)}
                  placeholder="Hours"
                  className="w-28"
                />
                <Label
                  htmlFor="snooze-custom-duration"
                  className="text-sm font-normal text-muted-foreground"
                >
                  hours
                </Label>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="snooze-reason" className="block text-sm font-medium">
              Reason (Optional)
            </Label>
            <Textarea
              id="snooze-reason"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Why are you snoozing this incident?"
              rows={3}
              className="resize-y"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={isSubmitting}>
              {isSubmitting ? 'Snoozing...' : 'Snooze'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
