# OpsKnight Universal Agent Guidelines & Engineering Playbook

> **Scope**: This document is the single source of truth for all AI coding assistants (Antigravity, Claude Code, Cursor, Codex, GitHub Copilot) working in the OpsKnight repository. Adhere to these guidelines strictly.

---

## 1. Non-Negotiable Git & Pull Request Directive

- **Never Merge Directly**: NEVER execute `git merge`, `gh pr merge`, or enable direct auto-merging into `main`, `develop` or `master`.
- **Branching (Git Flow)**: `develop` holds the next release and is the default branch; `main` holds only released, tagged code.
  - Branch features and fixes from `develop` and open the PR against `develop`.
  - Releases: a PR from `develop` into `main` (merge commit, not squash), then tag `vX.Y.0`.
  - Patches for the live release: branch `hotfix/<name>` from `main`, PR into `main`, tag `vX.Y.Z`, then PR `main` back into `develop`.
  - The `Release source` check rejects any other PR into `main`. Full release, hotfix and image-channel details: [`docs/RELEASING.md`](docs/RELEASING.md).
- **No AI Attribution**: Never add AI or bot attribution to commits or pull requests: no `Co-authored-by:` trailer for an AI tool or bot (Claude, Cursor, Copilot, Codex, Gemini and the like) and no "Generated with …" line. GitHub lists every co-author as a repository contributor.
- **Feature Branches Only**: All changes must be developed on a dedicated, descriptive branch:
  - Features: `feat/<feature-name>`
  - Bug fixes: `fix/<bug-name>`
  - Performance: `perf/<optimization-name>`
  - Documentation: `docs/<topic-name>`
- **Pull Request Protocol**:
  1. Push branch to `origin`.
  2. Open a Pull Request with a clear summary, architecture rationale, and verification steps.
  3. Provide the Pull Request link directly to the user and **stop**. Always wait for explicit user review and approval.

---

## 2. Tech Stack & Architecture

- **Framework**: Next.js 15 with App Router (`src/app/`).
  - Use React Server Components (RSC) by default for data fetching and layout composition.
  - Mark client-interactive components explicitly with `'use client';`.
  - Use Server Actions (`'use server';`) in dedicated `actions.ts` files for state-mutating operations.
- **Database & ORM**: PostgreSQL managed via Prisma (`prisma/schema.prisma`).
- **Styling & Components**:
  - Tailwind CSS with customized color palettes.
  - Radix UI primitives (`@radix-ui/*`) wrapped in `src/components/ui/shadcn/`.
  - Lucide React (`lucide-react`) for icons.
  - Font Pairing: `'Space Grotesk'` for prominent titles, badges, and brand headers; Inter for body text (see "Typography" below).
- **Type Safety**: Strict TypeScript. No unchecked `any` types; define explicit interfaces or infer from Zod schemas.
- **Testing**:
  - Unit & Integration: Vitest (`tests/**/*.test.ts`).
  - End-to-End: Playwright (`playwright.config.ts`, `tests/e2e/`).

---

## 3. Brand Identity & Design System Standards

The full design system is in [`DESIGN.md`](DESIGN.md): colour roles, type scale, spacing, radius, elevation, motion, z-index, density, the component vocabulary (PageHeader, FilterBar, DataTable, EmptyState, ErrorState, Skeleton, StatusBadge, RelativeTime) and accessibility rules. Users, jobs and surfaces (console and mobile = Operate, docs and status pages = Read) are in [`PRODUCT.md`](PRODUCT.md). Read both before building UI.

### Design Tokens

- **One source**: every scale (type, spacing, radius, elevation, motion, z-index, density) and the light/dark semantic colour roles (`--ui-*`) are defined once in `src/styles/foundation/tokens.css`, which `src/styles/index.css` imports first. Other stylesheets may only alias a token (`--x: var(--token)`). The `ink-*` ramp and `.ok-inverse-surface` live in `src/styles/index.css`; status hues live in `src/lib/design/status-palette.ts`. Enforced by `tests/architecture/design-tokens-contract.test.ts`.
- **Type scale**: Tailwind `text-2xs` … `text-5xl` resolve the CSS variables `--font-size-<step>` (`src/lib/design/type-scale.ts`), so CSS and Tailwind share one rem scale. Use a scale step, not arbitrary `text-[Npx]` sizes, and use `tabular-nums` for numbers that are compared or tick.
- **Weights**: body text is 400. Emphasis is explicit: `font-medium` for interactive/primary row text and nav labels, `font-semibold` for titles and labels, `font-extrabold` for page headlines.
- **Density**: the root font size comes from `--density-scale` (viewport-driven by default; pin with `html[data-density="compact"|"comfortable"]`). Never set `html { font-size }` anywhere else.

### Aesthetic Principles

- **Subtle, Elegant, and SRE-Focused**: Clean, high-contrast, modern engineering aesthetic.
- **No Intrusive Clutter**: Avoid loud promotional cards, excessive marketing copy, or noisy gamification banners in transactional alerts and operations interfaces.

### Typography

- **Inter** is the UI and body face; **Space Grotesk** is the display face for headings, badges and brand marks. Both are bundled with `next/font/local` in `src/app/layout.tsx` (no Google Fonts fetch at build or runtime).
- Never hard-code a font family. Use the tokens `--font-family-sans`, `--font-family-display` and `--font-family-mono` (`src/styles/foundation/tokens.css`) in CSS, and `font-sans`, `font-display` and `font-mono` in Tailwind. `h1`–`h6` pick up the display face automatically.
- Transactional emails are the one exception: mail clients cannot load the bundled files, so email templates name `'Space Grotesk'` and Inter with system fallbacks.

### Official Brand Logo

- **Asset**: Background-less transparent logo (`/logo.png` or `public/logo.png`).
- **Vector Fallback**: Authentic red shield with knight headset SVG fallback for offline or blocked image scenarios.
- **Never Enclose in Dark Boxes**: Do not wrap the logo in an opaque dark square or squircle (`#0f172a`) in transparent or light-themed contexts.
- **Use the shared lockups**: `BrandLockup` (`src/components/layout/BrandLockup.tsx`) inside the app, `AuthBrand` (`src/components/auth/AuthBrand.tsx`) on sign-in, setup and other public pages. Both show the logo bare.

### Official Brand Hyperlinks

- All OpsKnight brand logos, brand names, and footer attributions across email templates and public interfaces **must link to `https://opsknight.com/`** (`OPSKNIGHT_BRAND_URL` in `src/lib/brand.ts`). Inside the authenticated app the lockup links home (`/`).
- In configurable components (`EmailStyles`), provide `brandUrl?: string` defaulting to `https://opsknight.com/`.

### Status Color Semantics

Always use semantic color themes across badges, headers, accent borders, and primary buttons. The values below are mirrored in `src/lib/design/status-palette.ts` (enforced by `tests/architecture/design-system-contract.test.ts`) and exposed to Tailwind as `status-{critical,elevated,ok,info,shift}` with `-deep`, `-border` and `-soft` shades, e.g. `bg-gradient-to-r from-status-critical-deep to-status-critical`. Success is always emerald (never Tailwind `green`); on-call layers never use incident-state hues.

- 🔴 **Critical / Triggered / High Urgency**: Crimson Red (`#881337` to `#e11d48`, border `#be123c`, bg `#fef2f2`).
- 🟠 **Elevated / Medium Urgency / Acknowledged**: Warm Amber / Orange (`#78350f` to `#d97706`, border `#d97706`, bg `#fffbeb`).
- 🟢 **Resolved / Operational / Success**: Emerald Green (`#047857` to `#059669`, border `#059669`, bg `#f0fdf4`).
- 🔵 **Standard / Low Urgency / Info**: Cobalt Blue (`#1e3a8a` to `#3b82f6`, border `#2563eb`, bg `#eff6ff`).
- 🟣 **On-Call Shifts & Rotations**: Royal Violet (`#4c1d95` to `#7c3aed`, border `#7c3aed`, bg `#f5f3ff`).

### Theming & Dark Mode

- The console and mobile app follow the user's **Appearance** preference: System (default), Light or Dark. It is stored on `User.themePreference`, applied before first paint (`AccountThemeSync`, `CHROME_THEME_BOOTSTRAP_SCRIPT`) and changed through `useThemePreference()` / `AppearanceControl` (Profile, user menu, `⌘K` palette, mobile More). Public status pages and pre-sign-in pages stay light (`src/lib/theme-routes.ts`); the `/wallboard` kiosk display is always dark.
- Use semantic tokens (`bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `border-border`) or the theme-aware neutral scale `ink-50…950` (identical to `slate` in light, inverted in dark). Never add a bare `bg-white` or `slate-*`/`gray-*` neutral without a `dark:` pair.
- Pastel status fills need a dark pair: `bg-rose-50 dark:bg-rose-500/10`, `border-rose-200 dark:border-rose-500/30`, `text-rose-700 dark:text-rose-300`.
- Surfaces that are dark in both themes (sidebar, top bar, `DetailHeroBanner`) carry `ok-inverse-surface`, which pins light-on-dark token values inside them.
- Do not disable forced colours (`forced-color-adjust: none`) globally; Windows High Contrast must keep working.

### Big-Screen & Responsive Scaling

Email templates and dashboard views must be responsive across all devices. The fixed container widths below apply to emails; the operations console stays fluid so dense views use the full display, and `.page-shell` gutters scale at the same 1440px / 1920px tiers (content is centred at a 2304px reading width on 2560px+ ultrawides):

- **Mobile (`<= 640px`)**: Full-width fluid containers, stacked action buttons (`padding: 14px 16px`), comfortable touch targets.
- **Desktop (`>= 1024px`)**: Scaled layout with `860px` container width.
- **27-inch / QHD Displays (`>= 1440px`)**: Expand to **1080px** width, `54px` padding, and `72px` logo.
- **Ultrawide & 4K Displays (`>= 1920px`)**: Expand up to **1180px** width, `60px` padding, and `76px` logo.

---

## 4. Backend, Security & RBAC Protocols

### Role-Based Access Control (RBAC)

- Always verify user capabilities in Server Actions and API endpoints using `getUserPermissions()` from `@/lib/rbac`.
- Check required capabilities explicitly:
  ```typescript
  const permissions = await getUserPermissions();
  if (!permissions.capabilities.includes('incident.create.all')) {
    throw new Error('Unauthorized');
  }
  ```

### Input Validation & Sanitization

- Every Server Action and API handler must parse arguments through a strict **Zod** schema (`z.object({...})`).
- Always sanitize URLs using `sanitizeUrl()` (allowing only `http:`, `https:`, `mailto:`, and `tel:`).
- Always escape dynamic HTML strings using `escapeHtml()` to prevent XSS.

### Encryption & Secrets

- Sensitive credentials (Slack bot tokens, webhook secrets, integration keys) must be encrypted using AES-256-GCM (`encryptWithKey` from `@/lib/encryption`).
- Never log plaintext secrets, passwords, or authentication headers in server logs.

### Multi-Tenant & Status Page Isolation

- Verify tenant / organization / status-page ownership on every query and mutation to guarantee complete isolation.

---

## 5. Database & Prisma Invariants

- **Transactions**: Multi-entity mutations (e.g. creating an incident, emitting an `IncidentEvent`, and creating notification intents) must be wrapped in `prisma.$transaction([...])`.
- **Deduplication**: Honor `dedupKey` indexing (`@@index([serviceId, dedupKey, status])`) to prevent alert storms and duplicate open incidents.
- **Immutable SLA Contracts**: Freeze SLA targets (`slaAckTargetMs`, `slaResolveTargetMs`, `slaTargetSource`) upon incident creation.
- **Migrations**: Always run `npx prisma migrate dev` or inspect `prisma/schema.prisma` before modifying database access code. Never use destructive flags (`--force` or `db push --accept-data-loss`) in shared environments.
- **Verify migrations before raising a PR**: CI skips the database jobs when a change is "not affected", so a broken migration reaches staging unnoticed, and a failed row in `_prisma_migrations` stops the app from starting (Prisma `P3009`, a crash loop and a 502). For every PR that adds or edits a migration:
  1. **Identifier length**: Postgres truncates identifiers to 63 characters, so two long index or constraint names that share their first 63 characters collide (`42P07`). Give long ones an explicit short `map:` in `schema.prisma` and use the same name in the SQL.
  2. **Apply the full history to a throwaway Postgres** on its own port, never a dev or test database: `docker run -d --name migrate-check -e POSTGRES_PASSWORD=check -e POSTGRES_DB=migcheck -p 127.0.0.1:55440:5432 pgvector/pgvector:pg16`, wait until `docker exec migrate-check psql -U postgres -d migcheck -c "select 1"` succeeds (`pg_isready` answers too early during first-boot init; a bare `psql` would use local socket defaults, not this container), then `DATABASE_URL=postgresql://postgres:check@127.0.0.1:55440/migcheck npx prisma migrate deploy`.
  3. **Check drift**: `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` with the same `DATABASE_URL`. The baseline already reports drift for raw-SQL indexes and foreign keys, so confirm that none of the objects you added or changed appear.
  4. Remove the container, and say in the PR description that the migrations were applied for real.
     If a migration has already failed on staging, the failed row must be cleared with `prisma migrate resolve --rolled-back <name>` before the fixed image can start.

---

## 6. Email & Transactional Notification Standards

Every email OpsKnight sends is a React Email template in `src/emails/templates/` built from the primitives in `src/emails/components.tsx`. No product code hand-writes email HTML; `tests/architecture/email-contract.test.ts` fails if it does.

- **Building blocks** (`src/emails/components.tsx`):
  - `EmailLayout`: document shell. Color-scheme meta, the three-layer dark-mode stylesheet, the Outlook `OfficeDocumentSettings` block and Segoe UI font fix, the 640px MSO ghost table, the card and the footer slot.
  - `HeaderBand`: status-coloured band at the top of every card. It holds the brand mark (logo + wordmark), eyebrow, title and subtitle. `bgcolor` = the tone's deep colour (Outlook), CSS gradient deep → base for everyone else. The transparent logo sits on a small white circular chip, so the red shield stays legible on crimson and every other tone (a light chip, never the forbidden dark box). OpsKnight emails link the mark to `https://opsknight.com/`; status-page emails show the page's own logo and name and link to the page.
  - `Badge`, `InfoTable`, `Callout` (the `#f8fafc` `surface="muted"` description card with a 4px status accent and `white-space: pre-wrap`), `Button`, `LinkFallback`, `EmailFooter`, `SubscriberFooter`.
- **Rendering**: `renderEmail(element, { text? })` from `src/emails/render.tsx` returns `{ html, text }`. Pass the hand-written `text` for security/auth emails; otherwise plain text is derived from the HTML.
- **Outlook (Word engine)**: tables only (no flex, grid, position, SVG); solid `bgcolor` under every gradient; bulletproof CTAs (VML `v:roundrect` + padded link); images are absolute https PNGs with explicit `width`/`height`/`alt` (no data: URIs).
- **Dark mode, three layers**, all generated from `dm-*` classes in `src/emails/styles.ts`:
  1. `@media (prefers-color-scheme: dark)`: Apple Mail, Outlook for Mac/iOS.
  2. `[data-ogsc]` (text) / `[data-ogsb]` (backgrounds): Outlook.com and new Outlook.
  3. Forced inversion (Gmail apps, Outlook for Windows): off-white/off-black surfaces and solid fills so inverted emails stay readable.
- **Colour**: status tones come from `src/emails/tokens.ts`, which mirrors "Status Color Semantics" above (pinned by the contract test). CTA/badge fills, callout text and body text all meet WCAG AA in both modes.
- **Width**: 640px base (and always 640px in Outlook desktop), scaling to 860 / 1080 / 1180px at the big-screen tiers in §3.
- **Size**: keep each email under 102 KB of HTML; Gmail clips anything larger and hides the footer and unsubscribe link.
- **Bulk subscriber email**: status-page fan-out renders once with `{{unsubscribe_url}}` / `{{start_time}}` / `{{…_section}}` placeholders substituted per recipient at send time, and sends RFC 8058 `List-Unsubscribe` + `List-Unsubscribe-Post` headers pointing at `/api/status/subscriptions/unsubscribe/one-click/<token>`.
- **No Intrusive Promotions**: Transactional alert emails must remain clean, concise, and focused on operational telemetry.
- **Tooling**: `npm run email:dev` (live previews of every template with fixture props), `npm run test:email:visual` (Chromium + WebKit screenshots in light, dark and forced-inversion at 375–1440px with contrast checks), `npm run email:send-test -- --to you@example.com` (send the full set to Mailpit from `deploy/compose/docker-compose.mailpit.yml`, or to real inboxes via `--smtp`).

---

## 7. Quality Gate: Pre-Commit & Pre-Push Checklist

Before committing or pushing any code to a branch, always execute:

```bash
# 1. Type Check
npx tsc --noEmit

# 2. Lint Check (Ensure no unused imports or variables)
npx eslint <modified-files>

# 3. Unit Tests
npx vitest run <relevant-tests>

# 4. Migrations (only when prisma/ changed): apply the full history to a throwaway Postgres and
#    check drift, as described under "Verify migrations before raising a PR" in section 5.
```

Zero errors and zero warnings are required before pushing.

---

## 8. CI Structure: Light Pull Requests, Full `develop` and `main`

Pull requests run only the fast required gate. Everything heavy runs in batches on `develop` after merge, on release tags, or on a PR that opts in. Keep new work inside this structure. The full inventory is in [`docs/CI_TEST_INVENTORY.md`](docs/CI_TEST_INVENTORY.md).

- **Every PR** runs `tests.yml` (static checks, unit tests and the Next.js build, aggregated into the required `test` check) and `security.yml` (required `Security Summary`). **Database jobs never run on pull requests:** the pre-push hook runs the same steps locally (`scripts/local-db-tests.sh`: migrations, indexes, authorization gate, database integration, ingestion durability, database secret scripts) against `TEST_DATABASE_URL`, a throwaway database whose name ends in `_test`. They still run on `main`, nightly and on manual runs.
- **Path-aware PR gate:** a `changes` job in `tests.yml` skips the Next.js build for PRs that only touch docs or non-UI files, and always skips the database jobs on pull requests. The pre-push hook applies the same path rule locally, so a push that changes only docs, CSS/images or `src/components/` skips the database run. The required `test` check treats those skips as success only when the `changes` job says they are not needed.
- **Draft first:** open every PR as a draft and push freely; CI is skipped on drafts. Mark it ready for review when the work is finished, which runs the PR gate once (later pushes to a ready PR run it again, so keep them few).
- **`develop`** does not re-run Tests or Security on merge (the PR already ran them); a nightly run covers it, and it feeds staging through `develop-image.yml`. **`main`** runs the PR gate and security on release merges and builds the Docker image. The heavy suites (browser E2E, runbook with deployment and swarm, MCP, SSO, SCIM, Teams, automation, integration certification, SBOM) run in **batches**: once a day `main-heavy.yml` starts each suite whose paths changed since the last successful batch, once, on the latest `develop`. Release tags still run runbook and SBOM validation directly. Before cutting a release, run **Main heavy batch** with `force`.
- **`ci:full` label**: add it to a PR to run the heavy suites before merge. Add it when a PR touches deployment (`Dockerfile`, `deploy/**`, `agent/**`, `docker-entrypoint.sh`), runbooks, MCP, authentication/SSO/SCIM, `prisma/**`, or `package.json`/`package-lock.json`. Path filters still apply, so the label runs only the suites the diff affects. The label is **one-shot**: the heavy suites run once when it is added, not on later pushes. Add it when the PR is ready to merge, and to re-run, remove and re-add it. Never leave agents pushing to a labelled PR expecting fresh heavy runs.
- **Actions budget**: GitHub flagged and hid this org on 2026-11-16 for an Actions compute surge. Keep the run volume low: push finished work in a few commits rather than many small pushes, avoid many agent branches pushing in parallel, and do not add `pull_request` jobs outside this structure. `actions-budget.yml` fails daily when the last 24 hours exceed the run budget.
- **Adding tests**: unit tests go in the `vitest.unit.config.ts` include paths, and database tests go in `tests/integration/`. Both are picked up and sharded automatically by `tests.yml`. Do not add browser, Docker, load or multi-service suites to `tests.yml`.
- **Adding a heavy workflow or job**: give it `workflow_dispatch` (no `push: branches: [main]`) and add it to `HEAVY` in `scripts/ci/dispatch-main-heavy.py`; its `pull_request` `paths` filter doubles as its batch filter. If it also needs a `pull_request` trigger, add `types: [opened, synchronize, reopened, labeled]` and guard the entry job with:
  ```yaml
  if: github.event_name != 'pull_request' || (github.event.action == 'labeled' && github.event.label.name == 'ci:full')
  ```
  Do not add `push` triggers for `feat/**` or `fix/**` branches; they duplicate the PR run.
- **Required checks**: the ruleset requires exactly `test` and `Security Summary`. Never rename these jobs. When a job is added to or removed from the PR gate, update the `needs:` and status variables of the `test` job in `tests.yml`. When the database shard count changes, update the matrix, `--shard=N/<total>` and `DB_SHARDS` together.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
