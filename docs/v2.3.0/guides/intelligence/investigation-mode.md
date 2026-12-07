---
title: Investigate incidents with Squire and route models by task
description: Turn on investigation mode, choose which model handles planning and conclusions, and read an investigation answer.
type: how-to
product_area: intelligence
audience: [responder, administrator]
reader:
  status: SOURCE_VERIFIED
  task: Enable investigation mode, configure per-capability model routing, and interpret ranked hypotheses.
verification:
  level: test
  verified_at: 2026-12-06
  evidence:
    [
      src/lib/intelligence/squire/investigation,
      src/lib/intelligence/squire/tools-incident.ts,
      src/lib/intelligence/ai/routing.ts,
      tests/unit/intelligence-squire-investigation.test.ts,
      tests/unit/squire-grounded-investigation.test.ts,
      tests/integration/intelligence/squire-investigation.test.ts,
      tests/integration/intelligence/squire-incident-tools.test.ts,
      tests/integration/intelligence/ai-routing.test.ts,
    ]
---

# Investigate incidents with Squire and route models by task

Investigation mode lets the assistant work through a diagnostic question in several steps: it decides
what to check, reads several sources at once, and answers with ranked hypotheses tied to the evidence it
read. It needs AI to be enabled with at least one provider cleared for Personal data. It is **off by
default**.

## How evidence controls the answer

Squire shows source observations separately from AI interpretations. Both one-call summaries and full
investigations use the same evidence support rules. An alert citation, a service catalog read, a nearby
change or a failed build cannot establish a runtime cause. Evidence from different environments cannot strengthen one explanation. Cross-service dependency leads
require exact trace or operation lineage. A deployed revision, matching commit and failing operation establish a
change-related lead; the causal mechanism still needs verification.

AI-generated hypotheses cannot label themselves **validated** or **alternatives ruled out** merely because
a source was read. Displayed confidence remains a model estimate constrained by evidence support, not a
calibrated probability. Scoped interpretations are capped at 69%; unverified or conflicting scopes and
unjoined deployment leads are capped at 39%. These guards constrain evidence use; they do not prove
every inference is correct. Unsupported hypotheses are removed; the headline is assembled from the remaining
interpretations so a rejected cause cannot survive in a free-form summary. Suggested checks remain proposals
for a responder; investigation tools are read-only.

The evidence handoff preserves exact identities, scope, units, partial coverage and read outcomes. A compact
overview reserves space across signals. Its `sectionRefs` index lets the planner retrieve a particular
omitted or excerpted section from the saved pack without another vendor request. Section reads must
match the overview’s generation timestamp; if a reassessment changed the pack, Squire refreshes the
overview before selecting a section. Each retained section receives an exact citation bound to that
generation; reading a connection does not establish that every section supports a claim. Old section
citations and observations are retired when a newer generation arrives, including when an older read
finishes late. Deferred reads run in
later batches within the existing step, time and token limits. Recent-change reads initiated for an
incident use that incident's service and onset rather than unrelated recent changes. Connector follow-up
queries also default to the reported alert onset, falling back to incident opening when it is unavailable.

Stopping because of a deadline, unusable planner output, no eligible new reads or a budget limit remains
visible in the answer. A run with no usable evidence returns a partial collection result rather than
asking AI to invent a conclusion. Missing selectors, denied reads and empty results remain coverage gaps.

A helpful/not-helpful rating measures answer usefulness. It does not change the confidence of service-to-
connection mappings. Decision facts record bounded evidence coverage counts and diagnostic reason codes
for comparing failures without recording raw log text or credentials.

## Turn it on

1. Open **Settings → Intelligence → Assistant** (requires the Intelligence manage permission).
2. In **Investigation and model routing**, select **Investigation mode**.
3. Optionally route capabilities (below), then select **Save investigation and routing**.

The change is audited as `intelligence.ai.routing.updated`. If someone else saved AI settings since you
opened the page, the save is refused; refresh and try again.

## Ask for an investigation

Ask a diagnostic question, usually on an incident page:

- "Why is checkout returning 500s?"
- "What caused this incident?"
- "Investigate the root cause."

Questions that ask for a fact or an action ("who is on call?", "acknowledge this") are answered the usual
way. A vague symptom question on an incident ("is the latency spike related to the deploy?") is checked by
a quick classification call first.

While it works, the assistant shows **Investigation · N steps** above the answer. Expand a step to see the
reads it ran; a read you are not permitted to make shows as failed. The list folds away when the answer
is complete.

With the keyboard, Tab to the list heading or a step and press Enter or Space to expand or fold it. A
screen reader announces the step in progress and each read as it starts, then that the answer is
complete.

## Read the answer

- **Ranked hypotheses**, most likely first, each with a confidence (the model's estimate, not proof) and
  links to the evidence that supports it. Only sources read during this answer can be cited; an
  explanation that cited nothing it read is left out and counted.
- An **evidence level** for each hypothesis: speculation, matches a past pattern, or supported by
  scoped observations. A source read alone cannot grant validation or exclude alternatives.
- **Weaker alternatives (not independently excluded)**: hypotheses the model considers contradicted,
  retained for review without claiming that alternatives were conclusively tested.
- **Result: inconclusive** at the top when nothing read so far establishes a cause.
- **Next checks** to confirm or rule out the top hypotheses.

The assistant never changes anything during an investigation. To act, ask for the action afterwards and
confirm the card as usual.

### Limits and partial answers

Administrators set how deep an investigation may go in **Settings → Intelligence → AI → Investigation and
model routing**:

| Setting                  | Default | What it does                                                         |
| ------------------------ | ------- | -------------------------------------------------------------------- |
| Tokens per investigation | 150,000 | Planning, reads and the conclusion of one question together (8k–2M). |
| Investigation steps      | 15      | Planning rounds of up to 4 reads each (3–30).                        |
| Daily token budget       | 20M     | The whole workspace, per UTC day (under Safety and limits).          |
| Daily tokens per person  | 3M      | Each person's share of the day, about 20 full-depth investigations.  |

A question never plans past its token budget, nor past what is left of the person's or the workspace's day.
Room for the conclusion is kept from the start, so reaching the step limit or the token budget still ends
with ranked hypotheses drawn from what was read, plus a note naming the limit and the setting that raises it.
Cache reads count at a tenth, as they do in the daily budgets.

You get **Investigation (partial)** (what was checked, the evidence read and next checks, with no cause
concluded) only when the conclusion itself cannot run: you cancel, the model refuses or fails, or not even
the conclusion fits. If the model is unavailable before anything is read, you get a basic-mode answer
instead. When a daily budget runs out, the assistant says whose (yours or the workspace's), that it resets at
00:00 UTC, and which setting an administrator can raise.

Each planning step is a separate model request, so per-person request limits and daily budgets apply.

## What the assistant can read

Besides the existing tools, the assistant can read, always with your own permissions:

| Tool               | What it returns                                                                     |
| ------------------ | ----------------------------------------------------------------------------------- |
| Alert payload      | One alert of an incident you can see, pruned, with credentials redacted             |
| Runbook steps      | Published steps of a runbook you can see (never step configuration)                 |
| Service objectives | Active objectives of a service you can see and their current attainment             |
| Incident analytics | Counts, mean time to acknowledge and resolve, noisiest services, over up to 30 days |
| Escalation policy  | Steps of a service's policy; schedules you cannot open stay anonymous               |

## Automatic investigations

Squire can check every connected tool and investigate by itself when an incident opens, so the diagnosis is
waiting when responders arrive. Turn it on once for the whole workspace: see
[Let Squire investigate incidents automatically](auto-investigation.md). The per-service switch that did
this for high-urgency incidents is no longer offered; services that had it on keep it until the workspace
setting is on.

It runs only while AI, the assistant and **Investigation mode** (above) are on, and a provider is cleared
for Personal data; otherwise nothing is written. The first investigation starts within 30 minutes of the
incident opening; after that it is only updated (see **Live updates**). Every run counts toward the
service's daily limit of AI-written proactive notes and the usual daily token budget.

**Whose permissions.** No person asked, so the investigation reads as a read-only member of the incident's
owning team (the incident's team, or its service's team): incidents, services, metrics, schedules and
connections that team can see, and it can never change anything. When no team owns the incident, or the
team cannot open it (a private incident; private and public only decide what the status page shows), it
reads workspace-wide instead, still read-only. Such a run posts only a link in Slack, Teams, webhooks and
email, never its findings, and it is discarded if it read more sources than it could cite.

The result appears on the incident page as **Squire investigated this**, with the same diagnosis, evidence
levels and **Weaker alternatives** section as a chat investigation. Each time someone opens the page, every source
the investigation read is checked again with that person's permissions; if they cannot open one of them,
the diagnosis is withheld from them. To dig further, use **Ask Squire** on the same card.

### Live updates

While the incident stays open, Squire looks at it again when something new happens: a new alert on the
incident, a new note, a status, urgency or escalation change, a runbook that finished or failed, or a new
deploy or change on its service. It then runs the investigation again with its previous conclusion as
context, re-rates the earlier hypotheses on the new evidence and replaces the diagnosis on the card.

- **When.** At most once every 10 minutes per incident, only after at least one new signal, and at most
  12 times per incident in any 24 hours (a run that produced nothing counts too, so a failing provider is
  not retried every minute). Each run uses the same service limit and token budget as the first one.
- **What changed.** Each update adds a short digest under **Updates** on the card: what triggered it, a new
  leading hypothesis, hypotheses that became more or less likely (10 points or more), ones newly ruled
  out or no longer supported, new evidence and new next checks. The card keeps the last 5 digests. A
  digest is shown only to people who can open every source behind both conclusions it compares.
- **When it stops.** Updates stop as soon as the incident is resolved, the service's switch is turned off,
  or Investigation mode or AI is switched off.

If the incident has a Slack or Microsoft Teams channel, the conclusion is posted there and edited in place
on each update, and each digest with something new in it is posted as a reply under it. The briefing is
posted to the channel the same way when it is written.

## Did the fix hold?

When you resolve an incident through Squire (an incident action, or the resolve change from the
operation catalog, on its own or in a plan) or start a runbook through Squire, Squire checks back 10
minutes later and writes the result on the incident:

- **Holding:** no new alerts in the window.
- **Not holding:** for example "3 new alerts since resolve, the incident reopened, new incident
  "Checkout down again"".

Squire counts new alerts on the incident itself, whether a resolved incident has reopened, and new alerts
and incidents on the same service that share the incident's dedup key or alert fingerprint. When the
incident has neither, any new alert or incident on the service counts. The check needs no AI, so it also
works in basic mode; it runs while intelligence is on for the service.

When the fix is not holding, the person who confirmed it gets an in-app notification that opens the
incident, and the incident's insights strip shows **Fix not holding**. The notification and the incident
card mention only incidents that the reader may open; the channel post gives counts only, never other
incidents' titles. A runbook check starts from when the runbook was started, not when it finished.

## Route models by task

Each capability can prefer one provider, and optionally a specific model on it:

| Capability                                | Used for                                          | Typical choice       |
| ----------------------------------------- | ------------------------------------------------- | -------------------- |
| Assistant conversation                    | Ordinary answers                                  | Your default model   |
| Summaries and briefings                   | Handoff summaries, team briefs, report narratives | A small model        |
| Investigation conclusions                 | Ranked hypotheses                                 | Your strongest model |
| Postmortem drafts                         | Draft with AI                                     | A strong model       |
| Classification and investigation planning | Frequent, short planning calls                    | A small, fast model  |

Leave a capability on **Priority order** to use the provider list. A routed provider is tried first; if it
is unavailable, failing, or not cleared for the data in the request, the normal priority order takes
over. Routing never sends data to a provider whose data class, region or external-fallback settings would
not otherwise allow it. The model field is sent to the provider exactly as typed.

## Long conversations

With saved history on, the last ten turns are replayed as before. Earlier turns are summarised by a short
built-in digest instead of being dropped: each earlier question, the first sentence of each answer, the
sources it cited or read, and the actions it offered. The digest adds no model call, so it costs no tokens
or time. The incident briefing always stays first.
