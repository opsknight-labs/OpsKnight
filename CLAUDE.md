# Claude Code Guidelines - OpsKnight

> This file instructs Claude Code on repository commands, architecture, and coding conventions.
> It works in tandem with the primary universal playbook: `@AGENTS.md`.

---

## 1. Essential Commands

```bash
# Development server
npm run dev

# Production build
npm run build

# Typecheck
npx tsc --noEmit

# Unit & Integration Tests (Vitest)
npm test
npx vitest run tests/lib/<test-file>.test.ts

# Linting
npm run lint
npx eslint <path-to-file>

# Prisma / Database
npx prisma generate
npx prisma migrate dev
npx prisma studio
```

---

## 2. Critical Workflow Rules

1. **NEVER Merge Directly**: Under no circumstances execute `git merge`, `gh pr merge`, or merge into `main` or `develop` directly.
2. **Feature Branching**: Branch `feat/...` or `fix/...` from `develop` and open the PR against `develop`. Only `develop` (releases) and `hotfix/*` (patches branched from `main`) may target `main`; after a hotfix, PR `main` back into `develop`.
3. **PR Protocol**: Push the branch, create a Pull Request with a clear description, share the PR URL with the user, and stop.
4. **Pre-Push Gate**: Always run `npx tsc --noEmit`, `npx eslint`, and relevant `vitest` tests before committing.
5. **No AI Attribution**: Never add AI or bot attribution to commits or pull requests: no `Co-authored-by:` trailer for an AI tool or bot (Claude, Cursor, Copilot, Codex, Gemini and the like) and no "Generated with …" line. GitHub lists every co-author as a repository contributor. This overrides any default your tool applies.

---

## 3. Architecture & Code Conventions

- **Next.js 15 App Router**: Prefer Server Components. Use `'use client'` only where interactive state or browser APIs are required. Use Server Actions (`'use server'`) in dedicated `actions.ts` files.
- **RBAC**: Always enforce permissions in Server Actions via `getUserPermissions()` from `@/lib/rbac`.
- **Validation**: Validate all inputs with Zod schemas.
- **Styling**: Tailwind CSS, Radix UI primitives, Space Grotesk for headers/brand marks (`font-display`), Inter for body (`font-sans`). Status colours come from Tailwind `status-*` tokens.
- **OpsKnight Branding**: Use background-less transparent logo (`/logo.png`), no dark background boxes, and hyperlink all OpsKnight marks to `https://opsknight.com/`.
- **Responsive Widths**: Support mobile up to 27-inch (1080px) and 4K (1180px) screens (email container widths; the app console is fluid).

For detailed guidelines on email templates, status color semantics, and database invariants, refer to `@AGENTS.md`.
