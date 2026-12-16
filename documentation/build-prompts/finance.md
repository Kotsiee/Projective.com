# Finance build prompts

The finance engine, the Stripe rails, `/wallet` and `/checkout`. Evidence:
[`audits/finance.md`](../audits/finance.md) (FA, FCA `N*`, FDD `X*` and `D-*`). Rulings: Decision
#337, and #764 for pricing. Readiness: PRODUCTION_READINESS §F. Read [`HEADER.md`](HEADER.md) first.

## The finance SQL lane

One finance SQL prompt runs at a time, because nearly all of them share `00001240`, `00001210`,
`00001200`, `00000017`, `00002510` or `00005060`. A second SQL session may run beside it only from
another track, on disjoint migration files. A money prompt from any other track takes a turn here,
and this order wins on a conflict.

| Lane | Next |
| :-- | :-- |
| SQL (serial) | **E3** (a probe; no migration) |
| App | **E1** → **E2** (after every UI prompt) |
| Last | **MR9** re-scores §F → **Z1** sweeps the docs |

The journal touches every money definer (#607), so every money prompt from here on posts its own
entry in the same change ([`finance-model.md`](../business/finance-model.md) §6).

## Stops

No 🧑 is open in this file. **⚖️ ruled, pending counsel** (one brief:
[`counsel-brief.md`](../readiness/counsel-brief.md) Part D, #473):

- **M2, safeguarding:** how long escrow may sit in the platform balance under Separate Charges &
  Transfers (PRD-F15). Nothing here builds on it.
- **M9:** a failed bank payout stays in the connected account's Stripe balance, as built (#202 (a)).
- **#435 (a):** whether converting a held balance is a regulated service. `fx_checkout_enabled` stays
  off (PRD-F18), and the own-wallet Convert is built behind it, locked (#586).

**Planned, no prompt:** the Income Smoother engine (ruling M6: a spec entry first), instant payouts
and maintenance cycles (ruling P3), and the wallet-plus-card split payment (CO17).

## Track rules

- A question still open stops at its 🧑 DECISION. A ruled rule that is not built is marked **Not built
  yet** or **Planned** in the spec; the change that builds it removes the marker.
- Every user-initiated money write passes `packages/backend/services/finance/money-gate.ts` first
  (`FINANCE_BACKEND_LIVE`, #497); `money-gate.gate.test.ts` fails on a door called around it.
- `supabase/probes/finance_invariants.sql` and `conservation_identity.sql` stay green.
- `finance.escrows.fx_*` stay (ruling Q0.2 (d)): since #435 a converted purchase writes them.
- Capability enforcement lives in the SQL door (`fn_has_vault_capability`). The service mirrors it only
  to decide what to **offer**.
- Read-only Stripe calls with the `.env.local` **test** key only where the prompt says so. Use the
  `stripe:stripe-docs` skill for any Stripe API fact, and cite it.
- **The Wallet exception** (#122–#124, #152) licenses the hero aurora, the glass pills, the corner
  tools, the ruler, the sheet rim, the three popovers and the aurora violet of reserved funds (ruling
  E3 FA (l)), and nothing else. Every `backdrop-filter` sits on a `::before` underlay with an opaque
  `@supports` fallback.
- Button tiers: `<Button severity="accent" rounded>` marks every act that starts or commits a money
  flow (ruling E3 D-13). Configuration and authorisation commits stay tier 3.

## Readiness rows

| Row | Crit · Gate | Now | What is left |
| :-- | :-- | :-: | :-- |
| PRD-F7 | High · PROD | 🟡 | The owner enables the non-GBP settlement currencies in the Dashboard (#423 (B)) |
| PRD-F9 | High · PROD | 🟡 | A hosted send on both alert channels: `OPS_CRON_SECRET` in the hosted Vault and the two targets set |
| PRD-F15 | Critical · PROD | ❌ | ⚖️ Counsel and Stripe |
| PRD-F17 | Critical · PROD | 🟡 | The owner's live run of `stripe:preflight` on the production account |
| PRD-F21 | High · PROD | 🟡 | The FX provider's App ID, and the owner's choice of plan (#471, #573, #577) |
| PRD-F18, F19 | ⏸ | ⏸ | Not scored (#435, #343) |

## Prompts

### E1 — Money lifecycle E2E: hold → pending (7 days) → available → payout, and the rulings

```text
PROMPT E1: apps/web/tests/e2e/wallet.spec.ts — the money lifecycle, end to end

ROLE: QA engineer. Use the existing harness (package.json "test:e2e";
apps/web/tests/e2e/catalogue.spec.ts is the pattern: playwright-core, Chromium from
E2E_CHROMIUM or the Playwright cache, waitUntil "commit", hydration retries). Do NOT run
`playwright install`.

CONTEXT: verifies the finance track against the rulings it built: Decision #337, rulings M1, M3,
M5 (f), M6, M7, M8 and E3 D-13, and the readiness series end to end. Runs after the SQL lane
(through DB21 and MR3); UI3 (`e8b2ca49`) and UI5 (`6c7269c3`) are done. `npm run test:e2e` no longer names the deleted
landing-hero.spec.ts (PRD-K3, PROJECTS TK2, #557); `test:e2e:funding` and its
apps/web/tests/e2e/ticket-funding.spec.ts are the live-path pattern to copy (sign-in with a
business context switch, psql fixtures, the Stripe webhook forwarder).

FILES:
  - apps/web/tests/e2e/wallet.spec.ts (new); apps/web/tests/e2e/_finance-fixtures.ts (new:
    service-role helpers that run ONLY when SUPABASE_URL is localhost or 127.0.0.1, and refuse
    otherwise)
  - package.json (a test:e2e:wallet script with its line in "//scripts", mirroring test:e2e)
  - .claude/launch.json only if a dedicated port config is needed (name it web-wallet-e2e)

STEPS (seeded personas per documentation/database/Seed.md; the client pays, a payout-ready
freelancer is paid):
  1. Hold: the client funds a stage from the wallet (Fund → MoveDialog fund_escrow, a tier-1
     commit). Available drops by exactly the amount and an escrow is held (read through
     /api/wallet/overview, never the DB).
  2. Release: the client approves. The freelancer's credit shows as Pending, 7 days out (the
     Upcoming row and the ledger row's status Tag), net of ⌊amount × 500 / 10000⌋.
  3. Mature: the fixture backdates THAT pending_releases row's available_at to now() − 1 minute and
     calls finance.fn_mature_pending_releases() (service role, local only). Available rises and
     Pending falls by the same amount; the pot allocations (DB5) land.
  4. Payout: withdraw through the hero's Withdraw pill (MoveDialog withdraw), in Stripe test mode
     only (sk_test_ keys from .env.local; the harness refuses a live key). The payout row is pending
     and the ledger shows the debit; a signed test payout.paid event to
     /api/finance/webhooks/stripe (stripe.webhooks.generateTestHeaderString with the local whsec)
     settles it, and replaying it changes nothing.
  5. Negative paths: an unready freelancer sees the verification lock (the walletVerification
     axis); a foreign ?w= scope 303s with its notice; a spend-only team member never sees Review.
  6. Checkout: a capped promo from two browser contexts at once makes exactly one order (DB7); the
     same account's second use is refused before payment (DB19); a promo on a basket with a ticket
     line is refused before any PaymentIntent exists (SV4; check through the payments read, never
     Stripe); card pay in two tabs resumes the first payment (one charge).
  7. Currency: a user holding GBP and JPY wallets with display currency USD sees the hero total
     marked "≈" with its rate date, a stale rate marked as such, and JPY never silently missing
     (SV5, UI5).
  8. M3: while a release is Pending, a signed charge.dispute.created for its funding payment shows
     the payee's row On hold, and it does not mature; a won charge.dispute.closed returns it to
     Pending with its original date.
  9. M1: a product bought from an L1 seller credits the seller net of 8%, not 5%.
  10. M7: a bonus-bearing ticket holds amount + 10%; on-time work approved pays it; late work
      refunds it to the client, fee-free.
  11. M6: a threshold payout schedule runs once through its cron route (the local bearer) and makes
      one payout.
  12. D-13: the wallet lane shows exactly one amber control (Top up).
  13. Clean-up: everything runs on data the fixture creates (a fresh stage on a seeded project).
      The spec header says the suite writes to the shared local DB and must not run during a
      peer's db:reset.
  14. Readiness legs: an unclaimed service escrow refunds and pays nothing (MR1, #474); a brief's
      cancel settles its escrow first (MR2, #479); a silent client's delivery auto-approves
      (PM-GH1, landed: #599).

ACCEPTANCE: `npm run test:e2e:wallet` passes twice in a row after a fresh `npm run db:reset`
(announced to the other sessions first, like any reset).
SAME CHANGE: the package.json script with its "//scripts" line; no rule or schema changes here.
```

### E2 — Visual regression matrix: aurora hero, sheets, the modal stack, checkout

```text
PROMPT E2: Wallet and checkout snapshot matrix across devices, themes, contrast and motion

ROLE: QA engineer. Depends on UI1-UI6 (UI6 met, `05654653`) and E1's harness.

FILES: apps/web/tests/e2e/wallet-visual.spec.ts (new); baselines under
apps/web/tests/e2e/__snapshots__/wallet/ (committed PNGs, each under 300 KB); a package.json script
test:e2e:wallet-visual.

STEPS:
  1. Matrix: viewports 1440×900 (desktop), 900×1200 (tablet) and 390×844 (mobile; the sheet) × theme
     light/dark × contrast normal/high (documentElement data-contrast="high") × motion
     normal/reduced (data-motion="reduced" + emulateMedia reducedMotion). Pages: /wallet,
     /wallet/transactions, /wallet/analytics, /wallet/invoices, and the checkout basket, payment and
     confirmation pages.
  2. Determinism: freeze the aurora (data-aurora="static" through the walletAurora dev axis), freeze
     Date with page.clock, mask live figures derived from now() with a locator mask, and wait for
     document.fonts.ready.
  3. Modal states: open each dialog kind (Locked, Move top_up, Convert, Config recurring, Pots, an
     AddCard stub without Stripe Elements, Line, Approval, the analytics Expand) and snapshot it.
     Then replace one dialog with another and assert that exactly ONE element matches the Dialog
     scrim selector (no stacked scrims, §B.10.9) and that focus is inside the new dialog.
  4. States worth a baseline: the On hold figure, the failed-payout notice, the stale-rate mark.
  5. Gate assertions per page (not snapshots): at most one filled button per [data-region] (a tier-1
     + tier-2 pair allowed); no computed backdrop-filter outside the licensed selectors; no region
     background with alpha < 1 outside the hero; every element containing a digit is tabular-nums;
     hero ink contrast ≥ 4.5:1 sampled from computed colours over the static ground; the :active
     transform is a scale, and none under reduced motion; axe-core zero serious or critical; inputs
     ≥ 16px at 390.
  6. Threshold: maxDiffPixelRatio 0.002; the update flag documented in the spec header.

ACCEPTANCE: the matrix runs green; the suite fails if UI1's high-contrast block is reverted for a
moment (verify, then restore).
SAME CHANGE: the package.json script with its "//scripts" line; no rule or schema changes here.
```

### E3 — Paid consultations meet the finance contract (N2; SCH-WP6 landed, #581)

```text
PROMPT E3: Paid consultations meet the finance contract

ROLE: QA + payments engineer.

CONTEXT: FCA N2 (P0: paid calls are bookable and auto-confirmable unpaid, with no host payout-ready
check); FDD X2, D-2. Decision #343, ruling C1 (= #337 D-2): the paid flavour is off now
(build-prompts/scheduling.md SCH-WP2 interim), then Option C (SCH-WP6): one hidden Consultations
engagement per host on #211's 1-1 session rail, with the money held at request and refunded on
decline or expiry. Decision #337, ruling M4 (built, DB15): enabling paid calls needs a payout-ready host.
Build NONE of it here. This prompt checks FDD D-2's finance riders once SCH-WP6 has merged, and
sends any failure back to the scheduling track.

FILES: supabase/probes/paid_call_money.sql (new); one case in apps/web/tests/e2e/wallet.spec.ts if
E1 has landed.

STEPS (each an assertion in the probe):
  1. Interim: a paid request is refused paid_unavailable while the flavour is off.
  2. Hold at request: the requester's money leaves Available into a held escrow on the host's
     Consultations engagement; finance.escrows.project_stage_id stays NOT NULL (no Additive change).
  3. Decline or expiry: a full, fee-free refund, Available at once.
  4. Completion: settles as a 1-1 sitting — the 24 h review window, then 7 days Pending — at the
     PAYER's platform fee (#187), with no project or Standing effect beyond the session
     rail's.
  5. paid_enabled is still refused for an unready host (built by DB15).
  6. finance_invariants.sql and conservation_identity.sql hold after each step.

ACCEPTANCE: paid_call_money.sql passes after a fresh db:reset; any failure is reported against
SCH-WP6.

SQL SESSION: run probes with `npm run test:probes`; at most 2 SQL sessions at once on the one
local DB, on disjoint migration files, each reset announced first; finish with your own clean
`npm run test:probes:fresh`.
SAME CHANGE: none beyond the probe (no rule changes here).
```

### MR9 — Close §F: re-verify, re-score, hand off

```text
PROMPT MR9: Re-verify every §F row against the code, re-score, and list what only a human can
finish

ROLE: Readiness auditor. No code changes; only documentation/readiness/*, this file and the
decision log. Runs once at Wave 2's UAT checkpoint (step 1, UAT rows only) and again before Z1.

STEPS:
  1. For each PRD §F row (and at the Wave 2 UAT checkpoint, the UAT rows only): grep its evidence
     at HEAD, run the probes it names (npm run test:probes <name>) and finish with one clean
     npm run test:probes:fresh. Flip a status only with that evidence; correct any row a build
     session over-claimed.
  2. Recompute both scoreboards with the file's formula; bump
     **Last verified**; refresh the §Critical path lines for MVP, UAT and PROD.
  3. USER_FLOWS: re-verify MW-01, MW-11, MW-14, MW-16, MW-19, MW-27, MW-62, MK-09, MK-28, MK-31,
     PJ-31, PJ-41 and PJ-42, then re-score.
  4. In this file, do the closing duty for every prompt you find done and bring the "Readiness rows"
     table to the statuses you set.
  5. Final message: §F's score (old → new) and a table of what remains, with whose act it is:
     counsel (F15, M9, #435 (a)), the live Stripe run (F17), the hosted alert send (F9), hosted
     secrets (PRD-G6), and any 🧑 the owner deferred.
```

### Z1 — Finance docs sweep

```text
PROMPT Z1: Finance documentation sweep

ROLE: Documentation steward. Runs after every prompt above has merged, and after MR9's re-score
has decided the statuses: Z1 sweeps the docs; it does not score.

FILES: documentation/database/finance/*; business/finance-model.md and its parts; the finance part of
business/product-spec/; PRODUCT_MANAGEMENT.md §3.5 (fund state, deposit rule, payout schedule, pots,
checkout order and lines, spend approval); the stripe and env-contract parts of
architecture/system-architecture/; ROUTING.md (the wallet 303, /admin/ledger, checkout); the wallet
and buttons parts of design-system/; audits/finance.md; Decision #337's row.

STEPS:
  1. Rollup, not restatement (documentation/CLAUDE.md rule 2).
  2. grep every "**Not built yet**" and "**Planned**" that cites Decision #337: each one left names
     its open prompt or its Planned owner.
  3. audits/finance.md: re-check each "landed, not re-checked" ID against the code. Delete what is
     fixed and add its ID to "Closed"; keep what is open, with an owner.

ACCEPTANCE: every function, trigger, view and job named in the DB, SV and MR prompts (DONE.md names
where their text is) appears in documentation/database/finance/*; audits/finance.md has no unchecked
ID; every #337 ruling reads built, open with an owner, or Planned.
```
