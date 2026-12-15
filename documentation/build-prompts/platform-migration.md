# Platform migration build prompts

Moves Projective off Deno onto Node.js LTS, and off Fresh onto a page and island layer of our own
written against Preact's public API. Hono owns serving, middleware and `/api`. Decision #756, with
#757, #758, #760 and #761. Read [`HEADER.md`](HEADER.md) first.

**The rule every prompt here keeps.** Until RT11 production runs on Deno, and until RT10 flips it Fresh
renders every page, exactly as today. Each prompt lands a change that ships on Deno and changes no
behaviour a user, a test or a probe can see. A prompt that cannot keep that rule stops and asks the
owner. The renderer swap (RT10) and the runtime swap (RT11) are two cutovers, so each can be rolled
back on its own.

## Order and waits

| Prompt | Holds | Waits for |
| :-- | :-- | :-- |
| **RT10** | The 114 `fresh` importers (by codemod), the Partials files, `deno.json`, `deno.lock`, `vite.config.ts` | The staging flip: OPERATIONS OPS7. The production flip: the owner |
| **RT11** | `deploy/`, the Dockerfiles, `deno.json` tasks, the runbook | RT10 and OPS7 |
| **RT12** | `preact`, `@preact/signals`, `preact-render-to-string` | RT10. Never in the same release as RT11 |

What ships to the browser changes only in RT9's boot script and island markers: islands and
`packages/ui` runtime code call no Deno API.

## Stops

1. **RT10, the renderer flip in production.** Staging first, with the parity numbers in; production
   only on the owner's word. Still on Deno.
2. **RT11, the runtime cutover.** Staging first, with the owner, through
   [`deployment-runbook.md`](../architecture/deployment-runbook.md). Production only on the owner's word
   after the parity numbers are in.

## Track rules

- **Behaviour-neutral on Deno.** No status code, header, body, cookie, redirect, log line, cache key,
  timing bound or permission changes unless the prompt says so. `deno task test` stays green on Deno at
  every commit.
- **Runtime-neutral** means it runs unchanged on Deno 2 and Node.js LTS: Web-standard APIs first, then
  `node:` built-ins. Never a `Deno.*` call in code you add, outside the adapters a prompt names.
- **Preact's public API only** in the page and island layer: `render`, `hydrate`, `h`, `Fragment`, the
  documented `options` hooks (`vnode`, `diffed`, `unmount`) and `preact-render-to-string`. Never a
  mangled internal (`__b`, `__k`, `__H`, `__c`…): that coupling is what pins Fresh to Preact 10.
- **Islands are marked by comment ranges** (#756 (E)(a)) and mount through `render()` (#760), so the DOM
  and its CSS do not change.
- **Fresh is replaced, never copied in whole** and never patched under `node_modules`. Its MIT code may
  be adapted only where a prompt names it, keeping its copyright notice in that file's header.
- **A new npm dependency** is an exact pin, the newest release at least 14 days old, under an MIT, Apache,
  BSD or ISC licence, recorded in `deno.json`'s `$comment` convention, with the lockfile change in the
  same commit.
- **No database change.** A prompt here never edits `supabase/migrations/`.

## Prompts

### RT10 — The renderer flips, client navigation moves, and Fresh leaves the tree

> **Status 2026-12-14:** open; step 1 landed (#761): under `own`, our client navigation runtime
> swaps the five Partials in place, walked per surface beside Fresh. Not runnable: the staging flip
> (step 2) waits on OPS7, the production flip on the owner, and step 3 on production
> running on "own". The owner ruled #760's three flags on 2026-12-14: the six serialisation deltas
> are accepted, own drops Fresh's ancestor stamping, and islands mount with `render()`, as Fresh
> does. On
> Node, 40 test files do not load because `fresh` is in their import graph (RT8, measured on Node
> 26.15 at `14420b81`); removing Fresh is what loads them, and `npm run test:unit` shows it.

```text
PROMPT RT10: Flip PAGE_RENDERER to "own" on staging and then production (still on Deno), move
Partials and f-client-nav onto our own client navigation, move the 114 "fresh" importers to
@projective/render, and remove Fresh and @fresh/plugin-vite from the repo.

ROLE: Framework engineer, with the owner for the production flip.

CONTEXT (measured at 30759819; client navigation as #761 built it):
  - Client navigation is built (#761): packages/render/core/navigation.ts, the pj:partial range,
    PartialHost (core/revive.ts) and the partial answer's X-Partial-Id state script. Under "own"
    the five Partials (home-body, settings-body, settings-header, wallet-body,
    catalogue-listing-body) swap in place, and apps/web/utils/client-nav.ts and partial-swap.ts
    steer either runtime unchanged. It keeps Fresh's wire names: ?fresh-partial, f-client-nav,
    the fClientNav history flag and data-frsh-key, which the runtime reads as a vnode key. Step 3
    may rename them, in one change with the runtime, the two seams and the catalogue's
    workspace-store.ts (it writes fClientNav: false entries); it never drops data-frsh-key.
    No e2e spec asserts a swap: #761 (D) walked each surface, and a staging walk repeats it.
  - 114 files import from "fresh" or "fresh/runtime" (re-measured at 8b306df6); vite.config.ts
    carries pinDenoRegistrySpecifiers() and dedupeFreshStaticAssets(), which exist only for Fresh.
  - RT9's layer (#760): packages/render (@projective/render), apps/web/server.ts (the server entry
    under "own") and the PAGE_RENDERER switch in vite.config.ts. Under "own" the app's fresh and
    fresh/runtime imports already resolve to the facade. deno task page:parity and deno task
    hydration:walk are the two checks; #760 (c) names what the walk finds today. The harness
    compares partial ranges in one form and ignores Fresh's frsh:key ranges, which own never
    writes (#761 (C)(6)). Whether head data-key retires with Partials (#760 (B)(1)) is step 3's
    call.

STEPS:
  2. Staging flip: deploy with PAGE_RENDERER "own"; RT9's parity harness and hydration walk on
     staging; the numbers (TTFB p50/p95 on five routes, JS bytes per route) next to Fresh's. Then
     ask the owner for the production flip; the rollback is a rebuild with "fresh".
  3. After production has run on "own" for the period the owner names: a codemod (re-run on the
     current tree just before committing) moves every "fresh" import to @projective/render; the
     switch, Fresh's plugin, the two Fresh-only vite.config.ts plugins and the fresh /
     @fresh/plugin-vite entries leave deno.json, deno.lock and RT4's alias contract. The
     package.json scripts dev, dev:mock, build and preview stop handing over to their deno task
     (RT8: package.json's "//" names them).

ACCEPTANCE: no "fresh" or "@fresh/" specifier left in the tree; deno task test green; e2e green;
the parity and hydration walks clean on staging and production.

SAME CHANGE: the root CLAUDE.md stack line ("Fresh 2.x + Vite") and §4's Fresh wording,
SYSTEM_ARCHITECTURE, ROUTING, guardrails, and every packages/ui and DESIGN_SYSTEM passage that
names Fresh.
```

### RT11 — The runtime cutover: Node serves production

> **Status 2026-12-15:** partly done. Steps 1 and 2 landed in `4d125390`: `deploy/server.node.ts`
> and `Dockerfile.node` (Node 26.15, `--permission`, production dependencies only), pinned by
> `scripts/deploy-image.test.ts`. Steps 3 to 5 are open and wait on RT10 and OPS7. RT8 met
> the env reader (`core/env.ts` reads `process.env` on Node) and the Node test lane: on Node 26.15
> every unit test file loads except Fresh's importers (RT10) and `kv.test.ts`, which reaches `Deno`
> at load (step 5). Five tests fail there on ICU alone: Node 26's ICU 78.3 (CLDR 48) writes en-GB
> compact figures in lower case (`12.4k`, `£1.2m`) and de-CH's group mark as `'`, where Deno 2.9.6
> and Node 22 (ICU 77.1) write `12.4K` and `’`. Pages render the same figures, so step 3 compares
> them.

```text
PROMPT RT11: Serve Projective on Node.js LTS: Hono as the server, serving /api (RT5) and pages
(RT9's layer), a Node image, a staging cutover with parity numbers, then production on the
owner's word.

ROLE: Platform engineer, with the owner for the hosted steps.

STEPS:
  3. Parity before cutover, Deno image against Node image on staging: TTFB p50/p95 on five routes,
     RPS, memory, JS bytes per route (budget:landing), Lighthouse on /, /explore and a profile.
     budget:landing's gzip figures read about 1% smaller on Node than on Deno for the same bytes
     (the runtimes' CompressionStream deflate differently; RT8 measured it): compare raw bytes
     across runtimes, and re-pin the app baseline on Node.
  4. Staging cutover by architecture/deployment-runbook.md, with the rollback drill: Dockerfile.node's
     image becomes the one artefact, and rolling back is redeploying the last Deno image's digest.
     Production only on the owner's word.
  5. Remove Deno: deno.json tasks, deno.lock, the allowlists, the Deno KV adapter
     (core/shared-store-deno-kv.ts and its branch in core/kv.ts, #757), the Deno test path in
     packages/testing (sourceModule's data: URL included), the Deno Worker half of RT7's seam, the Deno.Command half of
     scripts/script-runtime.ts's runCommand (#756 (E)(g)) and core/env.ts's Deno.env read; give
     the package.json scripts serve, check, lint and fmt:check their Node forms first; amend
     #512 (f). The Node image takes the names: Dockerfile.node becomes Dockerfile, with its build
     stage on the Node image (npm ci, npm run build, once RT10 gives build its Node form), and
     deploy/server.node.ts becomes deploy/server.ts.

SAME CHANGE: the root CLAUDE.md (stack line, Key Commands), guardrails, SYSTEM_ARCHITECTURE,
ROUTING, architecture/deployment-runbook.md; the readiness row RT1 opened flips to ✅.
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
  2. Upgrade under the dependency rules in "Track rules"; fix what breaks in the app, packages/ui and
     @projective/render.
  3. RT9's page parity harness (old Preact build against new) and the hydration walk; JS bytes
     per route before and after.

ACCEPTANCE: parity clean; deno task test or its Node successor green; e2e green; JS bytes per
route stated before and after.

SAME CHANGE: SYSTEM_ARCHITECTURE's stack versions; the deno.json $comment for each pin.
```
