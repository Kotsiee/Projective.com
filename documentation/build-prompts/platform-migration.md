# Platform migration build prompts

The last step of the platform move: Preact 11. Node.js serves the app, Hono owns serving, middleware
and `/api`, and the page and island layer is our own (`packages/render`), written against Preact's
public API (Decisions #756, #760, #761, #766, #768). Read [`HEADER.md`](HEADER.md) first.

## Order and waits

| Prompt | Holds | Waits for |
| :-- | :-- | :-- |
| **RT12** | `preact`, `@preact/signals`, `preact-render-to-string` | Nothing. Never in the same release as the move to Node.js (#768): the first hosted release runs without it |

## Track rules

- **Nothing a user can see changes** unless the prompt says so: no status code, header, body, cookie,
  redirect, cache key or timing bound. `npm run test` stays as green as it was at every commit.
- **Web-standard APIs first**, then `node:` built-ins.
- **Preact's public API only** in the page and island layer: `render`, `hydrate`, `h`, `Fragment`, the
  documented `options` hooks (`vnode`, `diffed`, `unmount`) and `preact-render-to-string`. Never a
  mangled internal (`__b`, `__k`, `__H`, `__c`…): that coupling is what pinned Fresh to Preact 10.
- **Islands are marked by comment ranges** (#756 (E)(a)) and mount through `render()` (#760), so the DOM
  and its CSS do not change.
- **Fresh's code stays out.** The one file adapted from it, `packages/render/core/serialize.ts`, keeps
  its MIT notice.
- **A new npm dependency** is an exact pin, the newest release at least 14 days old, under an MIT, Apache,
  BSD or ISC licence, with its reason in the root `package.json` `//dependencies` and the lockfile
  change in the same commit.
- **No database change.** A prompt here never edits `supabase/migrations/`.

## Prompts

### RT12 — Preact 11

> **Status 2026-12-16:** open; runnable. Never in the same release as the move to Node.js (#768).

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
  3. `npm run page:parity` (a base saved before the upgrade) and `npm run hydration:walk`; JS bytes
     per route before and after.

ACCEPTANCE: parity clean; npm run test green; e2e green; JS bytes per route stated before and after.

SAME CHANGE: SYSTEM_ARCHITECTURE's stack versions; each pin's line in package.json's
"//dependencies".
```
