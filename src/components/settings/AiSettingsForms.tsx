'use client';

import { useActionState, useId, useRef, useState } from 'react';
import {
  deleteAiProviderAction,
  saveAiProviderAction,
  saveAiSettingsAction,
  savePromptGuidanceAction,
  testAiProviderAction,
  type AiActionState,
} from '@/app/(app)/settings/intelligence/ai/actions';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/shadcn/alert-dialog';
import { Button } from '@/components/ui/shadcn/button';
import ConfirmButton from '@/components/ui/ConfirmButton';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import {
  SectionPane,
  useSectionWorkspaceOptional,
} from '@/components/settings/layout/SectionTabWorkspace';
import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';
import { AI_SETTINGS_BOUNDS, type SquireLauncherStyle } from '@/lib/intelligence/ai/contract';
import SquireAppearancePreview from '@/components/squire/SquireAppearancePreview';
import {
  ActionMessage as Status,
  SettingsSelect,
  fieldClass,
  UnsavedNotice,
} from '@/components/settings/form-kit';

const initial: AiActionState = { message: '', ok: false };

function Check({
  name,
  label,
  help,
  defaultChecked,
  disabled,
  confirmOn,
}: {
  name: string;
  label: string;
  help?: string;
  defaultChecked: boolean;
  disabled: boolean;
  /** Turning it on asks first, in plain words; turning it off never does. */
  confirmOn?: { title: string; description: string; confirmLabel: string };
}) {
  const id = useId();
  const [checked, setChecked] = useState(defaultChecked);
  const [asking, setAsking] = useState(false);
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        name={name}
        type="checkbox"
        {...(confirmOn
          ? {
              checked,
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                if (!event.target.checked) setChecked(false);
                else setAsking(true);
              },
            }
          : { defaultChecked })}
        disabled={disabled}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
      />
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {help && <span className="block text-xs font-normal text-muted-foreground">{help}</span>}
      </label>
      {confirmOn && (
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{confirmOn.title}</AlertDialogTitle>
              <AlertDialogDescription>{confirmOn.description}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="h-11 sm:h-10">Cancel</AlertDialogCancel>
              <AlertDialogAction className="h-11 sm:h-10" onClick={() => setChecked(true)}>
                {confirmOn.confirmLabel}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}

function Field({
  name,
  label,
  help,
  type = 'text',
  defaultValue,
  disabled,
  min,
  max,
  required,
  placeholder,
  autoComplete,
  unit,
}: {
  name: string;
  label: string;
  help?: string;
  type?: string;
  defaultValue?: string | number;
  disabled: boolean;
  min?: number;
  max?: number;
  required?: boolean;
  placeholder?: string;
  autoComplete?: string;
  unit?: string;
}) {
  const id = useId();
  const inputClass =
    type === 'number'
      ? `${fieldClass} tabular-nums${unit ? (unit.length > 4 ? ' pr-16' : ' pr-12') : ''}`
      : fieldClass;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className={unit ? 'relative flex items-center' : undefined}>
        <input
          id={id}
          name={name}
          type={type}
          defaultValue={defaultValue}
          disabled={disabled}
          min={min}
          max={max}
          required={required}
          placeholder={placeholder}
          autoComplete={autoComplete}
          className={inputClass}
        />
        {unit && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-3 text-xs font-medium text-muted-foreground"
          >
            {unit}
          </span>
        )}
      </div>
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}

function SelectField({
  name,
  label,
  defaultValue,
  disabled,
  options,
}: {
  name: string;
  label: string;
  defaultValue: string;
  disabled: boolean;
  options: ReadonlyArray<readonly [string, string]>;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <SettingsSelect
        id={id}
        name={name}
        defaultValue={defaultValue}
        disabled={disabled}
        options={options.map(([value, text]) => ({ value, label: text }))}
      />
    </div>
  );
}

type SettingsValues = {
  enabled: boolean;
  squireEnabled: boolean;
  squireName: string;
  squireLauncher: SquireLauncherStyle;
  squireAnimations: boolean;
  allowExternalFallback: boolean;
  requestsPerMinutePerUser: number;
  dailyTokenBudget: number;
  backgroundEmbeddingBudgetPercent: number;
  userDailyTokenBudget: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
  allowedDataRegions: string[];
  embeddingsEnabled: boolean;
  squireHistoryEnabled: boolean;
  squireHistoryRetentionDays: number;
  /** Optional so callers that predate the switch still render (as off). */
  squireExtendedActions?: boolean;
  squireChatOpsEnabled?: boolean;
  squireMcpEnabled?: boolean;
  squireMobileEnabled?: boolean;
  resultCacheEnabled?: boolean;
  spendControlsEnabled?: boolean;
  backgroundAiBudgetPercent?: number;
  proactiveNotesPerServiceDaily?: number;
  revision: number;
};

/** Extended assistant actions: turning it on asks first (ConfirmButton); turning it off never does. */
function ExtendedActionsToggle({ defaultOn, disabled }: { defaultOn: boolean; disabled: boolean }) {
  const [on, setOnState] = useState(defaultOn);
  const box = useRef<HTMLDivElement>(null);
  // A button is not a form field: tell the form (and its unsaved-changes notice) that something changed.
  const setOn = (next: boolean) => {
    setOnState(next);
    box.current?.closest('form')?.dispatchEvent(new Event('input', { bubbles: true }));
  };
  return (
    <div ref={box} className="space-y-2">
      {on && <input type="hidden" name="squireExtendedActions" value="on" />}
      <p className="text-sm font-medium">
        Extended assistant actions: {on ? 'on' : 'off'}
        <span className="block text-xs font-normal text-muted-foreground">
          Lets the assistant propose escalating, changing urgency, snoozing, removing related links,
          adding watchers, creating a Jira issue, drafting and publishing a status update, and
          running a bound runbook. Every action is a card the person must confirm, runs under their
          own permissions, and is audited. Runbook approval steps still apply.
        </span>
      </p>
      {on ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 sm:min-h-10"
          disabled={disabled}
          onClick={() => setOn(false)}
        >
          Turn off extended actions
        </Button>
      ) : (
        <ConfirmButton
          variant="outline"
          className="min-h-11 sm:min-h-10"
          disabled={disabled}
          title="Let the assistant propose changes?"
          description="The assistant will be able to propose escalating, changing urgency, snoozing and publishing status updates. Nothing happens until the person confirms the card, and it runs under their own permissions and is recorded."
          confirmLabel="Turn on"
          onConfirm={() => setOn(true)}
        >
          Turn on extended actions
        </ConfirmButton>
      )}
    </div>
  );
}

export function AiSettingsForm({
  settings,
  canManage,
}: {
  settings: SettingsValues;
  canManage: boolean;
}) {
  const [state, action, pending] = useActionState(saveAiSettingsAction, initial);
  const [preview, setPreview] = useState({
    name: settings.squireName,
    animated: settings.squireAnimations,
  });
  const workspace = useSectionWorkspaceOptional();
  const b = AI_SETTINGS_BOUNDS;
  const disabled = !canManage || pending;
  const showSaveBar =
    !workspace ||
    workspace.showAll ||
    workspace.activeId === 'assistant' ||
    workspace.activeId === 'safety-limits' ||
    workspace.activeId === 'advanced';

  const handleInvalidCapture = (event: React.FormEvent<HTMLFormElement>) => {
    if (!workspace || workspace.showAll) return;
    const target = event.target as HTMLElement | null;
    const section = target?.closest<HTMLElement>('[id]')?.id;
    if (section === 'assistant' || section === 'safety-limits' || section === 'advanced') {
      workspace.setActiveId(section);
    }
  };

  return (
    <form
      action={action}
      className="space-y-6"
      onInvalidCapture={handleInvalidCapture}
      onChange={event => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;
        if (input.name === 'squireName') setPreview(current => ({ ...current, name: input.value }));
        if (input.name === 'squireAnimations')
          setPreview(current => ({ ...current, animated: input.checked }));
      }}
    >
      <input type="hidden" name="expectedRevision" value={settings.revision} />
      <SectionPane ids={['assistant']}>
        <SettingsSection
          id="assistant"
          title="Assistant"
          description="Its name and where people find it. Both switches below start differently: AI starts off, showing the assistant starts on."
          contentClassName="space-y-4 py-4"
        >
          <Check
            name="enabled"
            label="Enable AI"
            help="Lets the assistant use a language model from the providers below. Starts off: nothing leaves your environment until you turn it on and add a model."
            defaultChecked={settings.enabled}
            disabled={disabled}
          />
          <Check
            name="squireEnabled"
            label="Show the assistant"
            help="Shown by default (this one starts on). Without AI it answers from your incident data."
            defaultChecked={settings.squireEnabled}
            disabled={disabled}
          />
          <Field
            name="squireName"
            label="Assistant name"
            help="Shown in the button and the chat. Letters, numbers, spaces, apostrophes, dots and hyphens."
            defaultValue={settings.squireName}
            disabled={disabled}
            required
          />
          <SelectField
            name="squireLauncher"
            label="Where people find it"
            defaultValue={settings.squireLauncher}
            disabled={disabled}
            options={[
              ['FLOATING', 'Floating button in the corner, plus global search'],
              ['SEARCH_ONLY', 'Global search and incident pages only (no floating button)'],
            ]}
          />
          <Check
            name="squireAnimations"
            label="Gentle animation"
            help="Animate expressions while greeting, listening, investigating and responding. Always off for people whose system asks for reduced motion."
            defaultChecked={settings.squireAnimations}
            disabled={disabled}
          />
          <SquireAppearancePreview name={preview.name} animated={preview.animated} />
        </SettingsSection>
      </SectionPane>

      <SectionPane ids={['safety-limits']}>
        <SettingsSection
          id="safety-limits"
          title="Safety and limits"
          description="What a model may see and how much it may spend."
          contentClassName="space-y-4 py-4"
        >
          <p className="text-sm text-muted-foreground">
            Each model has its own data limit, set where you add it: Internal models may see
            incident titles and operational data; Personal models may also see incident text, notes
            and names. Nothing above a model&apos;s limit is ever sent to it.
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              name="requestsPerMinutePerUser"
              label="Requests per minute, per user"
              type="number"
              unit="req/min"
              min={b.requestsPerMinute.min}
              max={b.requestsPerMinute.max}
              defaultValue={settings.requestsPerMinutePerUser}
              disabled={disabled}
              required
            />
            <Field
              name="maxOutputTokens"
              label="Maximum answer length"
              type="number"
              unit="tokens"
              min={b.maxOutputTokens.min}
              max={b.maxOutputTokens.max}
              defaultValue={settings.maxOutputTokens}
              disabled={disabled}
              required
            />
            <Field
              name="requestTimeoutMs"
              label="Request timeout"
              type="number"
              unit="ms"
              min={b.requestTimeoutMs.min}
              max={b.requestTimeoutMs.max}
              defaultValue={settings.requestTimeoutMs}
              disabled={disabled}
              required
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field
              name="dailyTokenBudget"
              label="Daily token budget"
              unit="tokens"
              help="Across people and background work, per UTC day. Default 20M (at most about $50 a day on a mid-size model; you pay only for what is used). At the limit the assistant switches to basic answers and tells people an administrator can raise it."
              type="number"
              min={b.dailyTokenBudget.min}
              max={b.dailyTokenBudget.max}
              defaultValue={settings.dailyTokenBudget}
              disabled={disabled}
              required
            />
            <Field
              name="userDailyTokenBudget"
              label="Daily tokens per person"
              unit="tokens"
              help="Each person's share of the day, so one heavy user cannot use up the budget for everyone. Default 3M: about 20 full-depth investigations. Keep it above the per-investigation budget."
              type="number"
              min={b.userDailyTokenBudget.min}
              max={b.userDailyTokenBudget.max}
              defaultValue={settings.userDailyTokenBudget}
              disabled={disabled}
              required
            />
            <Field
              name="backgroundEmbeddingBudgetPercent"
              label="Background embedding share"
              unit="%"
              help="Part of the daily budget, not extra spend. Default 20%; maximum 80%. Set 0 to pause backfills. Interactive search and saved vectors remain available. Token reservations use estimates; actual provider usage is charged when the call finishes."
              type="number"
              min={b.backgroundEmbeddingBudgetPercent.min}
              max={b.backgroundEmbeddingBudgetPercent.max}
              defaultValue={settings.backgroundEmbeddingBudgetPercent}
              disabled={disabled}
              required
            />
          </div>
          <input type="hidden" name="spendControlsPresent" value="1" />
          <Check
            name="spendControlsEnabled"
            label="Spend controls"
            help="Sends classification, investigation steps and summaries to each provider's small model and diagnosis, postmortems and assistant answers to its strong one (routes you set below still win). From 80% of a daily budget answers use the small model, are shorter and background AI pauses; at 100% the assistant and drafts stay basic until the next UTC day."
            defaultChecked={settings.spendControlsEnabled ?? false}
            disabled={disabled}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              name="backgroundAiBudgetPercent"
              label="Background AI allocation (%)"
              help="Part of the daily budget for work nobody is waiting on: proactive notes and handoff narratives. Shed first. Default 30%; maximum 80%; 0 pauses it."
              type="number"
              min={b.backgroundAiBudgetPercent.min}
              max={b.backgroundAiBudgetPercent.max}
              defaultValue={settings.backgroundAiBudgetPercent ?? 30}
              disabled={disabled}
              required
            />
            <Field
              name="proactiveNotesPerServiceDaily"
              label="AI-written notes per service per day"
              help="Past this, proactive notes on that service are written without AI for the rest of the UTC day. 0 means never with AI."
              type="number"
              min={b.proactiveNotesPerServiceDaily.min}
              max={b.proactiveNotesPerServiceDaily.max}
              defaultValue={settings.proactiveNotesPerServiceDaily ?? 20}
              disabled={disabled}
              required
            />
          </div>
          {/* Marks that this form carries the switch, so an unchecked box means "off" rather than "keep". */}
          <input type="hidden" name="squireExtendedActionsPresent" value="1" />
          <ExtendedActionsToggle
            defaultOn={settings.squireExtendedActions ?? false}
            disabled={disabled}
          />
        </SettingsSection>
      </SectionPane>

      <SectionPane ids={['advanced']}>
        <SettingsSection
          id="advanced"
          title="Fallback, regions and surfaces"
          description="Fallback rules, regional data constraints, semantic search, caching, conversation retention, and external surfaces."
          contentClassName="space-y-4 py-4"
        >
          <Check
            name="allowExternalFallback"
            label="Allow fallback from self-hosted to external providers"
            help="Off keeps data on your own infrastructure when a self-hosted model is down; the assistant then answers without AI."
            defaultChecked={settings.allowExternalFallback}
            disabled={disabled}
          />
          <Field
            name="allowedDataRegions"
            label="Allowed data regions (optional)"
            help="Comma-separated, for example eu, eu-west. When set, only providers tagged with one of these regions are used. Leave blank to allow any."
            defaultValue={settings.allowedDataRegions.join(', ')}
            disabled={disabled}
          />
          <Check
            name="embeddingsEnabled"
            label="Semantic search for similar incidents"
            help="Sends masked incident titles (numbers and identifiers removed) to a provider with an embedding model, to find similar incidents by meaning, not just wording. Vectors follow fingerprint retention."
            defaultChecked={settings.embeddingsEnabled}
            disabled={disabled}
          />
          {/* Marks that this form carries the switch, so an unchecked box means "off" rather than "keep". */}
          <input type="hidden" name="resultCachePresent" value="1" />
          <Check
            name="resultCacheEnabled"
            label="Reuse answers for unchanged facts"
            help="When a summary, postmortem draft, briefing or handoff is requested again and nothing it reads has changed, the earlier answer is reused and no tokens are spent. Answers are encrypted, kept for up to 24 hours, never shared across teams or data classes, and dropped when a prompt changes."
            defaultChecked={settings.resultCacheEnabled ?? false}
            disabled={disabled}
          />
          <Check
            name="squireHistoryEnabled"
            label="Let people save assistant conversations"
            help="Saved automatically when enabled, including without AI. Conversations are encrypted, private to each person, and kept for 90 days by default after the last message. Reading a chat does not extend its retention. Pausing AI or hiding the assistant keeps unexpired history. Turning this setting off deletes saved conversations in batches."
            defaultChecked={settings.squireHistoryEnabled}
            disabled={disabled}
          />
          <Field
            name="squireHistoryRetentionDays"
            label="Keep conversations after the last message (days)"
            type="number"
            min={1}
            max={365}
            defaultValue={settings.squireHistoryRetentionDays}
            disabled={disabled}
            required
          />
          <fieldset className="space-y-3 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-medium">Assistant outside the web app</legend>
            <input type="hidden" name="squireSurfaces" value="1" />
            <Check
              name="squireChatOpsEnabled"
              label="Slack and Microsoft Teams"
              help="People ask by mentioning @OpsKnight in any channel the app is in (plain-text @squire also works in incident channels), or with /incident ask in a war room. Answers use the asker's own permissions; suggested changes need a button press by the person who asked."
              defaultChecked={settings.squireChatOpsEnabled ?? false}
              disabled={disabled}
            />
            <Check
              name="squireMcpEnabled"
              label="AI assistants over MCP (ask_squire)"
              help="Connected assistants can ask questions with the connection's user and permissions. Read-only: suggested changes are returned as descriptions and never run."
              defaultChecked={settings.squireMcpEnabled ?? false}
              disabled={disabled}
            />
            <Check
              name="squireMobileEnabled"
              label="Mobile incident pages"
              help="Shows the assistant full screen on incident pages in the mobile view."
              defaultChecked={settings.squireMobileEnabled ?? false}
              disabled={disabled}
            />
          </fieldset>
        </SettingsSection>
      </SectionPane>

      <div hidden={!showSaveBar} className={showSaveBar ? 'flex items-center gap-3' : undefined}>
        {canManage && (
          <Button type="submit" disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </Button>
        )}
        <UnsavedNotice state={state} />
        <Status state={state} />
      </div>
    </form>
  );
}

export type ProviderKind =
  | 'OPENAI'
  | 'ANTHROPIC'
  | 'GOOGLE'
  | 'OPENAI_COMPATIBLE'
  | 'AZURE_OPENAI'
  | 'BEDROCK'
  | 'VERTEX'
  | 'MISTRAL'
  | 'GROQ';

export type ProviderValues = {
  id: string;
  name: string;
  kind: ProviderKind;
  model: string;
  baseUrl: string | null;
  enabled: boolean;
  isExternal: boolean;
  maxDataClass: 'PUBLIC' | 'INTERNAL' | 'PERSONAL' | 'SENSITIVE';
  allowPrivateNetwork: boolean;
  priority: number;
  dataRegion: string | null;
  embeddingModel: string | null;
  options: {
    azureResourceName?: string;
    azureApiVersion?: string;
    awsRegion?: string;
    gcpProject?: string;
    gcpLocation?: string;
  };
  hasApiKey: boolean;
};

const KINDS: ReadonlyArray<readonly [ProviderKind, string]> = [
  ['OPENAI', 'OpenAI'],
  ['ANTHROPIC', 'Anthropic'],
  ['GOOGLE', 'Google Gemini'],
  ['AZURE_OPENAI', 'Azure OpenAI'],
  ['BEDROCK', 'Amazon Bedrock'],
  ['VERTEX', 'Google Vertex AI'],
  ['MISTRAL', 'Mistral'],
  ['GROQ', 'Groq'],
  ['OPENAI_COMPATIBLE', 'OpenAI-compatible (Ollama, vLLM, LiteLLM, OmniRoute…)'],
];

const MODEL_HINT: ReadonlyArray<readonly [ProviderKind, string]> = [
  ['AZURE_OPENAI', 'The deployment name in your Azure resource'],
  ['BEDROCK', 'A Bedrock model ID, for example anthropic.claude-3-5-sonnet-20241022-v2:0'],
  ['VERTEX', 'A Vertex model ID, for example gemini-2.0-flash'],
];

const NO_EMBEDDINGS: ReadonlySet<ProviderKind> = new Set(['ANTHROPIC', 'GROQ']);

export function ProviderForm({
  provider,
  canManage,
}: {
  provider?: ProviderValues;
  canManage: boolean;
}) {
  const [state, action, pending] = useActionState(saveAiProviderAction, initial);
  const [kind, setKind] = useState<ProviderKind>(provider?.kind ?? 'OPENAI');
  const kindId = useId();
  const classId = useId();
  const saJsonId = useId();
  const disabled = !canManage || pending;
  const storedNote = provider?.hasApiKey && provider.kind === kind;
  const keepHelp = 'A credential is stored. Leave blank to keep it; enter a new one to replace it.';
  const modelHint = MODEL_HINT.find(([k]) => k === kind)?.[1];
  return (
    <form action={action} className="space-y-4 py-4">
      {provider && <input type="hidden" name="id" value={provider.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="name"
          label="Name"
          defaultValue={provider?.name}
          disabled={disabled}
          required
        />
        <div className="space-y-1">
          <label htmlFor={kindId} className="text-sm font-medium">
            Provider
          </label>
          <SettingsSelect
            id={kindId}
            name="kind"
            value={kind}
            onValueChange={next => setKind(next as ProviderKind)}
            disabled={disabled}
            options={KINDS.map(([value, label]) => ({ value, label }))}
          />
        </div>
        <Field
          name="model"
          label={kind === 'AZURE_OPENAI' ? 'Deployment' : 'Model'}
          help={modelHint}
          placeholder="for example gpt-4.1-mini"
          defaultValue={provider?.model}
          disabled={disabled}
          required
        />
        {kind === 'AZURE_OPENAI' && (
          <>
            <Field
              name="azureResourceName"
              label="Azure resource name"
              help="The part before .openai.azure.com. Or set a base URL instead."
              defaultValue={provider?.options.azureResourceName}
              disabled={disabled}
            />
            <Field
              name="azureApiVersion"
              label="API version (optional)"
              placeholder="2024-10-21"
              defaultValue={provider?.options.azureApiVersion}
              disabled={disabled}
            />
          </>
        )}
        {kind === 'BEDROCK' && (
          <>
            <Field
              name="awsRegion"
              label="AWS region"
              placeholder="us-east-1"
              defaultValue={provider?.options.awsRegion}
              disabled={disabled}
              required
            />
            <Field
              name="awsAccessKeyId"
              label="Access key ID"
              autoComplete="off"
              help={
                storedNote ? keepHelp : 'Use a dedicated IAM user limited to bedrock:InvokeModel.'
              }
              disabled={disabled}
            />
            <Field
              name="awsSecretAccessKey"
              label="Secret access key"
              type="password"
              autoComplete="off"
              disabled={disabled}
            />
          </>
        )}
        {kind === 'VERTEX' && (
          <>
            <Field
              name="gcpProject"
              label="Google Cloud project ID"
              defaultValue={provider?.options.gcpProject}
              disabled={disabled}
              required
            />
            <Field
              name="gcpLocation"
              label="Location"
              placeholder="us-central1"
              defaultValue={provider?.options.gcpLocation}
              disabled={disabled}
              required
            />
            <div className="space-y-1 sm:col-span-2">
              <label htmlFor={saJsonId} className="text-sm font-medium">
                Service account key (JSON)
              </label>
              <textarea
                id={saJsonId}
                name="serviceAccountJson"
                rows={3}
                autoComplete="off"
                spellCheck={false}
                disabled={disabled}
                className={`${fieldClass} font-mono text-xs`}
              />
              <p className="text-xs text-muted-foreground">
                {storedNote
                  ? keepHelp
                  : 'Stored encrypted; only the account email and private key are kept. Grant it the Vertex AI User role only.'}
              </p>
            </div>
          </>
        )}
        {kind !== 'VERTEX' && (
          <Field
            name="baseUrl"
            label="Base URL"
            help={
              kind === 'OPENAI_COMPATIBLE'
                ? 'Required for OpenAI-compatible endpoints.'
                : "Optional. Leave blank to use the provider's standard endpoint."
            }
            defaultValue={provider?.baseUrl ?? ''}
            disabled={disabled}
            placeholder="https://"
          />
        )}
        {kind !== 'VERTEX' && (
          <Field
            name="apiKey"
            label={kind === 'BEDROCK' ? 'Bedrock API key (instead of access keys)' : 'API key'}
            type="password"
            autoComplete="off"
            help={storedNote ? keepHelp : 'Stored encrypted. Never shown again.'}
            disabled={disabled}
          />
        )}
        <Field
          name="priority"
          label="Priority"
          help="Lower runs first. Later providers are fallbacks."
          type="number"
          min={0}
          max={10000}
          defaultValue={provider?.priority ?? 100}
          disabled={disabled}
          required
        />
        <div className="space-y-1">
          <label htmlFor={classId} className="text-sm font-medium">
            Most sensitive data it may receive
          </label>
          <SettingsSelect
            id={classId}
            name="maxDataClass"
            defaultValue={provider?.maxDataClass ?? 'INTERNAL'}
            disabled={disabled}
            options={[
              { value: 'PUBLIC', label: 'Public' },
              {
                value: 'INTERNAL',
                label: 'Internal (incident titles and operational data)',
              },
              {
                value: 'PERSONAL',
                label:
                  "Personal (notes, timelines and people: needed for incident summaries, stakeholder updates, postmortem drafts and the assistant's timeline and on-call tools)",
              },
              { value: 'SENSITIVE', label: 'Sensitive' },
            ]}
          />
        </div>
        <Field
          name="dataRegion"
          label="Data region tag (optional)"
          help="For example eu or us. Used when Settings limit AI to certain regions."
          defaultValue={provider?.dataRegion ?? ''}
          disabled={disabled}
        />
        {!NO_EMBEDDINGS.has(kind) && (
          <Field
            name="embeddingModel"
            label="Embedding model (optional)"
            help="Set this to let the provider power semantic search, for example text-embedding-3-small."
            defaultValue={provider?.embeddingModel ?? ''}
            disabled={disabled}
          />
        )}
      </div>
      <Check
        name="enabled"
        label="Enabled"
        defaultChecked={provider?.enabled ?? true}
        disabled={disabled}
      />
      <Check
        name="isExternal"
        label="Data leaves our infrastructure"
        help="Leave on for hosted APIs. Turn off only for models you run yourself."
        defaultChecked={provider?.isExternal ?? true}
        disabled={disabled}
      />
      <Check
        name="allowPrivateNetwork"
        label="Allow a private-network address"
        help="Explicit consent to reach an internal host such as Ollama. Only that exact address is ever contacted."
        defaultChecked={provider?.allowPrivateNetwork ?? false}
        disabled={disabled}
      />
      <div className="flex items-center gap-3">
        {canManage && (
          <Button type="submit" disabled={pending}>
            {pending ? 'Saving…' : provider ? 'Update provider' : 'Add provider'}
          </Button>
        )}
        <Status state={state} />
      </div>
    </form>
  );
}

export function DeleteProviderButton({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState(deleteAiProviderAction, initial);
  return (
    <div className="inline-flex items-center gap-2">
      <DeleteConfirmDialog
        title={`Remove ${name}?`}
        description="This removes the provider and its stored credentials from the fallback chain."
        confirmText="Remove provider"
        disabled={pending}
        trigger={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            aria-label={`Remove ${name}`}
          >
            Remove
          </Button>
        }
        onConfirm={() => {
          const data = new FormData();
          data.set('id', id);
          action(data);
        }}
      />
      <Status state={state} />
    </div>
  );
}

export function TestProviderButton({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState(testAiProviderAction, initial);
  return (
    <form action={action} className="inline-flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={pending}
        aria-label={`Test ${name}`}
      >
        {pending ? 'Testing…' : 'Test connection'}
      </Button>
      <Status state={state} />
    </form>
  );
}

export function PromptGuidanceForm({
  promptId,
  text,
  revision,
  canManage,
}: {
  promptId: string;
  text: string;
  revision: number;
  canManage: boolean;
}) {
  const [state, action, pending] = useActionState(savePromptGuidanceAction, initial);
  const id = useId();
  const disabled = !canManage || pending;
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="promptId" value={promptId} />
      <input type="hidden" name="expectedRevision" value={revision} />
      <label htmlFor={id} className="text-sm font-medium">
        Organisation guidance (optional)
      </label>
      <textarea
        id={id}
        name="guidance"
        rows={3}
        maxLength={2000}
        defaultValue={text}
        disabled={disabled}
        placeholder="For example: our services are named after birds; use UTC times; link runbooks by name."
        className={fieldClass}
      />
      <p className="text-xs text-muted-foreground">
        Added after the built-in rules, which always take priority. Guidance cannot widen what the
        assistant may read or do.
      </p>
      <div className="flex items-center gap-3">
        {canManage && (
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? 'Saving…' : 'Save guidance'}
          </Button>
        )}
        <Status state={state} />
      </div>
    </form>
  );
}
