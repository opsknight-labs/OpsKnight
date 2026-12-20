'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Link2, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  createJiraIssueFromActionItem,
  linkJiraIssueToActionItem,
  unlinkJiraIssueFromActionItem,
  syncActionItemJiraIssue,
} from '@/app/(app)/action-items/jira/actions';
import type { ActionItemExternalIssue } from '@/lib/action-items';
import type { JiraCapability } from '@/lib/jira-capabilities';
import JiraReferenceBadge from '@/components/jira/JiraReferenceBadge';

interface ActionItemJiraBadgeProps {
  actionItemId: string;
  externalIssue?: ActionItemExternalIssue;
  canManage: boolean;
  compact?: boolean;
  /** Mandatory centralized capability contract for every persisted action-item Jira surface. */
  jiraCapability: JiraCapability;
}

export default function ActionItemJiraBadge({
  actionItemId,
  externalIssue,
  compact = false,
  jiraCapability,
}: ActionItemJiraBadgeProps) {
  const [isPending, startTransition] = useTransition();
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [linkKey, setLinkKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [currentExternalIssue, setCurrentExternalIssue] = useState(externalIssue);

  const [syncedExternalIssue, setSyncedExternalIssue] = useState(externalIssue);
  if (syncedExternalIssue !== externalIssue) {
    setSyncedExternalIssue(externalIssue);
    setCurrentExternalIssue(externalIssue);
  }

  const showSync = jiraCapability.canSync;
  const showUnlink = jiraCapability.canUnlink;
  const showCreate = jiraCapability.canCreate;
  const showLink = jiraCapability.canLink;
  const showAnyAction = jiraCapability.showOperationalJira;

  // Preserve existing Jira references as read-only when Jira is disabled or unavailable.
  if (currentExternalIssue) {
    return (
      <div
        className="inline-flex items-center gap-1.5 group relative"
        onClick={event => event.stopPropagation()}
      >
        <JiraReferenceBadge issue={currentExternalIssue} compact={compact} />
        {showAnyAction && (
          <div className="inline-flex items-center gap-0.5 opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto [@media(hover:none)_and_(pointer:coarse)]:opacity-100 [@media(hover:none)_and_(pointer:coarse)]:pointer-events-auto">
            {showSync && (
              <button
                type="button"
                aria-label="Sync Jira status"
                className="rounded p-0.5 text-muted-foreground hover:text-foreground hover:bg-ink-100 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  setError(null);
                  startTransition(async () => {
                    const res = await syncActionItemJiraIssue(
                      actionItemId,
                      currentExternalIssue.linkId
                    );
                    if (!res.success && res.error) {
                      setError(res.error);
                    } else if (res.externalIssue) {
                      setCurrentExternalIssue(res.externalIssue);
                    }
                  });
                }}
                disabled={isPending}
                title="Sync status"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isPending ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}
            {showUnlink && (
              <button
                type="button"
                aria-label="Unlink Jira issue"
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  setError(null);
                  startTransition(async () => {
                    const res = await unlinkJiraIssueFromActionItem(
                      actionItemId,
                      currentExternalIssue.linkId
                    );
                    if (!res.success && res.error) {
                      setError(res.error);
                    } else {
                      setCurrentExternalIssue(undefined);
                    }
                  });
                }}
                disabled={isPending}
                title="Unlink"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        {error && <span className="text-xs text-destructive">{error}</span>}
      </div>
    );
  }

  if (!showAnyAction) return null;

  const handleLinkSubmit = () => {
    if (!showLink || !linkKey.trim()) return;
    setError(null);
    startTransition(async () => {
      const res = await linkJiraIssueToActionItem(actionItemId, linkKey.trim());
      if (!res.success && res.error) {
        setError(res.error);
      } else {
        if (res.externalIssue) setCurrentExternalIssue(res.externalIssue);
        setLinkKey('');
        setShowLinkForm(false);
      }
    });
  };

  if (showLinkForm && showLink) {
    return (
      <div className="inline-flex items-center gap-1.5" onClick={event => event.stopPropagation()}>
        <Input
          value={linkKey}
          onChange={event => setLinkKey(event.target.value)}
          placeholder="KEY-123"
          className="h-6 w-24 text-xs px-1.5"
          disabled={isPending}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              handleLinkSubmit();
            } else if (event.key === 'Escape') {
              setShowLinkForm(false);
              setLinkKey('');
            }
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Submit Jira issue key"
          className="h-6 w-6"
          onClick={handleLinkSubmit}
          disabled={isPending || !linkKey.trim()}
        >
          {isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />}
        </Button>
        {error && <span className="text-xs text-destructive">{error}</span>}
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-1" onClick={event => event.stopPropagation()}>
      {showCreate && (
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-ink-300 px-2 py-0.5 text-2xs font-medium text-muted-foreground hover:border-blue-300 hover:text-blue-600 hover:bg-blue-50 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring dark:hover:border-blue-500/30 dark:hover:text-blue-400 dark:hover:bg-blue-500/10"
          onClick={() => {
            setError(null);
            startTransition(async () => {
              const res = await createJiraIssueFromActionItem(actionItemId);
              if (!res.success && res.error) {
                setError(res.error);
              } else if (res.externalIssue) {
                setCurrentExternalIssue(res.externalIssue);
              }
            });
          }}
          disabled={isPending}
          title="Create Jira issue"
        >
          {isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
          Create Jira
        </button>
      )}
      {showLink && (
        <button
          type="button"
          aria-label="Link existing Jira issue"
          className={
            showCreate
              ? 'rounded p-0.5 text-muted-foreground hover:text-blue-600 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring dark:hover:text-blue-400'
              : 'inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-2xs font-medium text-muted-foreground hover:border-blue-300 hover:text-blue-600 hover:bg-blue-50 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring dark:hover:border-blue-500/30 dark:hover:text-blue-400 dark:hover:bg-blue-500/10'
          }
          onClick={() => setShowLinkForm(true)}
          disabled={isPending}
          title="Link existing Jira issue"
        >
          <Link2 className="h-3 w-3" />
          {!showCreate && 'Link Jira'}
        </button>
      )}
      {error && <span className="text-xs text-destructive ml-1">{error}</span>}
    </div>
  );
}
