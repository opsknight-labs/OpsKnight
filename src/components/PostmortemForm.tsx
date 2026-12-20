'use client';

import { useEffect, useState, useTransition } from 'react';
import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import {
  upsertPostmortem,
  type PostmortemData,
  type TimelineEvent,
  type ImpactMetrics,
  generatePostmortemDraft,
} from '@/app/(app)/postmortems/actions';
import { normalizeLegacyActionItems, type ActionItem } from '@/lib/action-items';
import type { JiraCapability } from '@/lib/jira-capabilities';
import type { JiraIssueReference } from '@/lib/jira-references';
import { notify as toast } from '@/lib/toast';
import { AI_LEAN_NOTICE } from '@/lib/intelligence/ai/notices';
import Link from 'next/link';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import { Input } from '@/components/ui/shadcn/input';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Label } from '@/components/ui/shadcn/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import ChoiceCards from '@/components/ui/ChoiceCards';
import { cn } from '@/lib/utils';
import { decodeHtmlEntities } from '@/lib/html-sanitize';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from '@/components/ui/shadcn/form';
import { useRouter } from 'next/navigation';
import PostmortemImpactInput from './postmortem/PostmortemImpactInput';

const PostmortemTimelineBuilder = dynamic(() => import('./postmortem/PostmortemTimelineBuilder'), {
  loading: () => <Skeleton className="h-48 w-full rounded-lg" />,
});
import PostmortemActionItems from './postmortem/PostmortemActionItems';
import FiveWhysBuilder, { type FiveWhysStep } from './postmortem/FiveWhysBuilder';
import ContributingFactorsSelector, {
  type FactorType,
} from './postmortem/ContributingFactorsSelector';
import IncidentJiraContext from '@/components/jira/IncidentJiraContext';
import ConfirmDialog from '@/components/ConfirmDialog';
import { useTimezone } from '@/contexts/TimezoneContext';
import { formatDateTime } from '@/lib/timezone';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  FileText,
  GitBranch,
  Globe,
  Loader2,
  Lock,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod/v3';
import { POSTMORTEM_STATUS_CONFIG } from './postmortem/shared';
import { draftPostmortemWithAiAction } from '@/app/(app)/postmortems/ai-actions';
import { mergeAiDraft } from './postmortem/merge-ai-draft';
import {
  getPostmortemAssistAction,
  type PostmortemAssistView,
} from '@/app/(app)/postmortems/intelligence-actions';
import {
  findDuplicateActionItem,
  type ActionItemSuggestion,
} from '@/lib/intelligence/postmortems/evidence-draft';
import { checkPostmortemQuality } from '@/lib/intelligence/postmortems/quality';
import {
  PostmortemActionSuggestions,
  PostmortemQualityChecklist,
  PostmortemRecurrenceStrip,
} from './postmortem/PostmortemIntelligence';
import {
  formatFiveWhys,
  parseStoredFactors,
  parseStoredFiveWhys,
} from './postmortem/root-cause-format';

const postmortemSchema = z.object({
  title: z.string().min(1, 'Title is required').max(200, 'Title must be 200 characters or fewer'),
  summary: z.string().optional(),
  status: z.enum(['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED']),
  isPublic: z.boolean(),
  rootCause: z.string().optional(),
  resolution: z.string().optional(),
  lessons: z.string().optional(),
});

type PostmortemFormValues = z.infer<typeof postmortemSchema>;

type PostmortemFormProps = {
  incidentId: string;
  initialData?: {
    id: string;
    revision?: number;
    title: string;
    summary?: string | null;
    timeline?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    impact?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    rootCause?: string | null;
    resolution?: string | null;
    actionItems?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    lessons?: string | null;
    status?: string;
    isPublic?: boolean | null;
  };
  /** Shows "Draft with AI" when an administrator has enabled AI. */
  aiDraftAvailable?: boolean;
  users?: Array<{ id: string; name: string; email: string }>;
  resolvedIncidents?: Array<{
    id: string;
    title: string;
    resolvedAt: Date | null;
    service: {
      name: string;
    };
    jiraIssues?: JiraIssueReference[];
  }>;
  /** Mandatory capability contract passed to all persisted action-item Jira surfaces. */
  jiraCapability: JiraCapability;
  /** Jira issues owned by the incident and inherited read-only by this postmortem. */
  incidentJiraIssues?: JiraIssueReference[];
};

// Helper to extract clean root cause narrative without embedded 5-whys or factor blocks
function extractNarrative(rawRootCause?: string | null): string {
  if (!rawRootCause) return '';
  return (
    rawRootCause
      .split(/### 5-Whys Analysis/i)[0]
      ?.split(/\[Contributing Factors:.*\]/i)[0]
      ?.trim() || ''
  );
}

let draftLocalSequence = 0;
function nextDraftId(prefix: string): string {
  draftLocalSequence += 1;
  return `${prefix}-${Date.now()}-${draftLocalSequence}`;
}

export default function PostmortemForm({
  incidentId,
  initialData,
  users = [],
  resolvedIncidents = [],
  jiraCapability,
  incidentJiraIssues = [],
  aiDraftAvailable = false,
}: PostmortemFormProps) {
  const router = useRouter();
  const { userTimeZone } = useTimezone();
  const [isPending, startTransition] = useTransition();
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string>(incidentId || '');

  // Parse initial data with proper types
  const parseTimeline = (timeline: unknown): TimelineEvent[] => {
    if (!timeline || !Array.isArray(timeline)) return [];
    const fallbackIdPrefix = `postmortem-${initialData?.id ?? incidentId ?? 'draft'}`;
    return timeline.map((raw: unknown, index: number) => {
      const e = (raw && typeof raw === 'object' ? raw : {}) as Partial<TimelineEvent>;
      return {
        id: e.id || `${fallbackIdPrefix}-event-${index}`,
        timestamp: e.timestamp || '',
        type: e.type || 'DETECTION',
        title: e.title || '',
        description: e.description || '',
        actor: e.actor,
      };
    });
  };

  const parseImpact = (impact: unknown): ImpactMetrics => {
    if (!impact || typeof impact !== 'object') return {};
    const imp = impact as Partial<ImpactMetrics>;
    return {
      usersAffected: imp.usersAffected,
      downtimeMinutes: imp.downtimeMinutes,
      errorRate: imp.errorRate,
      servicesAffected: Array.isArray(imp.servicesAffected) ? imp.servicesAffected : [],
      slaBreaches: imp.slaBreaches,
      revenueImpact: imp.revenueImpact,
      apiErrors: imp.apiErrors,
      performanceDegradation: imp.performanceDegradation,
    };
  };

  // Setup React Hook Form
  const form = useForm<PostmortemFormValues>({
    resolver: zodResolver(postmortemSchema),
    defaultValues: {
      title: initialData?.title || '',
      summary: initialData?.summary || '',
      status: (initialData?.status as PostmortemFormValues['status']) || 'DRAFT',
      isPublic: initialData?.isPublic ?? true,
      rootCause: extractNarrative(initialData?.rootCause),
      resolution: initialData?.resolution || '',
      lessons: initialData?.lessons || '',
    },
  });

  // State managed separately
  const [timelineEvents, setTimelineEvents] = useState<TimelineEvent[]>(
    parseTimeline(initialData?.timeline)
  );
  const [impactMetrics, setImpactMetrics] = useState<ImpactMetrics>(
    parseImpact(initialData?.impact)
  );
  const [actionItems, setActionItems] = useState<ActionItem[]>(() =>
    normalizeLegacyActionItems(initialData?.actionItems, {
      legacyIdPrefix: `postmortem-${initialData?.id ?? incidentId ?? 'draft'}`,
    })
  );
  const [fiveWhysSteps, setFiveWhysSteps] = useState<FiveWhysStep[]>(() =>
    parseStoredFiveWhys(initialData?.rootCause)
  );
  const [selectedFactors, setSelectedFactors] = useState<FactorType[]>(() =>
    parseStoredFactors(initialData?.rootCause)
  );

  const handleToggleFactor = (factor: FactorType) => {
    setSelectedFactors(prev =>
      prev.includes(factor) ? prev.filter(f => f !== factor) : [...prev, factor]
    );
  };

  const onSubmit = (data: PostmortemFormValues) => {
    setGeneralError(null);

    const targetIncidentId = selectedIncidentId || incidentId;

    if (!targetIncidentId) {
      setGeneralError('Please select an incident');
      return;
    }

    // Assemble combined rootCause structure
    const rootCauseParts: string[] = [];
    const narrative = data.rootCause?.trim();
    if (narrative) {
      rootCauseParts.push(narrative);
    }

    if (selectedFactors.length > 0) {
      rootCauseParts.push(`[Contributing Factors: ${selectedFactors.join(', ')}]`);
    }

    const validWhys = fiveWhysSteps.filter(s => s.question.trim() || s.answer.trim());
    if (validWhys.length > 0) {
      const whysFormatted = formatFiveWhys(validWhys);
      rootCauseParts.push(`### 5-Whys Analysis\n${whysFormatted}`);
    }

    const submitData: PostmortemData = {
      ...data,
      rootCause: rootCauseParts.join('\n\n'),
      timeline: timelineEvents,
      impact: impactMetrics,
      actionItems: actionItems,
      expectedRevision: initialData?.revision,
    };

    startTransition(async () => {
      try {
        const result = await upsertPostmortem(targetIncidentId, submitData);
        if (result.success) {
          setHasLocalChanges(false);
          router.push(`/postmortems/${targetIncidentId}`);
          router.refresh();
        } else {
          setGeneralError(
            'error' in result && typeof result.error === 'string' && result.error
              ? result.error
              : 'Failed to save postmortem'
          );
        }
      } catch (err: unknown) {
        setGeneralError((err instanceof Error && err.message) || 'Failed to save postmortem');
      }
    });
  };

  const [isDrafting, setIsDrafting] = useState(false);
  const [confirmAutoDraft, setConfirmAutoDraft] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [hasLocalChanges, setHasLocalChanges] = useState(false);
  const isDirty = (form.formState.isDirty || hasLocalChanges) && !isPending;

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Auto-Draft replaces these fields wholesale, with no undo.
  const hasContentToReplace = () => {
    const values = form.getValues();
    return (
      [values.summary, values.rootCause, values.resolution, values.lessons].some(v => v?.trim()) ||
      timelineEvents.length > 0 ||
      Object.values(impactMetrics).some(v => (Array.isArray(v) ? v.length > 0 : Boolean(v))) ||
      fiveWhysSteps.some(step => step.question.trim() || step.answer.trim()) ||
      selectedFactors.length > 0
    );
  };

  const requestAutoDraft = () => {
    if (hasContentToReplace()) setConfirmAutoDraft(true);
    else void handleAutoDraft();
  };

  const handleAutoDraft = async () => {
    const targetId = incidentId || selectedIncidentId;
    if (!targetId) {
      toast.error('Please select an incident first');
      return;
    }

    setIsDrafting(true);
    try {
      const draft = await generatePostmortemDraft(targetId, userTimeZone);

      // Update Form Fields
      ensureSuggestedTitle(targetId);
      if (draft.summary) form.setValue('summary', draft.summary, { shouldDirty: true });
      if (draft.rootCause) form.setValue('rootCause', draft.rootCause, { shouldDirty: true });
      if (draft.resolution) form.setValue('resolution', draft.resolution, { shouldDirty: true });
      if (draft.lessons) form.setValue('lessons', draft.lessons, { shouldDirty: true });

      // Update Complex State
      if (draft.timeline) setTimelineEvents(draft.timeline);
      if (draft.impact) setImpactMetrics(draft.impact);

      // Initialize an actionable starting 5-Whys step based on the incident service
      const inc = resolvedIncidents.find(i => i.id === targetId);
      const startingWhys: FiveWhysStep[] = [
        {
          id: nextDraftId('why-1'),
          question: `Why did ${inc?.service.name || 'the service'} experience unexpected degradation?`,
          answer: '',
        },
      ];
      setFiveWhysSteps(startingWhys);

      // Suggest initial contributing factors based on draft notes
      const inferred = parseStoredFactors(draft.rootCause);
      setSelectedFactors(inferred);

      toast.success('Draft generated successfully');
    } catch (err: unknown) {
      toast.error(
        'Failed to generate draft: ' + ((err instanceof Error && err.message) || 'Unknown error')
      );
    } finally {
      setIsDrafting(false);
    }
  };

  const [isAiDrafting, setIsAiDrafting] = useState(false);
  const [assistLoadingFor, setAssistLoadingFor] = useState<string | null>(null);

  const defaultPostmortemTitle = (targetId: string) => {
    const inc = resolvedIncidents.find(item => item.id === targetId);
    const titleText = inc?.title?.trim();
    return titleText ? `Postmortem: ${titleText}`.slice(0, 200) : '';
  };

  const ensureSuggestedTitle = (targetId: string) => {
    if (form.getValues('title')?.trim()) return false;
    const suggested = defaultPostmortemTitle(targetId);
    if (!suggested) return false;
    form.setValue('title', suggested, { shouldDirty: true, shouldValidate: true });
    return true;
  };

  const handleAiDraft = async () => {
    const targetId = incidentId || selectedIncidentId;
    if (!targetId) {
      toast.error('Please select an incident first');
      return;
    }
    if (!incidentId && assistLoadingFor === targetId) {
      return;
    }
    setIsAiDrafting(true);
    try {
      const result = await draftPostmortemWithAiAction(targetId);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      const values = form.getValues();
      const merged = mergeAiDraft(
        {
          summary: values.summary ?? '',
          rootCause: values.rootCause ?? '',
          resolution: values.resolution ?? '',
          lessons: values.lessons ?? '',
        },
        actionItems,
        result.draft,
        index => `${nextDraftId('ai-action')}-${index}`
      );
      const hasMergedContent =
        Object.values(merged.fields).some(Boolean) || merged.addedItems.length > 0;
      if (!hasMergedContent && merged.kept.length === 0) {
        toast.error(
          'AI could not generate draft content for this incident. Please try again or fill in the fields manually.'
        );
        return;
      }
      ensureSuggestedTitle(targetId);
      for (const [key, value] of Object.entries(merged.fields)) {
        if (value)
          form.setValue(key as 'summary' | 'rootCause' | 'resolution' | 'lessons', value, {
            shouldDirty: true,
          });
      }
      if (merged.addedItems.length) setActionItems(current => [...current, ...merged.addedItems]);
      if (result.degraded) toast.info(AI_LEAN_NOTICE);
      toast.success(
        merged.kept.length
          ? 'AI draft added to empty fields; fields you had already written were kept. Review everything before saving.'
          : 'AI draft added. Review and edit it before saving; nothing has been saved.'
      );
    } catch {
      toast.error('AI is unavailable right now. Try again later.');
    } finally {
      setIsAiDrafting(false);
    }
  };

  // Postmortem intelligence: null while the switch is off, and then nothing below renders.
  const assistIncidentId = incidentId || selectedIncidentId;
  const isAssistLoading = Boolean(
    !incidentId && assistIncidentId && assistLoadingFor === assistIncidentId
  );
  const [assist, setAssist] = useState<{ for: string; view: PostmortemAssistView } | null>(null);
  useEffect(() => {
    if (!assistIncidentId) return;
    let live = true;
    getPostmortemAssistAction(assistIncidentId)
      .then(view => {
        if (live) setAssist(view ? { for: assistIncidentId, view } : null);
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) {
          setAssistLoadingFor(current => (current === assistIncidentId ? null : current));
        }
      });
    return () => {
      live = false;
    };
  }, [assistIncidentId]);
  const assistView = assist?.for === assistIncidentId ? assist.view : null;
  const rootCauseDraft = useWatch({ control: form.control, name: 'rootCause' });
  const qualityIssues = assistView
    ? checkPostmortemQuality({
        rootCause: rootCauseDraft,
        actionItems,
        timeline: timelineEvents,
        window: assistView.window,
      })
    : [];
  // A suggestion the person already added (or wrote themselves) is shown as covered, not offered again.
  const suggestions = (assistView?.suggestions ?? []).map(suggestion => ({
    ...suggestion,
    duplicateOf: suggestion.duplicateOf ?? findDuplicateActionItem(suggestion.title, actionItems),
  }));
  const addSuggestion = (suggestion: ActionItemSuggestion) =>
    setActionItems(current => [
      ...current,
      {
        id: `suggested-${suggestion.key}`,
        title: suggestion.title,
        description: suggestion.description,
        status: 'OPEN',
        priority: suggestion.priority,
      },
    ]);

  const watchedTitle = useWatch({ control: form.control, name: 'title' }) || '';
  const watchedSummary = useWatch({ control: form.control, name: 'summary' }) || '';
  const watchedStatus = useWatch({ control: form.control, name: 'status' }) || 'DRAFT';
  const watchedIsPublic = useWatch({ control: form.control, name: 'isPublic' });
  const watchedResolution = useWatch({ control: form.control, name: 'resolution' }) || '';
  const watchedLessons = useWatch({ control: form.control, name: 'lessons' }) || '';

  const selectedIncident = resolvedIncidents.find(inc => inc.id === selectedIncidentId);
  const effectiveIncidentJiraIssues = incidentId
    ? incidentJiraIssues
    : (selectedIncident?.jiraIssues ?? []);

  const hasIncident = Boolean(incidentId || selectedIncidentId);
  const hasImpact = Object.values(impactMetrics).some(v =>
    Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null
  );
  const hasRootCause = Boolean(
    rootCauseDraft?.trim() ||
    watchedResolution.trim() ||
    selectedFactors.length > 0 ||
    fiveWhysSteps.some(s => s.question.trim() || s.answer.trim())
  );

  const readinessChecks = [
    { id: 'pm-incident', label: 'Incident linked', done: hasIncident },
    {
      id: 'pm-overview',
      label: 'Title & summary',
      done: Boolean(watchedTitle.trim() && watchedSummary.trim()),
    },
    {
      id: 'pm-timeline',
      label: 'Timeline',
      done: timelineEvents.length > 0,
      count: timelineEvents.length,
    },
    { id: 'pm-impact', label: 'Impact metrics', done: hasImpact },
    { id: 'pm-rca', label: 'Root cause', done: hasRootCause },
    {
      id: 'pm-actions',
      label: 'Action items',
      done: actionItems.length > 0,
      count: actionItems.length,
    },
    { id: 'pm-lessons', label: 'Lessons learned', done: Boolean(watchedLessons.trim()) },
  ];
  const readinessScore = Math.round(
    (readinessChecks.filter(c => c.done).length / readinessChecks.length) * 100
  );
  const statusConfig =
    watchedStatus === 'PUBLISHED'
      ? POSTMORTEM_STATUS_CONFIG.PUBLISHED
      : watchedStatus === 'IN_REVIEW'
        ? POSTMORTEM_STATUS_CONFIG.IN_REVIEW
        : watchedStatus === 'ARCHIVED'
          ? POSTMORTEM_STATUS_CONFIG.ARCHIVED
          : POSTMORTEM_STATUS_CONFIG.DRAFT;

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        <ConfirmDialog
          isOpen={confirmAutoDraft}
          title="Replace what you have written?"
          message="Auto-Draft overwrites the summary, root cause, resolution, lessons, timeline, impact, 5 Whys and contributing factors with a fresh draft built from the incident. This cannot be undone."
          confirmText="Replace with draft"
          cancelText="Keep my content"
          variant="warning"
          onConfirm={() => {
            setConfirmAutoDraft(false);
            void handleAutoDraft();
          }}
          onCancel={() => setConfirmAutoDraft(false)}
        />

        <ConfirmDialog
          isOpen={confirmDiscard}
          title="Discard unsaved postmortem changes?"
          message="You have unsaved edits on this postmortem. Leaving now will discard your changes."
          confirmText="Discard changes"
          cancelText="Keep editing"
          variant="warning"
          onConfirm={() => {
            setConfirmDiscard(false);
            setHasLocalChanges(false);
            router.back();
          }}
          onCancel={() => setConfirmDiscard(false)}
        />

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Primary Authoring Canvas */}
          <div className="rounded-xl border border-border bg-card text-card-foreground shadow-xs divide-y divide-border lg:col-span-8 min-w-0">
            {/* Section 1: Incident Context */}
            <section id="pm-incident" className="space-y-4 p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-foreground">1. Incident & Context</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Anchor this review to a resolved incident to pull timeline events and alerts.
                  </p>
                </div>
                {hasIncident && (
                  <Badge variant="outline" size="xs" className="font-mono text-2xs">
                    {selectedIncident?.service.name || 'Linked'}
                  </Badge>
                )}
              </div>

              {!incidentId && resolvedIncidents.length > 0 && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="pm-resolved-incident">Resolved Incident</Label>
                    <Select
                      value={selectedIncidentId}
                      onValueChange={nextId => {
                        setSelectedIncidentId(nextId);
                        setAssistLoadingFor(nextId || null);
                      }}
                    >
                      <SelectTrigger id="pm-resolved-incident">
                        <SelectValue placeholder="Select a resolved incident..." />
                      </SelectTrigger>
                      <SelectContent>
                        {resolvedIncidents.map(incident => (
                          <SelectItem key={incident.id} value={incident.id}>
                            {decodeHtmlEntities(incident.title)} ({incident.service.name}) -
                            Resolved{' '}
                            {incident.resolvedAt
                              ? formatDateTime(incident.resolvedAt, userTimeZone, {
                                  format: 'date',
                                })
                              : 'N/A'}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      Choose the incident for which you want to create a postmortem.
                    </p>
                  </div>

                  {selectedIncident && (
                    <div className="rounded-lg border border-blue-500/30 bg-blue-500/8 p-3.5 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-foreground">
                            {decodeHtmlEntities(selectedIncident.title)}
                          </div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            Service:{' '}
                            <span className="font-medium">{selectedIncident.service.name}</span>
                            {selectedIncident.resolvedAt && (
                              <>
                                {' · Resolved '}
                                {formatDateTime(selectedIncident.resolvedAt, userTimeZone, {
                                  format: 'date',
                                })}
                              </>
                            )}
                          </div>
                        </div>
                        <Link
                          href={`/incidents/${selectedIncident.id}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          View incident
                          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      </div>
                      <IncidentJiraContext issues={effectiveIncidentJiraIssues} />
                    </div>
                  )}
                </div>
              )}

              {!incidentId && resolvedIncidents.length === 0 && (
                <div className="rounded-lg border border-dashed border-border bg-muted/20 p-4 text-sm text-muted-foreground flex flex-wrap items-center justify-between gap-3">
                  <span>
                    Every resolved incident already has a postmortem. Resolve an open incident to
                    document a new review.
                  </span>
                  <Button asChild type="button" variant="outline" size="sm">
                    <Link href="/incidents?status=RESOLVED">Browse incidents</Link>
                  </Button>
                </div>
              )}

              {incidentId && effectiveIncidentJiraIssues.length > 0 && (
                <div className="rounded-lg border border-blue-200/80 bg-blue-50/40 p-3.5 dark:border-blue-500/30 dark:bg-blue-500/10 space-y-1.5">
                  <div className="text-xs font-semibold text-foreground">
                    Inherited incident context
                  </div>
                  <p className="text-xs text-muted-foreground">
                    These Jira issues belong to the incident and stay read-only across this
                    postmortem.
                  </p>
                  <IncidentJiraContext issues={effectiveIncidentJiraIssues} />
                </div>
              )}

              <PostmortemRecurrenceStrip recurrence={assistView?.recurrence} />
            </section>

            {/* Section 2: Overview, Title & Publishing Visibility */}
            <section id="pm-overview" className="space-y-4 p-5 sm:p-6">
              <div>
                <h2 className="text-base font-semibold text-foreground">2. Basic Information</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Define the retrospective title, executive summary, workflow state, and audience.
                </p>
              </div>

              <FormField
                control={form.control}
                name="title"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Title *</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g., Database Connection Pool Exhaustion" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="summary"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Executive Summary</FormLabel>
                    <FormControl>
                      <Textarea
                        rows={4}
                        placeholder="Provide a high-level summary for stakeholders..."
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      Clear executive overview of customer impact and recovery.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-1 gap-4 pt-1">
                <FormField
                  control={form.control}
                  name="status"
                  render={({ field }) => (
                    <FormItem className="max-w-xs">
                      <FormLabel>Status</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select status" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {Object.entries(POSTMORTEM_STATUS_CONFIG).map(([key, config]) => (
                            <SelectItem key={key} value={key}>
                              {config.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="isPublic"
                  render={({ field }) => (
                    <FormItem className="space-y-2">
                      <ChoiceCards
                        name="pm-visibility"
                        legend="Visibility"
                        columns={2}
                        value={field.value ? 'public' : 'private'}
                        onChange={val => field.onChange(val === 'public')}
                        choices={[
                          {
                            value: 'public',
                            title: 'Public',
                            body: 'Visible on connected public status pages when published.',
                          },
                          {
                            value: 'private',
                            title: 'Private',
                            body: 'Internal only — never exposed on public status pages.',
                          },
                        ]}
                      />
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </section>

            {/* Section 3: Incident Timeline */}
            <section id="pm-timeline" className="space-y-4 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-foreground">3. Incident Timeline</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Capture detection, escalation, mitigation, and resolution milestones.
                  </p>
                </div>
                {timelineEvents.length > 0 && (
                  <Badge variant="outline" size="xs" className="tabular-nums">
                    {timelineEvents.length} event{timelineEvents.length === 1 ? '' : 's'}
                  </Badge>
                )}
              </div>
              <PostmortemTimelineBuilder
                embedded
                events={timelineEvents}
                onChange={setTimelineEvents}
              />
            </section>

            {/* Section 4: Impact Metrics */}
            <section id="pm-impact" className="space-y-4 p-5 sm:p-6">
              <div>
                <h2 className="text-base font-semibold text-foreground">4. Impact Assessment</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Quantify affected users, total downtime, error spikes, and SLA impact.
                </p>
              </div>
              <PostmortemImpactInput embedded metrics={impactMetrics} onChange={setImpactMetrics} />
            </section>

            {/* Section 5: Root Cause Analysis & 5-Whys Studio */}
            <section id="pm-rca" className="space-y-6 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                    <GitBranch className="h-4 w-4 text-primary" aria-hidden="true" />
                    5. Root Cause Analysis &amp; 5-Whys Studio
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Tag systemic contributing factors and trace the chain of causes.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <FormLabel className="text-sm font-semibold">Contributing Factors</FormLabel>
                  <span className="text-xs text-muted-foreground">
                    Select all that contributed to this incident
                  </span>
                </div>
                <ContributingFactorsSelector
                  selectedFactors={selectedFactors}
                  onToggle={handleToggleFactor}
                  isEditable={true}
                />
              </div>

              <div className="pt-4 border-t border-border/70">
                <FiveWhysBuilder
                  initialSteps={fiveWhysSteps}
                  onChange={setFiveWhysSteps}
                  isEditable={true}
                />
              </div>

              <FormField
                control={form.control}
                name="rootCause"
                render={({ field }) => (
                  <FormItem className="pt-4 border-t border-border/70">
                    <FormLabel>Technical Root Cause Narrative</FormLabel>
                    <FormControl>
                      <Textarea
                        rows={5}
                        placeholder="Explain the technical sequence, failure modes, and underlying conditions in detail..."
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      Detailed technical analysis for engineering retrospectives.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="resolution"
                render={({ field }) => (
                  <FormItem className="pt-4 border-t border-border/70">
                    <FormLabel>Mitigation &amp; Resolution Steps</FormLabel>
                    <FormControl>
                      <Textarea
                        rows={4}
                        placeholder="Describe how the service was recovered and how stability was verified..."
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>Actions taken to restore full service health.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </section>

            {/* Section 6: Action Items */}
            <section id="pm-actions" className="space-y-4 p-5 sm:p-6">
              <PostmortemActionItems
                embedded
                actionItems={actionItems}
                onChange={setActionItems}
                users={users}
                jiraCapability={jiraCapability}
                incidentJiraIssues={effectiveIncidentJiraIssues}
                incidentId={assistIncidentId || undefined}
              />
              <PostmortemActionSuggestions suggestions={suggestions} onAdd={addSuggestion} />
            </section>

            {/* Section 7: Lessons Learned */}
            <section id="pm-lessons" className="space-y-4 p-5 sm:p-6">
              <div>
                <h2 className="text-base font-semibold text-foreground">6. Lessons Learned</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Capture what worked well, operational friction, and systemic improvements.
                </p>
              </div>
              <FormField
                control={form.control}
                name="lessons"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>What went well, what could be improved?</FormLabel>
                    <FormControl>
                      <Textarea
                        rows={4}
                        placeholder="1. What went well during the response?&#10;2. What could be improved?&#10;3. Where did we get lucky?"
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      Key takeaways and recommendations for future resilience.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </section>

            {/* Footer Submit Bar */}
            <div className="space-y-3 bg-muted/20 px-5 py-4 sm:px-6">
              {generalError && (
                <Alert variant="destructive">
                  <AlertCircle className="w-4 h-4" />
                  <AlertDescription>{generalError}</AlertDescription>
                </Alert>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  Readiness{' '}
                  <span className="font-semibold text-foreground tabular-nums">
                    {readinessScore}%
                  </span>
                  {' · '}
                  {timelineEvents.length} timeline event{timelineEvents.length === 1 ? '' : 's'}
                  {' · '}
                  {actionItems.length} action item{actionItems.length === 1 ? '' : 's'}
                </p>
                <div className="flex items-center gap-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (isDirty) setConfirmDiscard(true);
                      else router.back();
                    }}
                    disabled={isPending}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={isPending}>
                    {isPending ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Saving...
                      </>
                    ) : initialData ? (
                      'Update Postmortem'
                    ) : (
                      'Create Postmortem'
                    )}
                  </Button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Sticky Inspector & Studio Assistant */}
          <aside className="rounded-xl border border-border bg-card text-card-foreground shadow-xs divide-y divide-border lg:col-span-4 lg:sticky lg:top-6">
            {/* Readiness Header */}
            <div className="space-y-3 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Review Readiness
                </span>
                <span className="text-sm font-semibold text-foreground tabular-nums">
                  {readinessScore}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    'h-full transition-all duration-300',
                    readinessScore >= 85
                      ? 'bg-emerald-500'
                      : readinessScore >= 45
                        ? 'bg-primary'
                        : 'bg-amber-500'
                  )}
                  style={{ width: `${readinessScore}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <Badge variant={statusConfig.variant} size="xs">
                  {statusConfig.label}
                </Badge>
                <Badge variant="outline" size="xs" className="gap-1">
                  {watchedIsPublic ? (
                    <>
                      <Globe className="h-2.5 w-2.5" aria-hidden="true" />
                      Public
                    </>
                  ) : (
                    <>
                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                      Private
                    </>
                  )}
                </Badge>
              </div>
            </div>

            {/* Drafting Assistant */}
            <div className="space-y-2.5 p-4 sm:p-5">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Drafting Assistant
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Populate structured fields from incident telemetry and response notes.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={requestAutoDraft}
                  disabled={
                    isAssistLoading ||
                    isDrafting ||
                    isAiDrafting ||
                    (!incidentId && !selectedIncidentId)
                  }
                  className="flex-1 min-w-[120px] border-border hover:bg-muted"
                >
                  {isDrafting || isAssistLoading ? (
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5 mr-1.5 text-primary" />
                  )}
                  {isAssistLoading ? 'Loading incident…' : 'Auto-Draft'}
                </Button>
                {aiDraftAvailable && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAiDraft}
                    disabled={
                      isAssistLoading ||
                      isAiDrafting ||
                      isDrafting ||
                      (!incidentId && !selectedIncidentId)
                    }
                    className="flex-1 min-w-[120px] border-purple-500/30 hover:bg-purple-500/10 hover:text-purple-600 dark:hover:text-purple-300"
                  >
                    {isAiDrafting || isAssistLoading ? (
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 mr-1.5 text-purple-600 dark:text-purple-400" />
                    )}
                    {isAssistLoading ? 'Loading incident…' : 'Draft with AI'}
                  </Button>
                )}
              </div>
            </div>

            {/* Live Card Preview */}
            <div className="space-y-2.5 p-4 sm:p-5">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Live Summary Preview
              </div>
              <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                <p className="text-xs font-semibold text-foreground line-clamp-2">
                  {decodeHtmlEntities(watchedTitle.trim()) || 'Untitled Incident Retrospective'}
                </p>
                <p className="text-xs text-muted-foreground line-clamp-3">
                  {watchedSummary.trim() ||
                    'Executive summary appears here as you document customer impact and remediation.'}
                </p>
                <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 text-2xs text-muted-foreground tabular-nums">
                  <span>{timelineEvents.length} timeline</span>
                  <span>·</span>
                  <span>{actionItems.length} actions</span>
                  {impactMetrics.downtimeMinutes !== undefined && (
                    <>
                      <span>·</span>
                      <span>{impactMetrics.downtimeMinutes}m downtime</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Section Jump Outline */}
            <nav aria-label="Postmortem sections" className="p-4 sm:p-5 space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground pb-1">
                Sections
              </p>
              {readinessChecks.map(item => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  className="flex items-center justify-between rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground transition-colors"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {item.done ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />
                    )}
                    <span className={cn('truncate', item.done && 'text-foreground font-medium')}>
                      {item.label}
                    </span>
                  </span>
                  {typeof item.count === 'number' && item.count > 0 && (
                    <span className="text-2xs font-medium text-muted-foreground tabular-nums">
                      {item.count}
                    </span>
                  )}
                </a>
              ))}
            </nav>

            {qualityIssues.length > 0 && (
              <div className="p-4 sm:p-5">
                <PostmortemQualityChecklist issues={qualityIssues} />
              </div>
            )}
          </aside>
        </div>
      </form>
    </Form>
  );
}
