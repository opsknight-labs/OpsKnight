'use client';

import { useState, useRef } from 'react';
import NoteCard from '../NoteCard';
import { Button } from '@/components/ui/shadcn/button';
import { Textarea } from '@/components/ui/shadcn/textarea';
import {
  MessageSquare,
  Send,
  Lock,
  Loader2,
  Bold,
  Italic,
  Code,
  Link2,
  List,
  Eye,
  EyeOff,
  AlertCircle,
  Sparkles,
} from 'lucide-react';
import { loadOlderIncidentNotes } from './actions';
import { NoteMarkdown } from './NoteMarkdown';
import { mergeLatestWithOlder } from './merge-loaded';
import { cn } from '@/lib/utils';

type Note = {
  id: string;
  content: string;
  user: {
    id?: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  } | null;
  createdAt: Date;
};

type IncidentNotesProps = {
  incidentId?: string;
  notes: Note[];
  canManage: boolean;
  onAddNote: (formData: FormData) => Promise<void> | void;
  totalNotesCount?: number;
  /**
   * Present only when intelligence summaries are available to this viewer on this service: drafts a summary
   * of the incident for the composer. The text is inserted for editing, never posted on its own.
   */
  onDraftSummary?: () => Promise<{ ok: true; text: string } | { ok: false; message: string }>;
};

export default function IncidentNotes({
  incidentId,
  notes,
  canManage,
  onAddNote,
  totalNotesCount,
  onDraftSummary,
}: IncidentNotesProps) {
  const [isDraftingSummary, setIsDraftingSummary] = useState(false);
  const [loadedNotes, setLoadedNotes] = useState<Note[]>(notes);
  const [prevNotes, setPrevNotes] = useState<Note[]>(notes);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadOlderError, setLoadOlderError] = useState<string | null>(null);

  const [noteContent, setNoteContent] = useState('');
  const [isPreview, setIsPreview] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  if (notes !== prevNotes) {
    setPrevNotes(notes);
    // Posting a note re-sends the newest page; keep the older notes already paged in below it.
    setLoadedNotes(mergeLatestWithOlder(notes, loadedNotes));
  }

  const hasMoreNotes = incidentId && totalNotesCount ? totalNotesCount > loadedNotes.length : false;

  const handleLoadOlderNotes = async () => {
    if (!incidentId || isLoadingMore || loadedNotes.length === 0) return;
    setIsLoadingMore(true);
    setLoadOlderError(null);
    try {
      const oldestNote = loadedNotes[loadedNotes.length - 1];
      const older = await loadOlderIncidentNotes(
        incidentId,
        new Date(oldestNote.createdAt).toISOString(),
        oldestNote.id
      );
      if (older.length > 0) {
        setLoadedNotes(prev => [
          ...prev,
          ...older.map(n => ({ ...n, createdAt: new Date(n.createdAt) })),
        ]);
      }
    } catch (err) {
      console.error('Failed to load older notes', err);
      setLoadOlderError('Older notes could not be loaded. Try again.');
    } finally {
      setIsLoadingMore(false);
    }
  };

  const insertTextAtCursor = (prefix: string, suffix: string, defaultPlaceholder = '') => {
    const textarea = textareaRef.current;
    if (!textarea) {
      setNoteContent(prev => prev + prefix + defaultPlaceholder + suffix);
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const currentVal = textarea.value;
    const selectedText = currentVal.substring(start, end);

    const replacement = selectedText
      ? `${prefix}${selectedText}${suffix}`
      : `${prefix}${defaultPlaceholder}${suffix}`;

    const nextVal = currentVal.substring(0, start) + replacement + currentVal.substring(end);
    setNoteContent(nextVal);

    requestAnimationFrame(() => {
      textarea.focus();
      if (selectedText) {
        textarea.setSelectionRange(start, start + replacement.length);
      } else {
        const cursorTarget = start + prefix.length;
        textarea.setSelectionRange(cursorTarget, cursorTarget + defaultPlaceholder.length);
      }
    });
  };

  const applyFormat = (type: 'bold' | 'italic' | 'code' | 'link' | 'list') => {
    if (isPreview) setIsPreview(false);

    switch (type) {
      case 'bold':
        insertTextAtCursor('**', '**', 'bold text');
        break;
      case 'italic':
        insertTextAtCursor('*', '*', 'italic text');
        break;
      case 'code':
        insertTextAtCursor('`', '`', 'code');
        break;
      case 'link':
        insertTextAtCursor('[', '](https://example.com)', 'link title');
        break;
      case 'list': {
        const textarea = textareaRef.current;
        if (!textarea) {
          setNoteContent(prev => (prev ? `${prev}\n- List item` : '- List item'));
          return;
        }
        const start = textarea.selectionStart;
        const currentVal = textarea.value;
        const before = currentVal.substring(0, start);
        const needsNewline = before.length > 0 && !before.endsWith('\n');
        insertTextAtCursor(needsNewline ? '\n- ' : '- ', '', 'List item');
        break;
      }
    }
  };

  const handleInsertSummary = async () => {
    if (!onDraftSummary || isDraftingSummary) return;
    setIsDraftingSummary(true);
    setSubmitError(null);
    try {
      const draft = await onDraftSummary();
      if (!draft.ok) {
        setSubmitError(draft.message);
        return;
      }
      setIsPreview(false);
      // Appended, so a note the responder is already writing is never replaced.
      setNoteContent(prev => (prev.trim() ? `${prev.trimEnd()}\n\n${draft.text}` : draft.text));
      requestAnimationFrame(() => textareaRef.current?.focus());
    } catch {
      setSubmitError('The summary could not be drafted. Try again.');
    } finally {
      setIsDraftingSummary(false);
    }
  };

  const handleSubmit = async (formData: FormData) => {
    const submittedText = noteContent.trim();
    if (!submittedText || isSubmitting) return;

    try {
      setIsSubmitting(true);
      setSubmitError(null);
      await onAddNote(formData);
      // Preserve newer typing: only clear the exact submitted text snapshot
      setNoteContent(prev => {
        if (prev.trim() === submittedText) return '';
        if (prev.startsWith(submittedText)) return prev.slice(submittedText.length).trimStart();
        return prev;
      });
      setIsPreview(false);
    } catch (err) {
      console.error('Failed to post incident note', err);
      setSubmitError(
        err instanceof Error ? err.message : 'Failed to post note. Your draft has been preserved.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Collapsed to one line until someone writes; reading notes should not start under an editor.
  const composing = isFocused || isPreview || Boolean(noteContent) || Boolean(submitError);

  return (
    <div className="space-y-4">
      {/* Add Note Form */}
      {canManage ? (
        <div className="group relative">
          <form
            action={handleSubmit}
            className="space-y-2"
            onFocus={() => setIsFocused(true)}
            onBlur={event => {
              // Collapse only when focus leaves the composer entirely.
              if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                setIsFocused(false);
            }}
          >
            <div className="relative rounded-xl border border-border/80 bg-muted/15 shadow-2xs transition-colors hover:bg-background focus-within:bg-background focus-within:shadow-sm focus-within:border-primary/50 overflow-hidden">
              {/* Toolbar */}
              <div
                className={cn(
                  'flex flex-wrap items-center justify-between gap-1 bg-muted/30 px-2 py-1.5 border-b border-border/60',
                  !composing && 'hidden'
                )}
              >
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => applyFormat('bold')}
                    title="Bold (**text**)"
                    className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    aria-label="Format bold"
                  >
                    <Bold className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyFormat('italic')}
                    title="Italic (*text*)"
                    className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    aria-label="Format italic"
                  >
                    <Italic className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyFormat('code')}
                    title="Inline code (`code`)"
                    className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    aria-label="Format inline code"
                  >
                    <Code className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyFormat('link')}
                    title="Hyperlink ([text](url))"
                    className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    aria-label="Insert hyperlink"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyFormat('list')}
                    title="Bullet list (- item)"
                    className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    aria-label="Insert bullet list"
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {onDraftSummary && (
                    <button
                      type="button"
                      onClick={() => void handleInsertSummary()}
                      disabled={isDraftingSummary}
                      title="Draft a summary of this incident into the note for you to edit"
                      className="px-2 py-0.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1 cursor-pointer text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-60"
                    >
                      {isDraftingSummary ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{isDraftingSummary ? 'Drafting…' : 'Insert summary'}</span>
                    </button>
                  )}
                  {/* Write vs Preview Toggle */}
                  <button
                    type="button"
                    onClick={() => setIsPreview(!isPreview)}
                    className={cn(
                      'px-2 py-0.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1 cursor-pointer',
                      isPreview
                        ? 'bg-primary/10 text-primary border border-primary/20 font-semibold'
                        : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                    )}
                    aria-label={isPreview ? 'Switch to Write mode' : 'Switch to Preview mode'}
                  >
                    {isPreview ? (
                      <>
                        <EyeOff className="h-3 w-3" />
                        <span>Write</span>
                      </>
                    ) : (
                      <>
                        <Eye className="h-3 w-3" />
                        <span>Preview</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Submission Error Banner */}
              {submitError && (
                <div
                  role="alert"
                  className="flex items-center justify-between px-3 py-1.5 bg-rose-500/10 border-b border-rose-500/20 text-xs text-rose-600 dark:text-rose-400"
                >
                  <div className="flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>{submitError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSubmitError(null)}
                    className="rounded px-2 py-1 text-xs font-medium underline hover:bg-rose-500/15 hover:no-underline cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* Input Area or Live Preview */}
              {isPreview ? (
                <div className="p-3.5 min-h-[90px] max-h-64 overflow-y-auto bg-card text-foreground">
                  {noteContent.trim() ? (
                    <NoteMarkdown content={noteContent} />
                  ) : (
                    <span className="text-xs italic text-muted-foreground">
                      Nothing to preview. Type a note or format text above.
                    </span>
                  )}
                  {/* Hidden textarea so standard FormData capture continues to function */}
                  <textarea
                    name="content"
                    value={noteContent}
                    readOnly
                    className="sr-only"
                    tabIndex={-1}
                  />
                </div>
              ) : (
                <div className="relative">
                  <Textarea
                    ref={textareaRef}
                    data-incident-note-input
                    aria-label="Add incident note"
                    name="content"
                    value={noteContent}
                    onChange={e => setNoteContent(e.target.value)}
                    onKeyDown={e => {
                      if (
                        (e.metaKey || e.ctrlKey) &&
                        e.key === 'Enter' &&
                        noteContent.trim() &&
                        !isSubmitting
                      ) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                    placeholder={
                      composing
                        ? 'Type a note (Markdown supported: **bold**, *italic*, `code`, [link](url))...'
                        : 'Type a note for the team…'
                    }
                    required
                    rows={composing ? 3 : 1}
                    className={cn(
                      'resize-none border-0 bg-transparent focus-visible:ring-0 p-3.5 text-xs sm:text-sm text-foreground placeholder:text-muted-foreground',
                      !composing && 'min-h-0 py-2.5 sm:pr-28'
                    )}
                  />
                  {!composing && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 items-center gap-1.5 text-xs text-muted-foreground/75 sm:inline-flex"
                    >
                      <span>Markdown</span>
                      <kbd className="rounded border border-border/70 bg-muted/60 px-1 py-px font-mono text-2xs">
                        Ctrl/⌘+↵
                      </kbd>
                    </span>
                  )}
                </div>
              )}

              {/* Footer Row */}
              <div
                className={cn(
                  'flex items-center justify-between bg-muted/20 px-3 py-2 border-t border-border/60',
                  !composing && 'hidden'
                )}
              >
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span>
                    Markdown supported ·{' '}
                    <kbd className="rounded border border-border/70 bg-muted px-1 py-px font-mono text-2xs">
                      Ctrl/⌘+↵
                    </kbd>{' '}
                    to post
                  </span>
                </div>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSubmitting || !noteContent.trim()}
                  className="h-7 rounded-lg px-3 gap-1.5 text-xs font-semibold shadow-2xs cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Posting...
                    </>
                  ) : (
                    <>
                      <Send className="h-3 w-3" />
                      Post
                    </>
                  )}
                </Button>
              </div>
            </div>
          </form>
        </div>
      ) : (
        <div className="flex items-center gap-3 p-3 bg-muted/20 border border-border/70 rounded-xl">
          <div className="w-7 h-7 rounded-lg bg-muted flex items-center justify-center shrink-0">
            <Lock className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
          <div>
            <p className="text-xs font-semibold text-foreground">Read Only</p>
            <p className="text-xs text-muted-foreground">
              Only responders can add notes to this incident.
            </p>
          </div>
        </div>
      )}

      {/* Notes List */}
      <div className="space-y-3">
        {loadedNotes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/80 bg-muted/15 py-6 px-4 text-center">
            <div className="mx-auto mb-2.5 flex h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-background text-muted-foreground shadow-2xs">
              <MessageSquare className="h-4 w-4" aria-hidden />
            </div>
            <p className="text-xs font-semibold text-foreground">No notes yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {canManage
                ? 'Add the first response note to keep responders aligned.'
                : 'No response notes have been added to this incident yet.'}
            </p>
          </div>
        ) : (
          loadedNotes.map(note => (
            <NoteCard
              key={note.id}
              content={note.content}
              userId={note.user?.id}
              userName={note.user?.name ?? 'Deleted user'}
              userAvatar={note.user?.avatarUrl}
              userGender={note.user?.gender}
              createdAt={note.createdAt}
              isResolution={note.content.startsWith('Resolution:')}
            />
          ))
        )}

        {/* Load More Button */}
        {hasMoreNotes && (
          <div className="pt-2 text-center">
            <Button
              variant="outline"
              size="sm"
              onClick={handleLoadOlderNotes}
              disabled={isLoadingMore}
              className="text-xs"
            >
              {isLoadingMore ? (
                <>
                  <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                  Loading older notes...
                </>
              ) : (
                `Load older notes (${loadedNotes.length} of ${totalNotesCount})`
              )}
            </Button>
            {loadOlderError && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {loadOlderError}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
