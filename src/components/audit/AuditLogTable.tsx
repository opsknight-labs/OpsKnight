'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/shadcn/table';
import { Button } from '@/components/ui/shadcn/button';
import UserAvatar from '@/components/UserAvatar';
import { cn } from '@/lib/utils';
import AuditActionBadge from './AuditActionBadge';
import AuditDetailModal, { getEntityHref, AuditLogEntry } from './AuditDetailModal';
import { EmptyState, TruncatedText } from '@/components/patterns';
import { useListKeyboardNav } from '@/hooks/useListKeyboardNav';
import {
  LogPagination,
  LogTableCard,
  LogTableScroll,
  LogTimestamp,
  MonoId,
  logCellClass,
  logHeadClass,
  logRowClass,
} from './LogTable';
import { Shield, Eye, ExternalLink } from 'lucide-react';

export type AuditLogTableProps = {
  logs: AuditLogEntry[];
  userTimeZone: string;
  page: number;
  pageSize: number;
  totalCount: number;
  prevHref?: string;
  nextHref?: string;
  hasFilters?: boolean;
};

function summarizeAuditDetails(raw: string | null | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === '-') return '—';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length === 0) return '—';
      const summary = entries
        .slice(0, 3)
        .map(([key, value]) => {
          const label = key
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .replace(/_/g, ' ')
            .toLowerCase();
          let formattedValue: string;
          if (value === null || value === undefined) {
            formattedValue = 'none';
          } else if (Array.isArray(value)) {
            formattedValue = `${value.length} item${value.length === 1 ? '' : 's'}`;
          } else if (typeof value === 'object') {
            const nested = value as Record<string, unknown>;
            const summaryField =
              nested.name ??
              nested.title ??
              nested.label ??
              nested.email ??
              nested.id ??
              nested.type ??
              nested.kind ??
              nested.status;
            if (typeof summaryField === 'string' || typeof summaryField === 'number') {
              formattedValue = String(summaryField);
            } else {
              const scalars = Object.values(nested)
                .filter(
                  entry =>
                    typeof entry === 'string' ||
                    typeof entry === 'number' ||
                    typeof entry === 'boolean'
                )
                .map(String)
                .slice(0, 2);
              formattedValue = scalars.length > 0 ? scalars.join(', ') : '';
            }
          } else {
            formattedValue = String(value);
          }
          return formattedValue ? `${label}: ${formattedValue}` : '';
        })
        .filter(Boolean)
        .join(' · ');
      return entries.length > 3 ? `${summary} (+${entries.length - 3})` : summary;
    }
  } catch {
    // Keep non-JSON plain text details readable as-is.
  }
  return trimmed;
}

export default function AuditLogTable({
  logs,
  userTimeZone,
  page,
  pageSize,
  totalCount,
  prevHref,
  nextHref,
  hasFilters = false,
}: AuditLogTableProps) {
  const [selectedLog, setSelectedLog] = useState<AuditLogEntry | null>(null);
  const { focusedIndex, setFocusedIndex } = useListKeyboardNav({
    items: logs,
    disabled: Boolean(selectedLog),
    onInspect: setSelectedLog,
  });

  const clearHref = '/audit';

  return (
    <>
      <LogTableCard
        footer={
          logs.length > 0 ? (
            <LogPagination
              label="Audit log pages"
              page={page}
              pageSize={pageSize}
              totalCount={totalCount}
              prevHref={prevHref}
              nextHref={nextHref}
            />
          ) : undefined
        }
      >
        {logs.length === 0 ? (
          <EmptyState
            variant="simple"
            icon={<Shield />}
            title={hasFilters ? 'No audit entries match these filters' : 'No audit entries yet'}
            description={
              hasFilters
                ? 'Change the search or filters, or clear them to see every entry.'
                : 'Changes to users, teams, escalation policies, services and settings are recorded here.'
            }
            action={
              hasFilters ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={clearHref}>Clear filters</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <ul aria-label="Audit log entries" className="divide-y divide-border sm:hidden">
              {logs.map(log => {
                const entityHref = getEntityHref(log.entityType, log.entityId);
                const actorName = log.actor?.name || log.actorName || 'System';
                return (
                  <li key={log.id} className="space-y-2 px-4 py-3.5 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1 overflow-hidden">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <AuditActionBadge action={log.action} />
                          <TruncatedText
                            text={actorName}
                            className="max-w-[180px] text-xs font-medium text-foreground"
                          />
                        </div>
                        <div className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground/80">
                            {log.entityType.replace(/_/g, ' ')}
                          </span>
                          {entityHref && log.entityId ? (
                            <>
                              {' · '}
                              <Link
                                href={entityHref}
                                className="break-all font-mono hover:underline"
                              >
                                {log.entityId}
                              </Link>
                            </>
                          ) : log.entityId ? (
                            <span className="break-all font-mono"> · {log.entityId}</span>
                          ) : null}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => setSelectedLog(log)}
                        aria-label={`Inspect details for ${log.action} by ${actorName}`}
                        className="-mr-1.5 h-11 w-11 shrink-0 text-muted-foreground hover:text-foreground"
                      >
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                    {log.details && log.details !== '-' && (
                      <TruncatedText
                        text={summarizeAuditDetails(log.details)}
                        className="rounded bg-muted/40 px-2 py-1 text-xs text-muted-foreground"
                      />
                    )}
                    <div className="text-xs text-muted-foreground">
                      <LogTimestamp date={log.createdAt} timeZone={userTimeZone} />
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="hidden sm:block">
              <LogTableScroll label="Audit log entries">
                <Table className="min-w-[900px]">
                  <TableHeader className="bg-muted/40">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className={cn(logHeadClass, 'w-[180px]')}>Time</TableHead>
                      <TableHead className={logHeadClass}>Actor</TableHead>
                      <TableHead className={logHeadClass}>Action</TableHead>
                      <TableHead className={logHeadClass}>Entity</TableHead>
                      <TableHead className={logHeadClass}>Details</TableHead>
                      <TableHead className={cn(logHeadClass, 'w-[96px] text-right')}>
                        <span className="sr-only">Open</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logs.map((log, index) => {
                      const entityHref = getEntityHref(log.entityType, log.entityId);
                      const actorName = log.actor?.name || log.actorName || 'System';
                      const isFocused = focusedIndex === index;

                      return (
                        <TableRow
                          key={log.id}
                          onMouseEnter={() => setFocusedIndex(index)}
                          className={cn(
                            logRowClass,
                            isFocused && 'bg-muted/40 ring-1 ring-inset ring-ring/40'
                          )}
                        >
                          <TableCell className={logCellClass}>
                            <LogTimestamp date={log.createdAt} timeZone={userTimeZone} />
                          </TableCell>
                          <TableCell className={logCellClass}>
                            <div className="flex items-center gap-3">
                              {log.actor ? (
                                <UserAvatar
                                  userId={log.actor.id || log.actor.name || 'user'}
                                  avatarUrl={log.actor.avatarUrl}
                                  name={log.actor.name}
                                  size="sm"
                                  aria-hidden
                                />
                              ) : (
                                <div
                                  aria-hidden="true"
                                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-2xs font-semibold text-muted-foreground"
                                >
                                  SYS
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="min-w-0 font-medium text-foreground">
                                  {log.actor?.id ? (
                                    <Link
                                      href={`/users/${log.actor.id}`}
                                      className="inline-flex min-w-0 max-w-full rounded-sm hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                                    >
                                      <TruncatedText text={actorName} />
                                    </Link>
                                  ) : (
                                    <TruncatedText text={actorName} />
                                  )}
                                </div>
                                <TruncatedText
                                  as="div"
                                  text={`${log.actor?.email || log.actorEmail || '—'}${log.channel?.startsWith('mcp:') ? ' · via AI assistant' : ''}`}
                                  className="text-xs text-muted-foreground"
                                />
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className={logCellClass}>
                            <AuditActionBadge action={log.action} />
                          </TableCell>
                          <TableCell className={logCellClass}>
                            <div className="text-xs font-medium text-foreground">
                              {log.entityType.replace(/_/g, ' ')}
                            </div>
                            <div className="max-w-[180px]">
                              {entityHref ? (
                                <Link
                                  href={entityHref}
                                  className="inline-flex max-w-full items-center gap-1 rounded-sm font-mono text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <TruncatedText text={log.entityId ?? ''} />
                                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                </Link>
                              ) : log.entityId ? (
                                <MonoId value={log.entityId} label="entity ID" copyable={false} />
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className={cn(logCellClass, 'max-w-[260px]')}>
                            <TruncatedText
                              text={summarizeAuditDetails(log.details)}
                              className="max-w-[260px] text-xs text-muted-foreground"
                            />
                          </TableCell>
                          <TableCell className={cn(logCellClass, 'text-right')}>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSelectedLog(log)}
                              aria-label={`View details for ${log.action} by ${actorName}`}
                              className="gap-1.5 text-muted-foreground hover:text-foreground"
                            >
                              <Eye className="h-4 w-4" aria-hidden="true" />
                              View
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </LogTableScroll>
            </div>
          </>
        )}
      </LogTableCard>

      <AuditDetailModal
        log={selectedLog}
        isOpen={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        userTimeZone={userTimeZone}
      />
    </>
  );
}
