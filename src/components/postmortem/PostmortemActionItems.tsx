'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Label } from '@/components/ui/shadcn/label';
import { Card, CardContent, CardHeader } from '@/components/ui/shadcn/card';
import { Badge } from '@/components/ui/shadcn/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { formatDateTime } from '@/lib/timezone';
import UserAvatar from '@/components/UserAvatar';
import { cn } from '@/lib/utils';
import { Calendar, Pencil, Trash2, Plus } from 'lucide-react';
import type { ActionItem } from '@/lib/action-items';
import type { JiraCapability } from '@/lib/jira-capabilities';
import type { JiraIssueReference } from '@/lib/jira-references';
import ActionItemJiraContext from '@/components/action-items/ActionItemJiraContext';
import IncidentJiraContext from '@/components/jira/IncidentJiraContext';
import ActionItemSuggestions from './ActionItemSuggestions';
import { actionItemOverdueBefore } from '@/lib/action-item-due-dates';
import { ACTION_ITEM_STATUS_CONFIG, ACTION_ITEM_PRIORITY_CONFIG } from './shared';

interface PostmortemActionItemsProps {
  actionItems: ActionItem[];
  onChange: (items: ActionItem[]) => void;
  canManage?: boolean;
  embedded?: boolean;
  users?: Array<{
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  }>;
  jiraCapability: JiraCapability;
  /** Read-only Jira issues owned by the parent incident. */
  incidentJiraIssues?: JiraIssueReference[];
  /** The postmortem's incident; enables duplicate and owner hints for a new item. */
  incidentId?: string;
}

export default function PostmortemActionItems({
  actionItems,
  onChange,
  canManage = true,
  embedded = false,
  users = [],
  jiraCapability,
  incidentJiraIssues = [],
  incidentId,
}: PostmortemActionItemsProps) {
  const baseId = useId();
  const itemSeqRef = useRef(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftItemIds, setDraftItemIds] = useState<Set<string>>(() => new Set());
  const [todayDate, setTodayDate] = useState<Date | null>(null);
  const [newItem, setNewItem] = useState<Partial<ActionItem>>({
    status: 'OPEN',
    priority: 'MEDIUM',
  });

  useEffect(() => {
    const timer = window.setTimeout(() => setTodayDate(new Date()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const addItem = () => {
    const trimmedTitle = newItem.title?.trim() ?? '';
    if (!trimmedTitle) return;

    itemSeqRef.current += 1;
    const itemId = `action-${Date.now()}-${itemSeqRef.current}`;
    const item: ActionItem = {
      id: itemId,
      title: trimmedTitle,
      description: newItem.description || '',
      owner: newItem.owner,
      dueDate: newItem.dueDate,
      status: newItem.status || 'OPEN',
      priority: newItem.priority || 'MEDIUM',
    };

    setDraftItemIds(previous => {
      const next = new Set(previous);
      next.add(itemId);
      return next;
    });
    onChange([...actionItems, item]);
    setNewItem({
      status: 'OPEN',
      priority: 'MEDIUM',
    });
  };

  const updateItem = (id: string, updates: Partial<ActionItem>) => {
    onChange(actionItems.map(item => (item.id === id ? { ...item, ...updates } : item)));
  };

  const deleteItem = (id: string) => {
    setDraftItemIds(previous => {
      if (!previous.has(id)) return previous;
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
    onChange(actionItems.filter(item => item.id !== id));
  };

  const completedCount = actionItems.filter(item => item.status === 'COMPLETED').length;
  const completionRate = actionItems.length > 0 ? (completedCount / actionItems.length) * 100 : 0;

  const composerHeader = (
    <div className="flex justify-between items-center gap-3 flex-wrap">
      <div>
        <h3 className="text-base font-semibold text-foreground">Action Items</h3>
        <p className="text-xs text-muted-foreground">
          Track follow-up fixes, owners, due dates, and linked Jira issues.
        </p>
      </div>
      <div className="flex items-center gap-3 flex-wrap justify-end">
        <IncidentJiraContext issues={incidentJiraIssues} compact />
        {actionItems.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              {completedCount}/{actionItems.length} completed
            </span>
            <div className="w-20 h-1.5 bg-muted rounded-full overflow-hidden">
              <div
                className={cn(
                  'h-full transition-all duration-300',
                  completionRate === 100 ? 'bg-emerald-500' : 'bg-blue-500'
                )}
                style={{ width: `${completionRate}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const composerFields = (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-new-title`}>Action title</Label>
          <Input
            id={`${baseId}-new-title`}
            placeholder="e.g., Add monitoring for service X"
            value={newItem.title || ''}
            onChange={e => setNewItem({ ...newItem, title: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-new-priority`}>Priority</Label>
          <Select
            value={newItem.priority || 'MEDIUM'}
            onValueChange={value =>
              setNewItem({ ...newItem, priority: value as ActionItem['priority'] })
            }
          >
            <SelectTrigger id={`${baseId}-new-priority`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(ACTION_ITEM_PRIORITY_CONFIG).map(([value, config]) => (
                <SelectItem key={value} value={value}>
                  {config.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-new-status`}>Status</Label>
          <Select
            value={newItem.status || 'OPEN'}
            onValueChange={value =>
              setNewItem({ ...newItem, status: value as ActionItem['status'] })
            }
          >
            <SelectTrigger id={`${baseId}-new-status`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(ACTION_ITEM_STATUS_CONFIG).map(([value, config]) => (
                <SelectItem key={value} value={value}>
                  {config.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {incidentId && (
        <ActionItemSuggestions
          incidentId={incidentId}
          title={newItem.title || ''}
          owner={newItem.owner}
          selectableUserIds={new Set(users.map(user => user.id))}
          onPickOwner={owner => setNewItem(previous => ({ ...previous, owner }))}
        />
      )}
      <div className="space-y-1.5">
        <Label htmlFor={`${baseId}-new-desc`}>Description</Label>
        <Textarea
          id={`${baseId}-new-desc`}
          rows={2}
          placeholder="Detailed description of the action item..."
          value={newItem.description || ''}
          onChange={e => setNewItem({ ...newItem, description: e.target.value })}
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {users.length > 0 && (
          <div className="space-y-1.5">
            <Label htmlFor={`${baseId}-new-owner`}>Owner</Label>
            <Select
              value={newItem.owner || '_unassigned'}
              onValueChange={value =>
                setNewItem({ ...newItem, owner: value === '_unassigned' ? undefined : value })
              }
            >
              <SelectTrigger id={`${baseId}-new-owner`}>
                <SelectValue placeholder="Unassigned" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_unassigned">Unassigned</SelectItem>
                {users.map(user => (
                  <SelectItem key={user.id} value={user.id}>
                    {user.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-new-due`}>Due Date</Label>
          <Input
            id={`${baseId}-new-due`}
            type="date"
            value={newItem.dueDate || ''}
            onChange={e => setNewItem({ ...newItem, dueDate: e.target.value })}
          />
        </div>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={addItem}
        disabled={!newItem.title?.trim()}
        className="w-fit"
      >
        <Plus className="w-4 h-4 mr-2" />
        Add Action Item
      </Button>
    </div>
  );

  return (
    <div className="flex flex-col gap-4" id="action-items">
      {embedded ? (
        <>
          {composerHeader}
          <div className="rounded-lg border border-border bg-muted/25 p-4">{composerFields}</div>
        </>
      ) : (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-3">{composerHeader}</CardHeader>
          <CardContent>{composerFields}</CardContent>
        </Card>
      )}

      {/* Action Items List */}
      {actionItems.length > 0 && (
        <div className="flex flex-col gap-2">
          {actionItems.map(item => {
            const isOverdue =
              todayDate !== null &&
              Boolean(item.dueDate) &&
              new Date(item.dueDate!) < actionItemOverdueBefore(todayDate) &&
              item.status !== 'COMPLETED';
            const isPersisted = !draftItemIds.has(item.id);
            const owner = users.find(u => u.id === item.owner);
            const statusConfig =
              ACTION_ITEM_STATUS_CONFIG[item.status as keyof typeof ACTION_ITEM_STATUS_CONFIG] ||
              ACTION_ITEM_STATUS_CONFIG.OPEN;
            const priorityConfig =
              ACTION_ITEM_PRIORITY_CONFIG[
                item.priority as keyof typeof ACTION_ITEM_PRIORITY_CONFIG
              ] || ACTION_ITEM_PRIORITY_CONFIG.MEDIUM;
            const inheritedIssues = incidentJiraIssues.filter(
              issue => issue.key !== item.externalIssue?.key
            );

            return (
              <div
                key={item.id}
                className={cn(
                  'rounded-lg border border-border bg-card border-l-[3px] p-4 shadow-2xs',
                  statusConfig.border
                )}
              >
                <div className="flex justify-between items-start gap-2 mb-1">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <Badge variant={statusConfig.variant} size="xs">
                        {statusConfig.label}
                      </Badge>
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded text-xs font-semibold',
                          priorityConfig.bg,
                          priorityConfig.color
                        )}
                      >
                        {priorityConfig.label} Priority
                      </span>
                      {isOverdue && (
                        <span className="px-2 py-0.5 rounded text-xs font-semibold bg-red-500/20 text-red-500">
                          Overdue
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm font-semibold text-foreground mb-1">{item.title}</h4>

                    <div className="my-1.5 flex flex-col gap-1.5">
                      <IncidentJiraContext issues={inheritedIssues} compact />
                      {isPersisted && (
                        <ActionItemJiraContext
                          actionItemId={item.id}
                          externalIssue={item.externalIssue}
                          canManage={canManage}
                          compact
                          jiraCapability={jiraCapability}
                        />
                      )}
                    </div>

                    {item.description && (
                      <p className="text-sm text-muted-foreground mb-1">{item.description}</p>
                    )}
                    <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                      {owner && (
                        <span className="flex items-center gap-1">
                          <UserAvatar
                            userId={owner.id}
                            name={owner.name}
                            avatarUrl={owner.avatarUrl}
                            gender={owner.gender}
                            size="xs"
                            aria-hidden
                          />
                          {owner.name}
                        </span>
                      )}
                      {item.dueDate && (
                        <span className="flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3 h-3" aria-hidden="true" />
                          Due:{' '}
                          {formatDateTime(item.dueDate, 'UTC', {
                            format: 'date',
                            includeTimeZone: true,
                          })}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`Edit ${item.title}`}
                      onClick={() => setEditingId(editingId === item.id ? null : item.id)}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`Delete ${item.title}`}
                      onClick={() => deleteItem(item.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>

                {/* Edit Form */}
                {editingId === item.id && (
                  <div className="mt-3 p-3 bg-muted/40 border border-border/60 rounded-lg flex flex-col gap-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`${baseId}-title-${item.id}`}>Title</Label>
                      <Input
                        id={`${baseId}-title-${item.id}`}
                        value={item.title}
                        onChange={e => updateItem(item.id, { title: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`${baseId}-desc-${item.id}`}>Description</Label>
                      <Textarea
                        id={`${baseId}-desc-${item.id}`}
                        rows={2}
                        value={item.description}
                        onChange={e => updateItem(item.id, { description: e.target.value })}
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-status-${item.id}`}>Status</Label>
                        <Select
                          value={item.status}
                          onValueChange={value =>
                            updateItem(item.id, { status: value as ActionItem['status'] })
                          }
                        >
                          <SelectTrigger id={`${baseId}-status-${item.id}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(ACTION_ITEM_STATUS_CONFIG).map(([value, config]) => (
                              <SelectItem key={value} value={value}>
                                {config.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-priority-${item.id}`}>Priority</Label>
                        <Select
                          value={item.priority}
                          onValueChange={value =>
                            updateItem(item.id, { priority: value as ActionItem['priority'] })
                          }
                        >
                          <SelectTrigger id={`${baseId}-priority-${item.id}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(ACTION_ITEM_PRIORITY_CONFIG).map(([value, config]) => (
                              <SelectItem key={value} value={value}>
                                {config.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {users.length > 0 && (
                      <div className="space-y-1.5">
                        <Label htmlFor={`${baseId}-owner-${item.id}`}>Owner</Label>
                        <Select
                          value={item.owner || '_unassigned'}
                          onValueChange={value =>
                            updateItem(item.id, {
                              owner: value === '_unassigned' ? undefined : value,
                            })
                          }
                        >
                          <SelectTrigger id={`${baseId}-owner-${item.id}`}>
                            <SelectValue placeholder="Unassigned" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="_unassigned">Unassigned</SelectItem>
                            {users.map(user => (
                              <SelectItem key={user.id} value={user.id}>
                                {user.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label htmlFor={`${baseId}-due-${item.id}`}>Due Date</Label>
                      <Input
                        id={`${baseId}-due-${item.id}`}
                        type="date"
                        value={
                          item.dueDate ? new Date(item.dueDate).toISOString().split('T')[0] : ''
                        }
                        onChange={e => updateItem(item.id, { dueDate: e.target.value })}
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
