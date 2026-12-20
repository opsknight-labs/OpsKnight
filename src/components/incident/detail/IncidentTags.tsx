'use client';

import { logger } from '@/lib/logger';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/hooks/use-product-notification';
import {
  addTagToIncident,
  removeTagFromIncident,
  getAllTags,
} from '@/app/(app)/incidents/tag-actions';
import { Button } from '@/components/ui/shadcn/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/shadcn/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import { Plus, Tag as TagIcon, X, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

type IncidentTagsProps = {
  incidentId: string;
  tags: Array<{ id: string; name: string; color?: string | null }>;
  canManage: boolean;
  variant?: 'bar' | 'card';
  className?: string;
};

// Beautiful theme-aware pastel color palettes for tags in dark & light modes
const TAG_PALETTES = [
  'bg-blue-50 text-blue-700 border-blue-200/80 hover:bg-blue-100/70 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/80',
  'bg-indigo-50 text-indigo-700 border-indigo-200/80 hover:bg-indigo-100/70 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/80',
  'bg-purple-50 text-purple-700 border-purple-200/80 hover:bg-purple-100/70 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800/80',
  'bg-amber-50 text-amber-800 border-amber-200/80 hover:bg-amber-100/70 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/80',
  'bg-emerald-50 text-emerald-700 border-emerald-200/80 hover:bg-emerald-100/70 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/80',
  'bg-rose-50 text-rose-700 border-rose-200/80 hover:bg-rose-100/70 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/80',
  'bg-cyan-50 text-cyan-700 border-cyan-200/80 hover:bg-cyan-100/70 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-800/80',
  'bg-slate-100 text-slate-700 border-slate-200/80 hover:bg-slate-200/70 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
];

function getTagClass(name: string): string {
  const hash = name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
  return TAG_PALETTES[Math.abs(hash) % TAG_PALETTES.length];
}

export default function IncidentTags({
  incidentId,
  tags,
  canManage,
  variant = 'bar',
  className,
}: IncidentTagsProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchValue, setSearchValue] = useState('');
  const [availableTags, setAvailableTags] = useState<Array<{ id: string; name: string }>>([]);
  const [loadingTags, setLoadingTags] = useState(false);
  const [tagsLoadError, setTagsLoadError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [removingId, setRemovingId] = useState<string | null>(null);

  const handleAddTag = async (tagName: string) => {
    if (!tagName.trim()) return;
    startTransition(async () => {
      try {
        await addTagToIncident(incidentId, tagName.trim());
        showToast(`Added tag #${tagName.trim()}`, 'success');
        setSearchValue('');
        setOpen(false);
        router.refresh();
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Failed to add tag', 'error');
      }
    });
  };

  const handleRemoveTag = async (tagId: string, tagName: string) => {
    setRemovingId(tagId);
    startTransition(async () => {
      try {
        await removeTagFromIncident(incidentId, tagId);
        showToast(`Removed tag #${tagName}`, 'success');
        router.refresh();
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Failed to remove tag', 'error');
      } finally {
        setRemovingId(null);
      }
    });
  };

  const loadAvailableTags = async () => {
    setLoadingTags(true);
    setTagsLoadError(null);
    try {
      const allTags = await getAllTags();
      setAvailableTags(allTags);
    } catch (error) {
      setTagsLoadError('Could not load workspace tags.');
      if (error instanceof Error) {
        logger.error('Failed to load tags', { error: error.message });
      } else {
        logger.error('Failed to load tags', { error: String(error) });
      }
    } finally {
      setLoadingTags(false);
    }
  };

  // Filter out tags already added to this incident
  const filteredAvailableTags = availableTags.filter(
    at => !tags.some(t => t.name.toLowerCase() === at.name.toLowerCase())
  );

  // In 'bar' variant, show up to 2 tags directly, then "+N more" to keep bar sleek
  const maxDirectTags = 2;
  const visibleTags = variant === 'bar' ? tags.slice(0, maxDirectTags) : tags;
  const overflowTags = variant === 'bar' ? tags.slice(maxDirectTags) : [];

  const addTagPopover = canManage && (
    <Popover
      open={open}
      onOpenChange={isOpen => {
        setOpen(isOpen);
        if (isOpen) loadAvailableTags();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 gap-1 rounded-md border-dashed border-border bg-background px-2.5 text-xs font-medium text-muted-foreground shadow-2xs transition-colors hover:text-foreground"
        >
          <Plus className="h-3 w-3" />
          <span>{tags.length === 0 ? 'Add Tag' : 'Tag'}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="p-0 w-64 shadow-lg border-border rounded-xl overflow-hidden"
        align="start"
      >
        <Command>
          <CommandInput
            placeholder="Search or create tag..."
            className="h-9 text-xs"
            value={searchValue}
            onValueChange={setSearchValue}
          />
          <CommandList className="max-h-52">
            {loadingTags && availableTags.length === 0 && (
              <div className="flex items-center justify-center gap-1.5 py-3 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                <span>Loading tags…</span>
              </div>
            )}
            {tagsLoadError && !loadingTags && (
              <div role="alert" className="px-3 py-2.5 text-center text-xs text-destructive">
                <p>{tagsLoadError}</p>
                <button
                  type="button"
                  onClick={() => void loadAvailableTags()}
                  className="mt-1 font-medium text-primary hover:underline"
                >
                  Retry
                </button>
              </div>
            )}
            <CommandEmpty className="py-2.5 px-3 text-center">
              {searchValue.trim() ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="w-full h-8 text-xs font-semibold gap-1.5"
                  onClick={() => handleAddTag(searchValue)}
                  disabled={isPending}
                >
                  {isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                  ) : (
                    <Plus className="h-3 w-3" aria-hidden />
                  )}
                  Create &quot;{searchValue.trim()}&quot;
                </Button>
              ) : !loadingTags && !tagsLoadError ? (
                <p className="text-xs text-muted-foreground">Type tag name...</p>
              ) : null}
            </CommandEmpty>
            {filteredAvailableTags.length > 0 && (
              <CommandGroup heading="Existing Workspace Tags">
                {filteredAvailableTags.map(tag => (
                  <CommandItem
                    key={tag.id}
                    value={tag.name}
                    onSelect={() => handleAddTag(tag.name)}
                    className="text-xs cursor-pointer flex items-center justify-between py-1.5"
                  >
                    <span className="font-semibold">#{tag.name}</span>
                    <Plus className="h-3 w-3 text-muted-foreground opacity-60" aria-hidden />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );

  return (
    <div className={cn('flex items-center gap-1.5 flex-wrap min-w-0', className)}>
      <span className="flex shrink-0 items-center text-muted-foreground select-none" title="Tags">
        <TagIcon className="h-3.5 w-3.5" aria-hidden />
        <span className="sr-only">Tags:</span>
      </span>

      {/* Visible Tags */}
      {visibleTags.map(tag => {
        const isRemoving = removingId === tag.id;
        return (
          <span
            key={tag.id}
            className={cn(
              'group inline-flex h-8 shrink-0 items-center gap-1 rounded-md border pr-1 pl-2.5 text-xs font-semibold transition-colors',
              getTagClass(tag.name)
            )}
          >
            <span>#{tag.name}</span>
            {canManage && (
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  handleRemoveTag(tag.id, tag.name);
                }}
                disabled={isPending}
                aria-label={`Remove tag ${tag.name}`}
                className="rounded p-0.5 opacity-50 transition-opacity hover:bg-black/10 hover:opacity-100 disabled:opacity-30 dark:hover:bg-white/10"
              >
                {isRemoving ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <X className="h-3 w-3" />
                )}
              </button>
            )}
          </span>
        );
      })}

      {/* Overflow "+N more" badge with popover */}
      {overflowTags.length > 0 && (
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 [@media(hover:none)_and_(pointer:coarse)]:min-h-11 px-2.5 text-xs font-semibold text-muted-foreground border-input bg-background shadow-2xs hover:text-foreground"
            >
              +{overflowTags.length}
              <span className="sr-only"> more tags</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent
            className="p-3 w-56 shadow-lg border-slate-200 dark:border-zinc-800 rounded-xl"
            align="start"
          >
            <p className="text-2xs font-bold uppercase tracking-wider text-muted-foreground mb-2">
              Additional Tags
            </p>
            <div className="flex flex-wrap gap-1.5">
              {overflowTags.map(tag => (
                <span
                  key={tag.id}
                  className={cn(
                    'inline-flex items-center gap-1 h-6 px-2 rounded-md text-xs font-semibold border shadow-2xs',
                    getTagClass(tag.name)
                  )}
                >
                  <span>#{tag.name}</span>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag.id, tag.name)}
                      disabled={isPending}
                      aria-label={`Remove tag ${tag.name}`}
                      className="opacity-50 hover:opacity-100 p-0.5"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}

      {/* Empty State */}
      {tags.length === 0 && !canManage && (
        <span className="text-xs text-muted-foreground italic">None</span>
      )}

      {/* Add Tag Popover Trigger */}
      {addTagPopover}
    </div>
  );
}
