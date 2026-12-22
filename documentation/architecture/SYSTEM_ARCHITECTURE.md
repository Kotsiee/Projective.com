# System Architecture — Projective

> **Canonical technical source of truth**, and the binding authority on architecture, the Islands
> boundary, package taxonomy, database conventions, security, caching and integrations. **This file is
> the index**, with the directives every change must obey; the rest is in the parts below. A citation
> such as `SYSTEM_ARCHITECTURE.md §Caching Strategy` resolves through the section map. If this file and
> [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) conflict, the spec wins on **business rules** and
> this file wins on **technical rules**.

## Section map

| Section | File | Read it when you touch |
| :-- | :-- | :-- |
| System Directives §1–§6 · The Core Data Model · Testing Protocols · Deployment & environments | this file | anything |
| Packages | [packages](system-architecture/packages.md) | `packages/*`, a new package or sub-path |
| Backend Services: the contract, layout, live vs stub; public metrics, newsletter, editorial and community | [backend-services](system-architecture/backend-services.md) | any `@server/services/*`, a `*_BACKEND_LIVE` gate |
| Discovery (Explore), discovery telemetry, Catalogue, Saved, The Entity View, The Public Profile | [services-discovery-and-catalogue](system-architecture/services-discovery-and-catalogue.md) | `/explore`, `/view`, `/catalogue`, `/@handle`, `/saved` |
| Messaging, Contact & financial leakage prevention, Content moderation (Two-Zone) | [services-messaging-and-moderation](system-architecture/services-messaging-and-moderation.md) | chat, masks, moderation, the safety node |
| Asset Management (`/files`) | [services-files](system-architecture/services-files.md) | uploads, storage, previews, access |
| Basket, Checkout & Orders · Teams & Businesses · The Settings engine | [services-checkout-workspaces-settings](system-architecture/services-checkout-workspaces-settings.md) | checkout, the console, `/settings` |
| Sessions & Google OAuth | [services-sessions](system-architecture/services-sessions.md) | cookies, refresh, Google sign-in |
| Database: migrations, search, storage lifecycle, edge functions and webhooks, The Notification Engine | [database](system-architecture/database.md) | any SQL, any notification |
| Scheduled jobs · Alerting & health · Backups, restores and the erasure replay | [scheduled-jobs](system-architecture/scheduled-jobs.md) | a job, an alert, a restore |
| Security: guards, RLS, `EXECUTE` grants, runtime and API, cryptography, audit | [security](system-architecture/security.md) | a policy, a definer, a route guard, CSP |
| Authentication & Identity | [authentication](system-architecture/authentication.md) | sign-up, sign-in, two-step, identity checks |
| Internationalization, Currency & Localization | [localization](system-architecture/localization.md) | locale, currency display, `@projective/i18n` |
| Caching Strategy | [caching](system-architecture/caching.md) | any cached read, a version key |
| State Hydration, screen-sharing overlay, first paint | [state-hydration](system-architecture/state-hydration.md) | island props, `_app.tsx`, first paint |
| Integration Blueprints §1 Stripe | [stripe](system-architecture/stripe.md) | payments, webhooks, Connect |
| Integration Blueprints §2 Conferencing · §3 Integration & Plugin Platform · §4 Discovery & courtesy calls | [integrations](system-architecture/integrations.md) | Meet, Zoom, Teams, drives, calendars |
| Environment Variable Contract | [env-contract](system-architecture/env-contract.md) | any `env()` read, `.env.example`, the host's settings |

Nearby: [`ROUTING.md`](ROUTING.md) (every route), [`external-providers.md`](external-providers.md)
(provider setup), [`deployment-runbook.md`](deployment-runbook.md) (release and rollback),
[`asset-delivery.md`](asset-delivery.md) and [`anti-piracy.md`](anti-piracy.md) (product files).

## System Directives for Autonomous Agents

> **CRITICAL INSTRUCTION FOR AI AGENTS:** > You are operating within "Projective," a
> high-performance, high-trust collaborative freelancing platform. You are acting as the Lead
> Systems Architect. Read and internalize these absolute rules before executing any commands,
> scaffolding files, or modifying the codebase. Failure to adhere to these rules will break the
> modular monolith architecture.

---

### 1. Database & Schema Mutability (The Additive Rule)

- **Additive Changes Only:** You may add new columns, indexes, or constraints to support new
  features. You **MUST NOT** delete tables, drop columns, or alter existing foreign-key
  relationships (especially around Escrows, Wallets, and Stages) without explicit permission from
  the human developer.
- **The Zod Single Source of Truth (SSOT):** The `@projective/types` workspace is the SSOT. If you
  write a Supabase SQL migration, you MUST simultaneously update the corresponding Zod schema and
  TypeScript interface. The database and the `types` package must never drift.
- **JSONB Contracts:** Before querying or mutating `jsonb` columns, you must define their exact Zod
  shape in `@projective/types` to ensure runtime safety.

### 2. Architecture & The "Islands" Boundary

- **Islands are Dumb:** UI components in `islands/` under `features/**/islands/` must **NEVER** import the
  Supabase client or access the database directly. They must use `fetch` to call internal API
  routes.
- **Thin Routes, Fat Services:** API routes (`routes/api/...`) are only for HTTP parsing, Zod
  validation, and Auth Guarding. All business logic, financial math, and database mutations MUST be
  abstracted into Services.
- **The HTTP layer is Hono (Decision #756 (C)(2)).** `apps/web/server.ts` is the one server entry: a
  Hono app (`apps/web/features/http/core/`) that serves `/api` and the pages from the files under
  `routes/`, and runs their `_middleware.ts` chain. For `/api`, an adapter (`api-context.ts`) hands
  each file the only context members the files read: `req` (its body read within the route's size
  limit and handed over byte for byte, so webhook signatures still verify; `security.md` §Runtime &
  API Security), `url`, `params`, `state`, `info` and `next`, plus `route` for the root
  middleware. `api-context.contract.test.ts` fails on any other member. A path no `/api` file answers
  goes on to the page routes. The layer adds no logic, so routes stay thin. `deploy/server.ts`
  serves the app on Node.js through `@hono/node-server` (`deploy/listen.ts`; ROUTING.md §Special
  files).
- **The page and island layer is our own (Decision #756 (C)(3)), in `packages/render`
  (`@projective/render`).** It uses Preact's public API only: `render`, `hydrate`, `h`, `Fragment`,
  the documented `options` hooks (`vnode`, `diffed`, `unmount`) and `preact-render-to-string`, never
  a mangled internal (`__b`, `__k`, `__H`, `__c`…).
  - **Versions: `preact` 11.2.0, `@preact/signals` 2.11.4, `preact-render-to-string` 6.8.3**
    (Decision #773). They move together; their reasons are in the root `package.json`
    `//dependencies`.
  - **A route file imports `page`, `HttpError`, `createDefine`, `Context` and `RouteConfig` from
    `@projective/render`; an island imports `Partial`, `asset` and `IS_BROWSER` from
    `@projective/render/runtime`.**
  - **A page renders `_app`, then the layouts, then the page, with the page rendered first**
    (`features/http/core/page-app.ts`), so a page can set the head's state. `_error` answers an
    `HttpError`.
  - **An island is marked by a comment range, never a wrapper element, so no CSS changes.** The
    range is `<!--pj:island:<name>:<i>:<key>-->` … `<!--/pj:island-->`. A JSX prop is a slot,
    `<!--pj:slot:<id>:<name>-->` … `<!--/pj:slot-->`, and a slot no island rendered is a
    `<template id="pj-slot-…">`.
  - **Islands boot from one module per page.** The page's boot module lists only the islands that
    rendered. Props travel through a serialiser adapted from Fresh's, with its MIT notice
    (`core/serialize.ts`). The boot module mounts each range with `render()` over a root fragment
    (`core/boot.ts`, Decision #760 (c)). `hydrate()` waits until the hydration walk
    finds no server/client difference.
  - **A form control and a signal-bound element keep their state when their vnode comes back
    unchanged (`core/kept-elements.ts`, Decision #773 (C)).** That happens whenever a component
    re-renders by itself around the `children` it was given, an island's server HTML included. The
    boot module's `options.vnode` hook renders each through a component of its tag, so the DOM and the
    server's HTML are the same. In the browser such a vnode's `type` is therefore that component, not
    the tag's name: never compare a child's `type` with a tag.
  - **Client navigation is the layer's own (`core/navigation.ts`, Decision #761).** A `<Partial name>` writes `<!--pj:partial:<name>-->` … `<!--/pj:partial-->`, and the
    page reads each range back as a `PartialHost` (`core/revive.ts`), its own root or, as on every
    surface here, part of the `DesignSystemRoot` island's slot. The runtime takes a plain
    primary click on a same-origin `<a>` whose nearest `f-client-nav` is not `"false"`, pushes `{fClientNav, index, scrollX, scrollY}`, fetches the address with
    `?fresh-partial=true`, merges the answer's `<head>` and swaps each named partial, so a keyed
    island remounts and an unkeyed node is kept. A partial answer carries no boot script: its
    `X-Partial-Id` header names a `<script id="pj-partial-<id>">` holding the build id, the
    islands' chunks and the props. A failure, an answer from another build or one with none of the
    page's partials reloads the page; a redirect to a page without them is followed. Back and
    Forward swap and restore scroll, and reload while the first `[f-client-nav]` reads `"false"`
    (a surface's hold). `apps/web/utils/client-nav.ts` and `partial-swap.ts` steer it.
    `refreshPartials(names)` reads the page shown again and swaps only those partials, with no history
    entry, scroll or full load, for a change made over the page (Decision #792). The names
    `fresh-partial`, `f-client-nav`, `fClientNav`, `data-frsh-key` and `__frsh_c` are the ones Fresh
    gave them, kept as this app's own contract (Decision #766 (C)).
  - **The Vite plugin is `projectiveIslands()` (`/vite`).** It owns:
    - island discovery (`discoverIslands`, `isDevToolsIsland`): one list, which the client and the
      server build both read;
    - one client entry per island plus the boot module, with `preserveEntrySignatures: "strict"`;
    - `virtual:pj-assets`, the per-island CSS;
    - dev SSR through Vite inside the Hono app;
    - static files, with their `Cache-Control`, `ETag` and content types (`/middlewares`).
  - **Two dev-only scripts check a change to the layer, or a Preact upgrade.** `npm run
    page:parity` compares a build saved before the change (`--save-base`) with one of the tree after
    it, both under `apps/web/_fresh/parity/` (`PAGE_BUILD_OUT_DIR`). It asks every page route of each,
    guest and signed in, and diffs the answers. `npm run hydration:walk` loads routes in Chromium.
    It checks that every island mounts, that the listeners and console errors match the saved
    build's (`--against`), and where the DOM after `hydrate()` differs from the DOM after
    `render()` (three kinds today, Decision #760 (c)); `--hydrate-gate` makes any of them fail it.
    It also swaps the five Partials and goes Back. Both take `--url` and `--against` for servers
    already running: this machine's, or a hosted HTTPS origin, where nobody signs in but a saved
    session does (`--session`, `scripts/walk-target.ts`; runbook §3).
- **npm workspaces:** Strictly use defined path aliases. The UI layer is consolidated under
  `@projective/ui` with multi-export sub-paths grouped into **seven professional taxonomies**:
  `@projective/ui/layout` · `/navigation` · `/fields` · `/display` · `/feedback` · `/overlay` ·
  `/utils` (declared in `packages/ui/package.json` `exports`; see
  [`documentation/design-system/DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md) for the full
  component roster per sub-path). The earlier atoms/charts/data/time/files/system split and the bare
  `@projective/fields` · `charts` · `data` · `time` · `files` · `utils` aliases are **deprecated
  shims** pending consumer migration. App-side use `@server/services`, `@features/*`. Never use
  relative path traversal (`../../../`) across workspace boundaries.
- **One runtime, one set of manifests (Decisions #756, #768):** Node.js 26 or later runs the server,
  the build, the tests and every script.
  - The root `package.json` is the one manifest: the members (`workspaces`), every script, and every
    dependency at an exact version, with the reason for each beside it (`//dependencies`,
    `//scripts`). A member declares what its own code imports at the same version.
    `package-lock.json` resolves them all, and the image installs from it (`npm ci`).
  - A dependency the server does not load is a `devDependency`: Vite, the type checker, the linter,
    the formatter and the test tools never reach the image.
  - The standard library is the `@std/*` packages from npm.jsr.io, which `.npmrc` names.
  - The aliases have one source each. Folder aliases are the root `tsconfig.json` `paths`; a
    package's are its `name` and `exports`, which `paths` mirrors for `tsc` and tsx. Vite builds
    its list from `paths`, and Vitest from the manifests at load
    (`packages/backend/core/workspace-alias.ts`).
    `packages/backend/core/workspace-alias.contract.test.ts` holds them, the versions and the
    lockfile equal.
  - A script that runs a TypeScript file runs it through tsx, which resolves those `paths`. The
    server does not: `npm run serve` runs `deploy/server.ts` as it is, since Node strips its types.
  - A running server loads each page's chunk from its build folder on the page's first request, and a
    build empties the folder it writes. `npm run start` therefore builds into `apps/web/_fresh/start/`
    (`scripts/start.ts`), which no other build touches. `npm run serve` runs `npm run build`'s folder,
    so restart it after a build.
  - Scripts reach Node through `scripts/script-runtime.ts`: the entry-point test, `.env` loading by
    `@std/dotenv`'s rules, file reads, child processes, and `serveFlags`, the permission flags a
    script that starts the server gives it. Each script's header states what it may touch; nothing
    enforces that but the script.
  - **The gate is `npm run test`:** `tsc` over the whole tree, oxlint with the rules
    `.oxlintrc.json` names, and the unit tests. `npm run fmt:check` (dprint, `dprint.json`) is not
    part of it: format the files a change touches, never the tree.

### 3. UI, Styling & Reactivity

- **Pure CSS & BEM Only:** Do not use Tailwind CSS, styled-components, or inline styles. You must
  write Pure CSS using strict **BEM (Block Element Modifier)** conventions.
- **Variable Mapping:** Always utilize the global CSS variables defined in the themes folder (e.g.,
  `var(--primary)`, `var(--field-bg)`). Use `calc()` and `color-mix()` for dynamic states.
- **Theming-engine exception (Material You):** `@material/material-color-utilities` is an
  **approved, explicitly-scoped exception** to the "zero UI-library dependencies" rule. It may be
  used **only** by the theming engine (`packages/ui/system/`) to generate contextual tonal palettes
  from seed colors; it must **never** be imported by an individual component. Its output is written
  into the same `--*` CSS custom properties components already consume, so the component layer stays
  library-agnostic. See
  [`documentation/design-system/DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md) §2 for the
  integration path. No other UI/CSS framework (Tailwind, styled-components, MUI, etc.) is permitted.
- **Signal First:** Use `@preact/signals` (`useSignal`, `useComputed`, `effect`) for all local state
  management to bypass the Preact VDOM. Avoid standard React `useState` or `useEffect` unless
  interacting with external, non-reactive DOM libraries (like QuillJS or Canvas).
- **Effect cleanups run late (Decision #773 (B)).** When a component unmounts, its `useEffect` and
  `useSignalEffect` cleanups run after the next paint: its nodes are out of the document, its refs
  are `null`, and its successor has rendered. So a cleanup uses the element its effect captured, never
  `ref.current`. One that gives focus back, leaves a stack the page routes keys and presses by, or
  takes down a third-party widget uses `useSyncCleanupEffect` (`@projective/ui/hooks`), which runs it
  in the commit that unmounts.
- **No card-in-card.** Static content is never boxed and boxes never nest. Separate with asymmetric
  spacing, then a **solid** tonal step (`--bg` → `--surface-1` → `--surface-2`), then at most one
  `--hairline`. A region background is never a translucent colour — an alpha wash is unmeasurable,
  compounds when nested, and invites an outline to rescue it
  ([`DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md) §B.4, §B.9.7).
- **No tagification.** Containment asserts interactivity. Non-actionable metadata (categories,
  skills, formats, turnarounds, timestamps) renders as inline `--text-secondary` text separated by
  middots — never a pill, chip, tag or badge. Containers are reserved for controls, lifecycle
  statuses, required disclosures and counts (§B.11).
- **`backdrop-filter` is functional, not decorative.** Permitted only on viewport-pinned top bars,
  floating mobile sheets/scrims, and marks sitting on arbitrary photography — and always on a
  `::before` underlay, never on the element, which would re-base every `position: fixed` descendant
  (§B.4.3, §B.10).
- **Hierarchy is four registers, not five weights.** Display / section header / body / meta, each
  moving size, case and tracking together. A heading is never `--fw-bold` or heavier; a changing
  figure is always `tabular-nums` (§A.4).
- **Screen sharing mode is a pre-paint overlay, not a permission (Decision #297).** It is carried
  by `<html data-screen-share="active">` and painted from the first byte on every route, standalone
  ones included (§State Hydration → Screen sharing mode). Sensitive output uses the four
  `ui-obscure` treatments (mask · solid · blur · omit, `DESIGN_SYSTEM.md` §B.14), never a bespoke
  hide. `filter: blur()` is bound by the same rule as `backdrop-filter` above: it makes its element
  the containing block for `position: fixed` descendants. So it goes on a media element inside a
  clipping frame, never on a container that renders overlays. It never nests inside another blur
  or a glass layer, and never runs per item on a dense surface (`KanbanBoard`, `GanttChart`,
  `DataTable`, card grids), which substitute the BlurHash placeholder instead.

### 4. Security & Environment Variables

- **Zero Trust Variables:** When writing `.env.example` files, documentation, or placeholder code
  for third-party integrations (Stripe, Google OAuth, Supabase), always use `XXXX-XXXX` as the
  placeholder value. Never hallucinate or insert real API keys.
- **RLS Awareness:** Always assume Row-Level Security (RLS) is active. When writing queries in
  Services, ensure they are executed in the context of the authenticated user's JWT unless executing
  a specific administrative Edge Function.

### 5. Code Quality & Output Format

- **JSDoc Mandatory:** All exported interfaces, classes, services, and complex functions must be
  fully documented using JSDoc.
- **Regions:** Group logical sections of code (Imports, State, Helpers, Lifecycle) using
  `// #region [Name]` and `// #endregion`.
- **No Meta-Comments:** Do not leave comments like `// I fixed this bug` or
  `// Added per user request` in the source code. Keep your reasoning in the chat output.

> **AGENT ACKNOWLEDGEMENT:** If you understand these rules, proceed with your instructions using
> Node.js, Preact, and Supabase best practices.

### 6. SOLID Principles

The system follows SOLID principles to ensure modularity and ease of testing.

- **Interfaces:** We use strict TypeScript interfaces (e.g., `ValueFieldProps<T>`, `BaseFieldProps`)
  to define contracts for component props and state.
- **Single Responsibility:** Logic is separated between **Islands** (UI/Interaction),
  **Controllers** (API Routes), and **Services** (Business/Data logic).
- **Dependency Inversion:** Components depend on generic interfaces (like `DateValue` or
  `SelectOption`) rather than specific implementation details.

---

## The Core Data Model (ERD & Zod Schemas)

To prevent type-drift and AI hallucinations, `@projective/types` acts as the **Single Source of
Truth (SSOT)** for the data model.

- **The Rule:** No table or column may exist in the Supabase SQL migrations without a perfectly
  matched Zod schema and TypeScript interface in the `types` package.

---

## Testing Protocols

Testing is mandatory. A test registers through `test` from `@projective/testing` (Decisions #756,
#758, #768), which calls Vitest's global `test` (`npm run test:unit`, the last part of the gate):
`ignore` maps to `skip` and `only` to `only`. A test's context offers `step`, which runs inline, in
order. Assertions stay on `@std/assert`, and stubs and fake time on `@std/testing`. A test reaches
files, child processes and the environment through `node:fs`, `node:child_process` and
`node:process`. A helper that loads a module from rewritten source (a stylesheet's importer swapped
for a stub, a build flag fixed) takes its specifier from `sourceModule(source, language)`: a file in
`node_modules/.projective-testing/` that Vite transforms, since Node runs no TypeScript from a
`data:` URL. A test that reads rendered HTML matches what the markup means, not one serialisation of
it: the automatic runtime writes an empty attribute bare (`alt`) and a true `data-*` as `="true"`
(Decision #756 (G)(4)(a)).

`vitest.config.ts` names the unit test folders and runs them as development. `vitest.setup.ts` gives
each file a `fetch` that reads `file:` URLs, `globalThis` as an EventTarget, in-memory Web Storage,
and `import.meta.resolve` of the workspace aliases. `--mode e2e` (the `test:e2e` scripts) runs the
browser specs under `apps/web/tests/e2e` instead, one file at a time and with no timeout. A figure
`Intl` prints (`£12.5k`, `1'234`) is the runtime's own, so a test pins Node's output.

- **Controllers (Routes):** Integration tests using mock HTTP requests to verify correct status
  codes and Zod payload validation.
- **Services (Logic):** Unit tests that mock the Supabase client to ensure financial math (Escrow
  splits) and delivery-date predictions are flawless.
- **Islands (UI):** DOM testing using Preact Testing Library to verify that signal changes correctly
  update the DOM without full re-renders.
- **Database (SQL probes):** every `supabase/probes/*.sql` asserts a database invariant (RLS, grants,
  money doors, lifecycle guards) and raises `PROBE FAIL: …` when it breaks. `npm run test:probes`
  (`scripts/probes.ts`) runs them all, one at a time, through
  `docker exec supabase_db_Projective psql` with `ON_ERROR_STOP=1` forced. It prints PASS / FAIL /
  SKIP per probe and exits 1 if any probe fails. Probes roll back, so the task is safe against a
  shared local database. The concurrency probes commit (they are gated on `-v disposable=1` or
  `probe.allow_commit`), so they are skipped unless `--disposable` is passed.
  `npm run test:probes:fresh` is the full gate: `db:reset`, then every probe including the
  committing ones. Run it before merging a migration, RPC or policy change. It is not part of
  `npm run test`, because it needs Docker and a seeded stack. There is no CI pipeline yet; when
  one exists, it runs `test:probes:fresh` against a throwaway stack. `name` arguments filter by
  probe file, and `--verbose` prints a failing probe's full output.
- **Browser (e2e):** Playwright specs (`playwright-core`) in `apps/web/tests/e2e/` drive a
  RUNNING server, and each script's line in `package.json` `//scripts` names the launch config it needs; none
  is part of `npm run test`. `test:e2e` runs the catalogue, contact and landing suites,
  `test:e2e:public` the public routes, and `test:e2e:funding` the ticket-funding path (PROJECTS TK2,
  Decision #557) on the LIVE local database with Stripe TEST keys, on a fresh `db:reset` (it re-runs
  on the same database). A live-path spec inserts its fixtures through `docker exec … psql`, signs in
  through `/api/auth/login` (and `/api/context/switch` to act for a business), and checks money in
  the database, not on the page. With no `stripe listen` running, the funding spec forwards its own
  PaymentIntents' events to `/api/finance/webhooks/stripe`, signed with `STRIPE_WEBHOOK_SECRET`; a
  live key stops it. `E2E_SHOTS` captures every step at 1440 and 390 px, light and dark. On a
  checkout other sessions are editing, start the server with file watching off: a save elsewhere
  makes Vite reload the page under a running spec.

---

## Deployment & environments

Binding rules for every hosted environment (Decision #512, ruled 2026-12-11). The steps that carry
them out are [architecture/deployment-runbook.md](deployment-runbook.md); OPS7 executes them on staging.

- **Two hosted projects, never one shared.** Staging (UAT: Stripe test mode, its own Vault, keys,
  webhooks, VPC and safety node) and production (live), each a Supabase project in eu-west-2
  (London) with the app beside it on DigitalOcean App Platform (`lon`) and the safety node a
  Droplet on the same VPC. Production is created at the PROD gate.
- **One artefact.** The image the repo's `Dockerfile` builds: `npm run build`, then
  `deploy/server.ts` under the permission set of §Runtime & API Security, pushed once, pinned by its
  digest and promoted from staging to production unchanged. It holds no environment: the host
  receives the env file `npm run deploy:check` passed, through `npm run deploy:spec`. It builds and
  runs on one Node.js 26 base image, pinned by tag and digest and re-pinned monthly, and ships
  production dependencies only (Decision #768). Rolling back is redeploying an earlier digest
  (runbook §5).
- **Liveness is not health.** The platform polls `GET /api/healthz` (`deploy/liveness.ts`,
  answered before the app, touching nothing); the uptime monitor polls OPS5's heartbeat
  `GET /api/ops/health` (§Alerting & health).
- **Schema delivery.** A hosted database is built from `supabase/migrations/` once, by `db push` on
  its empty project. After that a schema change reaches it only as a reviewed release delta
  (`supabase/releases/`, `release:guard`, a backup first, one transaction, re-diffed to empty), and
  a linked project is never `db reset` (root `CLAUDE.md` §1, guardrails §1).
- **No development data outside local.** A hosted project never runs `supabase/seeds/*.sql` or
  uploads `supabase/seed-assets/`: never `db push --include-seed`, never `seed buckets` (#512 (h)).
  The `00005xxx` reference rows and the job registry do run.
- **The preflight.** Nothing deploys unless `npm run deploy:check -- --env-file <host env> --target
  <target>` exits 0. Stripe's account and endpoints are `npm run stripe:preflight`'s (§Stripe 1.4);
  the Vault's bearers are `npm run cron:vault -- --check`'s (§Scheduled jobs).
- **Backups.** Production: PITR, 7 days; staging: the Pro plan's daily backups; the private Storage
  buckets copied nightly (OPS9); every copy kept at most 30 days (§Backups, restores and the erasure
  replay). Restore drills run on staging only.
- **Per-IP limits need the edge's client address.** Behind App Platform every caller's socket peer
  is the platform's router, so `clientKey` must read the edge's own client-address header before
  testers reach staging (OPS8; Decision #296 (F)).
