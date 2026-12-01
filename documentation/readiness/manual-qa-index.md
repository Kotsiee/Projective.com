# Manual QA & UX test matrix: index

> Companion to [`manual-qa-test-matrix.csv`](manual-qa-test-matrix.csv) in this folder: 386 rows,
> one per end-to-end flow or edge case, for manual testing, behaviour assessment and design review.
> Built 2026-11-30 against `main` at `f7e00c49` plus the working tree, from
> [PRODUCT_SPEC.md](../business/PRODUCT_SPEC.md), [finance-model.md](../business/finance-model.md),
> [PRODUCT_MANAGEMENT.md](../PRODUCT_MANAGEMENT.md),
> [DESIGN_SYSTEM.md](../design-system/DESIGN_SYSTEM.md), [ROUTING.md](../architecture/ROUTING.md),
> [USER_FLOWS.md](USER_FLOWS.md) and the routes in `apps/web/routes`.
>
> **Where a row and a source doc disagree, the source doc wins** (root `CLAUDE.md` §0). Log the
> disagreement in column 12 rather than trusting the row.

## How to use it

1. Open the CSV in Excel (double-click) or Google Sheets (File > Import > Upload). It is pure ASCII,
   every field is quoted and multi-line cells use line breaks inside quotes, so it opens with no
   broken rows. Turn on Wrap text and freeze row 1.
2. Filter on **Domain** and **Build Status**. Rows run in domain order, and inside a domain from
   onboarding to setup, core flow, edge cases, then cancellation and disputes.
3. Fill the four blank columns: **Test Status** (`Pass` / `Fail` / `Blocked` / `Skip`), **Behavior
   Assessment**, **Design / UX Assessment** and **Required Changes / Notes**.
4. The last line of each Expected cell, `Ref:`, names the tracker row (`ID-`, `MK-`, `PJ-`, `MW-` in
   [USER_FLOWS.md](USER_FLOWS.md)) or the spec section that rules the flow. Text after `gap:` is a
   gap that is already known and tracked, so log it only if what you see differs.
5. The `UI-` rows are the `@projective/ui` merge gates (root `CLAUDE.md` §3). Apply them to every
   page you visit, and use them as the checklist for the Design / UX column.

## Build Status

| Value                    | Meaning                                                                                                                      | From USER_FLOWS.md                                                                                                                      |
| :----------------------- | :--------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| Built                    | The code path exists end to end on the live path.                                                                            | Done, and partial rows whose only gap is hardening, a hosted setting, out-of-app delivery (email, push) or a live walk not yet recorded |
| Built - Feature Flag Off | Built, but a switch keeps it off by default. Turn it on locally to test it.                                                  | Excluded or partial rows that say "switched off" or "behind a switch"                                                                   |
| Partial                  | A step the spec requires is missing, or a known defect breaks one of its rules.                                              | Partial rows with a missing step                                                                                                        |
| Not Built / Planned      | No door or UI, a placeholder, or ruled for later. The row records what the spec expects so a tester can confirm the absence. | Missing, and excluded rows that are planned                                                                                             |

Build Status describes the code, not whether the flow has been walked live. The `Ref` line says when
a live walk is still owed.

## Totals

| Built | Built - Feature Flag Off | Partial | Not Built / Planned | Total |
| ----: | -----------------------: | ------: | ------------------: | ----: |
|   331 |                       12 |      14 |                  29 |   386 |

## Domain index

| Domain                                   | IDs                   | Rows | Built | Flag off | Partial | Not built | Main entry points                                                      |
| :--------------------------------------- | :-------------------- | ---: | ----: | -------: | ------: | --------: | :--------------------------------------------------------------------- |
| Auth & Age Guardrails                    | `AUTH-01`-`AUTH-30`   |   30 |    25 |        1 |       2 |         2 | /join, /verify, /login, /forgot-password, Settings > Account           |
| Profiles & Onboarding                    | `PROF-01`-`PROF-26`   |   26 |    24 |        0 |       2 |         0 | /features, /pricing, /help, /home, /become-partner, /[handle]          |
| Discovery & Search                       | `DISC-01`-`DISC-16`   |   16 |    13 |        1 |       2 |         0 | /, /explore, /view/:id, /saved, /share/[slug]                          |
| Projects & Ticketing                     | `PROJ-01`-`PROJ-42`   |   42 |    38 |        0 |       1 |         3 | /projects, /projects/:slug/{details,board,timeline,submissions}        |
| Hiring & Proposals                       | `HIRE-01`-`HIRE-22`   |   22 |    18 |        4 |       0 |         0 | /view/:id?intent=apply, /projects/:slug/members, /invite/:token        |
| Teams & Micro-Agencies                   | `TEAM-01`-`TEAM-21`   |   21 |    20 |        0 |       0 |         1 | /teams/create, /teams/:h/{payouts,channels,catalogue,settings}         |
| Businesses & Enterprise                  | `BIZ-01`-`BIZ-25`     |   25 |    17 |        0 |       1 |         7 | /businesses/create, /businesses/:h/{finance,spend,billing,talent}      |
| Sessions & Calendar                      | `SESS-01`-`SESS-38`   |   38 |    35 |        0 |       0 |         3 | /calendar, /rsvp/[token], /meet/:roomSlug, session workspace           |
| Digital Marketplace & Checkout           | `MKT-01`-`MKT-34`     |   34 |    30 |        2 |       1 |         1 | /catalogue, /view/:id, /checkout -> details -> payment -> confirmation |
| Wallets, Escrow & Payouts                | `FIN-01`-`FIN-31`     |   31 |    26 |        2 |       0 |         3 | /wallet, /settings/verification, /pricing, ticket funding              |
| Disputes & Fair Exit                     | `DISP-01`-`DISP-13`   |   13 |    12 |        0 |       0 |         1 | FairExitDialog, DisputeCaseDialog, /admin/disputes                     |
| Messaging & Notifications                | `COMM-01`-`COMM-24`   |   24 |    21 |        0 |       2 |         1 | /messages, project rooms, /notifications, /exit                        |
| Files & Inspector                        | `FILE-01`-`FILE-13`   |   13 |    10 |        1 |       0 |         2 | /files, /inspect/[fileSlug], Settings > Integrations                   |
| Legal, Compliance & Privacy              | `LEGAL-01`-`LEGAL-13` |   13 |     9 |        1 |       1 |         2 | /legal, /legal/workspace, /legal/verify, Settings > Account            |
| Settings & Screen Sharing                | `SET-01`-`SET-14`     |   14 |    12 |        0 |       1 |         1 | /settings, /settings/[section]                                         |
| Settings & Screen Sharing (design gates) | `UI-01`-`UI-11`       |   11 |    11 |        0 |       0 |         0 | Every surface (design-system merge gates)                              |
| Operator / Admin                         | `OPS-01`-`OPS-13`     |   13 |    10 |        0 |       1 |         2 | /admin/{ledger,disputes,reports,two-step}                              |

## Test environment

- **Database.** `deno task db:reset`, then `deno task dev` with the `*_BACKEND_LIVE` gates on. The
  local database is shared with other sessions, so say when you reset it. Never use the hosted
  database for any row that backdates data.
- **Personas.** Sign in as the seed personas in [Seed.md §Sign-in](../database/Seed.md#sign-in),
  which gives each one's role, plan, KYC/KYB and wallet state and the shared password. Rows name
  them by username: `noor`, `theo` (clients), `marisdelacroix`, `juno`, `renkoda`, `chloewinters`
  (freelancers), `kwamemensah` (North Loop), `saoirsebyrne` (Studio Fern), `priyaraman` /
  `hannahcole` (Helia Finance), `danielokafor` / `miguelsantos` (Atlas Labs, the warned client) and
  `rosalindqvist` (the operator). [Seed.md §Checkout states](../database/Seed.md#checkout-states)
  lists the seeded baskets and promo codes.
- **Minors.** No 13-17 persona is seeded. Sign one up at `/join` with a real date of birth. The Dev
  Context Switcher's age override (`pj.dev.age`) previews the interface only; the server rules from
  the stored date of birth.
- **Sign-in.** Since Decision #447 every local sign-in passes a Turnstile check. `.env.local` needs
  the always-pass test keys from `.env.example`, and you sign in through the real `/login` page.
- **Mail.** Local mail lands in the Supabase mail catcher (Inbucket / Mailpit, by default
  `http://127.0.0.1:54324`). Nothing is sent from a hosted environment yet (CD2).
- **Stripe.** Use test mode only. Cards: `4242 4242 4242 4242` (success), `4000 0025 0000 3155` (3-D
  Secure), `4000 0000 0000 0002` (decline), `4000 0000 0000 0259` (dispute). Forward the signed test
  webhooks to the app. Payouts, Connect and Identity use Stripe's test data.
- **Time-based rows** (claim TTL, ghosting, 48-hour windows, 7-day pending, prepaid TTL,
  spend-approval expiry): backdate the row in the local database, then wait for the 15-minute (or
  hourly) sweep or trigger it.
- **Dev Context Switcher** (`apps/web/features/devtools`) previews UI states such as workload,
  auto-fund mode, the session cancel window and settings attention. It changes what the interface
  shows, not what the server allows.

## Switches that are off by default

| Switch                                                   | What it gates                                                                                               |
| :------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------- |
| `EMBEDDINGS_ENABLED` (env)                               | The semantic re-rank and the Similar rail                                                                   |
| `proposal_allowance_enforced`, `footprint_caps_enforced` | The proposal allowance, the buffer, team pools and storage quota. They are metered today and refuse nothing |
| `project_invite_mail_enabled`                            | Email invitations to a project                                                                              |
| `sale_grants_enabled`                                    | Request to Sell and the client's royalty                                                                    |
| `tax_collection_enabled`                                 | Tax at checkout and on orders                                                                               |
| `aml_safety_hold_enabled`                                | The 72-hour Safety Hold on withdrawals                                                                      |
| Pay-in currency (#435), Convert (DB18, #586)             | Paying in the buyer's own currency, and converting between wallets                                          |
| `AUTH_SSO_ENABLED` (env)                                 | Enterprise SSO                                                                                              |

Rows marked Built - Feature Flag Off:

- `AUTH-30` Enterprise SSO
- `DISC-06` Semantic re-rank & 'Similar' rail
- `HIRE-04` Weekly proposal allowance
- `HIRE-05` Rolling 10-hour buffer
- `HIRE-06` Team proposal pools
- `HIRE-13` Email invitation to an address with no account
- `MKT-13` Request to Sell & client royalty (0-50%)
- `MKT-29` Pay in the buyer's own currency
- `FIN-21` AML Safety Hold (72h)
- `FIN-24` Convert between currencies (FX quote)
- `FILE-04` Storage quota
- `LEGAL-11` Tax at checkout (VAT, reverse charge, US sales tax)

## Known gaps that hold many rows back (don't log these as new)

- Email, push and SMS reach nobody from a hosted environment. Notices are in-app only (PRD-E4 to E9,
  CD2).
- Malware scanning needs its node in a hosted environment (PRD-D3).
- There is no step-up (a fresh second-factor code) before money or ownership moves (MFA2, PRD-C17).
- Zoom, Microsoft Teams / Outlook and a live Google run are unproven on real provider accounts
  (#386, #392).
- Locally the Web Risk key is refused, so every link reads "not checked" and opens through `/exit`.

## Tracker drift found while building this (flagged, not fixed)

- USER_FLOWS **MW-61** says moderation R1-R5 has not started. R1 (`ops.reports`, `00f8e1f9`) and R3
  (the `/admin/reports` desk with penalties, `6542cf55`, #632) are on `main`, so the `OPS` report
  rows are marked Built.
- The report entry points on messages and files (T&S R2) are uncommitted in the working tree at the
  time of writing, so "Report a message or file" is marked Partial.
- **ID-45** (screen sharing) is missing in the tracker. The engine is built and the switch is not,
  so the matrix splits it: the switch is Partial, the chord is Not Built, the obscure tiers are
  Built.
- **ID-50** says uploads have no malware scan, while **PJ-56** and **PJ-63** say every upload is
  scanned since SN1 (#621). One of them is stale.

Rows marked Partial:

- `AUTH-07` Enterprise multi-step signup
- `AUTH-29` Legacy auth aliases
- `PROF-07` Feedback board: suggest, vote, follow
- `PROF-24` CREATE mastery specialisation
- `DISC-07` Personalised rails & context affinity
- `DISC-08` Standing & Reliability in discovery
- `PROJ-20` Move a ticket (drag, menus, drop refusals)
- `BIZ-19` Business settings: visibility, archive, restore
- `MKT-33` Product review presentation
- `COMM-15` Protected-phase PII masking
- `COMM-17` Report a message or file
- `LEGAL-12` Seller tax documents
- `SET-12` Screen sharing mode switch
- `OPS-12` Feedback board status moves

Rows marked Not Built / Planned:

- `AUTH-16` 72h withdrawal hold after a two-step reset
- `AUTH-17` Step-up before money & ownership moves
- `PROJ-19` Round Robin, Parallel Stream, Global Workload Kanban
- `PROJ-34` Workload report: 'keep' answer & moderator verdict
- `PROJ-37` Change a due date by agreement
- `TEAM-21` Team verification, analytics & Standing modules
- `BIZ-18` A business buys a One-Off or Task service
- `BIZ-20` Business analytics, Standing & Projects modules
- `BIZ-21` Departmental isolation & project Sets
- `BIZ-22` Enterprise console & departmental controls
- `BIZ-23` Enterprise KYB & vault money
- `BIZ-24` Cross-department invoicing & negotiated rates
- `BIZ-25` Adult proxy for minors in a business
- `SESS-25` Join a cohort that has started (continuous enrolment)
- `SESS-30` Provider reads a booking's intake answers
- `SESS-38` A group cohort completes after its last sitting
- `MKT-34` Asset protection, takedown & copyright report
- `FIN-20` Instant payouts
- `FIN-28` Pots & reserves
- `FIN-29` Income Smoother
- `DISP-13` Contest a workload verdict
- `COMM-24` SMS notifications
- `FILE-12` Dropbox, OneDrive, Frame.io connectors
- `FILE-13` File grants respect blocks
- `LEGAL-07` Audit packs
- `LEGAL-13` No marketing email or non-essential cookies under 16
- `SET-13` Screen sharing chord Ctrl/Cmd+Shift+S
- `OPS-11` Contact request triage
- `OPS-13` Operator metrics & provisioning
