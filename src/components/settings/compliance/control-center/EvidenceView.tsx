'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Card } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import { ShieldCheck, ShieldAlert, RefreshCw, Filter, Loader2, X } from 'lucide-react';
import type { ComplianceEvidenceRecord } from '@/lib/compliance/evidence/types';
import { SettingsSelect } from '@/components/settings/form-kit';
import { ComplianceEvidenceViewer } from '../ComplianceEvidenceViewer';

interface EvidenceViewProps {
  readonly initialControlFilter?: string | null;
  readonly onClearControlFilter?: () => void;
  readonly canReadEvidence?: boolean;
}

export function EvidenceView({
  initialControlFilter = null,
  onClearControlFilter,
  canReadEvidence = true,
}: EvidenceViewProps) {
  const [evidenceList, setEvidenceList] = useState<ComplianceEvidenceRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [integrityFilter, setIntegrityFilter] = useState<'ALL' | 'VALID' | 'MISMATCH'>('ALL');
  const [controlFilter, setControlFilter] = useState<string | null>(initialControlFilter);

  const [selectedEvidence, setSelectedEvidence] = useState<ComplianceEvidenceRecord | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is reset when the controlling inputs change
    setControlFilter(initialControlFilter);
  }, [initialControlFilter]);

  const fetchEvidence = useCallback(async () => {
    if (!canReadEvidence) return;
    setIsLoading(true);
    setError(null);
    try {
      const search = searchQuery.trim() ? `&search=${encodeURIComponent(searchQuery.trim())}` : '';
      const url = controlFilter
        ? `/api/compliance/controls/${controlFilter}/evidence?limit=50`
        : `/api/compliance/evidence?limit=50${search}`;
      const res = await fetch(url);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(
          json.error?.message || `HTTP ${res.status}: Failed to load evidence ledger`
        );
      }
      if (json.data?.evidence) {
        setEvidenceList(json.data.evidence);
        setNextCursor(json.data.nextCursor ?? null);
        setHasMore(Boolean(json.data.hasMore));
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to fetch evidence records');
    } finally {
      setIsLoading(false);
    }
  }, [controlFilter, canReadEvidence, searchQuery]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is reset when the controlling inputs change
    fetchEvidence();
  }, [fetchEvidence]);

  const loadMore = async () => {
    if (!nextCursor || isLoadingMore || !canReadEvidence) return;
    setIsLoadingMore(true);
    try {
      const url = controlFilter
        ? `/api/compliance/controls/${controlFilter}/evidence?limit=50&cursor=${encodeURIComponent(nextCursor)}`
        : `/api/compliance/evidence?limit=50&cursor=${encodeURIComponent(nextCursor)}${
            searchQuery.trim() ? `&search=${encodeURIComponent(searchQuery.trim())}` : ''
          }`;
      const res = await fetch(url);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error?.message || `HTTP ${res.status}: Failed to load more evidence`);
      }
      if (json.data?.evidence) {
        setEvidenceList(prev => [...prev, ...json.data.evidence]);
        setNextCursor(json.data.nextCursor ?? null);
        setHasMore(Boolean(json.data.hasMore));
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load more evidence');
    } finally {
      setIsLoadingMore(false);
    }
  };

  const filteredEvidence = useMemo(() => {
    return evidenceList.filter(item => {
      // Search
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesTitle = item.title.toLowerCase().includes(q);
        const matchesCollector = item.collectorId.toLowerCase().includes(q);
        const matchesHash = item.contentHash.toLowerCase().includes(q);
        const matchesControl = item.controlId.toLowerCase().includes(q);
        const matchesDesc = item.description?.toLowerCase().includes(q);
        if (!matchesTitle && !matchesCollector && !matchesHash && !matchesControl && !matchesDesc) {
          return false;
        }
      }

      // Type
      if (typeFilter !== 'ALL' && item.type !== typeFilter) {
        return false;
      }

      // Integrity
      if (integrityFilter === 'VALID' && !item.integrityValid) return false;
      if (integrityFilter === 'MISMATCH' && item.integrityValid) return false;

      return true;
    });
  }, [evidenceList, searchQuery, typeFilter, integrityFilter]);

  if (!canReadEvidence) {
    return (
      <Card className="p-8 text-center border-dashed">
        <p className="text-xs text-muted-foreground">
          You do not have permission to inspect compliance evidence snapshots. Requires{' '}
          <code>COMPLIANCE_EVIDENCE_READ</code>.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Error alert banner with retry */}
      {error && (
        <div className="flex items-center justify-between p-3.5 rounded-lg border border-status-critical-border/25 bg-status-critical-soft dark:border-status-critical/35 dark:bg-status-critical/15 text-status-critical-deep dark:text-rose-300 text-xs">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchEvidence}
            className="h-7 text-xs border-status-critical-border/30 hover:bg-status-critical/10"
          >
            Retry
          </Button>
        </div>
      )}

      {/* Control Filter Alert if set */}
      {controlFilter && (
        <div className="flex items-center justify-between p-3 rounded-lg border border-border bg-muted text-ink-600 text-xs">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 shrink-0" />
            <span>
              Filtered to evidence supporting control <strong>{controlFilter}</strong>
            </span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setControlFilter(null);
              if (onClearControlFilter) onClearControlFilter();
            }}
            className="h-6 text-xs px-2 gap-1"
          >
            <X className="h-3 w-3" />
            <span>Show All Controls</span>
          </Button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 p-3.5 rounded-lg border bg-card">
        <div className="relative flex-1">
          <Input
            aria-label="Search evidence"
            placeholder="Search by title, control ID, collector, or SHA-256 hash..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="text-xs h-9 bg-background/80"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Type Filter */}
          <SettingsSelect
            value={typeFilter}
            onValueChange={setTypeFilter}
            aria-label="Filter evidence by type"
            className="h-9 text-xs font-medium sm:w-[180px]"
            options={[
              { value: 'ALL', label: 'All Types' },
              { value: 'VERIFICATION_RESULT', label: 'Verification Result' },
              { value: 'CONFIGURATION_SNAPSHOT', label: 'Config Snapshot' },
              { value: 'SYSTEM_STATE', label: 'System State' },
              { value: 'CAPABILITY_CHECK', label: 'Capability Check' },
              { value: 'EXECUTION_SUMMARY', label: 'Execution Summary' },
              { value: 'EVALUATION_FAILURE', label: 'Evaluation Failure' },
            ]}
          />

          {/* Integrity Filter */}
          <SettingsSelect
            value={integrityFilter}
            onValueChange={next => setIntegrityFilter(next as 'ALL' | 'VALID' | 'MISMATCH')}
            aria-label="Filter evidence by cryptographic integrity"
            className="h-9 text-xs font-medium sm:w-[155px]"
            options={[
              { value: 'ALL', label: 'All Integrity' },
              { value: 'VALID', label: 'Verified Only' },
              { value: 'MISMATCH', label: 'Mismatches Only' },
            ]}
          />

          {/* Refresh */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchEvidence()}
            disabled={isLoading}
            className="h-9 text-xs px-3"
            title="Refresh Evidence Ledger"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Ledger Header */}
      <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
        <span>Showing {filteredEvidence.length} evidence record(s)</span>
        <span className="text-2xs">Integrity checked using canonical SHA-256 digests</span>
      </div>

      {/* Evidence Table / List */}
      {isLoading && evidenceList.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
          <p className="text-xs">Loading evidence ledger...</p>
        </div>
      ) : filteredEvidence.length === 0 ? (
        <Card className="p-8 text-center border-dashed">
          <p className="text-sm text-muted-foreground">
            No evidence records match the selected filters.
          </p>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {filteredEvidence.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedEvidence(item)}
              className="w-full text-left p-3.5 rounded-lg border border-border/80 bg-card hover:border-primary/40 hover:bg-muted/30 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring transition-all cursor-pointer flex flex-col md:flex-row md:items-center justify-between gap-3 group"
            >
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-foreground bg-muted/60 px-2 py-0.5 rounded border border-border/60">
                    {item.controlId}
                  </span>
                  <Badge variant="outline" className="text-2xs py-0">
                    {item.type}
                  </Badge>
                  <span className="font-mono text-2xs text-muted-foreground">
                    collector: {item.collectorId} v{item.collectorVersion}
                  </span>
                </div>

                <h4 className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors">
                  {item.title}
                </h4>

                {item.description && (
                  <p className="text-xs text-muted-foreground line-clamp-1">{item.description}</p>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1 text-2xs text-muted-foreground">
                  <span>Collected: {new Date(item.collectedAt).toLocaleString()}</span>
                  <span>•</span>
                  <span className="font-mono truncate max-w-xs">
                    SHA-256: {item.contentHash.slice(0, 16)}...
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0 self-end md:self-center">
                {item.integrityValid ? (
                  <Badge
                    variant="outline"
                    className="border-status-ok-border/30 bg-status-ok-soft dark:border-status-ok/35 dark:bg-status-ok/15 text-status-ok-deep dark:text-emerald-300 font-semibold text-xs gap-1 py-1 px-2"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Verified</span>
                  </Badge>
                ) : (
                  <Badge
                    variant="destructive"
                    className="border-status-critical-border/25 bg-status-critical-soft dark:border-status-critical/35 dark:bg-status-critical/15 text-status-critical-deep dark:text-rose-300 font-semibold text-xs gap-1 py-1 px-2"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Integrity Mismatch</span>
                  </Badge>
                )}

                <span className="inline-flex h-8 items-center justify-center rounded-md border border-input bg-background px-3 text-xs font-medium shadow-2xs group-hover:bg-accent group-hover:text-accent-foreground transition-colors">
                  Inspect
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Pagination Load More */}
      {hasMore && (
        <div className="flex justify-center pt-2">
          <Button
            variant="outline"
            size="sm"
            onClick={loadMore}
            disabled={isLoadingMore}
            className="text-xs gap-1.5"
          >
            {isLoadingMore && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>Load More Records</span>
          </Button>
        </div>
      )}

      {/* Detailed Modal Viewer */}
      <ComplianceEvidenceViewer
        evidence={selectedEvidence}
        isOpen={Boolean(selectedEvidence)}
        onClose={() => setSelectedEvidence(null)}
      />
    </div>
  );
}
