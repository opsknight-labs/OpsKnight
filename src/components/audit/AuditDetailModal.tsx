'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/shadcn/sheet';
import { Button } from '@/components/ui/shadcn/button';
import UserAvatar from '@/components/UserAvatar';
import AuditActionBadge from './AuditActionBadge';
import { Copy, Check, ExternalLink, ShieldCheck, User, Layers } from 'lucide-react';
import { formatDateTime } from '@/lib/timezone';
import TruncatedText from '@/components/patterns/TruncatedText';

export type AuditLogEntry = {
  id: string;
  createdAt: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  channel?: string | null;
  actorEmail: string | null;
  actor?: {
    id?: string;
    name: string | null;
    email: string | null;
    avatarUrl?: string | null;
  } | null;
  details: string;
};

export type AuditDetailModalProps = {
  log: AuditLogEntry | null;
  isOpen: boolean;
  onClose: () => void;
  userTimeZone?: string;
};

export function getEntityHref(entityType: string, entityId: string | null): string | null {
  if (!entityId) return null;
  const upper = entityType.toUpperCase();
  if (upper === 'INCIDENT') return `/incidents/${entityId}`;
  if (upper === 'USER') return `/users/${entityId}`;
  if (upper === 'TEAM') return `/teams/${entityId}`;
  if (upper === 'SERVICE') return `/services/${entityId}`;
  if (upper === 'ESCALATION_POLICY' || upper === 'POLICY') return `/policies/${entityId}`;
  if (upper === 'SCHEDULE') return `/schedules/${entityId}`;
  return null;
}

export default function AuditDetailModal({
  log,
  isOpen,
  onClose,
  userTimeZone = 'UTC',
}: AuditDetailModalProps) {
  const [copied, setCopied] = useState(false);

  const [lastLog, setLastLog] = useState<AuditLogEntry | null>(log);
  if (log && log !== lastLog) {
    setLastLog(log);
  }
  const activeLog = log ?? lastLog;

  if (!activeLog) return null;

  const entityHref = getEntityHref(activeLog.entityType, activeLog.entityId);

  let formattedJson = activeLog.details;
  let parsedObject: unknown = null;
  try {
    if (
      activeLog.details &&
      activeLog.details !== '-' &&
      activeLog.details !== '[Details unavailable]'
    ) {
      parsedObject = JSON.parse(activeLog.details);
      formattedJson = JSON.stringify(parsedObject, null, 2);
    }
  } catch {
    formattedJson = activeLog.details;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formattedJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const parsedEntries =
    parsedObject && typeof parsedObject === 'object' && !Array.isArray(parsedObject)
      ? Object.entries(parsedObject as Record<string, unknown>)
      : [];

  return (
    <Sheet open={isOpen && Boolean(log)} onOpenChange={open => !open && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
        {/* Header */}
        <SheetHeader className="border-b border-border bg-muted/20 px-6 py-5 pr-12 text-left">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              </div>
              <SheetTitle className="text-base font-semibold">Audit Record Details</SheetTitle>
            </div>
            <AuditActionBadge action={activeLog.action} />
          </div>
          <SheetDescription className="mt-1.5 text-xs text-muted-foreground break-all">
            Recorded {formatDateTime(activeLog.createdAt, userTimeZone, { format: 'datetime' })} •
            ID <span className="font-mono">{activeLog.id}</span>
          </SheetDescription>
        </SheetHeader>

        {/* Body Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm">
          {/* Metadata Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Actor Card */}
            <div className="min-w-0 space-y-1.5 overflow-hidden rounded-lg border border-border bg-muted/25 p-3">
              <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                <User className="h-3.5 w-3.5 shrink-0" />
                Actor
              </div>
              <div className="flex min-w-0 items-center gap-2.5 pt-0.5">
                {activeLog.actor ? (
                  <UserAvatar
                    userId={activeLog.actor.id || activeLog.actor.name || 'user'}
                    avatarUrl={activeLog.actor.avatarUrl}
                    name={activeLog.actor.name}
                    size="sm"
                    aria-hidden
                  />
                ) : (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-2xs font-semibold text-muted-foreground">
                    SYS
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="min-w-0 text-xs font-semibold text-foreground">
                    {activeLog.actor?.id ? (
                      <Link
                        href={`/users/${activeLog.actor.id}`}
                        className="inline-flex min-w-0 max-w-full text-primary hover:underline"
                      >
                        <TruncatedText
                          text={activeLog.actor?.name || activeLog.actorName || 'System'}
                        />
                      </Link>
                    ) : (
                      <TruncatedText
                        text={activeLog.actor?.name || activeLog.actorName || 'System'}
                      />
                    )}
                  </div>
                  <TruncatedText
                    as="div"
                    text={
                      activeLog.actor?.email || activeLog.actorEmail || 'system@opsknight.internal'
                    }
                    className="text-xs text-muted-foreground"
                  />
                </div>
              </div>
            </div>

            {/* Target Entity Card */}
            <div className="min-w-0 space-y-1.5 overflow-hidden rounded-lg border border-border bg-muted/25 p-3">
              <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Layers className="h-3.5 w-3.5 shrink-0" />
                Target Entity
              </div>
              <div className="min-w-0 pt-0.5">
                <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                    {activeLog.entityType}
                  </span>
                  {entityHref ? (
                    <Link
                      href={entityHref}
                      className="inline-flex min-w-0 items-center gap-1 font-mono text-xs text-primary hover:underline"
                    >
                      <TruncatedText text={activeLog.entityId || ''} />
                      <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
                    </Link>
                  ) : (
                    <TruncatedText
                      text={activeLog.entityId || 'N/A'}
                      className="font-mono text-xs text-muted-foreground"
                    />
                  )}
                </div>
                <div className="mt-1 truncate text-xs text-muted-foreground">
                  Scope: {activeLog.entityType.replace(/_/g, ' ').toLowerCase()}
                </div>
              </div>
            </div>
          </div>

          {parsedEntries.length > 0 && (
            <div className="space-y-2">
              <span className="block text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                Recorded Fields
              </span>
              <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {parsedEntries.map(([key, value]) => (
                  <div
                    key={key}
                    className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-3 px-3 py-2 text-xs"
                  >
                    <dt className="min-w-0 font-mono text-muted-foreground">
                      <TruncatedText text={key} side="left" />
                    </dt>
                    <dd className="break-words font-mono text-foreground">
                      {typeof value === 'object' && value !== null
                        ? JSON.stringify(value)
                        : String(value ?? '—')}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {/* Details / JSON Payload */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                Raw JSON Payload
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={handleCopy}
                className="h-8 gap-1.5 px-2.5 text-xs shadow-xs"
              >
                {copied ? (
                  <>
                    <Check
                      className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">
                      Copied!
                    </span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    <span>Copy JSON</span>
                  </>
                )}
              </Button>
            </div>

            <div className="relative max-h-[300px] overflow-x-auto rounded-lg border border-border bg-muted/40 p-3.5 font-mono text-xs text-foreground">
              <pre className="whitespace-pre leading-relaxed">{formattedJson}</pre>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
