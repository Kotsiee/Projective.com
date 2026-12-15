# Audits

What the 2026-10 and 2026-11 audits found and is still open, one file per track. An audit evaluates;
it does not bind. The rules it measures against live in [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md),
[`SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md) and
[`DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md).

| File | Covers | Cited as | Rulings |
| :-- | :-- | :-- | :-- |
| [`finance.md`](finance.md) | The `finance.*` schema and its definers, the Stripe layer, currency and FX, checkout, and the `/wallet` pages | FA, FCA, FDD | #337, #343, #423 |
| [`subscriptions.md`](subscriptions.md) | The plan ladder, the entitlement resolver and its switches, the agency mechanics, and `/pricing` | SBP-A, SA (in the rulings table only) | #252 |
| [`projects.md`](projects.md) | The three project types, stages, tickets, the claim protocol, Workload Intensity, the Chain Reaction, Fair Exit and the Submissions explorer | PMA, DL | #338, #344 |
| [`scheduling.md`](scheduling.md) | The `scheduling` schema, the booking gate, the reschedule engine, the session money path, the conferencing and calendar integrations, and their surfaces | SCA, SDG | #343, #383 |
| [`identity.md`](identity.md) | Sign-up and sign-in, the acting-context engine, personas, `/settings`, and the team and business console with its permission engine | IWA, IDG | #336, #344, #382 |
| [`comms.md`](comms.md) | Messaging and the inbox, the notification engine, file storage and streaming, and discovery search | CAS | #339 |
| [`trust-safety.md`](trust-safety.md) | The contact-leakage pipeline, two-zone moderation, malware scanning, and the grants, policies and triggers of `comms`, `files`, `search` and `ops` | SEC | #340, #345 |
| [`optimization.md`](optimization.md) | Duplicated UI, business logic duplicated between client and server, and database round trips and caching | RED, ADC, MOD | #341, #404 |
| [`rulings.md`](rulings.md) | The owner's answers to every question the audits raised | FQ, FQ Part C, "ruling M1" | #336–#341, #343 |

## Working with an audit

- **A finding closes in the change that fixes it.** Delete its row and add its ID to the file's
  "Closed" list. Never keep a row to say it is done.
- **A new finding** gets the next free ID of its series, in the section it belongs to.
- **Line numbers are from 2026-10 and 2026-11.** Grep before you trust one.
- **A § cited beside an audit in code or a decision row** is the full audit's own section. Each file's
  header names the `git show` that reads it.
- **Status words:** `Open → <prompt>` · `Open (no prompt)` · `Partly fixed (what)` ·
  `Ruled → <ruling>` · `Planned` (ruled not to build now) · `Unverified`. 🧑 waits on the owner, ⚖️
  on counsel.

## Short names

**Migrations.** One or two letters and a number is a migration file: the number is the end of its
prefix under `supabase/migrations/`. `T17` is `00000017_tables_finance.sql`, `F1240` is
`00001240_functions_finance_money_movement.sql`, `TR1850` a trigger file, `P2013` a policy file,
`G2510` a grant file, `I4004` an index file, `S5060` a seed, `V3002` a view, `RT2600` the Realtime
publication. (`S1155` in finance is `F1155`.)

| Short | Means |
| :-- | :-- |
| PS · SA · DS · PM · FM | `PRODUCT_SPEC.md` · `SYSTEM_ARCHITECTURE.md` · `DESIGN_SYSTEM.md` · `PRODUCT_MANAGEMENT.md` · `finance-model.md` |
| EPI | [`architecture/external-providers.md`](../architecture/external-providers.md) |
| FBP · SBP · PMBP · SCHBP · IBP | `build-prompts/` finance · subscriptions · projects · scheduling · identity |
| COMMS or `M·` · TRUST or `T·` · OPT or `O·` | `build-prompts/` comms · trust-safety · optimization |
| `svc/` · `types/` · `ui/` · `feat/` | `packages/backend/services/` · `packages/types/` · `packages/ui/` · `apps/web/features/` |
| `wlt/` · `cko/` · `F/` · `R/` | `apps/web/features/` wallet · checkout · projects · `apps/web/routes/(dashboard)/projects/` |
| `msg/` · `files/` · `media/` · `explore/` · `search/` | the sibling folders of `packages/backend/services/` |
| CBS · PBS | `svc/finance/CheckoutBackendService.ts` · `svc/finance/PaymentBackendService.ts` (in `projects.md`, PBS is `ProjectBackendService.ts`) |
| ABS · LW | `svc/auth/AuthBackendService.ts` · `svc/projects/live-writes.ts` |
| `coord.ts` | `packages/types/scheduling/coordination.ts` |
