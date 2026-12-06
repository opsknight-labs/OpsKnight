'use client';

import { useActionState, useId, useState } from 'react';
import {
  saveAiRoutingAction,
  type AiRoutingActionState,
} from '@/app/(app)/settings/intelligence/ai/routing-actions';
import { Button } from '@/components/ui/shadcn/button';
import {
  CAPABILITY_ROUTE_LABELS,
  CAPABILITY_TIERS,
  ROUTABLE_CAPABILITIES,
  type CapabilityRouting,
} from '@/lib/intelligence/ai/routing';
import { ActionMessage, SettingsSelect, fieldClass } from '@/components/settings/form-kit';
import { AI_SETTINGS_BOUNDS, AI_SETTINGS_DEFAULTS } from '@/lib/intelligence/ai/contract';

const initial: AiRoutingActionState = { message: '', ok: false };

export interface RoutingProviderOption {
  id: string;
  name: string;
  model: string;
  enabled: boolean;
}

/**
 * Investigation mode and per-capability model routing. Each capability may prefer one provider (and a model
 * on it); the rest of the priority chain stays behind it as fallback, and data-class, region and external
 * fallback rules still decide per request whether that provider may be used at all.
 */
const tokens = (value: number) =>
  value >= 1_000_000 ? `${+(value / 1_000_000).toFixed(1)}M` : `${Math.round(value / 1_000)}k`;

/**
 * What a per-question budget means against the daily budgets, in words an administrator can act on: how many
 * full-depth questions fit in a day, and a warning when a question could never use its whole budget.
 */
export function investigationBudgetGuidance(input: {
  questionTokens: number;
  personDaily: number;
  workspaceDaily: number;
}): { text: string; warning: string | null } {
  const { questionTokens, personDaily, workspaceDaily } = input;
  if (!Number.isFinite(questionTokens) || questionTokens <= 0) return { text: '', warning: null };
  const perPerson = Math.floor(personDaily / questionTokens);
  const perWorkspace = Math.floor(workspaceDaily / questionTokens);
  const text = `At full depth, about ${perPerson} question${perPerson === 1 ? '' : 's'} per person and ${perWorkspace} for the whole workspace fit in a day (most questions use less).`;
  const warning =
    questionTokens > personDaily
      ? `Higher than "Daily tokens per person" (${tokens(personDaily)}): a question stops at what is left of that person's day. Raise the per-person budget too.`
      : questionTokens > workspaceDaily
        ? `Higher than the workspace "Daily token budget" (${tokens(workspaceDaily)}). Raise it too.`
        : null;
  return { text, warning };
}

export default function AiRoutingForm({
  investigationEnabled,
  routing,
  providers,
  revision,
  canManage,
  spendControlsEnabled = false,
  questionTokenBudget = AI_SETTINGS_DEFAULTS.squireQuestionTokenBudget,
  investigationMaxSteps = AI_SETTINGS_DEFAULTS.squireInvestigationMaxSteps,
  dailyTokenBudget = AI_SETTINGS_DEFAULTS.dailyTokenBudget,
  userDailyTokenBudget = AI_SETTINGS_DEFAULTS.userDailyTokenBudget,
}: {
  /** Token budget of one investigation question, and its step limit (AI settings). */
  questionTokenBudget?: number;
  investigationMaxSteps?: number;
  /** The daily budgets, for the guidance shown under the per-question budget. */
  dailyTokenBudget?: number;
  userDailyTokenBudget?: number;
  /** With spend controls on, an unrouted capability uses each provider's small or strong model. */
  spendControlsEnabled?: boolean;
  investigationEnabled: boolean;
  routing: CapabilityRouting;
  providers: RoutingProviderOption[];
  revision: number;
  canManage: boolean;
}) {
  const [state, action, pending] = useActionState(saveAiRoutingAction, initial);
  const disabled = !canManage || pending;
  const switchId = useId();
  const budgetId = useId();
  const stepsId = useId();
  const [question, setQuestion] = useState(questionTokenBudget);
  const guidance = investigationBudgetGuidance({
    questionTokens: question,
    personDaily: userDailyTokenBudget,
    workspaceDaily: dailyTokenBudget,
  });
  const qb = AI_SETTINGS_BOUNDS.squireQuestionTokenBudget;
  const sb = AI_SETTINGS_BOUNDS.squireInvestigationMaxSteps;
  return (
    <form action={action} className="space-y-4 py-4" aria-label="Investigation and model routing">
      <input type="hidden" name="expectedRevision" value={revision} />
      <div className="flex items-start gap-3">
        <input
          id={switchId}
          name="squireInvestigationEnabled"
          type="checkbox"
          defaultChecked={investigationEnabled}
          disabled={disabled}
          className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
        />
        <label htmlFor={switchId} className="space-y-0.5">
          <span className="block text-sm font-medium">Investigation mode</span>
          <span className="block text-xs text-muted-foreground">
            For diagnostic questions (&quot;why…&quot;, &quot;what caused…&quot;,
            &quot;investigate…&quot;) the assistant plans, reads several sources in parallel (at
            most 4 at a time) and answers with ranked hypotheses, each tied to the evidence it read.
            Uses more tokens per question, within the limits below. Off by default.
          </span>
        </label>
      </div>
      <fieldset className="grid gap-4 sm:grid-cols-2" disabled={disabled}>
        <legend className="sr-only">Investigation limits</legend>
        <div className="space-y-1">
          <label htmlFor={budgetId} className="text-sm font-medium">
            Tokens per investigation
          </label>
          <input
            id={budgetId}
            name="squireQuestionTokenBudget"
            type="number"
            min={qb.min}
            max={qb.max}
            step={1_000}
            defaultValue={questionTokenBudget}
            onChange={event => setQuestion(Number(event.target.value))}
            required
            className={fieldClass}
          />
          <p className="text-xs text-muted-foreground">
            Planning, reads and the conclusion of one question together. Default{' '}
            {tokens(AI_SETTINGS_DEFAULTS.squireQuestionTokenBudget)}: enough for a full-depth
            investigation (roughly $0.30–0.40 on a mid-size model). Lower it to save spend; raise it
            for very noisy incidents. Reaching it still ends with a conclusion from what was read.
          </p>
          {guidance.text && (
            <p
              className="text-xs text-muted-foreground"
              data-testid="investigation-budget-guidance"
            >
              {guidance.text}
            </p>
          )}
          {guidance.warning && (
            <p className="text-xs text-status-elevated-deep" role="status">
              {guidance.warning}
            </p>
          )}
        </div>
        <div className="space-y-1">
          <label htmlFor={stepsId} className="text-sm font-medium">
            Investigation steps
          </label>
          <input
            id={stepsId}
            name="squireInvestigationMaxSteps"
            type="number"
            min={sb.min}
            max={sb.max}
            defaultValue={investigationMaxSteps}
            required
            className={fieldClass}
          />
          <p className="text-xs text-muted-foreground">
            Planning rounds of up to 4 reads each. Default{' '}
            {AI_SETTINGS_DEFAULTS.squireInvestigationMaxSteps}; most investigations finish in 5–8.
            More steps only help if the token budget allows them.
          </p>
        </div>
      </fieldset>
      <fieldset className="space-y-3" disabled={disabled}>
        <legend className="text-sm font-medium">Model routing</legend>
        <p className="text-xs text-muted-foreground">
          Leave a capability on &quot;Priority order&quot; to use the provider list below. A routed
          provider is tried first; if it is unavailable, not cleared for the data, or failing, the
          normal priority order takes over.
        </p>
        {ROUTABLE_CAPABILITIES.map(capability => {
          // eslint-disable-next-line security/detect-object-injection -- capability is a member of a fixed list
          const route = routing[capability];
          return (
            <div key={capability} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_14rem_12rem]">
              <span className="self-center text-sm">
                {/* eslint-disable-next-line security/detect-object-injection -- fixed label table */}
                {CAPABILITY_ROUTE_LABELS[capability]}
                <span
                  className="block text-xs text-muted-foreground"
                  data-testid={`route-source-${capability}`}
                >
                  {route
                    ? 'Custom route'
                    : spendControlsEnabled
                      ? // eslint-disable-next-line security/detect-object-injection -- fixed tier table
                        `Default: each provider's ${CAPABILITY_TIERS[capability]} model`
                      : 'Default: priority order'}
                </span>
              </span>
              <SettingsSelect
                name={`route.${capability}.provider`}
                aria-label={`Provider for ${CAPABILITY_ROUTE_LABELS[capability]}`} // eslint-disable-line security/detect-object-injection
                defaultValue={route?.providerId ?? ''}
                options={[
                  { value: '', label: 'Priority order' },
                  ...providers.map(provider => ({
                    value: provider.id,
                    label: `${provider.name}${provider.enabled ? '' : ' (disabled)'}`,
                  })),
                ]}
              />
              <input
                name={`route.${capability}.model`}
                aria-label={`Model for ${CAPABILITY_ROUTE_LABELS[capability]}`} // eslint-disable-line security/detect-object-injection
                defaultValue={route?.model ?? ''}
                placeholder="Provider's model"
                maxLength={128}
                className={fieldClass}
              />
            </div>
          );
        })}
      </fieldset>
      {canManage && (
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save investigation and routing'}
        </Button>
      )}
      <ActionMessage state={state} />
    </form>
  );
}
