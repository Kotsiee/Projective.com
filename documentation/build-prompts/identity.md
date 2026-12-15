# Identity build prompts

Identity, privacy, workspaces, erasure and MFA. Evidence:
[`audits/identity.md`](../audits/identity.md) (`IW-*`, `K*`, `F*`) and SEC G16 in
[`audits/trust-safety.md`](../audits/trust-safety.md). Rulings: Decision #336 (I1–I4, S7, Q0.2).
Readiness: PRODUCTION_READINESS §C. Read [`HEADER.md`](HEADER.md) first.

## Order and waits

| Prompt | Lane | Waits for |
| :-- | :-- | :-- |
| **X2** | SQL | Nothing: its stop is ruled A (#529) |
| **X1** | docs | 🧑 it stops at once |
| **RLS1** | SQL, last of all | Every open FINANCE, PROJECTS and SCHEDULING SQL step, and OPTIMIZATION WP2 (`live-wallet.ts`). It breaks every invoker reader of other people's names, so those readers move first |
| **Z1** | docs | Every prompt above |

- One identity SQL session at a time.
- **The hosted auth runbook is the owner's, not a prompt.** `deno task auth:parity` and the runbook in
  [`security.md`](../architecture/system-architecture/security.md) are applied once per hosted
  environment (PRD-C13 to C16). No agent changes a hosted setting.
- **A new foreign key onto a person** must be classified in `supabase/probes/account_erasure_scope.sql`
  and `database/org/Functions.md` § Account lifecycle, and the erasure must reach it if it is ERASE.
  The probe fails otherwise.
- **One archive door is left, and it is FINANCE's:** `finance.settle_card_payment` (`00001230`) credits
  a team card top-up captured after the archive, where a business's is held for reconciliation
  (`business_archived`, #248 (k)). The team's twin needs its reconciliation code in the ops view, the
  refund door and `ledger-health.ts`.

## Stops

- 🧑 **X1:** when the verified-domain, SAML and JIT build starts. Recommended: when the first
  Enterprise customer asks.
- ⚖️ **Pending counsel:** I1's retention values (the dials are built, #620), the PITR statement and the
  legal hold's contents (#631), the AML posture (X2) and I4's minors proxy (built off, #611).

## Track rules

- **Age is derived** from `users_public.dob` at every call (`org.fn_age_years`, `fn_is_minor`,
  `fn_assert_adult`). Never store an age or trust a client flag. `fn_is_minor` fails closed: an
  identity with no profile row is not provably adult.
- **The acting context is a preference, never a grant.** No RLS policy reads JWT claims, and every
  write RPC re-checks `fn_member_can` or a current seat.
- Identity writes go through definer doors with an explicit grant in `00002510`. No client write policy
  on an `org` or `security` identity table. An `anon` grant joins `function_grants.sql`'s allowlist with
  a reason, and a definer that takes a user or actor uuid joins its reviewed list.
- Nothing is hard-deleted **except** what erasure must destroy by law (#156 (a)). Name each such
  `DELETE` in `database/*/Functions.md` with its retention class (finance-model §17).
- Legal copy in `features/legal/core/content/` stays a draft version pending legal review (#270).
- `/join` stays fixed, viewport-height and non-scrolling. `features/auth/styles/styles.gate.test.ts`
  polices the auth sheets.
- A dev override is honoured only when `DENO_ENV` is `development` by name.

## Readiness rows

| Row | Gate · Crit | Work order | Flips when |
| :-- | :-- | :-- | :-- |
| PRD-C13 | UAT · High | The owner: the hosted auth runbook (#465) | `auth:parity` is green against the hosted project |
| PRD-C14 | UAT · High | The owner | Parity green, and one dated live Google sign-in recorded |
| PRD-C15 | PROD · High | The owner | Parity green; the hosted widget, keys and secret set; a dated refused token, live |
| PRD-C16 | PROD · Normal | The owner | Parity green |
| PRD-C21 | PROD · Normal | RLS1 | RLS1 lands |
| PRD-C33, C35, C36 | — | None yet (C33: #482 (b)) | — |
| PRD-C42 | — | None: waits for an owner ruling | A payout schedule cannot be saved without a code |

## Prompts

### RLS1 — `org.users_public` rows follow profile visibility

```text
PROMPT RLS1: org.users_public rows follow profile visibility

ROLE: Postgres RLS engineer and backend-services engineer. SQL lane, LAST in the track.
⏳ the F, P and C SQL steps; RED WP2 (live-wallet.ts; F·SV5 merged, #588).

CONTEXT:
  Findings: IW-M13. The users_public SELECT policy admits every signed-in account to every row
  (00002010:10-13). So the names, handles, headlines and interests of PRIVATE profiles, minors'
  included, are enumerable. IW-C1's column half is already fixed (00002520).
  The rule restored: PRODUCT_SPEC's 13-17 rules 3 and 5, and SA:2788. No ruling is needed. It runs
  last because it breaks every invoker reader of other people's names.

FILES:
  - supabase/migrations/00002010_policies_org.sql: the policy at :10-13 becomes own row OR
    org.fn_profile_visible('user', user_id).
  - The invoker readers, each moved to a definer or onto org.get_party_cards (00001040:1067).
    Since #481 that card answers only people org.fn_party_visible admits (visible, or a shared
    conversation, notification, workspace or project), so a reader moved onto it inherits that
    rule: check that each surface's people share one of those contexts with the viewer.
    - org.view_business_staff (00003001:7);
    - projects.get_dashboard_projects (00001100:550);
    - catalogue.get_client_pipeline (00001170:1760);
    - finance.list_ledger (00001210:4024);
    - the service reads of other people's rows in packages/backend/services/**. Grep
      users_public: finance/live-wallet.ts and wallet-ledger.ts, messaging/live-*.ts,
      projects/live-*.ts, files/live-library.ts, explore/*, editorial,
      user/SettingsBackendService.ts, and others.
  - supabase/probes/users_public_rows.sql (new). Keep users_public_private_columns.sql green.
  - Docs: documentation/database/org/Policies.md, and Functions.md for each moved reader.

STEPS:
  1. Probe first. As an unrelated signed-in account, SELECT a private profile's row: 1 row today,
     0 after the change. The owner still reads their own, and fn_profile_visible's public and
     unlisted rules still hold.
  2. List every invoker read of another person's users_public row, in SQL and in TypeScript. Move
     each onto a definer projection that returns only the columns its surface shows; use party
     cards first.
  3. Flip the policy. Run every probe and the unit suites. Then walk the seeded personas through
     the wallet ledger, a project board, messaging, the business staff list and the client
     pipeline.

SQL SESSION RULES: run probes with `deno task test:probes`. At most 2 SQL sessions on the one
local DB at once, on disjoint migration files; announce each reset first. Finish with your own
clean `deno task test:probes:fresh`.

SAME CHANGE: migrations in place; database/org/Policies.md. Nothing else changes shape.

ACCEPTANCE:
  - users_public_rows.sql green, and every other probe green.
  - The persona walk shows every name it showed before.
  - `deno task test:probes` green; your own clean `deno task test:probes:fresh`.
```

### X1 — Verified domains, SAML and JIT seats; domain-colleague alerts

```text
PROMPT X1: Verified domains, SAML and JIT seats, and domain-colleague alerts (roadmap)

ROLE: Product architect. Docs only until the 🧑 stop is answered.

CONTEXT:
  Findings:
  - IW-H1 / K12: fixed by deletion on 2026-10-29.
  - IW-M11 / K8: the dead SSO control.
  - Audit §6.6: there is no domain table.
  Ruled (Decision #336, ruling S7):
  - (a) the alerts return later, on DNS-verified domains, with a free-mail denylist;
  - (b) the SSO roadmap is verified domains → SAML through GoTrue → JIT seats;
  - (c) on the Enterprise plan only.
  The plan table's "SAML/OIDC" means this roadmap, not OIDC first.

🧑 DECISION — STOP. Put this to me: when does the build start?
  Option A (recommended): when the first Enterprise customer asks. Supabase SSO needs a paid
  project tier and a registration per identity provider (`supabase sso add`). Build verified
  domains first, since they also unlock the alerts; then SAML; then JIT seats.
  Option B: build verified domains now, and SAML on demand.

SPEC TO RECORD (no code):
  - org.enterprise_domains (domain, txt token, verified_at, status), checked by a DNS TXT lookup,
    with a free-mail denylist.
  - An alert goes out only after the colleague confirms their address. It names no address and
    offers "invite your colleagues" instead.
  - SAML per verified domain, and a JIT seat into enterprise_members at a default role.
  - Every SSO identity still passes the DoB and profile step (IW-M11). Today callback.ts:67 routes
    a new SSO identity as provider "google" and never returns it to onboarding, so the JIT build
    must route it through /join completion.
  - All of it is gated by the Enterprise plan's entitlement (#252).
  Land these as **Planned** entries in PRODUCT_SPEC §Authentication, SYSTEM_ARCHITECTURE
  §Authentication, and the SSO row of finance-model §16.1 (already Planned). Check that they say
  exactly this, and no more.

ACCEPTANCE: the three docs agree, and no code changed.
```

### X2 — The AML-ready programme, dormant behind flags (⚖️)

> **Status 2026-11-23:** stop ruled **A** (Decision #529 (a)). The monitoring signals, their operator
> reader and the Safety Hold landed in LEGAL_COMPLIANCE LG7 (`9329d713`); X2 builds only the dormant
> programme, and is runnable.

```text
PROMPT X2: The AML-ready programme, dormant behind flags (roadmap; ⚖️)

ROLE: Compliance architect. SQL + docs.

CONTEXT: Ruled, pending counsel (Decision #336, ruling I1 ⚖️; PRODUCT_SPEC §Identity, Taxes &
Compliance 3 "Posture": the programme half is not built yet):
  - Projective operates as not AML-obliged, but every AML function, record and process exists and
    is deployable.
  - The data half runs from day one. The monitoring signals are built (LG7, Decision #529):
    finance.aml_signals (append-only, never visible to the subject, HOLD under erasure), read by
    operators through finance.read_aml_signals on /admin/ledger, and the Safety Hold in
    finance.begin_payout behind aml_safety_hold_enabled (off). ERA2 built the retention dials
    (#620); ERA4 built the AML-grade identity set, the legal hold (#631).
  - The programme half stays dormant behind flags: an MLRO role, a suspicious-activity review
    queue, regulator registration, and reporting exports.

STEPS (ruled, Decision #529 (a): LG7 built the signals, their reader and the hold; X2 builds only
the dormant programme):
  1. security.feature_flags aml.* = false, an operator role row for the MLRO, and a review-queue
     table over finance.aml_signals with no writer. Counsel's sign-off switches nothing on.

ACCEPTANCE: the flags exist and are false, the queue has no writer, and PRODUCT_SPEC's marker names
X2 as what builds the programme half.
```

### Z1 — Identity docs sweep

```text
PROMPT Z1: Identity documentation sweep

ROLE: Documentation steward. Runs after every prompt above has merged.

FILES: documentation/database/{org,security}/*; the accounts-and-settings and trust-and-compliance
parts of business/product-spec/; finance-model §17; PRODUCT_MANAGEMENT.md §3.5; the authentication,
security and env-contract parts of architecture/system-architecture/; ROUTING.md; DESIGN_SYSTEM.md
§C.1; audits/identity.md; the #336 row (each flag resolved, with its ruling and prompt) and #87 (b)
and (c), which OWN1 closed (96599cea).

STEPS:
  1. Rollup, not restatement (documentation/CLAUDE.md rule 2).
  2. audits/identity.md: re-check each "landed, not re-checked" ID against the code. Delete what is
     fixed and add its ID to "Closed"; keep what is open, with an owner.
  3. Every "Not built yet (Decision #336 …)" marker is gone, or names the prompt that still owes it.
     ⚖️ items stay marked pending counsel.

ACCEPTANCE: grep -rn "Decision #336" in documentation/business and PRODUCT_MANAGEMENT.md shows no
"Not built yet" without an owner; audits/identity.md has no unchecked ID.
```
