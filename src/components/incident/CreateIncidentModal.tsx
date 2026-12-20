'use client';

import * as React from 'react';
import { useActionState, useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useForm, useWatch, type FieldErrors } from 'react-hook-form';
import { useRouter } from 'next/navigation';
import { notify as toast } from '@/lib/toast';
import Link from 'next/link';
import * as z from 'zod/v3';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Eye,
  FileText,
  Globe,
  Hash,
  LayoutTemplate,
  Loader2,
  Lock,
  PenLine,
  Radio,
  Search,
  Server,
  SlidersHorizontal,
  Users,
  ShieldAlert,
  X,
} from 'lucide-react';

import { createIncident, getIncidentCreationContext } from '@/app/(app)/incidents/actions';
import CustomFieldInput from '@/components/CustomFieldInput';
import CreateIncidentSuggestions from '@/components/incident/CreateIncidentSuggestions';
import TruncatedText from '@/components/patterns/TruncatedText';
import UserAvatar from '@/components/UserAvatar';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import {
  INCIDENT_PRIORITY_DEFINITIONS,
  INCIDENT_URGENCY_DEFINITIONS,
} from '@/lib/incidents/priority';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/shadcn/command';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/shadcn/form';
import { Input } from '@/components/ui/shadcn/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/shadcn/popover';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { useCreateIncidentModal } from '@/contexts/IncidentCreationModalContext';
import { cn } from '@/lib/utils';

// crypto.randomUUID is undefined on plain-http self-hosted installs.
const newSubmitKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

type EscalationStep = {
  id: string;
  stepOrder: number;
  delayMinutes: number;
  targetType: string;
  targetUser?: { id: string; name: string; email: string; avatarUrl?: string | null } | null;
  targetTeam?: { id: string; name: string } | null;
  targetSchedule?: { id: string; name: string } | null;
};

type EscalationPolicy = {
  id: string;
  name: string;
  steps: EscalationStep[];
};

type Service = {
  id: string;
  name: string;
  defaultIncidentVisibility?: 'PUBLIC' | 'PRIVATE';
  team?: { id: string; name: string } | null;
  policy?: EscalationPolicy | null;
  slackChannel?: string | null;
};

type UserRecord = {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  gender?: string | null;
};

type Team = { id: string; name: string };

type Template = {
  id: string;
  name: string;
  description?: string | null;
  title: string;
  descriptionText?: string | null;
  defaultUrgency: 'HIGH' | 'MEDIUM' | 'LOW';
  defaultPriority?: string | null;
  defaultService?: { id: string; name: string } | null;
};

type CustomField = {
  id: string;
  name: string;
  key: string;
  type: 'TEXT' | 'NUMBER' | 'DATE' | 'SELECT' | 'BOOLEAN' | 'URL' | 'EMAIL';
  required: boolean;
  defaultValue?: string | null;
  options?: unknown;
};

/** An untouched checkbox is a deliberate "No", so a BOOLEAN field without a value submits 'false'. */
function effectiveCustomFieldValue(
  field: { type: string; defaultValue?: string | null },
  entered: string | undefined
): string {
  return (entered ?? field.defaultValue ?? (field.type === 'BOOLEAN' ? 'false' : '')).trim();
}

type ContextData = {
  canCreateIncident: boolean;
  services: Service[];
  users: UserRecord[];
  teams: Team[];
  customFields: CustomField[];
  templates: Template[];
};

const formSchema = z.object({
  // Same lower bound as templates and the API, so a short template title can still be submitted.
  title: z.string().trim().min(1, { message: 'Please enter an incident title.' }).max(255),
  description: z.string().optional(),
  serviceId: z
    .string({ required_error: 'Please select an affected service.' })
    .min(1, 'Please select an affected service.'),
  urgency: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  priority: z.string().optional(),
  assigneeId: z.string().optional(),
  visibility: z.enum(['PUBLIC', 'PRIVATE']),
  dedupKey: z.string().max(200).optional(),
});

type FormValues = z.infer<typeof formSchema>;
type OpenOptions = { serviceId?: string; templateId?: string } | null;

const FIELD_LABEL_CLASS =
  'text-xs font-medium text-foreground flex items-center justify-between gap-3';
const CONTROL_CLASS =
  'h-10 sm:h-9 rounded-md border-border bg-background transition-colors hover:border-foreground/25 focus-visible:ring-2 focus-visible:ring-ring/20';
const SEGMENT_TRACK_CLASS =
  'rounded-md border border-border/90 bg-muted/75 p-0.5 dark:bg-zinc-900/90';
const SEGMENT_ACTIVE_CLASS =
  'bg-background font-semibold text-foreground shadow-xs ring-1 ring-border/90 dark:bg-zinc-800 dark:text-zinc-50 dark:ring-white/15';
const SEGMENT_IDLE_CLASS = 'text-muted-foreground hover:text-foreground';
const DROPDOWN_CONTENT_CLASS =
  'pointer-events-auto overflow-hidden rounded-lg border border-border bg-popover p-0 text-popover-foreground shadow-xl';
const DROPDOWN_LIST_CLASS = 'max-h-[260px] overflow-y-auto overscroll-contain p-1';

const URGENCY_OPTIONS = [
  {
    value: 'HIGH' as const,
    label: 'High',
    sublabel: 'Immediate paging',
    desc: 'Alerts on-call responders immediately via their configured notification channels',
    dotClass: 'bg-rose-500',
  },
  {
    value: 'MEDIUM' as const,
    label: 'Medium',
    sublabel: 'Standard triage',
    desc: 'Pages on-call responders via their configured notification preferences',
    dotClass: 'bg-amber-500',
  },
  {
    value: 'LOW' as const,
    label: 'Low',
    sublabel: 'Non-urgent',
    desc: INCIDENT_URGENCY_DEFINITIONS.LOW.description,
    dotClass: 'bg-emerald-500',
  },
];

const PRIORITY_OPTIONS = [
  {
    value: 'P1',
    label: INCIDENT_PRIORITY_DEFINITIONS.P1.label,
    description: INCIDENT_PRIORITY_DEFINITIONS.P1.description,
    dotClass: 'bg-rose-500',
  },
  {
    value: 'P2',
    label: INCIDENT_PRIORITY_DEFINITIONS.P2.label,
    description: INCIDENT_PRIORITY_DEFINITIONS.P2.description,
    dotClass: 'bg-orange-500',
  },
  {
    value: 'P3',
    label: INCIDENT_PRIORITY_DEFINITIONS.P3.label,
    description: INCIDENT_PRIORITY_DEFINITIONS.P3.description,
    dotClass: 'bg-amber-500',
  },
  {
    value: 'P4',
    label: INCIDENT_PRIORITY_DEFINITIONS.P4.label,
    description: INCIDENT_PRIORITY_DEFINITIONS.P4.description,
    dotClass: 'bg-sky-500',
  },
  {
    value: 'P5',
    label: INCIDENT_PRIORITY_DEFINITIONS.P5.label,
    description: INCIDENT_PRIORITY_DEFINITIONS.P5.description,
    dotClass: 'bg-slate-400',
  },
];

const QUICK_SNIPPETS = [
  { label: '+ Symptoms', snippet: '\n\n**Symptoms:**\n- ' },
  { label: '+ Impact', snippet: '\n\n**Customer Impact:**\n- ' },
  { label: '+ Mitigation', snippet: '\n\n**Mitigation Steps:**\n- ' },
];

function parseInlineMarkdown(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^\)]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={match.index} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={match.index}
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground border border-border/60"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[') && token.includes('](')) {
      const closeBracket = token.indexOf('](');
      const label = token.slice(1, closeBracket);
      parts.push(
        <span key={match.index} className="text-primary underline font-medium">
          {label}
        </span>
      );
    }
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts.length > 0 ? parts : text;
}

function renderMarkdown(content: string): React.ReactNode {
  if (!content.trim()) {
    return (
      <div className="flex flex-col items-center justify-center py-6 text-center text-xs text-muted-foreground">
        <FileText className="h-5 w-5 mb-1.5 opacity-40" />
        <p className="font-medium">No description provided</p>
        <p className="text-[11px] opacity-75 mt-0.5">
          Switch to the Write tab to add incident context and details.
        </p>
      </div>
    );
  }

  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeBlockLines: string[] = [];

  for (const [i, line] of lines.entries()) {
    if (line.startsWith('```')) {
      if (inCodeBlock) {
        elements.push(
          <pre
            key={`code-${i}`}
            className="my-2 rounded-lg bg-muted/70 p-3 font-mono text-xs overflow-x-auto border border-border/70 text-foreground"
          >
            <code>{codeBlockLines.join('\n')}</code>
          </pre>
        );
        codeBlockLines = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBlockLines.push(line);
      continue;
    }

    if (line.startsWith('### ')) {
      elements.push(
        <h4 key={i} className="text-xs font-bold text-foreground mt-2 mb-1">
          {parseInlineMarkdown(line.slice(4))}
        </h4>
      );
    } else if (line.startsWith('## ')) {
      elements.push(
        <h3 key={i} className="text-sm font-bold text-foreground mt-2.5 mb-1">
          {parseInlineMarkdown(line.slice(3))}
        </h3>
      );
    } else if (line.startsWith('# ')) {
      elements.push(
        <h2 key={i} className="text-base font-bold text-foreground mt-3 mb-1.5">
          {parseInlineMarkdown(line.slice(2))}
        </h2>
      );
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      elements.push(
        <li key={i} className="ml-4 list-disc text-xs text-foreground/90 leading-relaxed">
          {parseInlineMarkdown(line.slice(2))}
        </li>
      );
    } else if (line.trim() === '') {
      elements.push(<div key={i} className="h-1.5" />);
    } else {
      elements.push(
        <p key={i} className="text-xs text-foreground/90 leading-relaxed">
          {parseInlineMarkdown(line)}
        </p>
      );
    }
  }

  if (inCodeBlock && codeBlockLines.length > 0) {
    elements.push(
      <pre
        key="code-end"
        className="my-2 rounded-lg bg-muted/70 p-3 font-mono text-xs overflow-x-auto border border-border/70 text-foreground"
      >
        <code>{codeBlockLines.join('\n')}</code>
      </pre>
    );
  }

  return <div className="space-y-1">{elements}</div>;
}

function CreateIncidentModalContent({
  onClose,
  onForceClose,
  onPendingChange,
  openOptions,
}: {
  onClose: () => void;
  onForceClose: () => void;
  onPendingChange?: (pending: boolean) => void;
  openOptions: OpenOptions;
}) {
  const router = useRouter();
  const titleInputRef = useRef<HTMLInputElement>(null);

  const [contextData, setContextData] = useState<ContextData | null>(null);
  const [loading, setLoading] = useState(true);
  const [contextError, setContextError] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState(openOptions?.templateId || '');
  const [templateSearchOpen, setTemplateSearchOpen] = useState(false);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [serviceOpen, setServiceOpen] = useState(false);
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [descTab, setDescTab] = useState<'write' | 'preview'>('write');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const userOverrodeVisibility = useRef(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: '',
      description: '',
      serviceId: openOptions?.serviceId || '',
      urgency: 'HIGH',
      priority: '',
      assigneeId: 'unassigned',
      visibility: 'PUBLIC',
      dedupKey: '',
    },
  });

  const [watchedTitle, watchedServiceId, watchedUrgency, watchedPriority, watchedAssigneeId] =
    useWatch({
      control: form.control,
      name: ['title', 'serviceId', 'urgency', 'priority', 'assigneeId'],
    });

  // Reset paths must re-derive the service default: the sync effect below only
  // reruns when the default changes, so a hard-coded PUBLIC would stick and
  // publish a PRIVATE-default service's incident to the status page.
  // A ref keeps resetForm/applyTemplate stable for the context-loading effect.
  const contextServicesRef = useRef<Service[]>([]);
  const serviceDefaultVisibility = useCallback(
    (serviceId: string) =>
      contextServicesRef.current.find(s => s.id === serviceId)?.defaultIncidentVisibility ??
      'PUBLIC',
    []
  );

  const resetForm = useCallback(() => {
    userOverrodeVisibility.current = false;
    setCustomFieldValues({});
    form.reset({
      title: '',
      description: '',
      serviceId: openOptions?.serviceId || '',
      urgency: 'HIGH',
      priority: '',
      assigneeId: 'unassigned',
      visibility: serviceDefaultVisibility(openOptions?.serviceId || ''),
      dedupKey: '',
    });
  }, [form, openOptions?.serviceId, serviceDefaultVisibility]);

  const applyTemplate = useCallback(
    (template: Template) => {
      userOverrodeVisibility.current = false;
      setCustomFieldValues({});
      // A default service outside this user's list cannot be submitted; leave it unset (as mobile does).
      const templateServiceId = template.defaultService?.id || '';
      const serviceId = contextServicesRef.current.some(s => s.id === templateServiceId)
        ? templateServiceId
        : '';
      form.reset({
        title: template.title,
        description: template.descriptionText || '',
        serviceId,
        urgency: template.defaultUrgency,
        priority: template.defaultPriority || '',
        assigneeId: 'unassigned',
        visibility: serviceDefaultVisibility(serviceId),
        dedupKey: '',
      });
    },
    [form, serviceDefaultVisibility]
  );

  useEffect(() => {
    let cancelled = false;

    getIncidentCreationContext()
      .then(data => {
        if (cancelled) return;
        const ctx = data as ContextData;
        contextServicesRef.current = ctx.services;
        setContextData(ctx);
        setLoading(false);

        if (ctx.customFields?.some(f => f.required && !effectiveCustomFieldValue(f, undefined))) {
          setAdvancedOpen(true);
        }

        if (openOptions?.templateId) {
          const matched = ctx.templates.find(template => template.id === openOptions.templateId);
          if (matched) {
            setSelectedTemplateId(matched.id);
            applyTemplate(matched);
          }
        }
      })
      .catch(() => {
        if (cancelled) return;
        setContextError(true);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [applyTemplate, openOptions]);

  useEffect(() => {
    if (contextData && !loading) {
      const timer = setTimeout(() => titleInputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
  }, [contextData, loading]);

  const services = useMemo(() => contextData?.services || [], [contextData?.services]);
  const selectableServiceIds = useMemo(() => new Set(services.map(s => s.id)), [services]);
  const users = useMemo(() => contextData?.users || [], [contextData?.users]);
  const teams = useMemo(() => contextData?.teams || [], [contextData?.teams]);
  const templates = useMemo(() => contextData?.templates || [], [contextData?.templates]);
  const customFields = useMemo(() => contextData?.customFields || [], [contextData?.customFields]);

  // A repeated Cmd/Ctrl+Enter must not queue a second create: ignore submits while one is in
  // flight, and send a per-attempt key so the server replays the first result if one slips through.
  const submitInFlightRef = useRef(false);
  const submitKeyRef = useRef(newSubmitKey());
  const [state, formAction, isPending] = useActionState(
    async (
      _prevState: { id: string; outcome?: 'CREATED' | 'MERGED' | 'REOPENED' } | null,
      formData: FormData
    ) => {
      try {
        return await createIncident(formData);
      } catch (err) {
        submitInFlightRef.current = false;
        toast.error(err, {
          description: 'Failed to create incident. Please check the fields and try again.',
        });
        return null;
      }
    },
    null
  );

  useEffect(() => {
    onPendingChange?.(isPending);
    return () => onPendingChange?.(false);
  }, [isPending, onPendingChange]);

  useEffect(() => {
    if (state?.id) {
      submitInFlightRef.current = false;
      submitKeyRef.current = newSubmitKey();
      // Dedup can land the report on an existing incident; say so instead of a silent jump.
      if (state.outcome === 'MERGED') toast.info('Report merged into the existing incident');
      else if (state.outcome === 'REOPENED') toast.info('Incident reopened from your report');
      onForceClose();
      router.push(`/incidents/${state.id}`);
    }
  }, [state, router, onForceClose]);

  const onInvalid = useCallback((errors: FieldErrors<FormValues>) => {
    const missingFields: string[] = [];
    if (errors.serviceId) {
      missingFields.push('Affected Service');
    }
    if (errors.title) {
      missingFields.push('Incident Title');
    }
    Object.keys(errors).forEach(key => {
      if (key !== 'serviceId' && key !== 'title') {
        missingFields.push(key);
      }
    });

    if (errors.serviceId && !errors.title) {
      toast.warning('Please select an affected service.', {
        description: 'An affected service is required before creating the incident.',
      });
      setServiceOpen(true);
    } else if (errors.title && !errors.serviceId) {
      toast.warning(errors.title.message || 'Please enter an incident title.', {
        description: 'Enter a clear, concise title describing what is failing.',
      });
      titleInputRef.current?.focus();
    } else {
      toast.warning('Please fill in all required fields.', {
        description: `Required fields missing: ${missingFields.join(', ')}.`,
      });
      if (errors.serviceId) {
        setServiceOpen(true);
      } else if (errors.title) {
        titleInputRef.current?.focus();
      }
    }
  }, []);

  const onSubmit = useCallback(
    (data: FormValues) => {
      if (submitInFlightRef.current) return;
      const missingCustomFields = customFields.filter(field => {
        if (!field.required) return false;
        return !effectiveCustomFieldValue(field, customFieldValues[field.id]);
      });
      if (missingCustomFields.length > 0) {
        setAdvancedOpen(true);
        const names = missingCustomFields.map(f => f.name).join(', ');
        toast.warning(`Required field missing: ${names}`, {
          description: 'Please fill in all required custom fields before creating the incident.',
        });
        return;
      }

      const formData = new FormData();
      formData.append('title', data.title);
      formData.append('description', data.description || '');
      formData.append('serviceId', data.serviceId);
      formData.append('urgency', data.urgency);
      formData.append('visibility', data.visibility);
      if (data.priority) formData.append('priority', data.priority);

      if (data.assigneeId && data.assigneeId !== 'unassigned') {
        if (data.assigneeId.startsWith('team:')) {
          formData.append('teamId', data.assigneeId.replace('team:', ''));
        } else if (data.assigneeId.startsWith('user:')) {
          formData.append('assigneeId', data.assigneeId.replace('user:', ''));
        } else {
          formData.append('assigneeId', data.assigneeId);
        }
      }

      if (data.dedupKey) formData.append('dedupKey', data.dedupKey);
      if (selectedTemplateId) formData.append('templateId', selectedTemplateId);

      customFields.forEach(field => {
        const entered = customFieldValues[field.id];
        const effectiveValue = effectiveCustomFieldValue(field, entered);
        // A cleared field is sent empty on purpose; leaving it out would apply its default.
        if (effectiveValue || entered !== undefined) {
          formData.append(`customField_${field.id}`, effectiveValue);
        }
      });

      formData.append('idempotencyKey', submitKeyRef.current);
      submitInFlightRef.current = true;
      React.startTransition(() => {
        formAction(formData);
      });
    },
    [customFieldValues, customFields, formAction, selectedTemplateId]
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (isPending || submitInFlightRef.current) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        form.handleSubmit(onSubmit, onInvalid)();
      }
    },
    [form, isPending, onSubmit, onInvalid]
  );

  const selectedService = useMemo(
    () => services.find(s => s.id === watchedServiceId),
    [services, watchedServiceId]
  );

  useEffect(() => {
    if (userOverrodeVisibility.current) return;
    if (selectedService?.defaultIncidentVisibility) {
      form.setValue('visibility', selectedService.defaultIncidentVisibility);
    }
  }, [selectedService?.defaultIncidentVisibility, form]);

  const selectedAssigneeUser = useMemo(
    () => users.find(u => watchedAssigneeId === `user:${u.id}` || watchedAssigneeId === u.id),
    [users, watchedAssigneeId]
  );

  const selectedAssigneeTeam = useMemo(
    () => teams.find(t => watchedAssigneeId === `team:${t.id}` || watchedAssigneeId === t.id),
    [teams, watchedAssigneeId]
  );

  const selectedPriorityConfig = useMemo(
    () => PRIORITY_OPTIONS.find(p => p.value === watchedPriority),
    [watchedPriority]
  );

  const selectedUrgencyConfig = useMemo(
    () => URGENCY_OPTIONS.find(u => u.value === watchedUrgency) ?? URGENCY_OPTIONS[0],
    [watchedUrgency]
  );

  const selectedTemplate = useMemo(
    () => templates.find(t => t.id === selectedTemplateId),
    [templates, selectedTemplateId]
  );

  const appendSnippet = (snippet: string) => {
    const current = form.getValues('description') || '';
    form.setValue('description', current + snippet, { shouldValidate: true });
  };

  return (
    <DialogPrimitive.Content
      className="fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[95vw] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-xl outline-hidden duration-150 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
      onKeyDown={handleKeyDown}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <div className="min-w-0 flex items-center gap-2">
          <DialogPrimitive.Title className="text-[15px] font-semibold tracking-tight text-foreground truncate">
            Declare Incident
          </DialogPrimitive.Title>
          {selectedTemplate && (
            <TruncatedText
              text={`/ ${selectedTemplate.name}`}
              side="bottom"
              className="hidden sm:block max-w-[220px] text-xs text-muted-foreground"
            />
          )}
          <DialogPrimitive.Description className="sr-only">
            Create an incident, assign responders, and trigger escalation policies.
          </DialogPrimitive.Description>
        </div>

        <DialogPrimitive.Close asChild>
          <Button
            variant="ghost"
            size="icon"
            disabled={isPending}
            className="h-9 w-9 sm:h-7 sm:w-7 shrink-0 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
            aria-label="Close create incident dialog"
            title="Close (Esc)"
          >
            <X className="h-4 w-4 shrink-0" />
            <span className="sr-only">Close</span>
          </Button>
        </DialogPrimitive.Close>
      </div>

      {/* Skeleton / Zero Layout Shift Loader */}
      {loading && (
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 animate-pulse">
          <div className="space-y-1.5">
            <div className="h-3.5 w-24 bg-muted rounded" />
            <div className="h-9 rounded-md bg-muted/60" />
          </div>
          <div className="space-y-1.5">
            <div className="h-3.5 w-28 bg-muted rounded" />
            <div className="h-20 rounded-md bg-muted/60" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="h-9 rounded-md bg-muted/60" />
            <div className="h-9 rounded-md bg-muted/60" />
          </div>
          <div className="h-9 rounded-md bg-muted/60" />
        </div>
      )}

      {/* Error state */}
      {!loading && (contextError || !contextData) && (
        <div className="flex min-h-72 flex-1 items-center justify-center px-6 py-16">
          <div className="max-w-sm text-center">
            <AlertTriangle className="mx-auto h-7 w-7 text-amber-500" />
            <p className="mt-3 text-sm font-semibold text-foreground">
              Unable to load incident context
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Could not retrieve workspace services or responder details. Please close and try
              again.
            </p>
            <Button variant="outline" size="sm" onClick={onClose} className="mt-4">
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Permission denied */}
      {!loading && contextData && !contextData.canCreateIncident && (
        <div className="flex min-h-72 flex-1 items-center justify-center px-6 py-16">
          <div className="max-w-sm text-center">
            <ShieldAlert className="mx-auto h-7 w-7 text-rose-500" />
            <p className="mt-3 text-sm font-semibold text-foreground">
              Incident creation restricted
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Your current account role does not have operational permissions to declare incidents.
            </p>
            <Button variant="outline" size="sm" onClick={onClose} className="mt-4">
              Close
            </Button>
          </div>
        </div>
      )}

      {/* Form Content */}
      {!loading && contextData?.canCreateIncident && (
        <Form {...form}>
          <form
            noValidate
            onSubmit={event => {
              void form.handleSubmit(onSubmit, onInvalid)(event);
            }}
            className="flex min-h-0 flex-1 flex-col"
          >
            {/* Single-line Templates Toolbar */}
            {templates.length > 0 && (
              <div className="shrink-0 border-b border-border bg-muted/25 px-5 py-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto no-scrollbar">
                    <span className="mr-1 inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
                      <LayoutTemplate className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Templates:</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTemplateId('');
                        resetForm();
                      }}
                      className={cn(
                        'h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-xs transition-colors cursor-pointer',
                        !selectedTemplateId ? SEGMENT_ACTIVE_CLASS : SEGMENT_IDLE_CLASS
                      )}
                    >
                      Start from scratch
                    </button>

                    {templates.slice(0, 3).map(tpl => {
                      const isActive = selectedTemplateId === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            setSelectedTemplateId(tpl.id);
                            applyTemplate(tpl);
                          }}
                          className={cn(
                            'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs transition-colors cursor-pointer',
                            isActive ? SEGMENT_ACTIVE_CLASS : SEGMENT_IDLE_CLASS
                          )}
                        >
                          {isActive && <Check className="h-3 w-3 shrink-0" />}
                          <TruncatedText text={tpl.name} side="bottom" className="max-w-[140px]" />
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5">
                    {templates.length > 3 && (
                      <Popover open={templateSearchOpen} onOpenChange={setTemplateSearchOpen}>
                        <PopoverTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs font-medium gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            <Search className="h-3 w-3" />
                            All ({templates.length})
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent
                          sideOffset={6}
                          align="end"
                          className={cn(DROPDOWN_CONTENT_CLASS, 'w-[min(340px,calc(100vw-2rem))]')}
                        >
                          <Command>
                            <CommandInput
                              placeholder="Search templates..."
                              className="h-9 text-xs"
                            />
                            <CommandList
                              className={DROPDOWN_LIST_CLASS}
                              onWheel={event => event.stopPropagation()}
                              onTouchMove={event => event.stopPropagation()}
                            >
                              <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
                                No template found.
                              </CommandEmpty>
                              <CommandGroup heading="Templates">
                                {templates.map(tpl => {
                                  const isSelected = tpl.id === selectedTemplateId;
                                  return (
                                    <CommandItem
                                      key={tpl.id}
                                      value={tpl.name}
                                      onSelect={() => {
                                        setSelectedTemplateId(tpl.id);
                                        applyTemplate(tpl);
                                        setTemplateSearchOpen(false);
                                      }}
                                      className="flex cursor-pointer items-center justify-between gap-2.5 rounded-md px-2.5 py-2"
                                    >
                                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <TruncatedText
                                            text={tpl.name}
                                            side="right"
                                            className="text-xs font-medium text-foreground"
                                          />
                                          {tpl.defaultPriority && (
                                            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                                              {tpl.defaultPriority}
                                            </span>
                                          )}
                                        </div>
                                        {(tpl.defaultService?.name || tpl.description) && (
                                          <TruncatedText
                                            text={[tpl.defaultService?.name, tpl.description]
                                              .filter(Boolean)
                                              .join(' · ')}
                                            side="right"
                                            className="text-2xs text-muted-foreground"
                                          />
                                        )}
                                      </div>
                                      <Check
                                        className={cn(
                                          'h-3.5 w-3.5 shrink-0 text-foreground transition-opacity',
                                          isSelected ? 'opacity-100' : 'opacity-0'
                                        )}
                                      />
                                    </CommandItem>
                                  );
                                })}
                              </CommandGroup>
                            </CommandList>
                          </Command>
                        </PopoverContent>
                      </Popover>
                    )}
                    <Link
                      href="/incidents/templates"
                      onClick={onClose}
                      className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs text-muted-foreground hover:text-foreground transition-colors"
                    >
                      Manage
                      <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              </div>
            )}

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* Title & Description */}
              <div className="space-y-3.5">
                <FormField
                  control={form.control}
                  name="title"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className={FIELD_LABEL_CLASS}>
                        <span>
                          Incident Title <span className="text-destructive">*</span>
                        </span>
                        <span className="text-2xs font-normal text-muted-foreground tabular-nums">
                          {field.value?.length || 0}/255
                        </span>
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder="e.g. Primary database connection pool exhausted in EU-West"
                          className={cn(CONTROL_CLASS, 'px-3 text-sm font-medium')}
                          {...field}
                          ref={element => {
                            field.ref(element);
                            (
                              titleInputRef as React.MutableRefObject<HTMLInputElement | null>
                            ).current = element;
                          }}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <CreateIncidentSuggestions
                  title={watchedTitle ?? ''}
                  serviceId={watchedServiceId ?? ''}
                  urgency={watchedUrgency}
                  getDescription={() => form.getValues('description')}
                  selectableServiceIds={selectableServiceIds}
                  onPickService={id =>
                    form.setValue('serviceId', id, { shouldDirty: true, shouldValidate: true })
                  }
                  onPickUrgency={value => form.setValue('urgency', value, { shouldDirty: true })}
                />

                {/* Summary & Context — Unified Markdown Composer */}
                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem className="space-y-1.5">
                      <FormLabel className={FIELD_LABEL_CLASS}>
                        <span>Summary & Context</span>
                      </FormLabel>

                      <div className="overflow-hidden rounded-md border border-border bg-background transition-colors focus-within:border-foreground/30 focus-within:ring-2 focus-within:ring-ring/20">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-2.5 py-1.5 dark:bg-zinc-900/70">
                          <div className="inline-flex items-center gap-0.5 text-xs">
                            <button
                              type="button"
                              onClick={() => setDescTab('write')}
                              className={cn(
                                'inline-flex items-center gap-1 px-2 py-0.5 rounded-sm font-medium transition-colors cursor-pointer',
                                descTab === 'write' ? SEGMENT_ACTIVE_CLASS : SEGMENT_IDLE_CLASS
                              )}
                            >
                              <PenLine className="h-3 w-3" />
                              Write
                            </button>
                            <button
                              type="button"
                              onClick={() => setDescTab('preview')}
                              className={cn(
                                'inline-flex items-center gap-1 px-2 py-0.5 rounded-sm font-medium transition-colors cursor-pointer',
                                descTab === 'preview' ? SEGMENT_ACTIVE_CLASS : SEGMENT_IDLE_CLASS
                              )}
                            >
                              <Eye className="h-3 w-3" />
                              Preview
                            </button>
                          </div>

                          {descTab === 'write' && (
                            <div className="flex items-center gap-1">
                              {QUICK_SNIPPETS.map(snip => (
                                <button
                                  key={snip.label}
                                  type="button"
                                  onClick={() => appendSnippet(snip.snippet)}
                                  className="text-2xs px-1.5 py-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                                >
                                  {snip.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <FormControl>
                          {descTab === 'write' ? (
                            <Textarea
                              placeholder="Provide details on user impact, active symptoms, error rates, and initial hypotheses... (Markdown supported)"
                              className="min-h-[82px] resize-y rounded-none border-0 bg-transparent px-3 py-2 text-sm leading-relaxed shadow-none focus-visible:ring-0"
                              {...field}
                            />
                          ) : (
                            <div className="min-h-[82px] px-3 py-2">
                              {renderMarkdown(field.value || '')}
                            </div>
                          )}
                        </FormControl>
                      </div>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Service and Assignee Routing */}
              <div className="space-y-3 pt-4 border-t border-border">
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  {/* Affected Service */}
                  <FormField
                    control={form.control}
                    name="serviceId"
                    render={({ field }) => (
                      <FormItem className="flex flex-col">
                        <FormLabel className={FIELD_LABEL_CLASS}>
                          <span>
                            Affected Service <span className="text-destructive">*</span>
                          </span>
                        </FormLabel>
                        <Popover open={serviceOpen} onOpenChange={setServiceOpen}>
                          <PopoverTrigger asChild>
                            <FormControl>
                              <Button
                                type="button"
                                variant="outline"
                                role="combobox"
                                aria-expanded={serviceOpen}
                                aria-invalid={Boolean(form.formState.errors.serviceId)}
                                className={cn(
                                  CONTROL_CLASS,
                                  'w-full justify-between px-3 text-sm font-normal',
                                  serviceOpen && 'border-foreground/35 ring-2 ring-ring/15',
                                  form.formState.errors.serviceId &&
                                    'border-destructive bg-destructive/5 text-destructive focus-visible:ring-destructive/20'
                                )}
                              >
                                {field.value ? (
                                  <span className="flex min-w-0 items-center gap-2">
                                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border bg-muted/60 text-foreground">
                                      <Server className="h-3 w-3" />
                                    </span>
                                    <TruncatedText
                                      text={selectedService?.name || 'Selected'}
                                      className="font-medium text-foreground"
                                    />
                                    {selectedService?.team?.name && (
                                      <TruncatedText
                                        text={`· ${selectedService.team.name}`}
                                        className="hidden sm:block max-w-[140px] shrink-0 text-xs text-muted-foreground"
                                      />
                                    )}
                                  </span>
                                ) : (
                                  <span
                                    className={cn(
                                      'truncate',
                                      form.formState.errors.serviceId
                                        ? 'text-destructive font-medium'
                                        : 'text-muted-foreground'
                                    )}
                                  >
                                    Select affected service...{' '}
                                    {form.formState.errors.serviceId ? '(Required)' : ''}
                                  </span>
                                )}
                                <ChevronDown
                                  className={cn(
                                    'ml-2 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                                    serviceOpen && 'rotate-180 text-foreground'
                                  )}
                                />
                              </Button>
                            </FormControl>
                          </PopoverTrigger>
                          <PopoverContent
                            sideOffset={6}
                            align="start"
                            className={cn(
                              DROPDOWN_CONTENT_CLASS,
                              'w-(--radix-popover-trigger-width) min-w-[280px]'
                            )}
                          >
                            <Command>
                              <CommandInput
                                placeholder="Search services by name or team..."
                                className="h-9 text-xs"
                              />
                              <CommandList
                                className={DROPDOWN_LIST_CLASS}
                                onWheel={event => event.stopPropagation()}
                                onTouchMove={event => event.stopPropagation()}
                              >
                                <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
                                  No matching service found.
                                </CommandEmpty>
                                <CommandGroup heading="Workspace Services">
                                  {services.map(service => {
                                    const isSelected = service.id === field.value;
                                    return (
                                      <CommandItem
                                        key={service.id}
                                        value={`${service.name} ${service.team?.name || ''}`}
                                        onSelect={() => {
                                          form.setValue('serviceId', service.id, {
                                            shouldValidate: true,
                                          });
                                          if (
                                            !userOverrodeVisibility.current &&
                                            service.defaultIncidentVisibility
                                          ) {
                                            form.setValue(
                                              'visibility',
                                              service.defaultIncidentVisibility
                                            );
                                          }
                                          setServiceOpen(false);
                                        }}
                                        className="flex cursor-pointer items-center justify-between gap-2.5 rounded-md px-2.5 py-2"
                                      >
                                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-muted/60 text-foreground">
                                            <Server className="h-3.5 w-3.5 text-muted-foreground" />
                                          </span>
                                          <div className="flex min-w-0 flex-1 flex-col">
                                            <TruncatedText
                                              text={service.name}
                                              side="right"
                                              className="text-xs font-medium text-foreground"
                                            />
                                            <TruncatedText
                                              text={[
                                                service.team?.name || 'No team',
                                                service.policy?.name || 'No policy',
                                              ].join(' · ')}
                                              side="right"
                                              className="text-2xs text-muted-foreground"
                                            />
                                          </div>
                                        </div>

                                        <div className="flex shrink-0 items-center gap-1.5">
                                          {service.defaultIncidentVisibility && (
                                            <span className="rounded border border-border/70 bg-muted/70 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                                              {service.defaultIncidentVisibility === 'PRIVATE'
                                                ? 'Internal'
                                                : 'Public'}
                                            </span>
                                          )}
                                          <Check
                                            className={cn(
                                              'h-3.5 w-3.5 shrink-0 text-foreground transition-opacity',
                                              isSelected ? 'opacity-100' : 'opacity-0'
                                            )}
                                          />
                                        </div>
                                      </CommandItem>
                                    );
                                  })}
                                </CommandGroup>
                              </CommandList>
                            </Command>
                          </PopoverContent>
                        </Popover>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {/* Assignee / Responder */}
                  <FormField
                    control={form.control}
                    name="assigneeId"
                    render={({ field }) => (
                      <FormItem className="flex flex-col">
                        <FormLabel className={FIELD_LABEL_CLASS}>
                          <span>Responder Assignment</span>
                        </FormLabel>
                        <Popover open={assigneeOpen} onOpenChange={setAssigneeOpen}>
                          <PopoverTrigger asChild>
                            <FormControl>
                              <Button
                                type="button"
                                variant="outline"
                                role="combobox"
                                aria-expanded={assigneeOpen}
                                className={cn(
                                  CONTROL_CLASS,
                                  'w-full justify-between px-3 text-sm font-normal',
                                  assigneeOpen && 'border-foreground/35 ring-2 ring-ring/15'
                                )}
                              >
                                {field.value && field.value !== 'unassigned' ? (
                                  <span className="flex min-w-0 items-center gap-2">
                                    {selectedAssigneeTeam ? (
                                      <>
                                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border bg-muted/60 text-foreground">
                                          <Users className="h-3 w-3" />
                                        </span>
                                        <TruncatedText
                                          text={selectedAssigneeTeam.name}
                                          className="font-medium text-foreground"
                                        />
                                      </>
                                    ) : selectedAssigneeUser ? (
                                      <>
                                        <UserAvatar
                                          userId={selectedAssigneeUser.id}
                                          name={selectedAssigneeUser.name}
                                          gender={selectedAssigneeUser.gender}
                                          avatarUrl={selectedAssigneeUser.avatarUrl}
                                          size="xs"
                                          className="border-border"
                                          aria-hidden
                                        />
                                        <TruncatedText
                                          text={selectedAssigneeUser.name}
                                          className="font-medium text-foreground"
                                        />
                                      </>
                                    ) : (
                                      <span className="truncate font-medium">Assigned</span>
                                    )}
                                  </span>
                                ) : (
                                  <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                                    <Radio className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                    <span className="truncate">
                                      Auto-assign (Escalation Policy)
                                    </span>
                                  </span>
                                )}
                                <ChevronDown
                                  className={cn(
                                    'ml-2 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                                    assigneeOpen && 'rotate-180 text-foreground'
                                  )}
                                />
                              </Button>
                            </FormControl>
                          </PopoverTrigger>
                          <PopoverContent
                            sideOffset={6}
                            align="start"
                            className={cn(
                              DROPDOWN_CONTENT_CLASS,
                              'w-(--radix-popover-trigger-width) min-w-[290px]'
                            )}
                          >
                            <Command>
                              <CommandInput
                                placeholder="Search teams or responders..."
                                className="h-9 text-xs"
                              />
                              <CommandList
                                className={DROPDOWN_LIST_CLASS}
                                onWheel={event => event.stopPropagation()}
                                onTouchMove={event => event.stopPropagation()}
                              >
                                <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
                                  No responder found.
                                </CommandEmpty>
                                <CommandGroup heading="Automatic Routing">
                                  <CommandItem
                                    value="unassigned auto-assign escalation policy"
                                    onSelect={() => {
                                      form.setValue('assigneeId', 'unassigned');
                                      setAssigneeOpen(false);
                                    }}
                                    className="flex cursor-pointer items-center justify-between gap-2.5 rounded-md px-2.5 py-2"
                                  >
                                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-muted/60 text-foreground">
                                        <Radio className="h-3.5 w-3.5 text-muted-foreground" />
                                      </span>
                                      <div className="flex min-w-0 flex-col">
                                        <span className="text-xs font-medium text-foreground">
                                          Auto-assign via Policy
                                        </span>
                                        <span className="truncate text-2xs text-muted-foreground">
                                          Pages on-call responders for selected service
                                        </span>
                                      </div>
                                    </div>
                                    <Check
                                      className={cn(
                                        'h-3.5 w-3.5 shrink-0 text-foreground transition-opacity',
                                        field.value === 'unassigned' || !field.value
                                          ? 'opacity-100'
                                          : 'opacity-0'
                                      )}
                                    />
                                  </CommandItem>
                                </CommandGroup>

                                {teams.length > 0 && (
                                  <CommandGroup heading="Teams">
                                    {teams.map(team => {
                                      const isSelected = field.value === `team:${team.id}`;
                                      return (
                                        <CommandItem
                                          key={team.id}
                                          value={`team ${team.name}`}
                                          onSelect={() => {
                                            form.setValue('assigneeId', `team:${team.id}`);
                                            setAssigneeOpen(false);
                                          }}
                                          className="flex cursor-pointer items-center justify-between gap-2.5 rounded-md px-2.5 py-2"
                                        >
                                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-muted/60 text-foreground">
                                              <Users className="h-3.5 w-3.5 text-muted-foreground" />
                                            </span>
                                            <div className="flex min-w-0 flex-1 flex-col">
                                              <TruncatedText
                                                text={team.name}
                                                side="right"
                                                className="text-xs font-medium text-foreground"
                                              />
                                              <span className="text-2xs text-muted-foreground">
                                                Team broadcast
                                              </span>
                                            </div>
                                          </div>
                                          <Check
                                            className={cn(
                                              'h-3.5 w-3.5 shrink-0 text-foreground transition-opacity',
                                              isSelected ? 'opacity-100' : 'opacity-0'
                                            )}
                                          />
                                        </CommandItem>
                                      );
                                    })}
                                  </CommandGroup>
                                )}

                                {users.length > 0 && (
                                  <CommandGroup heading="Direct Responders">
                                    {users.map(user => {
                                      const isSelected =
                                        field.value === `user:${user.id}` ||
                                        field.value === user.id;
                                      return (
                                        <CommandItem
                                          key={user.id}
                                          value={`user ${user.name} ${user.email}`}
                                          onSelect={() => {
                                            form.setValue('assigneeId', `user:${user.id}`);
                                            setAssigneeOpen(false);
                                          }}
                                          className="flex cursor-pointer items-center justify-between gap-2.5 rounded-md px-2.5 py-2"
                                        >
                                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                            <UserAvatar
                                              userId={user.id}
                                              name={user.name}
                                              gender={user.gender}
                                              avatarUrl={user.avatarUrl}
                                              size="xs"
                                              className="shrink-0 border-border"
                                              aria-hidden
                                            />
                                            <div className="flex min-w-0 flex-1 flex-col">
                                              <TruncatedText
                                                text={user.name}
                                                side="right"
                                                className="text-xs font-medium text-foreground"
                                              />
                                              <TruncatedText
                                                text={user.email}
                                                side="right"
                                                className="text-2xs text-muted-foreground"
                                              />
                                            </div>
                                          </div>
                                          <Check
                                            className={cn(
                                              'h-3.5 w-3.5 shrink-0 text-foreground transition-opacity',
                                              isSelected ? 'opacity-100' : 'opacity-0'
                                            )}
                                          />
                                        </CommandItem>
                                      );
                                    })}
                                  </CommandGroup>
                                )}
                              </CommandList>
                            </Command>
                          </PopoverContent>
                        </Popover>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                {/* Inline Escalation Route Summary — Borderless quiet hint when empty, framed callout when routed */}
                {(!watchedAssigneeId || watchedAssigneeId === 'unassigned') && !selectedService ? (
                  <div className="flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
                    <Radio className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
                    <span>Select a service above to preview active escalation routing.</span>
                  </div>
                ) : (
                  <div className="flex items-start gap-2 rounded-md border border-border/80 bg-muted/35 px-3 py-2 text-xs text-muted-foreground dark:bg-zinc-900/60">
                    {watchedAssigneeId && watchedAssigneeId !== 'unassigned' ? (
                      <>
                        <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          {selectedAssigneeUser ? (
                            <span>
                              Direct assignment to{' '}
                              <span className="font-medium text-foreground">
                                {selectedAssigneeUser.name}
                              </span>{' '}
                              <span className="text-muted-foreground">
                                ({selectedAssigneeUser.email})
                              </span>{' '}
                              <span className="text-amber-600 dark:text-amber-400">
                                &middot; Escalation rotation bypassed
                              </span>
                            </span>
                          ) : selectedAssigneeTeam ? (
                            <span>
                              Direct team broadcast to{' '}
                              <span className="font-medium text-foreground">
                                {selectedAssigneeTeam.name}
                              </span>
                            </span>
                          ) : (
                            <span>Explicitly assigned responder</span>
                          )}
                        </div>
                      </>
                    ) : selectedService?.policy ? (
                      <>
                        <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span>Escalation:</span>
                            <span className="font-medium text-foreground">
                              {selectedService.policy.name ||
                                (selectedService.team
                                  ? `${selectedService.team.name} Escalation Policy`
                                  : 'Default Workspace Policy')}
                            </span>
                            <span className="opacity-50">&middot;</span>
                            <span>Step 1:</span>
                            <span className="font-medium text-foreground">
                              {selectedService.policy?.steps?.[0]?.targetSchedule?.name
                                ? `On-Call Schedule (${selectedService.policy.steps[0].targetSchedule.name})`
                                : selectedService.policy?.steps?.[0]?.targetUser?.name
                                  ? `Direct (${selectedService.policy.steps[0].targetUser.name})`
                                  : selectedService.policy?.steps?.[0]?.targetTeam?.name
                                    ? `Team (${selectedService.policy.steps[0].targetTeam.name})`
                                    : selectedService.team?.name
                                      ? `${selectedService.team.name} Primary Shift`
                                      : 'Primary On-Call Schedule'}
                            </span>
                          </div>
                          <p className="text-2xs text-muted-foreground">
                            {watchedUrgency === 'HIGH'
                              ? 'Immediate paging via configured notification channels (Push, SMS, WhatsApp, Email).'
                              : watchedUrgency === 'MEDIUM'
                                ? 'Standard paging via configured responder notification preferences.'
                                : 'Queued for support hours; outside coverage, paging waits until support hours start.'}
                          </p>
                        </div>
                      </>
                    ) : selectedService ? (
                      <div className="flex w-full items-start gap-2 rounded-sm border border-amber-500/30 bg-amber-500/[0.06] px-2.5 py-1.5">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                            No escalation policy attached
                          </p>
                          <p className="text-2xs text-muted-foreground">
                            Assign an escalation policy to{' '}
                            <span className="font-medium text-foreground">
                              {selectedService.name}
                            </span>{' '}
                            in Service Settings so on-call responders are paged automatically.
                          </p>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}

                {/* Visibility & Urgency side-by-side */}
                <div className="grid grid-cols-1 gap-3.5 pt-1 sm:grid-cols-2">
                  {/* Visibility */}
                  <FormField
                    control={form.control}
                    name="visibility"
                    render={({ field }) => (
                      <FormItem className="space-y-1.5">
                        <FormLabel className={FIELD_LABEL_CLASS}>
                          <span>Visibility</span>
                          <span className="flex items-center gap-1.5 text-2xs font-normal text-muted-foreground">
                            {selectedService?.defaultIncidentVisibility === field.value && (
                              <Badge variant="neutral" size="xs">
                                Service Default
                              </Badge>
                            )}
                            <span>{field.value === 'PUBLIC' ? 'Status page' : 'Internal'}</span>
                          </span>
                        </FormLabel>
                        <FormControl>
                          <div className={cn('grid grid-cols-2', SEGMENT_TRACK_CLASS)}>
                            <button
                              type="button"
                              aria-pressed={field.value === 'PRIVATE'}
                              onClick={() => {
                                userOverrodeVisibility.current = true;
                                field.onChange('PRIVATE');
                              }}
                              className={cn(
                                'flex h-8 items-center justify-center gap-1.5 rounded-sm text-xs transition-all cursor-pointer',
                                field.value === 'PRIVATE'
                                  ? SEGMENT_ACTIVE_CLASS
                                  : SEGMENT_IDLE_CLASS
                              )}
                            >
                              <Lock className="h-3.5 w-3.5 shrink-0" />
                              <span>Internal only</span>
                            </button>

                            <button
                              type="button"
                              aria-pressed={field.value === 'PUBLIC'}
                              onClick={() => {
                                userOverrodeVisibility.current = true;
                                field.onChange('PUBLIC');
                              }}
                              className={cn(
                                'flex h-8 items-center justify-center gap-1.5 rounded-sm text-xs transition-all cursor-pointer',
                                field.value === 'PUBLIC' ? SEGMENT_ACTIVE_CLASS : SEGMENT_IDLE_CLASS
                              )}
                            >
                              <Globe
                                className={cn(
                                  'h-3.5 w-3.5 shrink-0',
                                  field.value === 'PUBLIC' ? 'text-sky-600 dark:text-sky-400' : ''
                                )}
                              />
                              <span>Customer-facing</span>
                            </button>
                          </div>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {/* Urgency */}
                  <FormField
                    control={form.control}
                    name="urgency"
                    render={({ field }) => (
                      <FormItem className="space-y-1.5">
                        <FormLabel className={FIELD_LABEL_CLASS}>
                          <span>Urgency</span>
                          <span className="text-2xs font-normal text-muted-foreground">
                            {selectedUrgencyConfig.sublabel}
                          </span>
                        </FormLabel>
                        <FormControl>
                          <div className={cn('grid grid-cols-3', SEGMENT_TRACK_CLASS)}>
                            {URGENCY_OPTIONS.map(option => {
                              const selected = field.value === option.value;
                              return (
                                <button
                                  key={option.value}
                                  type="button"
                                  aria-pressed={selected}
                                  onClick={() => field.onChange(option.value)}
                                  className={cn(
                                    'flex h-8 items-center justify-center gap-1.5 rounded-sm text-xs transition-all cursor-pointer',
                                    selected ? SEGMENT_ACTIVE_CLASS : SEGMENT_IDLE_CLASS
                                  )}
                                  title={option.desc}
                                >
                                  <span
                                    className={cn(
                                      'h-1.5 w-1.5 rounded-full shrink-0',
                                      option.dotClass
                                    )}
                                  />
                                  <span>{option.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                {/* Full-width Priority Segmented Bar */}
                <FormField
                  control={form.control}
                  name="priority"
                  render={({ field }) => (
                    <FormItem className="space-y-1.5">
                      <FormLabel className={FIELD_LABEL_CLASS}>
                        <span className="shrink-0">Priority</span>
                        <span className="truncate text-right text-2xs font-normal text-muted-foreground">
                          {selectedPriorityConfig ? (
                            <>
                              <span className="sm:hidden">{selectedPriorityConfig.label}</span>
                              <span className="hidden sm:inline">
                                {selectedPriorityConfig.value} &mdash;{' '}
                                {selectedPriorityConfig.description}
                              </span>
                            </>
                          ) : (
                            'Optional'
                          )}
                        </span>
                      </FormLabel>
                      <FormControl>
                        <div className={cn('grid grid-cols-2 sm:grid-cols-5', SEGMENT_TRACK_CLASS)}>
                          {PRIORITY_OPTIONS.map(p => {
                            const selected = field.value === p.value;
                            return (
                              <button
                                key={p.value}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => field.onChange(selected ? '' : p.value)}
                                className={cn(
                                  'flex min-h-10 sm:min-h-8 items-center justify-center gap-1.5 rounded-sm px-2 text-xs transition-all cursor-pointer',
                                  selected ? SEGMENT_ACTIVE_CLASS : SEGMENT_IDLE_CLASS
                                )}
                                title={`${p.value} (${p.label}): ${p.description}`}
                              >
                                <span
                                  className={cn('h-1.5 w-1.5 rounded-full shrink-0', p.dotClass)}
                                />
                                <span className="shrink-0 font-semibold">{p.value}</span>
                                <span
                                  className={cn(
                                    'truncate text-2xs font-normal',
                                    selected ? 'text-muted-foreground' : 'text-muted-foreground/80'
                                  )}
                                >
                                  {p.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Noticeable Collapsible Disclosure: Dedup Key & Custom Fields */}
              <details
                open={advancedOpen}
                className="group overflow-hidden rounded-md border border-border bg-muted/40 transition-colors hover:border-foreground/25 dark:bg-zinc-900/60"
              >
                <summary
                  onClick={event => {
                    event.preventDefault();
                    setAdvancedOpen(previous => !previous);
                  }}
                  className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 text-xs select-none [&::-webkit-details-marker]:hidden"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-foreground/80" />
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-foreground">Advanced options</span>
                      <span className="hidden sm:inline text-muted-foreground">
                        {' '}
                        &middot; Deduplication key &amp; custom fields
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {customFields.some(f => f.required) ? (
                      <Badge variant="warning" size="xs">
                        Required
                      </Badge>
                    ) : customFields.length > 0 ? (
                      <Badge variant="neutral" size="xs">
                        {customFields.length} {customFields.length === 1 ? 'field' : 'fields'}
                      </Badge>
                    ) : null}
                    <span className="text-2xs font-medium text-muted-foreground group-hover:text-foreground">
                      <span className="group-open:hidden">Expand</span>
                      <span className="hidden group-open:inline">Collapse</span>
                    </span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-foreground/75 transition-transform duration-150 group-open:rotate-180" />
                  </div>
                </summary>

                <div className="space-y-4 border-t border-border bg-card px-3.5 py-3.5 dark:bg-zinc-950/35">
                  <FormField
                    control={form.control}
                    name="dedupKey"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className={cn(FIELD_LABEL_CLASS, 'flex items-center gap-1.5')}>
                          <span className="flex items-center gap-1.5">
                            <Hash className="h-3.5 w-3.5 text-muted-foreground" />
                            Deduplication Key
                          </span>
                        </FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            placeholder="Optional: e.g. billing-checkout-db-high-latency"
                            className={cn(CONTROL_CLASS, 'font-mono text-xs')}
                          />
                        </FormControl>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Matching open incidents will be merged. A recently resolved match is
                          reopened only when the service&apos;s auto-reopen window is on; otherwise
                          the new incident is linked as a recurrence.
                        </p>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {customFields.length > 0 && (
                    <div className="space-y-3 pt-2 border-t border-border">
                      <p className="text-xs font-medium text-foreground">Workspace Custom Fields</p>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {customFields.map(field => (
                          <CustomFieldInput
                            key={field.id}
                            field={field}
                            value={customFieldValues[field.id]}
                            onChange={value =>
                              setCustomFieldValues(previous => ({
                                ...previous,
                                [field.id]: value,
                              }))
                            }
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </details>
            </div>

            {/* Validation Warning Summary if submitted with missing required fields */}
            {Object.keys(form.formState.errors).length > 0 && (
              <div
                role="alert"
                className="flex shrink-0 items-center gap-2 border-t border-destructive/25 bg-destructive/10 px-5 py-2.5 text-xs font-medium text-destructive"
              >
                <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
                <span>
                  {form.formState.errors.serviceId && !form.formState.errors.title
                    ? 'Please select an Affected Service above before creating the incident.'
                    : form.formState.errors.title && !form.formState.errors.serviceId
                      ? form.formState.errors.title.message || 'Please enter an Incident Title.'
                      : 'Please fill in all required fields (Incident Title and Affected Service) before creating the incident.'}
                </span>
              </div>
            )}

            {/* Footer */}
            <div className="sticky bottom-0 z-10 flex shrink-0 items-center justify-between gap-4 border-t border-border bg-card px-5 py-3">
              <span className="hidden sm:inline text-xs text-muted-foreground">
                &#8984; Enter to create
              </span>

              <div className="ml-auto flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isPending}
                  onClick={onClose}
                  className="h-9 px-4 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isPending}
                  className="h-9 min-w-32 bg-primary px-4 font-semibold text-xs text-primary-foreground transition-colors hover:bg-primary/90 cursor-pointer"
                >
                  {isPending ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Publishing Incident...
                    </span>
                  ) : (
                    'Create Incident'
                  )}
                </Button>
              </div>
            </div>
          </form>
        </Form>
      )}
    </DialogPrimitive.Content>
  );
}

export default function CreateIncidentModal() {
  const { isOpen, openOptions, closeCreateIncident } = useCreateIncidentModal();
  const [submitting, setSubmitting] = useState(false);

  return (
    <DialogPrimitive.Root
      open={isOpen}
      onOpenChange={open => {
        if (!open && !submitting) closeCreateIncident();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        {isOpen && (
          <CreateIncidentModalContent
            onClose={() => {
              if (!submitting) closeCreateIncident();
            }}
            onForceClose={closeCreateIncident}
            onPendingChange={setSubmitting}
            openOptions={openOptions}
          />
        )}
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
