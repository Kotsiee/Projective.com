# Prompt header: read this before running any build prompt

> Every prompt in this folder is run in its own fresh session. Paste this, with the ID and file
> filled in:
>
> ```text
> Read documentation/build-prompts/HEADER.md, then run prompt <ID> in
> documentation/build-prompts/<track>.md.
> ```
>
> The session reads this page, its track file's intro, waits, stops and rules, and then the prompt.
> A prompt for `Projective-Safety` uses the node header in [`trust-safety.md`](trust-safety.md)
> instead.

## 1. Before you write code

1. Read the root `CLAUDE.md` and every sub-directory `CLAUDE.md` on the paths you touch (always
   [`documentation/`](../CLAUDE.md); [`documentation/database/`](../database/CLAUDE.md) when SQL
   changes; `packages/ui/` when UI changes), then
   [`guardrails.md`](../reference/guardrails.md) and [`pr-checklist.md`](../reference/pr-checklist.md).
2. Read your track file's top half: what is waiting, which questions stop you, and its rules.
   If another session is writing one of your files, wait.
3. Read the evidence the prompt cites. A finding ID is a row of the track's audit in
   [`audits/`](../audits/README.md); a ruling is a row of
   [`audits/rulings.md`](../audits/rulings.md) or the OWNER RULINGS of the decision it names.
4. Grep [`decisions/README.md`](../reference/decisions/README.md) for the surface you touch and read
   the decision files it names. If a decision already rules the behaviour you are about to change,
   stop and ask me.
5. Read the spec part, the architecture part and `documentation/database/<schema>/` for the objects
   you change. [`documentation/README.md`](../README.md) says where each topic lives.
6. Re-check every premise, path and line number in the prompt against the current tree. A premise
   that no longer holds goes in your final message. Never work around it silently.

## 2. Merge gates

Reject your own diff if any of these fails. The full text is in
[`guardrails.md`](../reference/guardrails.md); this is what sessions have missed.

**Database**

- Migrations are **edited in place**, each statement in its category file. Never an `ALTER` patch or
  a "fix" file. Never drop a column or foreign key of escrows, wallets or stages, or any table,
  without my OK.
- A `SECURITY DEFINER` function pins `search_path = ''` and schema-qualifies every name. `EXECUTE`
  is deny-by-default in every schema (#477): grant a new function by name in `00002510`, to the
  narrowest role, or not at all.
- RLS stays on. A new write goes through a door, never a client policy. A signed-in request runs
  under the user's JWT; the service role is for definer, cron and webhook doors only.
- A job exists only as a row of `00005060` (#203). Its route checks its bearer in constant time and
  answers 404 otherwise.

**Money**

- Integer minor units; floor every cut; dust goes to a named sink. Every balance move goes through
  `finance.fn_wallet_credit`, `fn_wallet_debit` or `fn_wallet_credit_pending`, and every escrow
  through its finance door. Never `UPDATE` a wallet or an escrow.
- Every Stripe effect claims `finance.idempotency_keys` inside the same transaction. A new money
  flow adds its terms to `finance.v_conservation_identity` and posts its own journal entry.
- Never a live Stripe key. Never change a Stripe Dashboard setting, endpoint or object.

**Code**

- Thin routes (HTTP parse, Zod, auth guard) over fat services that return `ServiceResult<T>` (#10).
  Islands `fetch` `/api/*` and never import Supabase or `@server/*`.
- Signal-first state; no `useState`; `useEffect` only for browser or Stripe APIs.
- Path aliases only. Folders `components/ islands/ styles/ hooks/ wrappers/ types/ core/`, no
  `src/`. JSDoc on exports, `// #region` blocks, no meta-comments.
- Route slugs are prefixed and opaque; uuids do not route (#88). State that should be addressable is
  a URL, not a signal.
- A secret that reads `XXXX-XXXX` or has the wrong shape counts as absent. Committed files hold
  placeholders only.

**UI**

- Token-only pure CSS and strict BEM, with no inline `style=` except `styleVars()` from `packages/ui`
  (custom properties only). No card in a card. Metadata is inline `--text-secondary` text,
  never a tag. Changing figures are `tabular-nums`; every visible money figure is a `MoneyView`
  (#341 E2).
- One filled button per decision region (#157). Press feedback is `transform: scale()` only, removed
  under both reduced-motion channels. Focus rings stay off app-wide (#245 (a)): add none, remove
  none.
- A control that renders must do something. One whose engine is not running opens `LockedDialog`
  with its reason.
- One dialog at a time, replaced in place; a bottom sheet on mobile.

**Product**

- No bespoke statuses. Nothing is hard-deleted: archive, revoke or expire it.
- Every new simulatable axis gets its Dev Context Switcher control in the same change:
  `DevOverrides` and `DEV_DEFAULTS`, the `DevOption` list, the `DevContextPanel` control, and
  `reflect()` set **and** delete.
- **🧑 DECISION**: stop at that step, put the options and your recommendation to me, and build
  nothing that depends on the answer. Build the rest.
- **⚖️**: ruled, pending counsel. Build it behind a flag that stays off. Never switch one on.
- A **new** contradiction between source docs: do not pick a side. Add a decision row (the newest
  `decisions-*.md` and an index line; re-check the next free number right before you write) and ask
  me.

## 3. What lands in the same change

| You changed | Also update |
| :-- | :-- |
| A schema or RPC contract | Its Zod schema, the backend mapper and `documentation/database/<schema>/` |
| A business rule | `PRODUCT_SPEC.md`'s part; numbers in `finance-model.md`'s part |
| A lifecycle or state | `PRODUCT_MANAGEMENT.md` |
| A route or URL | `ROUTING.md`'s part |
| An env key | `architecture/system-architecture/env-contract.md`, `.env.example`, `env.ts` and `env-manifest.ts` |
| A scheduled job | `architecture/system-architecture/scheduled-jobs.md` |
| A `@projective/ui` component | The `DESIGN_SYSTEM.md` §C.1 roster |
| A rule marked **Not built yet** or **Planned** | Remove the marker |

## 4. Verify

1. Reproduce the defect first, with a failing probe or test. Then fix it.
2. **SQL.** There is one local database. At most two SQL sessions run at once, on disjoint migration
   files ([README §4](README.md)). Probes live in `supabase/probes/`, wrapped in `BEGIN … ROLLBACK`;
   only a concurrency probe commits, gated on `:{?disposable}`. `deno task db:reset` is
   standing-approved: announce it to the other sessions first. Iterate with `deno task test:probes`
   and finish with your own clean `deno task test:probes:fresh`.
3. `deno task check`, `deno task lint` and `deno task test:unit`. Compare a red test with `main`
   before calling it yours: some theme-engine failures are older than your change (#96 (a),
   #157 (m)).
4. `deno fmt` on the code files you touched, never a directory and never a document.
5. **UI.** `deno task dev` (restart it after editing `packages/*`), sign in as the seeded personas
   ([`Seed.md`](../database/Seed.md)), and capture 1440, 900 and 390 px in light, dark,
   `data-contrast="high"` and `data-motion="reduced"`.
6. This checkout is shared. Never switch branch, never stash, and stage only your own hunks. Docs are
   CRLF in the working tree: edit them with an editor tool, never `sed`. Commit on the branch you
   were given. Do not push or open a PR unless I ask.

## 5. Readiness

In the same change, update the rows your prompt names in
[`production-readiness.md`](../readiness/production-readiness.md) and
[`user-flows.md`](../readiness/user-flows.md): the status, and evidence naming your commit and
decision. Recompute the section line and the Scoreboard's tier rows (score = Σ weight × credit ÷
Σ weight; ✅ 1 · 🟡 0.5 · ❌ 0; Critical 3 · High 2 · Normal 1; ⏸ excluded).

- 🟡 while a hosted or human step is left, and name that step. Never flip a row on a test you did not
  run.
- A gap you find and do not fix gets a new row at the end of its section. Never silence.
- Other sessions edit both files: re-read right before you edit, and change only your rows and the
  totals.

## 6. Finish

Do the closing duty in [`README.md`](README.md) §2 in the same commit as the work. Then report what
you built, the rows you moved (old → new), every probe and test you ran with its result, and every
🧑 question still open.
