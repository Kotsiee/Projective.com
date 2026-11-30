# Legal & Compliance Build Prompts — closing PRODUCTION_READINESS §M

> **Status: WORK ORDERS, not binding.** Claude Code prompts that take
> [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) §M (Legal & compliance) to 100%, and with it
> the "Legal, IP & compliance" flows of [USER_FLOWS.md](USER_FLOWS.md) (MW-55 – MW-58), ID-11 and
> PRD-A4. The rulings it builds on are the legal library's (#270), the AML posture (#336 I1) and
> checkout tax (#490).
>
> **Verified against code 2026-11-23 at `f2e25929`.** 3 open, 7 done (§0 ledger).
> Runnable now: LG5 (LG4 landed, #643), then LG8 in the same session (#626); both take the finance
> SQL lane's turn when it has a slot.
>
> **This file holds open work only.** A session that runs a prompt prunes it here when it finishes
> (§1's closing duty; [`build-prompts.md`](../reference/build-prompts.md) §2).

**Rollup, not restatement.** Three rows already have owners elsewhere, and this file links to them:

- PRD-M3's hosted half is [OPERATIONS_BUILD_PROMPTS.md](OPERATIONS_BUILD_PROMPTS.md) **OPS7**.
- PRD-M5's checkout and invoice half is [MARKETPLACE_BUILD_PROMPTS.md](MARKETPLACE_BUILD_PROMPTS.md)
  **CK4** (#490): built, switch off (#544).
- PRD-M6's dormant programme is
  [IDENTITY_BUILD_PROMPTS.md](../architecture/IDENTITY_BUILD_PROMPTS.md) **X2**.

No work order covers the rest: the counsel-ready library behind PRD-M1, the chain of title behind
PRD-M4 (and PRD-A4), the seller tax documents, the AML signals and tax on the platform's own fees.
Those get the prompts here, **LG0–LG9** (§3). ⚖️ items are built behind a switch that stays off; no
agent turns one on, and no agent sets `reviewedAt`.

---

## 0. Map, run order and stops

### 0.0 Done

A landed prompt gets its row here.

| ID  | What landed                                                                                | Commit     | Text at    |
| :-- | :----------------------------------------------------------------------------------------- | :--------- | :--------- |
| LG0 | The unbuilt IP workspace's three addresses answer 404 (owner ruling 2026-11-23), PRD-A4 ✅ | `d4dd7749` | `6621eeeb` |
| LG2 | The counsel brief: FOUNDER_QUESTIONNAIRE Part E with the sign-off runbook (#528); E.1.7 filled from LG1's drift table (#531) | `b3148e47`, `9325e5df` | `dea66769` |
| LG6 | Stripe first (#527): the operator seller tax-report CSV over the ledger, a private residence certificate shown to one client, finance-model §9 corrected | `6e7487ea` | `a3a1ace4` |
| LG3 | The first paid claim asks for the IP Transfer Deed and the first funding (every client door, card included) for the Escrow Terms, once per version (#534): `org.fn_require_legal_acceptance`, surfaces `claim` and `fund`, `CommitAcceptanceDialog` in four hosts; new PRD-M10 (checkout and an owner's assignment) | `9329d713` | `86843081` |
| LG1 | The eight legal drafts say what the product does: every newest draft corrected and the Cookie Policy matched to what the code stores (#531); a Copyright & Notice Policy and Marketplace Licence Terms (#540); the Privacy Policy names the AML monitoring signals and their basis, landed with LG7 (#529). Stop (b), the controller's identity, stays yours (§0.4) | `9325e5df`, `23d6adb9`, `9329d713` | `99eb8b9f` |
| LG7 | AML monitoring signals at the money doors (a round trip at funding and release, rapid churn at withdrawal), read by operators on `/admin/ledger`; the 72-hour Safety Hold built, off (#529); the page check: an operator reads each kind at 1440 and 390 px, a member gets 404 | `9329d713`, `db47ac37` | `db47ac37^` |
| LG4 | A signed transfer record once a ticket escrow's money has finally cleared (#530, #643): `projects.ip_transfer_deeds` requested in the clearing transaction (one PERFORM in each of `fn_mature_pending_releases` and the zero-day `fn_wallet_credit_pending`), the `legal-issue-deeds` job hashing the stored bytes and signing RFC 8785 JSON with Ed25519, a door that checks it against the database; `/legal/workspace`, `/transfers`, PDF, signed JSON, `/legal/verify`, `/api/legal/transfer-keys` | `8b7b3381` | `8b7b3381^` |

### 0.1 Row → work order

| Row    | Gate | Crit     | Work order                           | The row flips when                                                                                                                                                           |
| :----- | :--- | :------- | :----------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PRD-M1 | PROD | Critical | LG1 (landed, §0.0) → ⚖️ counsel → you       | ✅ only when a human sets `reviewedAt` on every current version after counsel signs off, and the reconstructed 1.0 baselines are gone (#270 (b)). No agent sets `reviewedAt` |
| PRD-M2 | PROD | Critical | — (✅, AU1 #446; LG3 landed, §0.0)   | — (LG3 extended it to the IP Transfer Deed and the Escrow Terms at first commit, #534; the gaps it found are PRD-M10)                                                     |
| PRD-M3 | PROD | Normal   | OPS7 (OPERATIONS)                    | ✅ when `account-data-exports` returns a 2xx from the hosted scheduler                                                                                                       |
| PRD-M4 | PROD | High     | LG3, LG4 (landed) → **LG5**          | 🟡 now (LG4 landed, #643; your signing key per environment) · ✅ on LG5 (audit packs)                                                                                         |
| PRD-M5 | PROD | High     | CK4 (#544) + LG6 (landed, §0.0)     | 🟡 now: CK4 built with its switch off · ✅ when counsel confirms the obligations and its switch is on in the target environment                                       |
| PRD-M6 | PROD | Normal   | LG7 (landed, §0.0) + X2 | ✅ (LG7's page check ran 2026-11-30: an operator reads the signals on `/admin/ledger` and a member gets 404); X2's dormant programme stays ⚖️ |
| PRD-M9 | PROD | Normal   | — (🧑 #529 (d))                      | ✅ when a card and payout-bank fingerprint is captured and a second-account round trip records a signal; needs its own decision row first                                    |
| PRD-M7 | PROD | High     | **LG8** (CK4 landed, #544)          | 🟡 when built behind `platform_fee_tax_enabled` (off) · ✅ when counsel confirms and the switch is on                                                                        |
| PRD-A4 | UAT  | Normal   | LG0 (landed, §0.0)                   | ✅ when no placeholder is reachable. It stayed ✅: LG4 opened two (#643), LG5 opens the third                                                                                    |

**USER_FLOWS rows that move:**

| Flow  | Crit     | Moves                                                                                                          |
| :---- | :------- | :------------------------------------------------------------------------------------------------------------- |
| ID-11 | Critical | 🟡 → ✅ with PRD-M1                                                                                            |
| MW-55 | Normal   | 🟡 now (LG4 landed, #643: the workspace and its transfers page) · ✅ on LG5                                    |
| MW-56 | High     | 🟡 now (LG4 landed, #643) · ✅ once the IP Transfer Deed's text is counsel-reviewed (PRD-M1)                   |
| MW-57 | High     | 🟡 now (CK4 built, switch off, #544; LG6 landed) · ✅ when the switch is on                                 |
| MW-58 | Normal   | ✅ on LG7 (landed, §0.0; its page check ran 2026-11-30); the reporting programme stays dormant by ruling |

### 0.2 Findings the prompts rely on (checked 2026-11-19, still true at `f2e25929`)

These facts shape the prompts. Each prompt re-verifies the ones it relies on.

1. **The Escrow Terms and the deed are accepted at first commit (LG3, #534).** The Terms link both
   (`features/legal/core/content/terms.ts:42-44, 172-183`). `org.legal_document_versions` allows them
   beside the sign-up documents and `org.legal_acceptance_surface` has `claim` and `fund`: a maker's
   first paid claim and a payer's first funding record one row each, once per version
   (`org.fn_require_legal_acceptance`). Checkout and an owner's assignment are not asked (PRD-M10).
2. **A copyright assignment needs the assignor's signature.** In the UK an assignment is effective
   only "in writing signed by or on behalf of the assignor" (CDPA 1988 s.90(3)); future copyright
   can be assigned in advance (s.91). The US rule is the same (17 U.S.C. §204(a)). PRODUCT_SPEC
   §Identity, Taxes & Compliance 4 has **Projective** sign the deed, while §18 and over (rule 1) has
   the adult party "sign IP transfer deeds". Whether the sign-up acceptance of the Terms is that
   signature is for counsel (FOUNDER_QUESTIONNAIRE Part E2.16). LG3 records the maker's own
   acceptance of the deed at the first paid claim (#534).
3. **"Deed" is a legal term of art.** In English law a deed has execution formalities (LP(MP)A 1989
   s.1) that a click cannot meet. An assignment needs only a signed writing. Counsel may prefer
   another name. Code keeps "deed" (the spec's word) until counsel rules, and the UI label follows
   that ruling.
4. **File hashes come from the browser.** `files.items.content_hash` is computed client-side and may
   be a sampled digest (`00000010_tables_files.sql:130-140`). A transfer record must hash the stored
   bytes on the server.
5. **Escrow releases per ticket and matures later.** `finance.fn_release_ticket_escrow`
   (`00001200:1341`) moves money to `finance.pending_releases`, and `fn_mature_pending_releases`
   (`00001240:2611`) credits it 7 days later. Submissions belong to a ticket
   (`projects.stage_submissions.ticket_id`, `projects.submission_files`). The deed text says
   ownership passes when escrow is "finally released".
6. **The tax section is written for a US platform.** PRODUCT_SPEC §Identity, Taxes & Compliance 2
   promises 1099-K / 1099-NEC and W-9 collection. The platform account is GB (#423 (B)), on Connect
   Express (#125), and finance-model §9 says "Stripe issues 1099/local tax forms per jurisdiction".
   Nobody has checked that for a GB platform. Seller reporting under the UK platform-operator rules
   (2023 regulations) and EU DAC7 appears only in the retention table (FOUNDER_QUESTIONNAIRE I1).
7. **The library matches the product (#531).** LG1 corrected every newest draft and settled #270
   (c), (d), (e), (g) and (o); newsletter consent and the AML monitoring signals (#529) are in the
   Privacy Policy. #496's notice regime is in the Copyright & Notice Policy as the platform runs it
   today, and the Marketplace Licence Terms leave #493's royalty to counsel (#540; E2.10, E2.14).
   Still uncovered: #270 (h)'s data controller identity (stop (b)) and #270 (f). The open rows are
   FOUNDER_QUESTIONNAIRE E.1.7.
8. **No cancellation-right step at checkout.** Nothing in `features/checkout` or the legal content
   mentions a consumer's statutory right to cancel. Since #488, `/checkout/payment` shows
   `DeliveryTermsNotice` for a basket that delivers files: a notice and an unticked box before Pay,
   which speak of a refund, not of the right to cancel. Nothing covers services or sessions. This is
   a candidate gap for counsel (FOUNDER_QUESTIONNAIRE Part E2.11, E2.12), not a row yet.

### 0.3 Run order

| Wave | Content / docs lane | SQL lane (serial)                                                                        | App lane                 | Waits for                                                                                       |
| :--- | :------------------ | :--------------------------------------------------------------------------------------- | :----------------------- | :---------------------------------------------------------------------------------------------- |
| 1    | — (LG1 landed, §0.0)                 | —                                                                                        | —                        | —                                                                  |
| 2    | —                   | LG3, LG4 (landed, §0.0) → **LG5**                                                        | (LG5's UI half)          | LG5 after LG4 (landed, #643); counsel rules text                                                |
| 3    | —                   | LG7 (landed, §0.0)                                                                       | — (LG6 landed, §0.0)     | —                                                                                               |
| 4    | —                   | **LG8**, in Queue M after CK4; in the LG4/LG5 session, after LG5 (#626)                   | —                        | CK4 (landed, #544)                                                                              |
| Last | **LG9**             | —                                                                                        | —                        | Everything above that can land                                                                  |

**Hot files.** LG5 edits `00002510` (one writer across all tracks) and `00005060` (jobs: one
writer); LG4 did the same and added one enqueue line to each of two money doors in `00001240` (landed,
#643). LG8 edits `00000017`. All three take the finance SQL lane (FINANCE_BUILD_PROMPTS.md §0).

**§M score projection** (weights: Critical 3 · High 2 · Normal 1; total 14):

| After                               | Score | Rows that flip |
| :---------------------------------- | ----: | :------------- |
| Today                               |   25% | —              |
| Wave 1                              |   25% | (PRD-A4 in §A) |
| Wave 2                              |   39% | M4             |
| Wave 3 (with CK4 built, switch off) |   54% | M6; M5 → 🟡    |
| Wave 4                              |   61% | M7 → 🟡        |
| OPS7 on staging                     |   64% | M3             |
| Counsel signs the library           |   86% | M1             |
| Counsel confirms tax; switches on   |  100% | M5, M7         |

### 0.4 Human stops and actions on this path

**Decisions** (each prompt states the options and the recommendation):

1. **LG0:** ruled 2026-11-23 (owner): the unbuilt IP workspace's addresses answer 404, not a 308 to
   `/legal`. Landed (§0.0).
2. **LG1 (ruled 2026-11-23, #540):** both recommended documents were added, a Copyright & Notice
   Policy and Marketplace Licence Terms. A Data Processing Addendum with a sub-processor list waits
   until the first business client asks for one; sellers' tax duty stays in the Terms.
3. **LG1 stop (b) (🖊 yours alone; LG1 itself landed, §0.0):** the data controller's identity:
   legal name, company number, registered address, ICO registration number and the
   data-protection contact. No agent invents them.
4. **LG3 (⚖️):** ruled A (owner, 2026-11-23, #534): the maker accepts the IP Transfer Deed and the
   payer the Escrow Terms once per version, at the first paid claim or the first funding. Landed
   (§0.0). Counsel may still say the Terms' links are enough (E2.16), which makes the ask
   unnecessary, not wrong.
5. **LG4:** ruled (#530), every recommendation taken; built (#643, §0.0):
   - (a) a record issues at maturity, one per ticket escrow, and never for money that went back;
   - (b) no record on a Fair Exit; what happens to its IP is counsel's (⚖️, E2.18);
   - (c) a platform Ed25519 signature over RFC 8785 JSON, with a key id and published keys;
   - (d) "deed" in code, "Transfer record" in the UI until counsel rules (⚖️, E2.17);
   - (e) a public check that answers only "valid, issued <date>" or "not valid";
   - (f) every IP setting issues a record, which names the setting;
   - (g) LG4 builds after FINANCE DB6 (landed, #532), LG2's brief and LG3.
6. **LG5:** ruled (#530): A. The client party gets the whole project, with every consolidated
   invoice that carries a line for it. A payee gets their own records, the agreements they are party
   to and their own payout statement, never a client invoice. An operator produces either through an
   audited door.
7. **LG6:** ruled (#527 (D)): A, Stripe first, and landed (§0.0). It has no switch: an operator
   read and a seller's own upload change no legal posture. The US framing is #527 (A), for counsel.
8. **LG7:** ruled (#529): (a) A, Identity X2 builds only the dormant programme; (b) the dials as
   proposed (finance-model §13.1); (c) the Safety Hold ships switched off; (d) A, nothing new is
   captured and the second-account gap is PRD-M9. Landed, with its page check (§0.0).
9. **LG8:** ruled A (owner, 2026-11-30, #626): the platform's own fees are tax-inclusive, so "flat
   5%" stays true and no payout, preview or claim changes. LG8 builds in the LG4/LG5 session, after
   LG5. Counsel and an accountant still answer the place of supply, the registrations and the reverse
   charge (E2.23); the statement's supplier details wait for decision 3 (LG1 (b)).
10. **#531 (A) and (B), found by LG1, ruled 2026-11-23:** card processing costs are absorbed at
    launch, and PRODUCT_SPEC §Dispute Resolution marks stage-work disputes **Not built yet**
    (USER_FLOWS PJ-43 tracks the build).

**Actions:**

- **⚖️ Counsel:** the library sign-off and every item in LG2's brief (FOUNDER_QUESTIONNAIRE Part E).
- **You, after counsel signs a document:** run LG2's sign-off runbook (Part E.4): set `reviewedAt`,
  remove the reconstructed baselines, mark material versions. That is the only route to PRD-M1 ✅.
- **You:** the switches (`tax_collection_enabled`, LG7's Safety Hold, LG8's) in each hosted
  environment, once counsel has answered. No agent turns a ⚖️ switch on.
- **You:** generate LG4's signing key (`LEGAL_DEED_SIGNING_KEY`; `.env.example` has a one-line
  generator) and put it in each environment's secrets, with `LEGAL_CRON_SECRET` and its Vault copy
  (`deno task cron:vault`). No agent sees the private key. Until then the job issues nothing.

---

## 1. Headers

### 1.1 Standard header — paste above every LG prompt

```text
You are working in the Projective monorepo (Deno 2.x; apps/web Fresh 2 + Vite + Preact islands
with @preact/signals; packages/ui the pure-CSS BEM design system @projective/ui; packages/types
the Zod SSOT @projective/types; packages/backend fat services @server/services/*;
supabase/migrations Postgres with RLS everywhere; Supabase Auth (GoTrue)).

Before writing code:
  1. Read the root CLAUDE.md and every sub-directory CLAUDE.md on the paths you touch (always
     documentation/CLAUDE.md; documentation/database/CLAUDE.md when SQL changes;
     packages/ui/CLAUDE.md for UI), then documentation/reference/guardrails.md and
     documentation/reference/pr-checklist.md.
  2. Read the documentation/readiness/PRODUCTION_READINESS.md §M rows and the USER_FLOWS.md rows
     your prompt names, and documentation/readiness/LEGAL_COMPLIANCE_BUILD_PROMPTS.md §0 (run
     order, file locks, stops). If you touch 00001240 or 00000017, also read
     documentation/architecture/FINANCE_BUILD_PROMPTS.md §0: its finance SQL lane decides when
     you run.
  3. Grep documentation/reference/decisions/README.md for the surface you touch and read the
     decision files it names. If a decision already rules the behaviour you are about to change,
     stop and ask me.
  4. The CONTEXT below was verified at the commit it names. Re-check every file:line against the
     current tree before relying on it; another track may have landed since. Report any premise
     that no longer holds in your final message; never work around it silently.

Hard rules (merge gates; reject your own diff if any fails):
  - Migrations are consolidated and EDITED IN PLACE (vvvvtooo_type_purpose.sql); never an ALTER
    patch or a "fix" file. Each statement in its category file (0 tables · 1 functions · 2
    policies/grants: 00002500 schema grants, 00002510 function grants, 00002520 table grants · 3
    views · 4 indexes · 5 seed). The Additive Rule: no dropped table, column or FK without my OK.
  - SECURITY DEFINER functions pin search_path = '' and schema-qualify every name. RLS stays on.
    A signed-in request runs under the user's JWT; the service role only before a session exists
    or inside a definer/cron door.
  - Thin routes (HTTP parse + Zod + auth guard); logic in packages/backend/services/* returning
    ServiceResult<T> (Decision #10). Islands never import Supabase or @server/*; they fetch
    /api/* through their feature's client service.
  - A schema or RPC-contract change lands with its Zod schema, the backend mapper and
    documentation/database/* in the same change; a route or URL change with ROUTING.md; an env
    key with SYSTEM_ARCHITECTURE.md §Environment Variable Contract and .env.example (XXXX-XXXX
    placeholders, never a real value).
  - Signal-first state; no useState; useEffect only for browser APIs. Token-only pure CSS + BEM.
    Path aliases only; JSDoc on exports; // #region blocks; no meta-comments.
  - A NEW contradiction between source docs: do not pick a side; add a decision row (newest
    decisions-*.md + README index line; re-check the next free number right before writing) and
    ask me.
  - 🧑 STOP or DECISION: stop at the named step, put the options and your recommendation to me,
    and build nothing that depends on the answer until I give it. ⚖️: build behind a param or
    flag that stays off; never switch it on. No agent sets reviewedAt.

Verification: reproduce the defect first (a failing probe or test), then fix.
  SQL: rollback-safe probes under supabase/probes/ (BEGIN … ROLLBACK); `deno task test:probes`;
  `deno task db:reset` is standing-approved but announce it to concurrent sessions; finish with
  your own clean `deno task test:probes:fresh`.
  Always: `deno task check`, `deno task lint`, `deno task test:unit`, and `deno fmt` on the files
  you touched only (never a directory). Compare any red unit test with main before calling it
  yours (theme-engine failures are pre-existing, Decisions #96 (a) and #157 (m)).
  UI-visible changes: `deno task dev`, sign in as the seeded personas
  (documentation/database/Seed.md), capture 1440 and 390 px.
This checkout may be shared with other sessions: never switch branch, never stash, stage only
your own hunks. Commit on the branch you were given. Do not push or open a PR unless I ask.

READINESS (Decision #444): in the same change, update documentation/readiness/
PRODUCTION_READINESS.md: the row(s) given under your prompt — status, and evidence naming your
commit and decision; recompute §M's line and the three tier rows of the Scoreboard (score =
Σ weight × credit / Σ weight; ✅ 1 · 🟡 0.5 · ❌ 0; Critical 3 · High 2 · Normal 1; ⏸ rows
excluded); add one line to §Score history. Update USER_FLOWS.md the same way if a flow's status
changes. Use 🟡 when a hosted or human step is left, and name it; never flip a row on a test you
did not run. A gap you find and do not fix gets a new row at the end of its area, never silence.

When you finish, do the closing duty (documentation/reference/build-prompts.md §2) in the same
commit as the work:
  - In documentation/readiness/LEGAL_COMPLIANCE_BUILD_PROMPTS.md: a done prompt leaves the file.
    Delete its section and add its row to §0's Done ledger (ID · what landed · commit · text at
    <commit>^). A partly done prompt keeps only its open steps, with their numbers unchanged,
    under one rewritten Status line. A ruled 🧑 stop becomes the ruled step, with its decision
    number.
  - Treat any step you built for another prompt the same way, in the file that holds it.
  - Run git grep -n "<ID>" documentation/ and update every place that still calls it open: the
    PRODUCTION_READINESS / USER_FLOWS Track cells, the audit's Status column, other prompts' waits,
    and this file's row in documentation/reference/build-prompts.md §3.
  - If the file has no prompts left, delete it, log it in build-prompts.md §4 and repoint its links.
```

### 1.2 CK4, OPS7 and X2

Run them from their own files, with their own headers: CK4 in
[MARKETPLACE_BUILD_PROMPTS.md](MARKETPLACE_BUILD_PROMPTS.md), OPS7 in
[OPERATIONS_BUILD_PROMPTS.md](OPERATIONS_BUILD_PROMPTS.md) §2, X2 in
[IDENTITY_BUILD_PROMPTS.md](../architecture/IDENTITY_BUILD_PROMPTS.md). Their rows here: CK4 narrows
PRD-M5 (with LG6 landed, MW-57 moves with CK4), OPS7 flips PRD-M3, X2 shares PRD-M6 with LG7.

---

## 2. Other files' prompts

This section held deltas onto CK4, OPS7 and X2. On 2026-11-23 CK4's moved into CK4 itself, OPS7's
said nothing new, and X2's went to IDENTITY. Nothing is left here.

---

## 3. New prompts

### LG5 — Audit packs

> **Status 2026-11-30:** open and runnable: its stop is ruled (#530) and LG4 has landed (#643). The
> client party's capability is LG4's, `manage_projects`; the manifest is signed with LG4's key
> (`parseSigningKey`, `transfer-record-signing.ts`); the job shares `LEGAL_CRON_SECRET`.

PRD-M4 → ✅, MW-55 → ✅.

```text
PROMPT LG5: A project's audit pack: its agreements, invoices and transfer records in one signed
bundle, built in the background and downloaded through a short-lived link

ROLE: Full-stack engineer. SQL lane (00002510, 00005060), after LG4.

CONTEXT (verified at 197b0d0c; re-check every line):
  - PRODUCT_SPEC §Identity, Taxes & Compliance 4: "all contracts, invoices, and IP deeds in a
    single, verified bundle", for a dispute or an acquisition.
  - The data export (#450) already does this shape: a request door (recent sign-in, one open,
    one a day), the account-data-exports job (routes/api/user/cron/data-exports.ts,
    DataExportBackendService.ts) writing a ZIP to a service-only bucket, and a 7-day per-read
    link. Reuse the pattern and its helpers; don't fork them.
  - Contents to gather: LG4's records (PDF + JSON); each party's legal acceptances
    (org.legal_acceptances, LG3's if any); the project's NDA document if one is set
    (projects.nda_document_id); the invoices and receipts for the project's money (finance; the
    consolidated invoice PDF); the project's IP setting history if it is stored.
  - A consolidated invoice spans many stages and projects (finance.invoices.project_stage_id
    is nullable; its line items point at escrows), so no invoice belongs to one project.

RULED (Decision #530, A): the client party (a person, or a business member holding the
capability you name) gets the whole project, with every consolidated invoice that carries a
line for the project's escrows, whole. A payee gets their own transfer records, the agreements
they are party to and a statement of their own payouts on the project, never a client invoice
or another payee's payout. An operator may produce either for a dispute, through an audited
door.

STEPS:
  1. Red: probes that a payee's pack never contains a client invoice or another payee's
     payout; that the client's holds every invoice with a line for the project; that a 13–17
     account and a stranger are refused.
  2. The request door and the job, on #450's pattern. The ZIP holds a manifest.json listing
     every file with its SHA-256, and the manifest is signed with LG4's key, so the bundle is
     "verified".
  3. /legal/workspace/audit-packs: request, status, download. Undo LG0 for this page.

ACCEPTANCE: a seeded client downloads a pack whose manifest verifies and whose hashes match
its files; a payee's pack holds only their own material; the probes are green; screenshots at
1440 and 390 px.
SAME CHANGE: documentation/database/*; ROUTING.md; SYSTEM_ARCHITECTURE §Scheduled jobs;
PRODUCT_SPEC (the rule on who gets which pack); the decision row.
```

Readiness rows (§1.1): **PRD-M4** → ✅; **MW-55** → ✅.

### LG8 — Tax on the platform's own fees

> **Status 2026-11-30:** open; its stop is ruled A, tax-inclusive (#626). It builds in the LG4/LG5
> session after LG5, once the finance SQL lane has a slot (MARKETPLACE CK4 has landed, #544, switch
> off).

PRD-M7 → 🟡.

```text
PROMPT LG8: The platform's own fees carry their tax: a tax line on each fee, and a monthly fee
statement per payer, behind a switch that stays off

ROLE: Payments engineer. Queue M (00000017, the fee lines), after CK4. MR8a/MR8b have landed
(#607): a fee line that moves money posts its journal entry (finance-model.md §6).

CONTEXT (verified at 197b0d0c; re-check every line):
  - #490 (a): the 5% stage-completion fee (kept by transferring less), the marketplace
    commission and a `buyer_added` fee are supplies Projective itself makes, and nothing
    charges, records or invoices tax on them. CK4 taxes the buyer's order only.
  - The fee is "a flat 5%; it never tapers, and no plan buys a lower one" (root CLAUDE.md,
    finance-model.md). The landing's claims gate (#281) holds every figure on / and /features.
  - CK4's Stripe Tax engine is the calculation to reuse: `calculateTax` in
    `packages/backend/services/finance/checkout-tax.ts` (#544), the platform's one Stripe Tax call.
    Stripe Tax is active on the test account since CK4's acceptance (#641: head office GB;
    registrations GB, IE OSS non-Union, US WA).

RULED (Decision #626, owner, A): the fee is tax-inclusive. The 5% stays 5%; where Projective
must charge tax on it, the tax is inside it, so no payout, preview or claim changes and the
statement shows the tax part. ⚖️ Counsel and an accountant still confirm Projective's place of
supply, its registrations, and whether a business payer's reverse charge applies (E2.23). The
statement's supplier details (legal name, VAT number) wait for LG1 (b), the owner's; until then
it says they are pending.

STEPS (for A):
  1. Red: a unit test that, with the switch on, a GB consumer freelancer's 5% fee on a £100
     release records a tax part inside the £5, and the payout is unchanged; with it off,
     nothing changes.
  2. Each fee ledger row gains its tax amount, rate and jurisdiction (integer minor units, in
     place, through the money doors), computed through CK4's service function for a fee line.
  3. A monthly fee statement per payer (PDF, under Wallet's statements), listing each fee and
     its tax part, with Projective's details as the supplier (LG1 (b)).
  4. Behind `platform_fee_tax_enabled` (a platform param, off).

ACCEPTANCE: with the switch off, every money test and probe passes unchanged. With it on, in
test mode, a GB consumer, an EU business with a VAT ID and a US freelancer each get the tax
Stripe returns, recorded and shown. finance_invariants.sql passes.
SAME CHANGE: finance-model.md (the fee's tax treatment, marked "Not switched on");
PRODUCT_SPEC; documentation/database/finance/*; Zod; the decision row.
```

Readiness rows (§1.1): **PRD-M7** → 🟡 (✅ when counsel confirms and the switch is on).

### LG9 — Close §M (last)

> **Status 2026-11-23:** open; runs last.

```text
PROMPT LG9: Re-verify every §M row and the five legal flows against HEAD, re-score, and hand off

ROLE: Readiness steward. Docs only.

STEPS:
  1. For PRD-M1 – M7, PRD-A4, ID-11 and MW-55 – MW-58: re-check the evidence at HEAD. Name the
     commit that closed each one, or say what is left and who holds it (counsel, a switch, a
     hosted step).
  2. Recompute §M's line and the three tier rows of PRODUCTION_READINESS's Scoreboard and of
     USER_FLOWS's Scoreboard and cluster line; add one §Score history line in each file; bump
     **Last verified**.
  3. Update this file's §0: every landed LG prompt sits in §0.0's ledger with its commit, and
     §0.1 names what each open row still waits for.

ACCEPTANCE: every number recomputes from the rows; no row cites a prompt that did not land.
```

Readiness rows (§1.1): all §M rows, as found.
