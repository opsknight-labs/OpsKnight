'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Key,
  ShieldCheck,
  RefreshCw,
  Play,
  Eye,
  AlertTriangle,
  CheckCircle2,
  Clock,
  StopCircle,
} from 'lucide-react';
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
import { Badge } from '@/components/ui/shadcn/badge';
import { cn } from '@/lib/utils';
import { KeyRetirementReport } from '@/lib/encryption/types';
import { toneClasses } from '@/components/patterns';

interface KeyringMetadata {
  activeKeyId: string | null;
  keys: Array<{ id: string; source: string; isActive: boolean }>;
  totalKeys: number;
  hasLegacyDbKey: boolean;
}

interface RunTargetState {
  id: string;
  targetId: string;
  status: string;
  totalCount: number;
  processedCount: number;
  migratedCount: number;
  errorCount: number;
  conflictCount: number;
  keysDetected: Record<string, number> | null;
  inspectionStats?: {
    currentV3?: number;
    oldKeyV3?: number;
    legacyV2?: number;
    legacyV1?: number;
    plaintext?: number;
    unavailableKey?: number;
    ambiguous?: number;
    unreadable?: number;
    empty?: number;
  } | null;
}

interface EncryptionRun {
  id: string;
  mode: 'PREVIEW' | 'MIGRATE' | 'VERIFY';
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  registryFingerprint: string;
  activeKeyId: string | null;
  totalRecords: number;
  processedRecords: number;
  migratedRecords: number;
  errorRecords: number;
  skippedRecords: number;
  conflictRecords: number;
  safeForDatabaseKeyRetirement: string[] | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  isOrphaned?: boolean;
  orphanReason?: string | null;
  targetStates?: RunTargetState[];
  initiatedBy?: { id: string; name: string | null; email: string } | null;
}

export interface EncryptionMigrationPanelProps {
  readonly canManageEncryption?: boolean;
}

export function EncryptionMigrationPanel({
  canManageEncryption = true,
}: EncryptionMigrationPanelProps) {
  const [loading, setLoading] = useState(true);
  const [keyring, setKeyring] = useState<KeyringMetadata | null>(null);
  const [activeRun, setActiveRun] = useState<EncryptionRun | null>(null);
  const [recentRuns, setRecentRuns] = useState<EncryptionRun[]>([]);
  const [retirementReport, setRetirementReport] = useState<KeyRetirementReport | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedRun, setSelectedRun] = useState<EncryptionRun | null>(null);
  const [confirmMigrateModal, setConfirmMigrateModal] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/compliance/encryption/status');
      if (res.ok) {
        const data = await res.json();
        setKeyring(data.keyring);
        setActiveRun(data.activeRun);
      } else {
        setActionError('Failed to load encryption status.');
      }
    } catch (err) {
      console.error('Failed to load encryption status', err);
      setActionError('Failed to load encryption status.');
    }
  }, []);

  const fetchRetirementReadiness = useCallback(async () => {
    try {
      const res = await fetch('/api/compliance/encryption/retirement-readiness');
      if (res.ok) {
        const data = await res.json();
        setRetirementReport(data.report);
      } else {
        setActionError('Failed to load key retirement readiness.');
      }
    } catch (err) {
      console.error('Failed to load retirement readiness', err);
      setActionError('Failed to load key retirement readiness.');
    }
  }, []);

  const fetchRuns = useCallback(async () => {
    try {
      const res = await fetch('/api/compliance/encryption/runs?limit=10');
      if (res.ok) {
        const data = await res.json();
        setRecentRuns(data.runs);
      } else {
        setActionError('Failed to load encryption migration runs.');
      }
    } catch (err) {
      console.error('Failed to load encryption runs', err);
      setActionError('Failed to load encryption migration runs.');
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setActionError(null);
    setLoading(true);
    await Promise.all([fetchStatus(), fetchRetirementReadiness(), fetchRuns()]);
    setLoading(false);
  }, [fetchStatus, fetchRetirementReadiness, fetchRuns]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is reset when the controlling inputs change
    refreshAll();
  }, [refreshAll]);

  // Polling when active run is running
  useEffect(() => {
    if (!activeRun || (activeRun.status !== 'RUNNING' && activeRun.status !== 'PENDING')) {
      return;
    }

    const interval = setInterval(async () => {
      await fetchStatus();
      await fetchRuns();
      await fetchRetirementReadiness();
    }, 2500);

    return () => clearInterval(interval);
  }, [activeRun, fetchStatus, fetchRuns, fetchRetirementReadiness]);

  const handleStartRun = async (mode: 'PREVIEW' | 'MIGRATE' | 'VERIFY') => {
    setActionError(null);
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/compliance/encryption/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errData.message || `Failed to start ${mode} run`);
      }

      setConfirmMigrateModal(false);
      await refreshAll();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelRun = async (runId: string) => {
    setActionError(null);
    try {
      const res = await fetch(`/api/compliance/encryption/runs/${runId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      });

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errData.message || 'Failed to cancel run');
      }

      await refreshAll();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Cancel failed');
    }
  };

  const viewRunDetails = async (runId: string) => {
    setActionError(null);
    try {
      const res = await fetch(`/api/compliance/encryption/runs/${runId}`);
      if (res.ok) {
        const data = await res.json();
        setSelectedRun(data.run);
      } else {
        setActionError('Failed to load run details.');
      }
    } catch (err) {
      console.error('Failed to load run details', err);
      setActionError('Failed to load run details.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Scope Disclaimer Alert */}
      <div className="rounded-lg border border-border/70 bg-card p-4 shadow-2xs">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary">
            <Key className="h-5 w-5" />
          </div>
          <div className="flex-1 space-y-1">
            <h3 className="text-sm font-semibold text-foreground">
              Database Encryption Migration &amp; Key-Retirement Readiness
            </h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              OpsKnight migrates secrets to authenticated AES-256-GCM (v3 envelope) using atomic
              Compare-And-Swap (CAS) and verifies database readiness before operators retire legacy
              keys.
              <strong>
                {' '}
                OpsKnight does not manage external KMS, edit secrets files, or delete master keys.
              </strong>
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={refreshAll}
            disabled={loading}
            className="gap-1.5 h-8 text-xs"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            Refresh
          </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive flex items-center gap-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Top 2-Column: Keyring Overview & Key Retirement Readiness */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Card 1: Keyring Overview */}
        <div className="rounded-lg border border-border/70 bg-card p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Key className="h-4 w-4 text-primary" />
              <h4 className="text-sm font-semibold text-foreground">Active Encryption Keyring</h4>
            </div>
            <Badge variant="outline" className="text-xs">
              {keyring?.totalKeys || 0} configured keys
            </Badge>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-border/40">
              <span className="text-muted-foreground">Active Primary Key ID</span>
              <span className="font-mono font-semibold text-foreground">
                {keyring?.activeKeyId ? (
                  <span className="text-status-ok-deep dark:text-emerald-300">
                    {keyring.activeKeyId} (Active Writes)
                  </span>
                ) : (
                  <span className="text-destructive">None Configured</span>
                )}
              </span>
            </div>

            <div className="space-y-1.5 pt-1">
              <span className="text-muted-foreground block">Keyring Inventory:</span>
              <div className="flex flex-wrap gap-2">
                {keyring?.keys.map(k => (
                  <Badge
                    key={k.id}
                    variant={k.isActive ? 'default' : 'secondary'}
                    className={cn(
                      'text-xs font-mono py-1 px-2.5',
                      k.isActive && 'bg-status-ok-deep text-white hover:bg-status-ok-deep/90'
                    )}
                  >
                    {k.id} {k.isActive ? '★ active' : '• fallback reader'}
                  </Badge>
                ))}
              </div>
            </div>

            <p className="text-2xs text-muted-foreground pt-2">
              Ciphertext is written with AES-256-GCM v3 envelope. Legacy v1/v2 AES-CBC ciphertext
              remains decryptable during overlapping key migrations.
            </p>
          </div>
        </div>

        {/* Card 2: Key Retirement Readiness Assessment */}
        <div className="rounded-lg border border-border/70 bg-card p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <h4 className="text-sm font-semibold text-foreground">Key-Retirement Readiness</h4>
            </div>
            {retirementReport?.verifiedRunId ? (
              <Badge className="border-status-ok-border/30 bg-status-ok-soft dark:border-status-ok/35 dark:bg-status-ok/15 text-status-ok-deep dark:text-emerald-300 text-xs">
                Verified Scan Active
              </Badge>
            ) : (
              <Badge variant="outline" className="text-muted-foreground text-xs">
                Verification Required
              </Badge>
            )}
          </div>

          <div className="space-y-2 text-xs">
            {retirementReport?.assessments && retirementReport.assessments.length > 0 ? (
              retirementReport.assessments.map(a => (
                <div
                  key={a.keyId}
                  className="rounded-lg border border-border/60 bg-muted/20 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-medium text-foreground">Key: {a.keyId}</span>
                    {a.status === 'DATABASE_READY_FOR_RETIREMENT' && (
                      <Badge className="border-status-ok-border/30 bg-status-ok-soft dark:border-status-ok/35 dark:bg-status-ok/15 text-status-ok-deep dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3 mr-1" /> Ready for Operator Retirement
                      </Badge>
                    )}
                    {a.status === 'ACTIVE_REFERENCES_EXIST' && (
                      <Badge className="border-status-elevated-border/30 bg-status-elevated-soft dark:border-status-elevated/35 dark:bg-status-elevated/15 text-status-elevated-deep dark:text-amber-300">
                        <AlertTriangle className="h-3 w-3 mr-1" /> {a.remainingReferences} secrets
                        remain
                      </Badge>
                    )}
                    {a.status === 'ACTIVE_KEY' && (
                      <Badge variant="outline" className="text-muted-foreground">
                        Active Key
                      </Badge>
                    )}
                    {a.status === 'UNVERIFIED' && (
                      <Badge variant="secondary" className="text-muted-foreground">
                        Unverified
                      </Badge>
                    )}
                    {a.status === 'UNRESOLVED_RECORDS_EXIST' && (
                      <Badge className="border-status-critical-border/25 bg-status-critical-soft dark:border-status-critical/35 dark:bg-status-critical/15 text-status-critical-deep dark:text-rose-300">
                        <AlertTriangle className="h-3 w-3 mr-1" /> Blocked — unresolved records
                      </Badge>
                    )}
                  </div>
                  <p className="text-2xs text-muted-foreground">{a.message}</p>
                  <p className="text-2xs text-foreground font-medium pt-0.5">{a.guidance}</p>
                </div>
              ))
            ) : (
              <p className="text-muted-foreground text-xs py-2">
                No retirement assessments available. Run an Encryption Verification scan to assess
                readiness.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Active Run Banner (if running or queued) */}
      {activeRun && (activeRun.status === 'RUNNING' || activeRun.status === 'PENDING') && (
        <div
          className={cn(
            'rounded-lg border p-4 shadow-2xs space-y-3',
            activeRun.isOrphaned
              ? 'border-status-elevated-border/30 bg-status-elevated-soft dark:border-status-elevated/35 dark:bg-status-elevated/15'
              : 'border-primary/40 bg-primary/5'
          )}
        >
          {activeRun.isOrphaned && (
            <div className="flex items-center gap-2 text-status-elevated-deep dark:text-amber-300 border-status-elevated-border/30 text-xs font-semibold pb-1 border-b">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {activeRun.orphanReason ||
                  'Run appears orphaned: no active background job found after lease threshold.'}
              </span>
            </div>
          )}

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {activeRun.status === 'PENDING' ? (
                <Clock className="h-4 w-4 text-status-elevated-deep dark:text-amber-300 animate-pulse" />
              ) : (
                <RefreshCw className="h-4 w-4 animate-spin text-primary" />
              )}
              <span className="text-sm font-semibold text-foreground">
                {activeRun.mode} Run:{' '}
                {activeRun.status === 'PENDING' ? 'Queued (Waiting for worker...)' : 'In Progress'}{' '}
                ({activeRun.id})
              </span>
            </div>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => handleCancelRun(activeRun.id)}
              disabled={!canManageEncryption || isSubmitting}
              className="gap-1.5 h-7 text-xs"
            >
              <StopCircle className="h-3.5 w-3.5" />
              {activeRun.isOrphaned ? 'Recover / Cancel Run' : 'Cancel Run'}
            </Button>
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-muted-foreground">
              <span>Progress</span>
              <span>
                {activeRun.processedRecords} / {activeRun.totalRecords || '?'} records
              </span>
            </div>
            <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
              <div
                className="bg-primary h-2 rounded-full transition-all duration-300"
                style={{
                  width: `${
                    activeRun.totalRecords > 0
                      ? Math.min(
                          100,
                          Math.round((activeRun.processedRecords / activeRun.totalRecords) * 100)
                        )
                      : activeRun.status === 'PENDING'
                        ? 10
                        : 50
                  }%`,
                }}
              />
            </div>
            <div className="flex gap-4 pt-1 text-2xs text-muted-foreground">
              <span>
                Migrated: <strong className="text-foreground">{activeRun.migratedRecords}</strong>
              </span>
              <span>
                Conflicts: <strong className="text-foreground">{activeRun.conflictRecords}</strong>
              </span>
              <span>
                Errors: <strong className="text-foreground">{activeRun.errorRecords}</strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Control Actions Bar */}
      <div className="rounded-lg border border-border/70 bg-card p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-xs font-semibold text-foreground uppercase tracking-wider">
            Controlled Migration Operations
          </h4>
          <p className="text-xs text-muted-foreground">
            Execute preview inspection, CAS database migration, or fresh verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!canManageEncryption && (
            <Badge variant="outline" className="text-2xs text-muted-foreground border-border/80">
              Requires ENCRYPTION_MANAGE
            </Badge>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={() => handleStartRun('PREVIEW')}
            disabled={
              !canManageEncryption ||
              isSubmitting ||
              activeRun?.status === 'RUNNING' ||
              activeRun?.status === 'PENDING'
            }
            className="gap-1.5 h-8 text-xs font-medium"
          >
            <Eye className="h-3.5 w-3.5 text-muted-foreground" />
            Preview Impact
            <span className="text-2xs text-muted-foreground font-mono ml-0.5">(Read-Only)</span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => handleStartRun('VERIFY')}
            disabled={
              !canManageEncryption ||
              isSubmitting ||
              activeRun?.status === 'RUNNING' ||
              activeRun?.status === 'PENDING'
            }
            className="gap-1.5 h-8 text-xs font-medium"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-status-ok-deep dark:text-emerald-300" />
            Verify Integrity
            <span className="text-2xs text-muted-foreground font-mono ml-0.5">(Read-Only)</span>
          </Button>

          <Button
            variant="default"
            size="sm"
            onClick={() => setConfirmMigrateModal(true)}
            disabled={
              !canManageEncryption ||
              isSubmitting ||
              activeRun?.status === 'RUNNING' ||
              activeRun?.status === 'PENDING'
            }
            className="gap-1.5 h-8 text-xs font-medium bg-primary hover:bg-primary/90"
          >
            <Play className="h-3.5 w-3.5" />
            Start Migration (CAS)
          </Button>
        </div>
      </div>

      {/* Confirmation Modal for MIGRATE */}
      <AlertDialog
        open={confirmMigrateModal}
        onOpenChange={open => {
          if (!isSubmitting) setConfirmMigrateModal(open);
        }}
      >
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <div className="flex items-center gap-3 text-foreground">
              <div className="rounded-lg bg-primary/10 p-2 text-primary">
                <Key className="h-5 w-5" aria-hidden />
              </div>
              <div className="text-left">
                <AlertDialogTitle className="text-sm font-semibold">
                  Confirm Encryption Migration
                </AlertDialogTitle>
                <AlertDialogDescription className="text-xs">
                  Atomic re-encryption to active key
                </AlertDialogDescription>
              </div>
            </div>
          </AlertDialogHeader>

          <p className="text-xs leading-relaxed text-muted-foreground">
            This will re-encrypt all eligible legacy (v1/v2) and old-key (v3) secrets across
            registered database fields to the active key{' '}
            <strong className="text-foreground">({keyring?.activeKeyId})</strong> using
            Compare-And-Swap (CAS) protection against concurrent credential updates.
          </p>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSubmitting}>Cancel</AlertDialogCancel>
            <Button
              variant="default"
              size="sm"
              onClick={() => handleStartRun('MIGRATE')}
              disabled={isSubmitting}
              className="h-9 text-xs"
            >
              {isSubmitting ? 'Starting...' : 'Confirm & Start Migration'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Recent Runs History */}
      <div className="rounded-lg border border-border/70 bg-card shadow-2xs overflow-hidden">
        <div className="px-5 py-4 border-b border-border/60 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary" />
            <h4 className="text-sm font-semibold text-foreground">Encryption Migration Runs</h4>
          </div>
          <span className="text-xs text-muted-foreground">Latest 10 executions</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/40 text-muted-foreground uppercase text-2xs tracking-wider border-b border-border/40">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Run ID</th>
                <th className="py-2.5 px-4 font-semibold">Mode</th>
                <th className="py-2.5 px-4 font-semibold">Status</th>
                <th className="py-2.5 px-4 font-semibold">Processed</th>
                <th className="py-2.5 px-4 font-semibold">Migrated</th>
                <th className="py-2.5 px-4 font-semibold">Conflicts</th>
                <th className="py-2.5 px-4 font-semibold">Errors</th>
                <th className="py-2.5 px-4 font-semibold">Created At</th>
                <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/30">
              {recentRuns.length > 0 ? (
                recentRuns.map(run => (
                  <tr key={run.id} className="hover:bg-muted/20 transition-colors">
                    <td className="py-3 px-4 font-mono font-medium text-foreground">
                      {run.id.slice(0, 10)}...
                    </td>
                    <td className="py-3 px-4">
                      <Badge variant="outline" className="font-semibold text-2xs">
                        {run.mode}
                      </Badge>
                    </td>
                    <td className="py-3 px-4">
                      <Badge
                        className={cn(
                          'text-2xs font-semibold',
                          run.status === 'COMPLETED' && toneClasses('ok').soft,
                          run.status === 'RUNNING' &&
                            'border-primary/30 bg-primary/10 text-primary animate-pulse',
                          run.status === 'FAILED' && toneClasses('critical').soft,
                          run.status === 'CANCELLED' &&
                            'border-border bg-muted text-muted-foreground'
                        )}
                      >
                        {run.status}
                      </Badge>
                    </td>
                    <td className="py-3 px-4 font-mono">
                      {run.processedRecords} / {run.totalRecords}
                    </td>
                    <td className="py-3 px-4 font-mono text-status-ok-deep dark:text-emerald-300 font-medium">
                      {run.migratedRecords}
                    </td>
                    <td className="py-3 px-4 font-mono text-status-elevated-deep dark:text-amber-300 font-medium">
                      {run.conflictRecords}
                    </td>
                    <td className="py-3 px-4 font-mono text-status-critical-deep dark:text-rose-300 font-medium">
                      {run.errorRecords}
                    </td>
                    <td className="py-3 px-4 text-muted-foreground">
                      {new Date(run.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => viewRunDetails(run.id)}
                        className="h-7 text-xs"
                      >
                        Details
                      </Button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={9} className="text-center py-6 text-muted-foreground">
                    No encryption migration runs recorded yet. Click &quot;Preview Impact&quot; to
                    begin.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Run Details Modal */}
      <Dialog
        open={Boolean(selectedRun)}
        onOpenChange={open => {
          if (!open) setSelectedRun(null);
        }}
      >
        <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
          {selectedRun && (
            <>
              <DialogHeader className="border-b border-border/50 pb-3">
                <DialogTitle className="text-sm font-semibold">
                  Run Details: {selectedRun.id}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Mode: {selectedRun.mode} · Status: {selectedRun.status}
                </DialogDescription>
              </DialogHeader>

              <div className="flex-1 overflow-y-auto space-y-4 text-xs">
                <div className="grid grid-cols-1 gap-3 rounded-lg border border-border/40 bg-muted/20 p-3 sm:grid-cols-3">
                  <div>
                    <span className="text-muted-foreground block text-2xs">Fingerprint</span>
                    <span className="font-mono text-2xs truncate block">
                      {selectedRun.registryFingerprint.slice(0, 16)}...
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-2xs">Active Key</span>
                    <span className="font-mono">{selectedRun.activeKeyId || 'none'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-2xs">
                      Safe for Retirement
                    </span>
                    <span className="font-mono text-status-ok-deep dark:text-emerald-300">
                      {selectedRun.safeForDatabaseKeyRetirement &&
                      selectedRun.safeForDatabaseKeyRetirement.length > 0
                        ? selectedRun.safeForDatabaseKeyRetirement.join(', ')
                        : 'None'}
                    </span>
                  </div>
                </div>

                {/* Preview Impact Summary Counters */}
                {(() => {
                  let currentV3 = 0;
                  let oldKeyV3 = 0;
                  let legacyV2 = 0;
                  let legacyV1 = 0;
                  let plaintext = 0;
                  let errorTotal = 0;

                  for (const t of selectedRun.targetStates || []) {
                    const s = t.inspectionStats;
                    if (s) {
                      currentV3 += s.currentV3 || 0;
                      oldKeyV3 += s.oldKeyV3 || 0;
                      legacyV2 += s.legacyV2 || 0;
                      legacyV1 += s.legacyV1 || 0;
                      plaintext += s.plaintext || 0;
                      errorTotal +=
                        (s.unavailableKey || 0) + (s.ambiguous || 0) + (s.unreadable || 0);
                    } else {
                      errorTotal += t.errorCount || 0;
                    }
                  }
                  const migrationCandidates = oldKeyV3 + legacyV2 + legacyV1 + plaintext;
                  const blockingIssues = errorTotal;

                  return (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div className="rounded-lg border border-status-elevated-border/30 bg-status-elevated-soft dark:border-status-elevated/35 dark:bg-status-elevated/15 p-2.5 text-center">
                        <span className="text-2xs uppercase font-semibold text-status-elevated-deep dark:text-amber-300 block">
                          Migration Candidates
                        </span>
                        <span className="text-base font-bold text-status-elevated-deep dark:text-amber-300 font-mono">
                          {migrationCandidates}
                        </span>
                      </div>
                      <div className="rounded-lg border border-status-ok-border/30 bg-status-ok-soft dark:border-status-ok/35 dark:bg-status-ok/15 p-2.5 text-center">
                        <span className="text-2xs uppercase font-semibold text-status-ok-deep dark:text-emerald-300 block">
                          Already Current
                        </span>
                        <span className="text-base font-bold text-status-ok-deep dark:text-emerald-300 font-mono">
                          {currentV3}
                        </span>
                      </div>
                      <div className="rounded-lg border border-status-info-border/25 bg-status-info-soft dark:border-status-info/35 dark:bg-status-info/15 p-2.5 text-center">
                        <span className="text-2xs uppercase font-semibold text-status-info-deep dark:text-blue-300 block">
                          Legacy Plaintext
                        </span>
                        <span className="text-base font-bold text-status-info-deep dark:text-blue-300 font-mono">
                          {plaintext}
                        </span>
                      </div>
                      <div className="rounded-lg border border-status-critical-border/25 bg-status-critical-soft dark:border-status-critical/35 dark:bg-status-critical/15 p-2.5 text-center">
                        <span className="text-2xs uppercase font-semibold text-status-critical-deep dark:text-rose-300 block">
                          Blocking Issues
                        </span>
                        <span className="text-base font-bold text-status-critical-deep dark:text-rose-300 font-mono">
                          {blockingIssues}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                <div>
                  <h5 className="font-semibold text-xs text-foreground mb-2">
                    {selectedRun.mode === 'MIGRATE'
                      ? 'Migration Target Progress'
                      : 'Target Format Breakdown'}
                  </h5>
                  <div className="overflow-x-auto rounded-lg border border-border/60">
                    <table className="w-full text-left text-2xs">
                      <thead className="bg-muted/40 text-muted-foreground border-b border-border/40">
                        <tr>
                          <th className="py-2 px-3 font-semibold">Target ID</th>
                          {selectedRun.mode === 'MIGRATE' ? (
                            <>
                              <th className="py-2 px-3 font-semibold text-right">Processed</th>
                              <th className="py-2 px-3 font-semibold text-right">Migrated</th>
                              <th className="py-2 px-3 font-semibold text-right">Conflicts</th>
                              <th className="py-2 px-3 font-semibold text-right">Errors</th>
                            </>
                          ) : (
                            <>
                              <th className="py-2 px-3 font-semibold text-right">Current</th>
                              <th className="py-2 px-3 font-semibold text-right">Old Key</th>
                              <th className="py-2 px-3 font-semibold text-right">v2</th>
                              <th className="py-2 px-3 font-semibold text-right">v1</th>
                              <th className="py-2 px-3 font-semibold text-right">Plaintext</th>
                              <th className="py-2 px-3 font-semibold text-right">Errors</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/30">
                        {selectedRun.targetStates?.map(t => {
                          const s = t.inspectionStats;
                          return (
                            <tr key={t.id}>
                              <td className="py-2 px-3 font-mono font-medium">{t.targetId}</td>
                              {selectedRun.mode === 'MIGRATE' ? (
                                <>
                                  <td className="py-2 px-3 font-mono text-right">
                                    {t.processedCount}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-right text-status-ok-deep dark:text-emerald-300">
                                    {t.migratedCount}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-right text-status-elevated-deep dark:text-amber-300">
                                    {t.conflictCount}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-right text-status-critical-deep dark:text-rose-300">
                                    {t.errorCount}
                                  </td>
                                </>
                              ) : (
                                <>
                                  <td className="py-2 px-3 font-mono text-right text-status-ok-deep dark:text-emerald-300">
                                    {s?.currentV3 ?? 0}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-right text-status-elevated-deep dark:text-amber-300">
                                    {s?.oldKeyV3 ?? 0}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-right text-muted-foreground">
                                    {s?.legacyV2 ?? 0}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-right text-muted-foreground">
                                    {s?.legacyV1 ?? 0}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-right text-status-info-deep dark:text-blue-300">
                                    {s?.plaintext ?? 0}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-right text-status-critical-deep dark:text-rose-300">
                                    {s
                                      ? (s.unavailableKey ?? 0) +
                                        (s.ambiguous ?? 0) +
                                        (s.unreadable ?? 0)
                                      : t.errorCount}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <DialogFooter className="border-t border-border/50 pt-3">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedRun(null)}
                  className="h-8 text-xs"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
