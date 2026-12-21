'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Archive, RotateCcw } from 'lucide-react';
import { setPolicyArchived } from '@/app/(app)/policies/actions';
import { Button } from '@/components/ui/shadcn/button';
import { useHydrated } from '@/hooks/useHydrated';

export default function PolicyArchiveControl({
  policyId,
  archived,
  blocked,
}: {
  policyId: string;
  archived: boolean;
  blocked: boolean;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const isBlocked = !archived && blocked;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          disabled={!hydrated || pending || isBlocked}
          onClick={() => {
            setError(null);
            startTransition(async () => {
              try {
                const result = await setPolicyArchived(policyId, !archived);
                if (!result.ok) {
                  setError(result.error);
                  return;
                }
                router.refresh();
              } catch {
                setError('Unable to change the policy. Check your permissions and try again.');
              }
            });
          }}
          className="h-8 gap-1.5 text-xs"
        >
          {archived ? (
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {pending ? 'Saving…' : archived ? 'Restore policy' : 'Archive policy'}
        </Button>

        {isBlocked && (
          <p className="text-xs text-muted-foreground">
            Reassign linked services and active automation versions before archiving.
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
