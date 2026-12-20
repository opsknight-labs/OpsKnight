'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/shadcn/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Badge } from '@/components/ui/shadcn/badge';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { ShieldAlert, Plus, Unlock, RotateCcw, Loader2, AlertCircle } from 'lucide-react';
import { SettingsSelect } from '@/components/settings/form-kit';
import { notify } from '@/lib/toast';

interface HoldItem {
  id: string;
  scopeType: 'USER' | 'INCIDENT' | 'PRIVACY_REQUEST';
  scopeId: string;
  reason: string;
  externalReference: string | null;
  status: 'ACTIVE' | 'EXPIRED' | 'RELEASED';
  createdById: string | null;
  releasedById: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  releasedAt: string | null;
  createdBy: { id: string; name: string; email: string } | null;
  releasedBy: { id: string; name: string; email: string } | null;
}

type HoldsPage = { holds?: HoldItem[]; nextCursor?: string | null };

export default function RetentionHoldsPanel() {
  const [holds, setHolds] = useState<HoldItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'EXPIRED' | 'RELEASED' | 'ALL'>(
    'ACTIVE'
  );
  const [scopeFilter, setScopeFilter] = useState<string>('ALL');

  // Create Modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createScopeType, setCreateScopeType] = useState<'USER' | 'INCIDENT' | 'PRIVACY_REQUEST'>(
    'USER'
  );
  const [createScopeId, setCreateScopeId] = useState('');
  const [createReason, setCreateReason] = useState('');
  const [createReference, setCreateReference] = useState('');
  const [createExpiresAt, setCreateExpiresAt] = useState('');
  const [creating, setCreating] = useState(false);

  // Release Modal state
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [selectedHold, setSelectedHold] = useState<HoldItem | null>(null);
  const [releasing, setReleasing] = useState(false);

  const requestGenRef = React.useRef(0);
  const abortControllerRef = React.useRef<AbortController | null>(null);

  const requestHolds = useCallback(
    (reset: boolean, cursorToUse?: string | null) => {
      if (reset && abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const generation = ++requestGenRef.current;

      const params = new URLSearchParams();
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (scopeFilter !== 'ALL') params.set('scopeType', scopeFilter);
      if (!reset && cursorToUse) params.set('cursor', cursorToUse);

      const response = fetch(`/api/compliance/retention-holds?${params.toString()}`, {
        signal: controller.signal,
      }).then(async res => {
        if (!res.ok) throw new Error('Failed to load retention holds');
        return (await res.json()) as HoldsPage;
      });
      return { generation, response };
    },
    [statusFilter, scopeFilter]
  );

  const applyHoldsPage = useCallback((generation: number, reset: boolean, data: HoldsPage) => {
    // Discard stale response if filter changed while request was in flight
    if (generation !== requestGenRef.current) return;

    if (reset) {
      setHolds(data.holds || []);
    } else {
      setHolds(prev => [...prev, ...(data.holds || [])]);
    }
    setNextCursor(data.nextCursor || null);
  }, []);

  const applyHoldsError = useCallback((generation: number, reset: boolean, err: unknown) => {
    if ((err as { name?: string })?.name === 'AbortError') return;
    if (generation !== requestGenRef.current) return;
    if (reset) {
      setHolds([]);
      setNextCursor(null);
    }
    notify.error(err instanceof Error ? err.message : 'Error loading retention holds');
  }, []);

  const finishHoldsRequest = useCallback((generation: number) => {
    if (generation === requestGenRef.current) {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  const fetchHolds = async (reset = true, cursorToUse?: string | null) => {
    const { generation, response } = requestHolds(reset, cursorToUse);
    if (reset) {
      setLoading(true);
    } else {
      setLoadingMore(true);
    }
    try {
      applyHoldsPage(generation, reset, await response);
    } catch (err: unknown) {
      applyHoldsError(generation, reset, err);
    } finally {
      finishHoldsRequest(generation);
    }
  };

  const [holdsFilterKey, setHoldsFilterKey] = useState({ statusFilter, scopeFilter });
  if (holdsFilterKey.statusFilter !== statusFilter || holdsFilterKey.scopeFilter !== scopeFilter) {
    setHoldsFilterKey({ statusFilter, scopeFilter });
    setLoading(true);
  }

  useEffect(() => {
    const { generation, response } = requestHolds(true);
    void response
      .then(
        data => applyHoldsPage(generation, true, data),
        (err: unknown) => applyHoldsError(generation, true, err)
      )
      .finally(() => finishHoldsRequest(generation));
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [requestHolds, applyHoldsPage, applyHoldsError, finishHoldsRequest]);

  const handleCreateHold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createScopeId.trim() || !createReason.trim()) {
      notify.error('Resource ID and Reason are required');
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/compliance/retention-holds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scopeType: createScopeType,
          scopeId: createScopeId.trim(),
          reason: createReason.trim(),
          externalReference: createReference.trim() || null,
          expiresAt: createExpiresAt ? new Date(createExpiresAt).toISOString() : null,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: { userMessage?: string };
      };
      if (!res.ok) {
        throw new Error(
          data.message || data.error?.userMessage || 'Failed to create retention hold'
        );
      }

      notify.success('Retention hold created successfully');
      setCreateOpen(false);
      setCreateScopeId('');
      setCreateReason('');
      setCreateReference('');
      setCreateExpiresAt('');
      fetchHolds();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to create hold');
    } finally {
      setCreating(false);
    }
  };

  const handleReleaseHold = async () => {
    if (!selectedHold) return;

    setReleasing(true);
    try {
      const res = await fetch(`/api/compliance/retention-holds/${selectedHold.id}/release`, {
        method: 'POST',
      });

      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: { userMessage?: string };
        wasAlreadyReleased?: boolean;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error?.userMessage || 'Failed to release hold');
      }

      notify.success(
        data.wasAlreadyReleased ? 'Hold was already released' : 'Retention hold released'
      );
      setReleaseOpen(false);
      setSelectedHold(null);
      fetchHolds();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to release hold');
    } finally {
      setReleasing(false);
    }
  };

  return (
    <div className="rounded-lg border border-border/70 bg-card p-6 shadow-2xs space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-muted-foreground" />
            <h3 className="text-base font-semibold text-foreground">Retention Holds</h3>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Active holds prevent specified resources from being purged during automated cleanup and
            block subject erasure.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchHolds()}
            disabled={loading}
            className="text-xs h-8"
          >
            <RotateCcw className={`h-3.5 w-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => setCreateOpen(true)}
            className="text-xs h-8 bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            Create Hold
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/50">
        <span className="text-xs font-medium text-muted-foreground mr-1">Status:</span>
        {(['ACTIVE', 'EXPIRED', 'RELEASED', 'ALL'] as const).map(st => (
          <Button
            key={st}
            variant={statusFilter === st ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={statusFilter === st}
            onClick={() => setStatusFilter(st)}
            className="text-xs h-7 px-2.5"
          >
            {st}
          </Button>
        ))}

        <div className="h-4 w-px bg-border/60 mx-2" />

        <span className="text-xs font-medium text-muted-foreground mr-1">Scope:</span>
        {['ALL', 'USER', 'INCIDENT', 'PRIVACY_REQUEST'].map(sc => (
          <Button
            key={sc}
            variant={scopeFilter === sc ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={scopeFilter === sc}
            onClick={() => setScopeFilter(sc)}
            className="text-xs h-7 px-2.5"
          >
            {sc}
          </Button>
        ))}
      </div>

      {/* Holds Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="text-2xs text-muted-foreground uppercase bg-muted/40 border-b border-border/60">
            <tr>
              <th className="px-3 py-2.5">Scope</th>
              <th className="px-3 py-2.5">Resource ID</th>
              <th className="px-3 py-2.5">Reason</th>
              <th className="px-3 py-2.5">Reference</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Created</th>
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {loading && holds.length === 0 ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={idx}>
                  <td colSpan={7} className="px-3 py-3">
                    {idx === 0 && <span className="sr-only">Loading retention holds</span>}
                    <div aria-hidden="true" className="grid grid-cols-7 items-center gap-3">
                      <Skeleton className="h-4 w-24" />
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-4 w-20" />
                      <Skeleton className="h-4 w-16" />
                      <Skeleton className="h-4 w-20" />
                      <Skeleton className="h-5 w-16 rounded-full" />
                      <Skeleton className="ml-auto h-7 w-16" />
                    </div>
                  </td>
                </tr>
              ))
            ) : holds.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                  No retention holds found for the selected filter.
                </td>
              </tr>
            ) : (
              holds.map(hold => (
                <tr key={hold.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-3 py-2.5 font-mono">
                    <Badge variant="outline" className="text-2xs">
                      {hold.scopeType}
                    </Badge>
                  </td>
                  <td className="px-3 py-2.5 font-mono font-medium">{hold.scopeId}</td>
                  <td
                    className="px-3 py-2.5 max-w-xs truncate text-foreground/90"
                    title={hold.reason}
                  >
                    {hold.reason}
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    {hold.externalReference || '—'}
                  </td>
                  <td className="px-3 py-2.5">
                    {hold.status === 'ACTIVE' && (
                      <Badge className="border-status-ok-border/30 bg-status-ok-soft dark:border-status-ok/35 dark:bg-status-ok/15 text-status-ok-deep dark:text-emerald-300 text-2xs">
                        ACTIVE
                      </Badge>
                    )}
                    {hold.status === 'EXPIRED' && (
                      <Badge variant="secondary" className="text-2xs">
                        EXPIRED
                      </Badge>
                    )}
                    {hold.status === 'RELEASED' && (
                      <Badge variant="outline" className="text-2xs text-muted-foreground">
                        RELEASED
                      </Badge>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground whitespace-nowrap">
                    {new Date(hold.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    {hold.status === 'ACTIVE' ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setSelectedHold(hold);
                          setReleaseOpen(true);
                        }}
                        className="h-7 px-2 text-status-critical-deep dark:text-rose-300 hover:text-status-critical-deep hover:bg-status-critical/10 text-xs"
                      >
                        <Unlock className="h-3 w-3 mr-1" />
                        Release
                      </Button>
                    ) : (
                      <span className="text-muted-foreground/60 text-2xs">No action</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        {nextCursor && (
          <div className="flex justify-center p-3 border-t border-border/40">
            <Button
              variant="outline"
              size="sm"
              onClick={() => fetchHolds(false, nextCursor)}
              disabled={loadingMore}
              className="text-xs"
            >
              {loadingMore ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  Loading more...
                </>
              ) : (
                'Load More Holds'
              )}
            </Button>
          </div>
        )}
      </div>

      {/* Create Modal */}
      <Dialog
        open={createOpen}
        onOpenChange={open => {
          if (!creating) setCreateOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Retention Hold</DialogTitle>
            <DialogDescription>
              Protect user, incident, or privacy records from automated retention cleanup.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateHold} className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <Label htmlFor="scopeType">Scope Type</Label>
              <SettingsSelect
                id="scopeType"
                value={createScopeType}
                onValueChange={next => setCreateScopeType(next as typeof createScopeType)}
                className="h-9 text-xs"
                options={[
                  { value: 'USER', label: 'User' },
                  { value: 'INCIDENT', label: 'Incident' },
                  { value: 'PRIVACY_REQUEST', label: 'Privacy Request' },
                ]}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="scopeId">Resource ID</Label>
              <Input
                id="scopeId"
                placeholder={
                  createScopeType === 'USER'
                    ? 'usr_...'
                    : createScopeType === 'INCIDENT'
                      ? 'inc_...'
                      : 'prv_...'
                }
                value={createScopeId}
                onChange={e => setCreateScopeId(e.target.value)}
                className="text-xs"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reason">Reason (Compliance Evidence)</Label>
              <Textarea
                id="reason"
                rows={3}
                placeholder="e.g. Legal investigation or pending litigation..."
                value={createReason}
                onChange={e => setCreateReason(e.target.value)}
                className="text-xs"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reference">External Reference (Optional)</Label>
              <Input
                id="reference"
                placeholder="LEGAL-431, AUDIT-2026-Q3..."
                value={createReference}
                onChange={e => setCreateReference(e.target.value)}
                className="text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="expiresAt">Expires At (Optional)</Label>
              <Input
                id="expiresAt"
                type="datetime-local"
                value={createExpiresAt}
                onChange={e => setCreateExpiresAt(e.target.value)}
                className="text-xs"
              />
              <p className="text-2xs text-muted-foreground">
                Leave blank for hold to remain active indefinitely until explicitly released.
              </p>
            </div>

            <DialogFooter className="border-t border-border/50 pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCreateOpen(false)}
                disabled={creating}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={creating}>
                {creating && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Create Hold
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Release Confirmation Dialog */}
      <AlertDialog
        open={releaseOpen && Boolean(selectedHold)}
        onOpenChange={open => {
          if (!open && !releasing) {
            setReleaseOpen(false);
            setSelectedHold(null);
          }
        }}
      >
        <AlertDialogContent className="sm:max-w-md">
          {selectedHold && (
            <>
              <AlertDialogHeader>
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 shrink-0 rounded-full border border-status-elevated-border/30 bg-status-elevated-soft p-2 text-status-elevated-deep dark:border-status-elevated/35 dark:bg-status-elevated/15 dark:text-amber-300">
                    <AlertCircle className="h-5 w-5" aria-hidden />
                  </div>
                  <div className="space-y-1 text-left">
                    <AlertDialogTitle className="text-base">
                      Release retention hold?
                    </AlertDialogTitle>
                    <AlertDialogDescription className="text-xs">
                      Releasing this hold will allow the resource to be cleaned up if it meets the
                      configured retention thresholds.
                    </AlertDialogDescription>
                  </div>
                </div>
              </AlertDialogHeader>

              <div className="space-y-1.5 rounded-lg bg-muted/40 p-3 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Scope:</span>
                  <span className="font-mono font-medium">{selectedHold.scopeType}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Resource ID:</span>
                  <span className="font-mono font-medium break-all">{selectedHold.scopeId}</span>
                </div>
                {selectedHold.externalReference && (
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Reference:</span>
                    <span className="font-medium">{selectedHold.externalReference}</span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Created:</span>
                  <span>{new Date(selectedHold.createdAt).toLocaleDateString()}</span>
                </div>
              </div>

              <p className="text-2xs text-muted-foreground">
                After release, this resource may become eligible for the organization&apos;s
                configured retention cleanup. The hold record itself is preserved as compliance
                evidence.
              </p>

              <AlertDialogFooter className="border-t border-border/50 pt-3">
                <AlertDialogCancel
                  disabled={releasing}
                  onClick={() => {
                    setReleaseOpen(false);
                    setSelectedHold(null);
                  }}
                >
                  Cancel
                </AlertDialogCancel>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={handleReleaseHold}
                  disabled={releasing}
                >
                  {releasing && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Release Hold
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
