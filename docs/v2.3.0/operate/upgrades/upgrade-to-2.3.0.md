---
title: Upgrade to OpsKnight 2.3.0
description: What changes when you upgrade from 2.2.x to 2.3.0 (Node.js 22 and Prisma 7.3.0 on the node-postgres driver), how to check your database connections first, apply the upgrade, and recover from a failed migration, plus the Slack and Microsoft Teams ChatOps changes and the optional steps to switch them on.
type: deployment
product_area: upgrades
audience: [operator, administrator]
keywords:
  [
    upgrade to 2.3.0,
    2.3.0 upgrade notes,
    Prisma 7 upgrade,
    Node.js 22,
    sslmode verify-full,
    database TLS,
  ]
reader:
  status: READER_COMPLETE
  task: Prepare, apply, verify, and if necessary recover an upgrade from OpsKnight 2.2.x to 2.3.0.
verification:
  level: source
  verified_at: 2026-11-27
  evidence:
    - package.json
    - prisma.config.ts
    - src/lib/db/create-client.ts
    - src/lib/db/pg-config.ts
    - src/lib/db/raw-parameter-types.ts
    - scripts/db/check-connection.cjs
    - deploy/kubernetes/helm/opsknight/templates/migration-job.yaml
    - Dockerfile
    - src/lib/slack/incident-card.ts
    - src/lib/slack/live-card.ts
    - src/lib/microsoft-teams/cards.ts
    - src/lib/microsoft-teams/health-checklist.ts
    - prisma/migrations/20261204100000_slack_incident_message
    - prisma/migrations/20261204100100_chatops_slack_war_room_settings
    - prisma/migrations/20261204100200_user_slack_dm_notifications
    - prisma/migrations/20261204100400_teams_secret_expiry_activity
---

# Upgrade to OpsKnight 2.3.0

This page covers what is different about the 2.2.x to 2.3.0 upgrade. Follow it together with the
general [upgrade runbook](./upgrade), and keep the [rollback runbook](./rollback) open during the change.

## What changes in 2.3.0

- **Prisma 5.22 to Prisma 7.3.0.** The database layer now runs on the `node-postgres` (`pg`) driver
  through Prisma's driver adapter. Your existing `DATABASE_URL`, `DIRECT_DATABASE_URL`,
  `WEB_DATABASE_URL`, and `MCP_DATABASE_URL` values keep working, and the Prisma URL parameters
  (`connection_limit`, `pool_timeout`, `connect_timeout`, `schema`, `options`, `pgbouncer`, and the
  `ssl*` parameters) keep their meaning. The schema is unchanged and the data is not rewritten.
- **Node.js 22 LTS** replaces Node.js 20. The image is `node:22-alpine`. Anything you run outside the
  image (scripts, CI, local development) needs Node.js 22.22.3 or newer within 22.x.
- **Prisma is pinned exactly** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`,
  `@prisma/driver-adapter-utils` at 7.3.0). Do not float these versions.
- **PgBouncer 1.26.1** replaces 1.26.0 in the deployment defaults and the custom pooler image.
  It fixes SCRAM impersonation and startup-packet denial-of-service issues described in the
  [upstream changelog](https://www.pgbouncer.org/changelog.html). Deployments that override
  `PGBOUNCER_IMAGE`, `OPSKNIGHT_PGBOUNCER_IMAGE`, or `pgbouncer.image` must update their override
  to a verified patched image too. Recreate or roll out the pooler containers; restarting the
  application alone does not update PgBouncer. Allow clients to reconnect during the rollout.
- **Shift cover requests.** Responders can ask a teammate, or everyone on a schedule, to cover
  part of their shift; accepting creates a normal override. The migration
  `20261211100000_oncall_cover_requests` only adds the `OnCallCoverRequest` table and its enum.
  See [Add an on-call override](../../guides/on-call/overrides.md#ask-a-teammate-to-cover-cover-requests).
- **OpsKnight Alerts contact card.** **Settings → Profile → Notifications** offers a contact card
  with your Twilio voice, SMS and WhatsApp sender numbers so pages get through Do Not Disturb.
  The migration `20261211110000_user_alerts_contact` only adds the `UserAlertsContact` table.
  `/api/alerts-contact` is reachable without a session only with a 10-minute signed link. See
  [Configure responder notification preferences](../../guides/notifications/user-preferences.md#make-sure-pages-wake-you-up).
- **Personal notification rules.** Responders can order their paging channels per urgency, for
  example push at once, SMS after 2 minutes and a call after 5. Later steps stop when the incident
  is acknowledged, resolved, snoozed, re-escalated or reassigned, and a permanently failed step
  sends the next one at once. Nothing changes for anyone who has not set rules. The migration
  `20261212100000_user_notification_rules` only adds the `UserNotificationRule` table. New API
  operations: `GET`/`PUT /api/v2/users/me/notification-rules`. See
  [Configure responder notification preferences](../../guides/notifications/user-preferences.md#set-your-notification-rules).
- **Incident subscriptions.** Responders can follow services ("tell me when a high-urgency
  incident on Payments is triggered or resolved") and pick the channels for updates on incidents
  they are involved in. Subscriptions are in-app plus optional email, push or Slack DM; they never
  page. Nothing changes for anyone who has not set them. The migration
  `20261213100000_user_incident_subscriptions` only adds the `UserIncidentSubscription` table. New
  API operations: `GET`/`PUT /api/v2/users/me/incident-subscriptions` and
  `GET /api/v2/users/me/notifications` (your own notification log). See
  [Subscribe to incident events](../../guides/notifications/user-preferences.md#subscribe-to-incident-events).
- **Acknowledge from SMS and email; new SMS layout.** Incident SMS now use only the basic GSM
  character set and fit one 160-character message (two only for very long links), as
  `OpsKnight CRITICAL: <title>`, service, link. Twilio pages add
  `Reply 4 123456 to ack, 6 123456 to resolve` above the link, and page emails carry one-time Acknowledge and
  Resolve links (one-hour expiry, confirmation page). To accept SMS replies, set the Twilio number's
  **A message comes in** webhook to `/api/webhooks/notifications/twilio/sms`. A reply must include
  the page's 6-digit code; after 5 wrong codes in an hour a number is refused for the rest of the
  hour. Voice acknowledgement
  now also checks that the callee may still act on the incident and writes an
  `incident.acknowledged` audit entry. See
  [Acknowledge from anywhere](../../guides/notifications/user-preferences.md#acknowledge-from-anywhere).
- **On-call readiness.** Before a shift starts, a responder with no working phone call, SMS or
  push channel is told so, and so are the owners of the teams paging that schedule. Team owners
  also get one in-app notice per uncovered day in the next week on schedules an escalation policy
  pages. No migration. See
  [Verify on-call handoffs](../../guides/on-call/handoffs.md#readiness-checks).

## Behaviour changes to prepare for

### Database TLS now verifies certificates

Earlier releases treated `sslmode=verify-ca` and `sslmode=verify-full` like `prefer`: the certificate
was never verified and the connection could fall back to plaintext. 2.3.0 applies libpq semantics:

| `sslmode`                   | 2.3.0 behaviour                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `disable`                   | No TLS.                                                                                                                                        |
| `allow` / `prefer`          | Negotiated like libpq; the certificate is not verified.                                                                                        |
| `require`                   | TLS, certificate not verified unless `sslrootcert` is set.                                                                                     |
| `verify-ca` / `verify-full` | TLS with a verified certificate (and host name for `verify-full`). **Needs the CA**: set `sslrootcert=/path/ca.crt`, or `NODE_EXTRA_CA_CERTS`. |
| anything else               | Configuration error; the connection fails closed.                                                                                              |

A deployment that already says `verify-full` but never supplied a CA worked before by accident and
**will fail to connect after the upgrade**. Run the connection check below before you upgrade.

### Sessions run in UTC

Every connection sets `TimeZone=UTC`. Results are now identical on servers whose default time zone is
not UTC (Prisma 5 could miss rows or shift raw-SQL writes by the offset). No action is needed.

### Failed connections are retried consistently

Every connection failure now carries a code, and a first-connection failure during a database outage is
classified retryable, like later outages. Escalation steps retry instead of failing permanently.

### Reopen is a first-class action

Resolved incidents can be reopened from the incident page (desktop and mobile), the incident list,
Slack (card button and `/incident reopen [reason]`), Microsoft Teams, REST v2 and MCP (`note`, and an
optional `assigneeId` or `teamId`) and Squire. See
[Resolve an incident](../../guides/incidents/resolve.md#when-the-condition-returns). Prepare for:

- **Bulk Status → Open skips resolved incidents.** It used to reopen them silently. Use the list's
  **Reopen** action instead; the result says how many incidents were skipped.
- **`POST /api/v2/incidents/{id}/reopen` keeps the actor.** `note` is now the reopen reason (at most
  500 characters, was 1,000) and is appended to "Incident reopened by …" instead of replacing that
  timeline text.
- **Reopened incidents get their own notification.** Responders receive **Incident Reopened** instead
  of **Incident Updated**, and the person who reopened it is not notified. An archived war room is
  restored on every reopen, including one made from Slack or Teams.
- **MTTR for reopened incidents drops.** The time an incident sat resolved no longer counts toward its
  resolution time or resolution SLA; resolve, reopen, resolve again measures only the time it was open.
  Reopen counts in analytics are unchanged.

### Reassignment is consistent everywhere

Every way of changing an incident's owner (incident page, incident list, REST v2 and MCP, Slack,
Teams, Squire and the on-call shift handoff) now goes through one command. See
[Assign an incident](../../guides/incidents/assign.md). Prepare for:

- **Resolved incidents can no longer be reassigned.** The change is refused with `409`
  (`INCIDENT_INVALID_TRANSITION`); reopen the incident first, optionally with the new owner. A REST v2
  `PATCH` that resolves and reassigns in one request still works: the handoff is applied first.
- **Re-assigning the current owner is a no-op.** No timeline entry, notification or audit row. The
  bulk reassign count now counts only incidents whose owner changed.
- **New timeline wording.** "Reassigned from Alice to Bob by Carol", "Assigned to team Payments by
  Carol" and "Unassigned (was Bob) by Carol" replace "Incident manually reassigned to …",
  "Incident assigned to team: …" and the shift-rotation and ChatOps variants. Anything that parses
  the old text needs updating.
- **Fewer and more useful notifications.** The person who made an assignment is not notified of it.
  The previous assignee gets an in-app, non-paging "Incident Unassigned" notice.
- **Optional conflict check.** `POST /api/v2/incidents/{id}/assign` and the MCP `incident_assign`
  tool accept `expectedAssigneeId` (`null` = unassigned) and return `409` (`INCIDENT_STATE_CONFLICT`)
  if the owner changed since you read it. The incident page uses the same check.
- **Escalation after a handoff.** Reassigning an open incident that is still escalating keeps the
  current step but waits at least that step's delay before the next page. Acknowledged, snoozed,
  suppressed and finished escalations are unchanged.
- **Per-incident permission on the incident page.** Reassigning from the incident page now uses the
  same per-incident rule as REST v2 and bulk actions instead of the global responder role.
- **Audit log.** Slack assignments (button, `/incident assign`, the reassign modal) and bulk
  reassigns now write `incident.reassigned` audit entries with the previous and new
  owner. Teams keeps its own per-action audit entry.
- **Shift handoff emails respect email preferences.** Shift reminders and handoff digests are no
  longer emailed to people who turned email notifications off.

### Manual escalation is available everywhere

**Escalate** is now on the incident page (web and mobile), the Slack and Teams cards, REST v2, MCP and
Squire, all through one command. See [Escalate an incident](../../guides/incidents/escalate.md).
Prepare for:

- **`/incident page` no longer reassigns.** It pages the person, team or on-call schedule and adds
  them as followers; the owner stays the same. Use `/incident assign` to change the owner. The
  Slack **Add responder** action and the Squire add-responder action now page the person too
  (adding yourself still only follows). Anything that relied on `/incident page` changing the
  assignee needs updating.
- **Escalate works on acknowledged incidents.** The next level withdraws the acknowledgement and
  pages. Slack and Teams cards show **Escalate** on acknowledged incidents, and
  `POST /api/v2/incidents/{id}/escalate` no longer answers `INCIDENT_NOT_ESCALATABLE` for them.
- **New escalate targets.** `POST /api/v2/incidents/{id}/escalate` and the MCP `incident_escalate`
  tool accept an optional `target` (`NEXT_LEVEL`, `USER`, `TEAM`, `SCHEDULE`, `POLICY`); without one
  they behave as before. The response adds `target`, `unacknowledged` and `message`.
- **Preview.** `GET /api/v2/incidents/{id}/escalation-preview` and the MCP
  `incident_escalation_preview` tool show who would be paged. `available-actions` now lists
  `escalateIncident`.
- **Switching policy pins the incident.** A switched incident keeps the chosen policy (recorded like
  an automation route) and is not moved by later edits to the service's default policy.
- **Replies state the outcome.** Slack and Teams answer with who was paged, or why nobody was
  (policy exhausted, no policy, schedule gap), instead of "Escalation requested". The Teams escalate
  action writes one `incident.escalation.requested` audit entry instead of an extra Teams one.
- **Paging people and switching policy need manage access.** Escalating to the next level still
  needs only escalate access. Paging a person, team or schedule, or switching the policy, now also
  needs manage access to the incident (switching also needs escalation-policy read). Team-scoped
  users who used these targets before get `403` and see only **Escalate to next level**. Responder
  pages are limited to 20 per person per 10 minutes (`429`). Paged people become followers only if
  they can already see the incident, and private incidents never page people who cannot see them.
  A Slack reopen now writes an `incident.reopen` audit entry.

### Escalation repeats, acknowledgement timeouts and exhausted alerts

Three opt-in escalation settings arrive with a database migration that only adds columns
(`EscalationPolicy.repeatCount`, `Incident.escalationRepeat`, `Service.ackTimeoutMinutes`).
Existing policies and services keep today's behaviour until you change them.

- **Repeat policy** (`repeatCount`, 0 to 9, default 0). When nobody acknowledges after the last
  level, the policy starts again at level 1, up to that many times. Each repeat is a new escalation
  generation, so level 1 pages again rather than being treated as a duplicate. Set it on the policy
  page or with `repeatCount` on `POST`/`PATCH /api/v2/escalation-policies` (and the MCP policy
  tools). The escalation preview reports `repeatsRemaining`. See
  [Escalation retries and delays](../../guides/escalation/retries-delays.md#repeat-the-policy).
- **Acknowledgement timeout** (`ackTimeoutMinutes`, 1 to 1440, off by default). An acknowledged
  incident with no new note for that long goes back to OPEN and escalation resumes. Set it in
  **Settings → Incident lifecycle → Acknowledgement timeout** or with `ackTimeoutMinutes` on
  `POST`/`PATCH /api/v2/services`. See
  [Acknowledge an incident](../../guides/incidents/acknowledge.md#acknowledgement-timeout).
- **Exhausted escalation alert (always on).** When a run ends with nobody acknowledging while the
  incident is still OPEN, the service team's lead, owners and admins get one in-app and email alert
  per escalation run, and the timeline records who was alerted. The alert waits for the last
  level's acknowledgement window (that level's delay, at least 5 minutes) and is cancelled by an
  acknowledgement, resolve, snooze or suppression in the meantime; a reopened incident waits again.
  A run that failed to reach anyone alerts at once; a run that paged nobody on purpose (for example
  a low-urgency incident its step conditions skip) does not alert. The service needs a team: with
  no team lead, owner or admin, nobody is emailed (workspace admins are not used as a fallback), the
  incident's assignee gets an in-app notice and the timeline says to assign the service to a team.
  See [Escalation retries and delays](../../guides/escalation/retries-delays.md#when-nobody-acknowledges).

### Auto-resolve inactive incidents (opt-in)

Services can now resolve open or acknowledged incidents that had no alert, note or timeline
activity for a chosen window (30 minutes to 7 days). It is **off for every existing service** after
the upgrade; nothing is resolved until a service manager turns it on under **Settings → Incident
lifecycle → Incident hygiene** or sends `autoResolveAfterMinutes` to `PATCH /api/v2/services/{id}`. The migration adds one
nullable column (`Service.autoResolveAfterMinutes`) and needs no downtime. These incidents carry
resolution kind `AUTO_TIMEOUT` (already counted as automatic resolutions in analytics), and their
resolve time is the sweep time, so the quiet window counts toward resolution SLA and MTTR. See
[Create and manage a service](../../guides/services/manage-service.md#auto-resolve-inactive-incidents).

### Incident update reminders (opt-in)

Services can remind the incident commander (or the assignee when there is none) to post an update
when an open P1 or P2 incident has had no status page post or note for a chosen window, in-app and
in the incident's Slack or Teams war room. It is **off for every existing service**; turn it on
under **Settings → Incident lifecycle → Incident hygiene** or with `updateReminderMinutes` on
`PATCH /api/v2/services/{id}`. The migration adds two nullable columns
(`Service.updateReminderMinutes`, `Incident.updateReminderSentAt`) and needs no downtime. See
[Create and manage a service](../../guides/services/manage-service.md#remind-the-commander-to-post-updates).

### Recurring alerts are linked; optional auto-reopen

A new incident whose alert repeats one resolved on the same service within 24 hours is now linked
to it ("Recurrence of" / "Recurred as" on both incident pages and timelines). Services can opt in
to reopening the resolved incident instead when the alert returns within a chosen window
(**Settings → Incident lifecycle → Reopen on a repeat alert**, or `autoReopenWindowMinutes` on
`PATCH /api/v2/services/{id}`); it is **off for every existing service**. Maintenance-held and
suppressed incidents are never linked or reopened. Manual reports with the same dedup key follow the
same service rule: they reopen a resolved incident only inside the service's window (no longer a
fixed 30 minutes), never one that was held or suppressed, and with the window off they create a new
incident linked as a recurrence.
Two migrations add the `RECURRENCE` relationship type and the nullable
`Service.autoReopenWindowMinutes` column and needs no downtime. See
[Create and manage a service](../../guides/services/manage-service.md#recurring-alerts-link-or-reopen).

### Major incident declaration

Responders can declare an incident a major incident from the incident page (web and mobile),
Slack (`/incident major`, `/incident major off`), the Teams incident card, REST v2
(`POST`/`DELETE /api/v2/incidents/{id}/major`) and MCP. Declaring raises urgency to High and
priority to P1, opens a war room where your war-room settings allow it, notifies every watcher
including executives and stakeholders, and can make the declarer incident commander. Major
incidents are never auto-resolved and always get update reminders. `GET /api/v2/incidents/{id}`
now returns `majorDeclaredAt`. The Slack app manifest's `/incident` usage hint lists the new
subcommand; re-apply the manifest if you want the hint to show it. The migration adds two
nullable columns (`Incident.majorDeclaredAt`, `Incident.majorDeclaredById`) and needs no
downtime. See [Major incidents](../../guides/incidents/major-incidents.md).

## Slack and Microsoft Teams ChatOps

2.3.0 also brings the Slack and Teams integrations up to date. Nothing here needs action on upgrade; the optional steps below switch on the extra features.

What changes for responders:

- **Slack channel alerts are one live card per incident.** The card is edited as the incident is acknowledged, snoozed, escalated, and resolved, with a short thread reply for each change, instead of a new message for every event. Buttons now include **Snooze**, **Escalate**, and **Assign to me**, and **Resolve** and **Escalate** ask for confirmation. Messages posted before the upgrade, and messages sent through an incoming webhook, keep posting new messages. See [Slack incident notifications](../../integrations/communication/slack/incident-notifications).
- **Every escalation refreshes the Slack and Teams cards**, whether it came from the engine, the web app, the API, Slack, or Teams.
- **Slack war rooms** get a welcome message, a pinned status card with the description, room settings for private rooms and delayed archiving (both off by default), and 📌 reactions that save a message as an incident note. See [war rooms](../../integrations/communication/slack/war-rooms).
- **`/incident declare`** has priority, visibility, and assignee fields, and **`/incident list`** and **`/incident oncall`** work in any channel. See [commands](../../integrations/communication/slack/commands).
- **Pull people in and change the incident from Slack:** `/incident page`, `assign`, `priority`, `urgency`, `title`, `describe`, and `status`, plus a **More actions** menu with Add responder, Reassign, Update details, and Post status update. See [commands](../../integrations/communication/slack/commands).
- **Runbooks and action items from Slack:** `/incident runbook` previews and runs a runbook, and `/incident action` adds a follow-up. A **Join meeting** button appears on the card when the incident has a bridge.
- **Shortcuts and the Home tab:** declare an incident from any message, and a Home tab with who is on call and the open incidents. See [shortcuts and the Home tab](../../integrations/communication/slack/shortcuts-and-app-home).
- **Reminders, routing, and on-call sync (all off until set):** nudges when an incident is unacknowledged or has had no update, limiting a channel by priority or urgency, inviting the on-call responder to war rooms, and keeping a Slack user group equal to who is on call. See [notifications](../../integrations/communication/slack/incident-notifications), [service channels](../../integrations/communication/slack/configure-service-channels), and [on-call user groups](../../integrations/communication/slack/on-call-user-groups).
- **Squire answers `@OpsKnight` mentions in ordinary Slack channels**, not only incident rooms. See [Ask Squire in Slack](../../guides/intelligence/squire-everywhere).
- **Microsoft Teams cards** have a header colour that follows the state, a single status badge, who acknowledged or resolved the incident, a distinct escalated card, local-time timestamps, and **Acknowledge** and **Resolve** on the posted card. The person who clicks sees the updated card immediately.
- **Slack and Teams settings show live health checks**, including a notice when the Slack app was installed from an older manifest and a warning before a Teams client secret expires.

Behaviour changes for administrators:

- The service's notify switches stop **new** Slack and Teams posts only; an existing card is still updated so it never shows a stale state.
- A Slack rate limit (HTTP 429) is retried after the delay Slack asks for and is never treated as "might have been delivered". Teams card updates handle 429 and server errors, re-post a card that was deleted, and recover from an uncertain create after 10 minutes instead of silencing the channel.
- Slack OAuth handles Enterprise Grid installs and rotating tokens, and no longer logs OAuth state values. Teams sign-in validation throttles key refetches, tolerates 5 minutes of clock skew, and rejects a single-tenant install whose tenant id is empty or does not match.
- The Teams settings page no longer sends the whole configuration row, including the encrypted client secret, to the browser.

Database: the migrations are additive. They add the `SlackIncidentMessage` and `SlackOnCallSync` tables and nullable or defaulted columns on `ChatOpsConfig`, `SlackIntegration`, `SlackDestination`, `User`, `MicrosoftTeamsConfig`, and `MicrosoftTeamsInstallation`. Nothing is rewritten or removed, so [rolling back](./rollback) leaves them in place and unused.

### Optional steps after upgrading

1. **Slack:** under **Settings → Integrations → Slack**, select **Copy manifest**, paste it under **App Manifest** in the Slack API console, save, then select **Reconnect Slack**. This switches on pinned and bookmarked status cards, direct-message paging, posting to public channels without inviting the bot, and Squire posting under its own name, plus the **Declare incident** shortcuts, the Home tab, user-group sync, and Slack Connect invitations. See [permissions and scopes](../../integrations/communication/slack/permissions-and-scopes).
2. **Microsoft Teams:** under **Settings → Integrations → Microsoft Teams**, select **Download updated app package** (version 1.4.0) and upload it to Teams, to get Squire by `@OpsKnight` mention and direct message and the bot's command list. The existing 1.3.0 package keeps working.

## Password hashes remain compatible

bcryptjs 3 writes new local-password hashes with the `$2b$` prefix instead of `$2a$`.
Existing password hashes remain valid; no password reset or database rewrite is required.
The hashing cost stays at 12, and the password policy keeps its 72-byte UTF-8 limit.

## Prerequisites

- You run OpsKnight 2.2.x. From earlier versions, upgrade to 2.2.x first.
- A restored-and-verified backup with the matching encryption keys and secrets.
- The previous image digest and its full configuration.
- A maintenance window: the application is stopped while migrations run.

## Check saved dashboards and conversation retention

Before upgrading, record dashboard owners and pause any external jobs that distribute reports.
After upgrading, open each saved dashboard and review metrics before sharing it again.
MTTA and MTTR now use medians. A widget marked **Metric needs review** shows its old metric key
because the catalog has no equivalent measure. Choose a replacement with the correct population
and units. For example, the open incident count includes assigned incidents and cannot represent
a count of unassigned incidents. API clients must replace retired keys before writing widgets.

To list affected dashboards on the database, run this read-only query.

```sql
SELECT "dashboardId", count(*) AS widgets_to_review
FROM "DashboardWidget"
WHERE "metricKey" = 'note' AND title = 'Metric needs review'
GROUP BY "dashboardId";
```

For a 2.2.x upgrade, the migration keeps the original widget definitions, filters and layout in
`DashboardMigrationSnapshot`, keyed by dashboard ID. Deleting the dashboard deletes its snapshot.
Restrict access to this data as you would to the original dashboard. A development build that
already applied `20261216100000_report_catalog_widgets` has already translated the old keys.
Recover their definitions from a pre-upgrade backup in a separate database.

Saved Squire conversations start **off** for new installations. Check the saved conversation
setting and retention period under **Settings → Intelligence** before enabling access.
The upgrade preserves existing settings. Turning off saved conversations deletes stored chats in
batches. Turning off the model provider alone leaves the history setting in effect for basic mode.

## Check database connections before upgrading

Run the new image with your **existing** configuration. It connects every configured database URL
with 2.3.0's TLS rules, and reports encryption, certificate verification, and a hint when something
would fail (for example a missing `sslrootcert`). It never prints credentials.

```bash
docker run --rm --env-file opsknight.env [-v /path/ca.crt:/path/ca.crt:ro] \
  ghcr.io/opsknight-labs/opsknight:2.3.0 node scripts/db/check-connection.cjs
```

It exits `1` if any configured URL cannot connect. Fix the URL or mount the CA, and rerun until it exits `0`.

## Apply the upgrade

Follow the [upgrade runbook](./upgrade) for your topology (Compose, Kubernetes/Helm/Kustomize, Swarm).
The image runs `prisma migrate deploy` through `prisma.config.ts`, the same migration ownership as
before: one migration owner (the Helm migration Job, or the single migration container), never every
replica.
Migrations stay atomic: the pinned Prisma 7.3.0 CLI applies each migration file in one transaction,
as 2.2.x did, so a failed migration leaves no partial changes. If one fails, follow
[migration fails](../../troubleshooting/upgrades/migration-fails) and run `npm run prisma:health`;
never edit `_prisma_migrations` or run `prisma db push`.
**Do not upgrade the Prisma CLI past 7.3.0 on your own.** From 7.4.0 the CLI applies migration
statements one at a time (prisma/orm#30640), which breaks the migration history on a fresh database
(a temporary table created `ON COMMIT DROP`) and makes failed migrations non-atomic. OpsKnight raises
the pin only after its migrations are certified against the newer CLI.

## Verify

1. `GET /api/health` reports healthy on every runtime role, and `/api/health/deep` confirms the database path.
2. `npm run prisma:validate` and `npm run prisma:health` pass against the upgraded database.
3. The logs contain no `db.config.warning` or `db.config.invalid` events. These name a URL setting that
   2.3.0 ignored or rejected, with the target (never the password).
4. Send a synthetic alert and confirm the incident, notification, and acknowledgement path end to end.

## Roll back

Prisma 7 does not change the schema, but 2.3.0 includes forward migrations; use the
[rollback runbook](./rollback).

## Known limits

- Prisma is held at 7.3.0 on purpose (see above). Newer 7.x releases and Prisma 8 (a release candidate when 2.3.0 was cut) are separate, certified changes.
- The `$metrics` client API no longer exists in Prisma 7. OpsKnight's pool-pressure checks read the
  `pg` pool's waiting-connection count instead, and they report "unknown" (never zero) for clients it
  did not create.
