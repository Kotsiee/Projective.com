# Platform Migration Build Prompts — Deno to Node.js LTS, Hono and a Preact page layer of our own

> **Status: WORK ORDERS, not binding.** Claude Code prompts that move Projective off the Deno runtime
> and off Fresh, onto Node.js LTS, with Hono owning serving, middleware and the `/api` routes, and a
> page and island layer of our own written against Preact's public API (Decision #756). Fresh 2
> keeps rendering pages, pinned at the version `deno.lock` holds, until RT10 removes it. It is
> replaced, never copied into the repo whole.
>
> **Verified against code 2026-12-13 at `30759819`.** 8 open, 2 partly done, 2 done (RT1, RT2,
> §0.0). Runnable now: RT3 (alone, §0.2), RT5 (step 3), RT6, RT7.
>
> **This file holds open work only.** A session that runs a prompt prunes it here when it finishes
> (§1's closing duty; [`build-prompts.md`](../reference/build-prompts.md) §2).

**The rule every prompt here keeps.** Until RT11, production runs on Deno, and until RT10 flips it,
Fresh renders every page, exactly as today. Each prompt lands a change that is shippable on Deno and
changes no behaviour a user, a test or a probe can see. A prompt that cannot keep that rule stops
and asks the owner. The renderer swap (RT10) and the runtime swap (RT11) are two separate cutovers,
so each can be rolled back on its own.

---

## 0. Map, run order and stops

### 0.0 Done

| ID | What landed | Commit | Text at |
| :- | :---------- | :----- | :------ |
| RT1 | Runtime code calls Web-standard and `node:` APIs, never `Deno.*`: the link scanner's pinned socket on `node:dns` + `node:tls` (`link-fetch.test.ts`), `runtime-neutral.contract.test.ts` with an allowlist each later prompt shrinks, PRD-G12 opened (#756) | `698eed83` | `068cb7ca` |
| RT2 | The shared cache tier is one `SharedStore` interface (`core/shared-store.ts`) over Deno KV (moved unchanged), an in-process store and Valkey, picked by `SHARED_STORE_URL`; one conformance suite on every adapter (#757) | `fd4159b0` | `10ec81c2` |

### 0.1 What moves, and which prompt moves it

Measured at `30759819` (Decision #756 (B)).

| Coupling                                                                                                                         | Size                                                                                                         | Prompt          |
| :------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------- | :-------------- |
| `Deno.test` and `@std/assert` / `@std/testing`                                                                                   | 1,245 test files, 11,540 tests, 27 `t.step`, 25 sanitizer options, 14 `permissions` options                 | RT3             |
| The Deno workspace and import map (aliases `@ui/`, `@web/`, `@features/`, `@server/services/`; 34 `npm:` and 11 `jsr:` entries) | 5 `deno.json` files                                                                                          | RT4             |
| The `/api` routes under Fresh's router                                                                                           | 461 handler files, 110 with a dynamic segment, 1 catch-all, 4 `_middleware.ts` on the path                  | RT5             |
| Page rendering: routes, `_app` / `_layout` / `_middleware` / `_error`, `page()`, `HttpError`, `RouteConfig`                     | 150 page route files, 124 `define.page`, 87 `page()` imports, 1 `_app`, 5 `_layout`, 11 `_middleware` (the root one also runs for `/api`), 1 `_error`, 2 `RouteConfig` | RT6 (spike), RT9 |
| Islands: discovery, marking, props serialisation (signals, JSX children), the boot script, per-island CSS                       | 413 islands; 137 server components and 71 routes render them; 198 island files use signal types; 102 take JSX children | RT6 (spike), RT9 |
| The Fresh build plugin and the `vite.config.ts` workarounds that exist only for it                                               | `@fresh/plugin-vite`; `pinDenoRegistrySpecifiers`, `dedupeFreshStaticAssets`                                  | RT9, RT10       |
| Client navigation: Partials and `f-client-nav`                                                                                   | 17 files; `apps/web/utils/client-nav.ts` and `partial-swap.ts` already ours                                  | RT10            |
| The 108 files that import `fresh` / `fresh/runtime`                                                                              | 108 files                                                                                                    | RT10            |
| The media decoder Worker's `deno.permissions` sandbox                                                                            | `packages/backend/services/media/pipeline.ts`                                                                | RT7             |
| Scripts and tasks                                                                                                                | 18 scripts (123 `Deno.*` uses), every `deno task`                                                            | RT8             |
| The server entry, the image and the runtime cutover                                                                              | `deploy/server.ts`, `Dockerfile`, `deno.json` `serve`                                                        | RT11            |
| Preact 10 → 11                                                                                                                   | `preact`, `@preact/signals`, `preact-render-to-string`                                                       | RT12            |

Islands and `packages/ui` runtime code call no Deno API, so nothing that ships to the browser moves
off Deno. What ships to the browser changes only in RT9's boot script and island markers.

### 0.2 Run order

| Lane     | Prompt   | Holds                                                                                                  | When                                                                                                                                                                                                                         |
| :------- | :------- | :----------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tests    | **RT3**  | Every `*.test.ts(x)` and the test tasks                                                                | Alone. It rewrites every test file, so run it when no other session is editing tests, from a script you re-run on the current tree just before committing (never a rebase of 1,245 edited files).                          |
| Build    | **RT4**  | Step 5 only: the `test:node` task (steps 1–4 landed)                                                    | After RT3.                                                                                                                                                                                                                   |
| HTTP     | **RT5**  | `apps/web/features/http/core/api-prefixes.ts` (the switch-over); the four `_middleware.ts` files read only | Now (step 3). The owner ruled to run RT5 before CFG1 (2026-12-13): RT5 runs the `_middleware.ts` files through their own default exports, so CFG1 can edit them beside it. Never beside OPS8. |
| Spike    | **RT6**  | Nothing in the shared tree (a copy outside it)                                                         | Now. Lands only its finding and the owner's ruling on §0.3 2.                                                                                                                                                                |
| Backend  | **RT7**  | `packages/backend/services/media/pipeline.ts` and its decoder entry                                   | Now (RT1 met).                                                                                                                                                                                                               |
| Tools    | **RT8**  | `scripts/**`, the root `package.json` scripts                                                          | After RT4 step 5.                                                                                                                                                                                                            |
| Render   | **RT9**  | The new render package, `vite.config.ts`, `apps/web/client.ts`, the page parity harness                | After RT6's ruling and RT5 (it reuses RT5's route table); RT4's steps 1–4 have landed. Never beside a session editing `vite.config.ts`.                                                                                    |
| Render   | **RT10** | The 108 `fresh` importers (by codemod), the Partials files, `deno.json` / `deno.lock`, `vite.config.ts` | After RT9. The staging flip needs OPS7 (staging must exist); the production flip is the owner's word (§0.3 3). The codemod runs from a script re-run on the current tree just before committing.                          |
| Cutover  | **RT11** | `deploy/`, `Dockerfile`, `deno.json` tasks, DEPLOYMENT_RUNBOOK.md                                      | Last of the migration: after RT3–RT10 (RT1 and RT2 met) and OPS7.                                                                                                                                                            |
| Upgrade  | **RT12** | `preact`, `@preact/signals`, `preact-render-to-string` and what their majors break                     | After RT10. Independent of RT11; never in the same release as it.                                                                                                                                                            |

### 0.3 Human stops on this path

1. **RT2: what replaces Deno KV. Ruled 2026-12-13 (#757) and built by RT2:** an in-process store
   and Valkey (DigitalOcean Managed Caching), beside Deno KV, behind one `SharedStore` interface
   that `SHARED_STORE_URL` picks (SA §The shared tier).
2. **RT6's finding: how islands are marked in the HTML** (#756 (E)(a)). A wrapper element per
   island hydrates through Preact's public `hydrate()` but can break CSS that relies on direct
   children; comment ranges keep today's DOM but lean on Preact internals. RT6 measures both and
   recommends; rule it before RT9 starts.
3. **RT10: the renderer flip in production.** Staging first, with the parity numbers in; production
   only on your word. Still on Deno.
4. **RT11: the runtime cutover** runs on staging first, with you, through DEPLOYMENT_RUNBOOK.md.
   Production moves only on your word after the parity numbers are in.

---

## 1. Standard header — paste above every prompt in this file

```text
You are working in the Projective monorepo (Deno 2.x workspace; apps/web Fresh 2 + Vite + Preact
islands with @preact/signals; packages/ui the pure-CSS BEM design system @projective/ui;
packages/types the Zod SSOT @projective/types; packages/backend fat services @server/services/*,
with packages/backend/core/env.ts the one typed reader of the server environment; supabase/
Postgres with RLS everywhere; hosted on DigitalOcean App Platform, Decision #512).

The track: Decision #756 moves the platform off Deno onto Node.js LTS and off Fresh. Hono owns
serving, middleware and the /api routes. A page and island layer of our own, written against
Preact's public API, replaces Fresh's renderer and build plugin. Production keeps running on Deno
until RT11, and Fresh keeps rendering pages until RT10 flips the renderer.

Before writing code:
  1. Read the root CLAUDE.md and every sub-directory CLAUDE.md on the paths you touch (always
     documentation/CLAUDE.md; packages/ui/CLAUDE.md for UI), then
     documentation/reference/guardrails.md and documentation/reference/pr-checklist.md.
  2. Read documentation/architecture/PLATFORM_MIGRATION_BUILD_PROMPTS.md §0 (what moves, run
     order, stops) and decision #756 in documentation/reference/decisions/decisions-122-126.md.
     Then, by prompt: SYSTEM_ARCHITECTURE.md §2, §Runtime & API Security, §Caching Strategy
     (above all §The shared tier and §Invalidation: version keys) and §Environment Variable Contract;
     ROUTING.md §Special files and §Dynamic segments; DESIGN_SYSTEM.md Part E for RT6, RT9, RT10;
     DEPLOYMENT_RUNBOOK.md for RT10 and RT11.
  3. Grep documentation/reference/decisions/README.md for the surface you touch and read the
     decision files it names. At minimum #10 (ServiceResult), #88 (opaque slugs), #303 (transport
     compression), #339 (version keys), #512 (the deployment) and #756. If a decision already
     rules the behaviour you are about to change, stop and ask me.
  4. The CONTEXT below was measured at main @ 30759819 (2026-12-13). Re-check every file:line and
     every count against the current tree before relying on it; another track may have landed.
  5. Check §0.2's "never beside" rules against the sessions running now (ListAgents) before you
     edit anything.

Hard rules (merge gates; reject your own diff if any fails):
  The track
  - Behaviour-neutral on Deno. Until RT11 production runs on Deno exactly as today. No status
    code, header, body, cookie, redirect, log line, cache key, timing bound or permission changes
    unless the prompt says so. `deno task test` stays green on Deno at every commit.
  - Runtime-neutral means it runs unchanged on Deno 2 AND Node.js LTS: Web-standard APIs first
    (fetch, Request, Response, URL, crypto.subtle, streams), then `node:` built-ins, which Deno 2
    implements. Never a `Deno.*` call in code you add, outside the adapters a prompt names.
  - Preact's public API only in the page and island layer: render, hydrate, h, Fragment, the
    documented `options` hooks (vnode, diffed, unmount) and preact-render-to-string. Never a
    mangled internal (`__b`, `__k`, `__H`, `__c` ...); that coupling is what pins Fresh to
    Preact 10.
  - Fresh is replaced, never copied in whole, and never patched under node_modules or the Deno
    cache. Fresh's MIT code may be adapted only where a prompt names it (RT9's props serialiser),
    keeping Fresh's copyright and licence notice in that file's header.
  - New npm dependencies: an exact pin, the newest release at least 14 days old, MIT/Apache/BSD/ISC
    licence, recorded in the deno.json `$comment` convention the root deno.json uses, and the
    lockfile change in the same commit. No UI library, no CSS-in-JS.
  Architecture
  - Thin routes, fat services (Decision #10): a route parses, validates with Zod and guards auth;
    logic and money math stay in @server/services/*. Islands stay dumb and fetch /api only.
  - Path aliases only (@projective/ui, @ui/*, @features/*, @server/services/*, @web/*); no
    ../../../ across workspace boundaries. No src/ folders; a package uses only components/
    islands/ styles/ hooks/ wrappers/ types/ core/ (+ routes/ services/ for features). Add a
    workspace member only once its directory exists.
  - JSDoc on exported interfaces, classes, services and complex functions; // #region [Name] and
    // #endregion groupings; no meta-comments ("// migrated", "// fixed").
  - No database change. A prompt here never edits supabase/migrations/.
  Shared tree
  - Several sessions share this checkout. Never stash, never switch branch, never Write a file a
    peer holds; stage only your own hunks. Never deno fmt the whole tree or any document; run
    deno task fmt:check and format only the code files you changed.
  - db:reset is allowed when you need it; tell concurrent sessions first.

Verify:
  - deno task check, deno task lint, deno task test:unit (compare a failure with main before
    treating it as yours: the theme-engine failures in #96 (a) and #157 (m) are pre-existing).
  - For a prompt that touches request handling or rendering, the dev server walk the prompt
    names, in the browser pane or Playwright.

Closing duty (documentation/reference/build-prompts.md §2), in the same commit as the work:
  1. Done: delete the prompt's section in PLATFORM_MIGRATION_BUILD_PROMPTS.md, add its row to
     §0.0, take it out of §0.1 and §0.2, and mark every other prompt's wait on it as met.
  2. Partly done: delete the landed steps and rewrite the prompt's status line; keep the step
     numbers.
  3. A 🧑 stop was ruled: replace its options with the ruled step and its decision number.
  4. A premise was stale: correct it in place.
  5. Update every doc the change makes untrue (SYSTEM_ARCHITECTURE, ROUTING, DESIGN_SYSTEM, the
     root CLAUDE.md Key Commands and stack line, guardrails), the registry row in
     documentation/reference/build-prompts.md §3, and git grep -n "<ID>" documentation/ for every
     place that still calls the prompt open.
```

---

## 2. Open prompts

### RT3 — Tests run under `deno test` and Vitest from the same files

> **Status 2026-12-13:** open; nothing landed.

```text
PROMPT RT3: Make every test file runner-neutral, so that the same 1,245 files run under deno test
(today's merge gate) and under Vitest on Node (RT4's lane), by one scripted codemod.

ROLE: Tooling engineer. Runs ALONE (§0.2): it edits every test file.

CONTEXT (measured at 30759819):
  - 11,540 Deno.test calls: apps/web 4,715 · packages/backend 3,614 · packages/types 1,878 ·
    packages/ui 1,168 · packages/i18n 56 · scripts 109. 27 t.step calls (all in apps/web).
    25 sanitizeOps and 25 sanitizeResources options; 14 permissions options.
  - Assertions: 1,253 imports of @std/assert and 11 of jsr:@std/assert; 25 of @std/testing
    (find which members: mock, time, bdd, snapshot). @std/assert is plain TypeScript and installs
    on Node from JSR's npm endpoint, so assertions need not change.
  - *.testing.ts files are shared test support and are in scope.

DESIGN (an architect default; say if you would change it before you start):
  - A new workspace member packages/testing (@projective/testing; create the directory before
    listing it in the workspace) exporting test(name, fn) and test(name, options, fn) with the
    subset of Deno.test's options the repo uses. Under Deno it calls Deno.test. Under Vitest
    (globals on) it calls the global test, maps ignore/only, and drops the sanitizer and
    permissions options, which have no Node meaning. Feature-detect the runner
    (globalThis.Deno?.test); never import vitest from the shim, so Deno never resolves it.
  - The 27 t.step tests become separate test() calls with the shared setup hoisted, unless a step
    depends on the one before it; then they become one test with sequential blocks.
  - The 14 permissions options: list them. Each one asserts a Deno sandbox. Keep it as a
    Deno-only test (test.denoOnly(...), skipped under Node with a reason), never deleted.

STEPS:
  1. Write scripts/codemod-tests.ts (Deno, run once): Deno.test( → test(, the import line added,
     @std/assert left as is. Idempotent, so you re-run it on the current tree right before you
     commit instead of rebasing.
  2. Hand-convert t.step and permissions cases; list each in your final message.
  3. deno task test:unit must report the same number of tests, passed and ignored, as before the
     codemod. Record both counts in the commit message.
  4. Delete the codemod script in the same commit (it is a one-off; its text stays in git).

ACCEPTANCE: identical deno test counts before and after; no Deno.test( left outside
packages/testing; RT1's contract test unaffected.

SAME CHANGE: documentation/reference/guardrails.md and pr-checklist.md name the test import;
the root CLAUDE.md Key Commands stay as they are until RT8.
```

### RT4 — The workspace resolves on Node, and a Node test lane runs

> **Status 2026-12-14:** partly done; step 5 waits on RT3. Steps 1–4 landed. Each member's
> `package.json` and `tsconfig.json` mirror its `deno.json`. Every npm dependency is an exact
> version in `package.json` (38 at the root, 8 of them `npm:@jsr/…` mirrors of the `jsr:`
> imports), and `deno.lock` and `package-lock.json` resolve every package to the same version.
> The root `vitest.config.ts` builds its aliases from `deno.json`, and
> `packages/backend/core/workspace-alias.contract.test.ts` holds all of it equal (SA §2).
> `tsc --noEmit` on Node runs in 13 s and reports 14,594 errors in 2,414 files. By cause:
> - the `Deno` global: 12,619
> - implicit `any`, mostly where the causes below leave a type unknown: 871
> - CSS side-effect imports with no module declaration: 837
> - `fresh` and `fresh/runtime`, which stay Deno-resolved until RT10: 113
> - inline `npm:` and `jsr:` specifiers Node cannot resolve: 55 (`npm:preact-render-to-string`
>   in 28 tests, `jsr:@std/assert@^1` in 11, `npm:playwright-core` in 9, `npm:axe-core` and
>   `jsr:@std/fs` in 2 each, `jsr:@std/dotenv`, `npm:vite` and `npm:jpeg-js` in 1 each)
> - `@std/testing`'s `FakeTime` against TypeScript's `Disposable`: 47
> - others: 52

```text
PROMPT RT4: Make every workspace member importable by Node tooling (Vite without Fresh's Deno
resolver, Vitest, tsc) with the same aliases and pinned versions as deno.json, kept equal by a
contract test, and add a Node test lane.

ROLE: Build engineer. No runtime change: Deno remains the gate.

CONTEXT (steps 1–4 landed):
  - The root vitest.config.ts already holds the lane's settings. It covers the four roots test:unit
    runs (packages/, apps/web/features/, apps/web/utils/, scripts/) with test:unit's file pattern
    and the deno.json excludes. It sets environment node, globals true and DENO_ENV=development,
    and takes its aliases from deno.json (packages/backend/core/workspace-alias.ts). vitest 5.1.2
    and typescript 7.0.2 are root devDependencies; vitest needs Node ^22.12.
  - RT3's shim (packages/testing) runs each test under Deno.test or Vitest and skips
    test.denoOnly on Node. A test that imports an npm: or jsr: specifier inline does not resolve
    on Node (the status line counts them): report those as one cause.

STEPS:
  5. (waits on RT3) A task test:node runs Vitest over the same roots test:unit runs. Not a gate:
     record pass, fail and skip counts in the commit message and list the failures by cause in
     this prompt's status line, as the fix list for RT8 and RT11.

ACCEPTANCE: deno task test green and unchanged; test:node runs to completion.

SAME CHANGE: this status line, with test:node's failures by cause.
```

### RT5 — Hono serves the `/api` routes, inside today's server

> **Status 2026-12-14:** partly done. Steps 1 and 2 landed in `fd4159b0` (the owner's sweep): the
> layer in `apps/web/features/http/core/`, mounted in `main.ts` with `HONO_API_PREFIXES` empty, its
> contract tests, and `deno task api:parity` (`scripts/api-parity.ts`). Step 3 is under way, and
> `HONO_API_PREFIXES` is the record of what Hono serves. The owner ruled on 2026-12-13 to run RT5
> before CFG1: RT5 only reads the four `_middleware.ts` files and runs their own default exports, so
> a CFG1 edit reaches both routers. PRD-G12, the readiness row RT1 opened, moves when step 4 lands.

```text
PROMPT RT5: Route every /api request through a Hono app mounted in front of Fresh's router, with
every URL, handler file, middleware order and response unchanged, switched over domain by domain.

ROLE: Platform engineer. App lane: no migration. Runs on Deno; Hono is runtime-neutral.

CONTEXT (measured at 30759819):
  - apps/web/main.ts builds new App<State>() with compression(), staticFiles(),
    trailingSlashes("never"), fsRoutes(). deploy/server.ts wraps the built _fresh/server.js with
    the liveness answer.
  - 461 /api handler files under apps/web/routes/api/, each `export const handler =
    define.handlers({ GET/POST/...(ctx) })`. They read only ctx.req (520), ctx.url (244),
    ctx.params (158), ctx.state (144), ctx.info (28) and ctx.next (3). None uses HttpError or
    page(). 110 have a dynamic segment, 1 a catch-all, none a route group. routes/_middleware.ts
    also reads ctx.route, so the adapter supplies it.
  - The middleware an /api request passes today, in order: routes/_middleware.ts (viewer,
    currency, a11y, screen share, lane width, CSP and frame headers, and the runWithCurrency /
    runWithScreenShare / runForViewer async scopes around ctx.next()), routes/api/_middleware.ts
    (refuseCrossSiteWrite), then routes/api/auth/_middleware.ts or
    routes/api/explore/_middleware.ts where they apply. Read all four whole.
  - Webhooks verify signatures over the raw body: api/finance/webhooks/stripe.ts, stripe-v2.ts,
    api/comms/webhooks/resend.ts, api/integrations/webhooks/[provider].ts,
    api/sessions/webhooks/[provider].ts. They must receive the untouched Request.
  - Vite's import.meta.glob works in the SSR environment in dev and build, so the route table can
    be built from the files without a generated file in git.

DESIGN (an architect default; say if you would change it before you start):
  - Location: apps/web/features/http/core/ (hono-app.ts, route-table.ts, fresh-context.ts),
    imported directly (features have no barrel). Check ROUTING.md and §4 before naming it, and
    rename if a better home exists. RT9 reuses route-table.ts for the page routes, so keep it
    free of Hono types outside the one registration function, and keep its segment rules in one
    table both callers read.
  - Adapter: freshContext(c) builds the object the handlers read (req = c.req.raw, url, params,
    state, info from the connection info Fresh received, next) so not one handler file changes.
    The handlers stay typed by Fresh's define, so the type checker cannot catch a member the
    adapter lacks: a contract test fails when a file under routes/api reads any ctx member
    outside the six above.
  - Route table: Fresh's segment syntax to Hono's ([id] → :id, [...rest] → a named wildcard,
    index.ts → its directory, (group) stripped), registered in Fresh's precedence order (static,
    then dynamic, then catch-all). _middleware.ts files run by directory, outermost first, by
    calling their existing default export through the adapter: never re-implemented.
  - Mount: in main.ts, after compression() and before fsRoutes(), a middleware that hands a
    request to Hono when its path is under a prefix in HONO_API_PREFIXES (a code constant, not
    env) and calls ctx.next() otherwise. trailingSlashes keeps running first, as today.
  - Errors: a thrown error in a Hono-served route reaches the same error answer Fresh gives today
    for that route. Measure what that is before writing the handler.

STEPS (1 and 2 landed; see the status line):
  3. Switch prefixes one domain per commit (44 top-level domains, measured at c56fbbfb), each
     after `deno task api:parity --prefix <it> --stripe-replay` is clean, guest and signed in.
     Order: the domains with no write file (/api/public and /api/registry, then /api/lookup,
     /api/nav, /api/downloads and /api/settings, which read the session), then the read-mostly
     ones (help, search, explore, licences, wallet), then the write domains from the smallest,
     then the webhook domains (comms, integrations, sessions), and /api/finance last.
     /api/changelog does not exist, and /api/catalogue (19 write files) is not read-only, so it
     goes with the writes.
  4. When every prefix is on, the prefix list becomes "/api/" and Fresh no longer serves any /api
     path. The handler files stay where they are; moving them is not part of this prompt.

ACCEPTANCE: parity harness clean for every prefix; deno task test green; the Stripe signed-replay
walk passes; the e2e specs pass; no handler file edited.

SAME CHANGE: ROUTING.md §Special files says /api is served by Hono over the same files and
middleware; SYSTEM_ARCHITECTURE §2 names the layer; the readiness row RT1 opened moves.
```

### RT6 — Spike: a Preact page and island layer on Hono renders real routes

> **Status 2026-12-13:** open; nothing landed. Lands a finding, not code.

```text
PROMPT RT6: Prototype, outside the shared tree, the page and island layer that replaces Fresh:
Hono serving three real page routes rendered with preact-render-to-string, their islands
hydrated through Preact's public API, built by a Vite plugin of our own. Measure what it takes
and what it breaks, and recommend the design RT9 builds.

ROLE: Investigator and architect. Time box: one session. Nothing you build merges.

WHERE: a copy of the repo outside .claude/worktrees (Vite wedges on those: see memory), on its own
branch, with its own node_modules. Never the shared checkout. Run it on Deno; if RT4 has landed,
run it on Node as well.

CONTEXT (measured at 30759819):
  - Pages: 150 page route files; 124 define.page; 87 files import page() from "fresh"; 20 import
    HttpError; 1 routes/_app.tsx, 5 _layout.tsx, 1 _error.tsx, 11 _middleware.ts (4 on the /api
    path); RouteConfig in routes/(dashboard)/meet/[roomSlug].tsx and utils/read-endpoint.ts.
    Known ordering trap: Fresh renders the page before its layouts (memory
    fresh-page-renders-before-layouts); code relies on that.
  - Islands: 413, discovered by vite.config.ts discoverFeatureIslands() over ISLAND_ROOTS
    ["apps/web/features", "packages/ui"] (files under islands/ and *.island.tsx). Fresh registers
    every exported function of an island module, evaluates every island module in its server
    snapshot, and strips the DevTools island from production (isDevToolsIsland). 137 server
    components and 71 routes render islands inside Preact trees; 198 island files use signal
    types; 102 islands take JSX children.
  - CSS: Fresh links an island's sheets from its client manifest entry's own css array;
    flattenManifestCss() rewrites that array to the transitive closure. apps/web/client.ts carries
    the global sheets. See memory production-build-pipeline before touching any of it.
  - CSP (apps/web/utils/csp.ts): no nonces today; the boot script must pass the current policy.

STEPS:
  1. Read Fresh 2's pinned source (the version deno.lock holds) for: island detection, the
     comment markers, props serialisation (what types it supports), the boot script, how it
     links CSS, and the layout/_app/middleware order. Write down each Preact internal it touches.
  2. Prototype: Hono app → route table (reuse RT5's if it has landed) → render _app, layouts and
     page in Fresh's order → island marking → a serialiser → one boot module that hydrates each
     island. Routes: guest /explore (many packages/ui islands), a signed-in project page (signal
     props, JSX children) and a profile under [handle]. Island marking by a build-time transform
     that wraps each island module's exports in a marker component, not by watching every vnode.
  3. Markers, both ways, measured:
       (W) a wrapper element per island (<pj-island> with display: contents) hydrated by
           hydrate(vnode, element). Audit every selector in apps/web and packages/ui CSS that a
           wrapper would break (child combinator >, + and ~ siblings, :first-child, :last-child,
           :nth-child, :only-child, :has(> ...)) where an island is the child: count them and list
           the fixes. A rough grep finds 658 selectors using one of these; most will not cross an
           island boundary.
       (C) comment ranges like Fresh's: what it takes to hydrate a range without a Preact
           internal. If it cannot be done on the public API, say so plainly.
  4. Serialiser: the prop types islands actually receive (signals, computed signals, JSX
     children, Date, Map, Set, URL, undefined, shared references). Decide: adapt Fresh's MIT
     serialiser (with its notice) or write one; list the types each covers.
  5. Numbers on the three routes, labelled as laptop measurements: HTML bytes, JS bytes and
     request count per route, TTFB, and time to interactive, against today's Fresh build.

FINDING: a short section appended to decision #756's row as (G), "RT6 finding": the recommended
marker (W or C) with its CSS fix count, the serialiser decision, the Preact internals avoided, the
numbers, and a rewritten DESIGN block for RT9. Then ask the owner to rule §0.3 2. Do not start RT9.
```

### RT7 — The media decoder sandbox works on both runtimes

> **Status 2026-12-14:** open; nothing landed. Its wait on RT1 is met.

```text
PROMPT RT7: Move the media pipeline's decoder from a Deno permission-scoped Worker to a sandbox
that works on Deno today and on Node, with the same refusals.

ROLE: Backend engineer, security-sensitive. App lane: no migration.

CONTEXT: packages/backend/services/media/pipeline.ts:135 spawns new Worker(url, { deno:
{ permissions: { read: "inherit", env: false, net: false, write: false, run: false, ffi: false,
sys: false } } }); deno.json's "unstable": ["worker-options"] exists for it; #512 (f) records why
read must be "inherit". Node's worker_threads have no per-thread permissions; Node's permission
model (--permission with --allow-fs-read) applies per process.

STEPS:
  1. A spawnDecoder() seam with two implementations chosen at runtime: the Deno Worker, unchanged,
     and a Node child process (child_process.fork with --permission and --allow-fs-read scoped to
     the codec WASM and the input), talking over the same message protocol.
  2. Tests that prove the refusals on each runtime: no network, no write, no env, no child
     process. The Node half runs in RT4's lane.
  3. Delete pipeline.ts's line from RT1's allowlist.

ACCEPTANCE: the media tests pass on Deno; the refusal tests pass on Node; an avatar and a gallery
upload walk produce the same variants as before.

SAME CHANGE: SYSTEM_ARCHITECTURE §The Public Profile's media pipeline paragraph and the deno.json
unstable comment.
```

### RT8 — Scripts and tasks run on Node

> **Status 2026-12-14:** open; waits on RT4 step 5 (the fix list step 3 works down), which waits on
> RT3.

```text
PROMPT RT8: Make every script under scripts/ run on Node, and give every deno task a package.json
script equivalent, with deno tasks kept working until RT11.

ROLE: Tooling engineer.

CONTEXT: 18 scripts call Deno.* 123 times (env, files, Command, args, exit). Several pass narrow
--allow-* flags that document what each script may touch: keep that intent in each script's
header comment, since Node will not enforce it.

STEPS:
  1. Each script moves to node: APIs (process.argv, process.exit, node:fs, node:child_process) and
     runs under both `deno run` and `node` (type stripping or tsx: pick one and record it).
  2. package.json scripts mirror deno.json tasks one to one, same names.
  3. The fix list RT4 step 5 recorded: work it down to zero failures in test:node, or name each
     remaining one with its owner prompt.

ACCEPTANCE: every task runs both ways; test:node has no unexplained failure.

SAME CHANGE: the root CLAUDE.md Key Commands table names both forms until RT11.
```

### RT9 — The page and island layer, built beside Fresh behind a build switch

> **Status 2026-12-14:** open; waits on RT6's ruling (§0.3 2) and RT5. RT4's steps 1–4, the Node
> resolution it builds on, have landed. Not runnable.

```text
PROMPT RT9: Build the page and island layer RT6's ruling names, as a workspace package of our own,
behind a build-time switch that defaults to Fresh, and prove it renders every page route the same
as Fresh does.

ROLE: Framework engineer. Render lane. Production keeps Fresh (the switch's default) until RT10.

CONTEXT: RT6's finding (#756 (G)) and RT6's CONTEXT. Re-measure both against the current tree.

DESIGN (replace this block with RT6's rewritten DESIGN before starting):
  - Package: packages/render (@projective/render; create the directory before listing it in the
    workspace, and give it the package.json, tsconfig.json and tsconfig paths RT4's alias
    contract test checks), core/ only. Check SYSTEM_ARCHITECTURE §2 and root CLAUDE.md §4
    before naming it.
  - A facade with Fresh's app-facing names (page, HttpError, createDefine, Context, Middleware,
    RouteConfig, Partial) so RT10 can later move the 108 importers by changing only the import
    specifier. Its types match how the app uses them today, not all of Fresh's.
  - Page routes from RT5's route table; _app, _layout, _middleware and _error composed in Fresh's
    order, page before layouts included; HttpError statuses reaching _error as today.
  - Islands: the build-time marker transform, the ruled marker (W or C), the ruled serialiser,
    one boot module per page listing only the islands that rendered.
  - A Vite plugin of our own (projective:islands): island discovery (discoverFeatureIslands moves
    in), one client entry per island, the server build, dev SSR through Vite inside Hono,
    flattenManifestCss and normalizeModuleIds moved in, isDevToolsIsland kept.
  - Serving: Hono's static serving with the Cache-Control, ETag and content types Fresh's
    staticFiles() gives built assets and /static today (measure them first; hashed assets stay
    immutable), trailing slashes and compression() as today.
  - Switch: a Vite define, PAGE_RENDERER = "fresh" | "own", read at build time only. Default
    "fresh". Under "own", Fresh's plugin and router are not in the build at all.

STEPS:
  1. The package, the facade and its contract test (every name the app imports from "fresh"
     exists in the facade with a compatible type).
  2. The renderer and the layout order, with tests over the ordering trap.
  3. Markers, serialiser, boot module; the CSS fixes RT6 counted, if the ruling was W, each in
     the component's own sheet (DESIGN_SYSTEM Part E rules hold).
  4. The Vite plugin, dev and build.
  5. A page parity harness (scripts/page-parity.ts, dev only): builds both ways, requests every
     page route (params from the seed personas, Seed.md) guest and signed in, and diffs status,
     headers and HTML with island markers, build hashes and timestamps normalised; it also
     compares the island set per page and JS bytes per route.
  6. A hydration walk on ten routes in the browser pane or Playwright under "own": every island
     interactive, no console error.

ACCEPTANCE: parity clean on every page route; JS bytes per route no larger than Fresh's (state
the totals); deno task test green; the e2e specs pass under both switch values; production
builds unchanged under the default.

SAME CHANGE: SYSTEM_ARCHITECTURE §2 names the layer and the switch; DESIGN_SYSTEM records the
island marker if the ruling was W (selectors must not rely on an island being a direct child).
```

### RT10 — The renderer flips, client navigation moves, and Fresh leaves the tree

> **Status 2026-12-13:** open; waits on RT9. Its production flip waits on the owner (§0.3 3).

```text
PROMPT RT10: Flip PAGE_RENDERER to "own" on staging and then production (still on Deno), move
Partials and f-client-nav onto our own client navigation, move the 108 "fresh" importers to
@projective/render, and remove Fresh and @fresh/plugin-vite from the repo.

ROLE: Framework engineer, with the owner for the production flip.

CONTEXT (measured at 30759819):
  - Partials and f-client-nav: 17 files (grep 'f-partial|f-client-nav|Partial name=' plus the
    four files importing Partial from "fresh/runtime"). apps/web/utils/client-nav.ts and
    apps/web/utils/partial-swap.ts are already ours: read them first.
  - 108 files import from "fresh" or "fresh/runtime"; vite.config.ts carries
    pinDenoRegistrySpecifiers() and dedupeFreshStaticAssets(), which exist only for Fresh.

STEPS:
  1. Client navigation: list each Partials use and what it does for the user. Each one moves to
     our client-nav runtime with the same behaviour, or, where it only smooths a full navigation,
     to cross-document View Transitions as a progressive enhancement. List the choice per file.
  2. Staging flip: deploy with PAGE_RENDERER "own"; RT9's parity harness and hydration walk on
     staging; the numbers (TTFB p50/p95 on five routes, JS bytes per route) next to Fresh's. Then
     ask the owner for the production flip; the rollback is a rebuild with "fresh".
  3. After production has run on "own" for the period the owner names: a codemod (re-run on the
     current tree just before committing) moves every "fresh" import to @projective/render; the
     switch, Fresh's plugin, the two Fresh-only vite.config.ts plugins and the fresh /
     @fresh/plugin-vite entries leave deno.json, deno.lock and RT4's alias contract.

ACCEPTANCE: no "fresh" or "@fresh/" specifier left in the tree; deno task test green; e2e green;
the parity and hydration walks clean on staging and production.

SAME CHANGE: the root CLAUDE.md stack line ("Fresh 2.x + Vite") and §4's Fresh wording,
SYSTEM_ARCHITECTURE, ROUTING, guardrails, and every packages/ui and DESIGN_SYSTEM passage that
names Fresh.
```

### RT11 — The runtime cutover: Node serves production

> **Status 2026-12-14:** open; waits on RT3–RT10 and OPS7 (RT1 and RT2 met). Not runnable.

```text
PROMPT RT11: Serve Projective on Node.js LTS: Hono as the server, serving /api (RT5) and pages
(RT9's layer), a Node image, a staging cutover with parity numbers, then production on the
owner's word.

ROLE: Platform engineer, with the owner for the hosted steps.

STEPS:
  1. deploy/server.node.ts: @hono/node-server; liveness; the Hono app with /api and pages.
  2. The Dockerfile on the chosen even-numbered Node LTS image, 24 or later: core/cache.ts's
     ArcCache.through calls Promise.try, which Node has only from 24 (#757 (F)(b)); .env loading by
     process.loadEnvFile in place of @std/dotenv; the permission set #512 (f) records, restated
     for Node's permission model or recorded as dropped. The image keeps production
     dependencies only. Since RT4, the build stage's deno install also installs the package.json
     devDependencies (typescript, vitest, @types/node: about 35 MB unpacked on linux-x64), and the
     runtime stage copies them in with /app.
  3. Parity before cutover, Deno image against Node image on staging: TTFB p50/p95 on five routes,
     RPS, memory, JS bytes per route (budget:landing), Lighthouse on /, /explore and a profile.
  4. Staging cutover by DEPLOYMENT_RUNBOOK.md, with the rollback drill. Production only on the
     owner's word.
  5. Remove Deno: deno.json tasks, deno.lock, the allowlists, the Deno KV adapter
     (core/shared-store-deno-kv.ts and its branch in core/kv.ts, #757), the Deno test path in
     packages/testing, the Deno Worker half of RT7's seam; amend #512 (f).

SAME CHANGE: the root CLAUDE.md (stack line, Key Commands), guardrails, SYSTEM_ARCHITECTURE,
ROUTING, DEPLOYMENT_RUNBOOK; the readiness row RT1 opened flips to ✅.
```

### RT12 — Preact 11

> **Status 2026-12-13:** open; waits on RT10. Never in the same release as RT11.

```text
PROMPT RT12: Upgrade preact, @preact/signals and preact-render-to-string to the Preact 11 line,
with every page rendering and hydrating as before.

ROLE: Framework engineer.

STEPS:
  1. Read Preact 11's release notes and migration guide, and the matching @preact/signals and
     preact-render-to-string releases. List each breaking change with the files it touches here
     (default ref forwarding, ESM-only packages, hydration changes).
  2. Upgrade under the dependency rules in §1; fix what breaks in the app, packages/ui and
     @projective/render.
  3. RT9's page parity harness (old Preact build against new) and the hydration walk; JS bytes
     per route before and after.

ACCEPTANCE: parity clean; deno task test or its Node successor green; e2e green; JS bytes per
route stated before and after.

SAME CHANGE: SYSTEM_ARCHITECTURE's stack versions; the deno.json $comment for each pin.
```
