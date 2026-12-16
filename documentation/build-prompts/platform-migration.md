# Platform migration build prompts

Moves Projective off Deno onto Node.js LTS. Hono owns serving, middleware and `/api`, and the page
and island layer is our own (`packages/render`), written against Preact's public API. Decision #756,
with #757, #758, #760, #761 and #766. Read [`HEADER.md`](HEADER.md) first.

**The rule every prompt here keeps.** Until RT11 production runs on Deno. Each prompt lands a change
that ships on Deno and changes no behaviour a user, a test or a probe can see. A prompt that cannot
keep that rule stops and asks the owner.

## Order and waits

| Prompt | Holds | Waits for |
| :-- | :-- | :-- |
| **RT11** | `deploy/`, the Dockerfiles, `deno.json` tasks, the runbook | OPERATIONS OPS7's hosted half (OPS7b) |
| **RT12** | `preact`, `@preact/signals`, `preact-render-to-string` | Nothing. Never in the same release as RT11 |

RT11 changes nothing that ships to the browser: islands and `packages/ui` runtime code call no Deno
API.

## Stops

1. **RT11, the runtime cutover.** Staging first, with the owner, through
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
  mangled internal (`__b`, `__k`, `__H`, `__c`…): that coupling is what pinned Fresh to Preact 10.
- **Islands are marked by comment ranges** (#756 (E)(a)) and mount through `render()` (#760), so the DOM
  and its CSS do not change.
- **Fresh's code stays out.** The one file adapted from it, `packages/render/core/serialize.ts`, keeps
  its MIT notice.
- **A new npm dependency** is an exact pin, the newest release at least 14 days old, under an MIT, Apache,
  BSD or ISC licence, recorded in `deno.json`'s `$comment` convention, with the lockfile change in the
  same commit.
- **No database change.** A prompt here never edits `supabase/migrations/`.

## Prompts

### RT11 — The runtime cutover: Node serves production

> **Status 2026-12-15:** partly done. Steps 1 and 2 landed in `4d125390`: `deploy/server.node.ts`
> and `Dockerfile.node` (Node 26.15, `--permission`, production dependencies only), pinned by
> `scripts/deploy-image.test.ts`. Steps 3 to 5 are open and wait on OPS7b. RT8 met
> the env reader (`core/env.ts` reads `process.env` on Node) and the Node test lane: on Node 26.15
> every unit test file loads except `kv.test.ts`, which reaches `Deno` at load (step 5). Five tests
> fail there and not on Deno, on ICU alone: Node 26's ICU 78.3 (CLDR 48) writes en-GB
> compact figures in lower case (`12.4k`, `£1.2m`) and de-CH's group mark as `'`, where Deno 2.9.6
> and Node 22 (ICU 77.1) write `12.4K` and `’`. Pages render the same figures, so step 3 compares
> them.

```text
PROMPT RT11: Serve Projective on Node.js LTS: Hono as the server, serving /api (RT5) and pages
(RT9's layer), a Node image, a staging cutover with parity numbers, then production on the
owner's word.

ROLE: Platform engineer, with the owner for the hosted steps.

STEPS:
  3. The page layer on a real host first: RT10 removed Fresh on local evidence only (#766 (B)), so on
     staging ask every page route for its status and markup, see that the islands mount on
     hydration:walk's ten routes, and that the five Partials swap. page:parity and hydration:walk
     take a local address only. Then parity before cutover, Deno image against Node image on
     staging: TTFB p50/p95 on five routes, RPS, memory, JS bytes per route (budget:landing),
     Lighthouse on /, /explore and a profile.
     budget:landing's gzip figures read about 1% smaller on Node than on Deno for the same bytes
     (the runtimes' CompressionStream deflate differently; RT8 measured it): compare raw bytes
     across runtimes, and re-pin the app baseline on Node.
  4. Staging cutover by architecture/deployment-runbook.md, with the rollback drill: Dockerfile.node's
     image becomes the one artefact, and rolling back is redeploying the last Deno image's digest.
     Production only on the owner's word.
  5. Remove Deno: deno.json tasks, deno.lock, the allowlists, the Deno KV adapter
     (core/shared-store-deno-kv.ts and its branch in core/kv.ts, #757), the Deno test path in
     packages/testing (sourceModule's data: URL included), the Deno Worker half of RT7's seam, the
     Deno.Command half of scripts/script-runtime.ts's runCommand (#756 (E)(g)), the deno serve that
     scripts/page-parity.ts starts, and core/env.ts's Deno.env read; give the package.json
     scripts serve, check, lint and fmt:check their Node forms first; amend #512 (f). The Node image
     takes the names: Dockerfile.node becomes Dockerfile, with its build stage on the Node image
     (npm ci, npm run build), and deploy/server.node.ts becomes deploy/server.ts.

SAME CHANGE: the root CLAUDE.md (stack line, Key Commands), guardrails, SYSTEM_ARCHITECTURE,
ROUTING, architecture/deployment-runbook.md; the readiness row RT1 opened flips to ✅.
```

### RT12 — Preact 11

> **Status 2026-12-15:** open; runnable. Never in the same release as RT11.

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
  3. `deno task page:parity` (a base saved before the upgrade) and `deno task hydration:walk`; JS bytes
     per route before and after.

ACCEPTANCE: parity clean; deno task test or its Node successor green; e2e green; JS bytes per
route stated before and after.

SAME CHANGE: SYSTEM_ARCHITECTURE's stack versions; the deno.json $comment for each pin.
```
