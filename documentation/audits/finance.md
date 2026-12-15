# Finance and ledger: open findings

> **Evaluation, not binding.** What the 2026-10 and 2026-11 audit of the `finance.*` schema and its definers, the Stripe layer, currency and FX, checkout, and the `/wallet` pages found and nobody has
> closed yet. Work orders: [`build-prompts/finance.md`](../build-prompts/finance.md).
> Rulings: #337, #343, #423, indexed in [`rulings.md`](rulings.md).
>
> Cited elsewhere as **FA, FCA, FDD**. Short names and file codes: [`README.md`](README.md). Findings: `L W E S K H A V R M Z C CO` and the design defects `D1`–`D30` (no hyphen); `N1`–`N37`; contradictions `X1`–`X24`; owner decisions `D-1`–`D-13` (hyphen). A ruling is always written "ruling M1".
>
> The full audit, with its evidence, option analyses and fixed findings: `git show d684ae86:documentation/architecture/FINANCE_AUDIT.md`.
> Section numbers below are that text's.

## Open findings

### 2.1 Decision table

| ID | Question | Ruling (FQ Part C) | Decision # | Status |
| :-- | :-- | :-- | :-- | :-- |
| D-2 | Paid consultations: money path and interim (X2, N2) | ruling C1 ⭐: paid calls off now, then Option C; rider 1 = ruling M4 | #343 D1; #337 | Partly fixed (interim: SCH-WP2 `6882e0be`; host gate: FBP DB15); Open → SCH-WP6, FBP E3; owner SCA |
| D-8 | Currency bundle (X21) | ruling M5: ⭐ (a)(d)(e)(f); ⭐ (b) with ✎ detection that only suggests a country and sets a guest's display currency; ✎ (c) build the disclosed-spread conversion now; 🧑 the margin value | #337; #54 (a) | (e) Fixed (FBP DB10 `f408e708`); (a) narrowed by #423; (f)'s feed and its vendor adapter built (#539, #573); (a), (b) Fixed (FBP DB9); (c) built, locked (FBP DB18, #586); (f)'s mark rendered (FBP UI5, `6c7269c3`); DB8 (#538) and SV5 (#588) done; Open → the App ID (human, #573) |
| D-9 | Spec promises with no build | ruling P3: (a) Build; (c), (d) Planned; (b) = ruling P1 | #337; #338 | (a) Open → build-prompts/projects.md; (b) Open → PM-WP4; (c), (d) Planned |
| D-10 | Automation that saves and never runs (X17) | ruling M6 ⭐: lock each control until its engine runs (schedules → pots → smoother); a pot is an earmark | #337 | Fixed for schedules and pots (FBP SV3 `fdeb3018`, DB4, DB5, UI3 `e8b2ca49`); smoother Planned |
| N1, A16, L8 | Scheduled jobs | ruling Q0.3 ⭐: N1's card-payment sweep, the approval expiry and the key sweep registered by the jobs session | #337 | Partly fixed (N1's sweep live; the two FBP DB3 jobs seeded dormant: `e18489d4`) |
| §10 | Factual doc sweep | ruling Q0.4 ⭐: doc halves applied in Wave 1.1; code-comment halves wait for Wave 2 | #337 | Partly fixed (§10) |

### 2.2 FA's flags (a)–(t), proposed 2026-10-17 as "Decision #251"

| Flag | Question (FA) | FA proposal | Now | Status |
| :-- | :-- | :-- | :-- | :-- |
| (j) | Income smoother has no PRODUCT_SPEC entry, yet enrolment is live | Owner ruling: spec it, or lock enrolment (D-10) | D-10 = ruling M6 | Partly fixed (locked: FBP SV3 `fdeb3018`); engine Planned |
| (t) | `promo_codes` comment (T17:833) claims a row lock; the `order_status` comment (`00000004:476`) justifies `awaiting_payment`/`invoiced`, which nothing writes; `PRODUCT_SPEC:1128` promises abandoned-basket reminders | Fix the code (CO6, CO13, CO15), then the comments agree | CO6 (DB7); CO13 → DB19; CO15 → SV4 | Partly fixed (CO6: FBP DB7 `24cbab02`; CO15's sweep: FBP SV4 `f691a0bb`); Open → FBP DB19; the nudge: built, off until counsel (MARKETPLACE CK5, #492) |

### 3.3 Missing / unimplemented

| Feature | Spec | Evidence of absence (10-29) | Status |
| :-- | :-- | :-- | :-- |
| Maintenance-cycle payouts, 48h negative confirmation, pre-authorisation 3 days ahead | FM §4, §8 | `projects.maintenance_contracts` table only; no function references it | Planned (ruling P3 (c)) |
| Instant payouts | FM §1.4, §13 | `instant_payout_fee_bp = 0`; schedules never run | Planned (ruling P3 (d)) |
| Live FX rate feed | FM §11 | Only `00005050` writes `fx_rates` | Partly fixed (#539: the door and the job; #573: the adapter); Open → the App ID (human) |
| Abandoned-basket nudge; stale `requires_payment` sweep | PRODUCT_SPEC §Notifications (`:1261`) | CO15 | Partly fixed (sweep: FBP SV4 `f691a0bb`); nudge: built, off until counsel (CK5, #492) |

### 5.1 Ledger invariants

| ID | Capability (spec) | Evidence | FA | Fix | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| L4 | No write bypasses the primitives | The only direct `UPDATE finance.wallets SET balance_cents` is in `simulate_wallet_transaction` (F1210:693, :726). It writes a matching ledger row plus `ledger_audit`, and is dev-only by grant (`00002510:918`). | ⚠️ deliberate | Keep it documented | Open (no prompt): deliberate; its rows get no conservation class (#423 (A)) |

### 5.4 Stripe Connect & fee

| ID | Check (spec) | Evidence | FA | Fix | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| S2 | Transfer at payout, idempotent (SA:2772) | `createTransfer` on withdrawal (`stripe-rails.ts:387-400`), with group `projective_payout_<id>` and an idempotency key. `source_transaction` is never set, so transfers draw on the platform's available balance. 10-29: and no settlement-currency handling (C17). | ✅ / ⚠️ | — | Open (no prompt); the currency half is C17 (FBP DB9) |
| S5 | Fee Collection wallet (`finance-model.md:203,260`) | Not built. The fee lives only in `escrows.platform_fee_cents` (and `orders.platform_fee_minor`). | 📄 #54(i), #187(b) | (D-5 B materialises it) | Planned (ruling M2 B); FM corrected (FA (i), Wave 1.1) |

### 5.6 Webhooks & idempotency

| ID | Check | Evidence | FA | Fix | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| H3 | Event coverage | 15 snapshot and 2 thin events are handled (`packages/types/finance/payments.ts:686-722`). **Missing:** `charge.refunded` (a refund made in the Dashboard is never ledgered), `charge.dispute.updated` (`under_review` is never set), `charge.dispute.funds_withdrawn` / `funds_reinstated`, `payout.canceled`, `transfer.updated`, `identity.verification_session.processing`, `v2.core.account[requirements].updated`. | ⚠️ | F1240 `record_charge_refunded`; F1230 `record_dispute_updated`; `payments.ts` `HANDLED_STRIPE_EVENTS` += `charge.refunded`, `charge.dispute.updated`, `payout.canceled`; `svc/stripe-webhook.ts`, PBS: `planStripeEvent` branches | Partly fixed (FBP DB2 `dd3986e5`: `charge.refunded`, `charge.dispute.updated`, `payout.canceled`, `payments.ts:833-837`); `transfer.updated`, `identity.verification_session.processing` and `v2.core.account[requirements].updated` stay unhandled (DB2: by design) |

### 5.7 Sub-ledgers & automation

| ID | Capability (spec) | Evidence | FA | Fix | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| A6 | **Income smoother disbursement and fee** (§1.4/§13) | Not built (`database/finance/Functions.md:1458`). Nothing has a PRODUCT_SPEC entry (`MVP_FLOW_AUDIT.md:312`). Users can enrol in a product that does nothing. | ❌ 📄 | Lock enrolment until spec'd (D-10); `00005060`: a smoother job once ruled | Ruled → M6: locked, PRODUCT_SPEC entry first; Partly fixed (enrolment refused `smoother_planned`: FBP SV3 `fdeb3018`); engine Planned |
| A9 | Invoice tax (§15) | `fn_generate_consolidated_invoice` sums the period's stored order tax (`fn_order_tax_held`), one `tax` line per order; 0 while `tax_collection_enabled` is off (probe `checkout_tax.sql` §6) | ⚠️ known | MARKETPLACE CK4 (#544) | Fixed, not switched on (CK4, `d8958235`, #544; ⚖️ counsel) |
| A10 | Downgrade from Business Pro (#230(e)) | The cycle selects `intervaled_monthly` without re-checking the entitlement | ⚠️ | — | Open (no prompt) |

### 5.9 Routes, intents & states

| ID | Check (spec) | Evidence | FA | Fix | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| R2 | Legacy `[section]` (`ROUTING.md:247-249`) | A 308 map (activity → analytics; payouts/funding/access → `#upcoming`; methods → `#methods`). It keeps `w` and `display` and drops `flow`; anything else is a 404. | ✅ (drops `flow`: T) | — | Compliant; the `flow` T Open (no prompt) |
| R13 | Dev Context Switcher (§5) | Only `walletAurora` is wallet-specific. `payoutReadiness` does **not** reach the wallet's verification lock. There is no axis for KYC state, scope kind or processor down. | ⚠️ | `features/devtools/*`, `utils/dev-seam.ts`: axes `walletVerification` (unverified · pending · verified-not-ready · ready), `walletProcessor` (up · down), `walletScopeKind` | Partly fixed (FBP UI3, `e8b2ca49`: `walletVerification`, `walletProcessor`); no `walletScopeKind` axis |

### 5.10 Modal architecture (§B.10.9)

| ID | Status |
| :-- | :-- |
| M4 the open dialog not in the URL | Open (no prompt; optional) |

### 5.11 Schema ↔ Zod ↔ docs drift

| ID | Drift | FA | Status |
| :-- | :-- | :-- | :-- |
| Z3 | `Tables.md` §escrows lacks `released_at` and `auto_funded`. There is no entry for `finance.buyer_details` or `finance.promo_codes`. | 📄 | Partly fixed (Tables.md reconciled with the columns: FBP SV1 `4c9482a2`); the two table entries Unverified |
| Z4 | `Tables.md:224` says `deposit_rules.interval` is weekly/monthly, but the enum also has `below_floor`. `Tables.md:247` says a statement is a "30-day window", while the code and FM §15 use a calendar month. | 📄 | Partly fixed (the statement period, X12: Wave 1.1); the `below_floor` half Unverified (FBP SV1's Tables reconciliation) |

### 5.12 Multi-currency & FX

| ID | Check (spec) | Evidence | FA | Fix | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| C5 | Live FX rates (§11 "latest fx_rates") | Only the seed writes `finance.fx_rates` (`00005050:237-264`, `as_of` 2026-08-01, `provider='seed'`). No feed, cron or edge function. | ❌ | `00005060`: an FX rate feed | Partly fixed (FBP DB17, #539: `record_fx_rates`, `finance-fx-hourly` (#577); #573: the Open Exchange Rates adapter); Open → the App ID (human) |
| C17 | **Platform settlement currency vs wallet currency** (FM §9/§11) | USD charges may settle into a GBP platform Stripe balance while the ledger credits a full USD wallet. A later USD Transfer (`stripe-rails.ts:381-385`) can then fail for lack of USD balance, or the platform silently eats FX. The Connect account's default currency is never considered. | ❌ 📄 → (m) | `stripe-rails.ts`: the settlement-currency strategy (D-8 (a)) | Ruled → M5 (a), narrowed by #423 (B): the nine a GB platform settles (N37); Fixed in code (FBP DB9: priced only in the nine, a short-balance Transfer returned and alerted); the Dashboard settlement currencies are a human's |
| C18 | Chargeback currency | Recorded in the dispute's currency without comparing it to the payment's (F1230:~1528). See also H3 (no `charge.refunded`). | ⚠️ | — | Open (no prompt) |

### 5.13 Checkout (basket → session → payment → order → fulfilment)

| ID | Check (spec) | Evidence | FA | Fix | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| CO15 | Abandoned sessions / basket nudge (`PRODUCT_SPEC:1128`; 10-29 `:1261`) | No sweep for stale `requires_payment` payments; no abandoned-basket job | ⚠️ 📄 | `00005060`: a stale `requires_payment` sweep (cancel the PaymentIntent); an abandoned-basket nudge | Partly fixed (an intent still `requires_*` after 24 h is cancelled: FBP SV4 `f691a0bb`); the nudge: built, off until counsel (MARKETPLACE CK5, #492) |
| CO17 | Wallet + card split | Not supported (the card tops up the full charge). The session's `shortfall` (CBS:528) is never offered. | 📄 | — | Planned |

### 6. New findings (FCA, 2026-10-29)

| ID | Sev | Finding | Evidence | Fix (file to edit) | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| N2 | P0 | Paid consultations are bookable, and born `confirmed` when `auto_confirm` is on, with no payment, no escrow and no payout-ready check on the host. `payment_ref` and `escrow_id` have no writer. What exists: the price on the settings and the row, `ck_call_fee_matches_type`, and the Consultation modal's offer; refund-on-decline is missing too. | F1520:121-265 · `00000022:427-468` · `ConsultationModal.tsx:418-427` | Interim: refuse `p_call_type='paid'` (`paid_unavailable`) and hide the paid card. Then the money path of SCA (from SDG D1, Option C). → D-2 | Partly fixed (interim: SCH-WP2 `6882e0be`); Ruled → C1 (#343); host gate: FBP DB15; Open → SCH-WP6, FBP E3; owner SCA |
| N10 | P1 | Money rendered without MoneyView: Buy Now (nine figures), FundStageDialog, the WalletDialogs review/headline/done figure, and the line detail's "Original". No re-projection and no origin disclosure. | `BuyNowModal.island.tsx:380-618` · `stage-funding.ts:48-50` · `WalletDialogs.tsx:280, 676-711, 1193-1194` | `MoneyView` / `Amount` with origin | Ruled → E2 (#341): a MoneyView for every visible figure; Fixed (FBP UI5, `6c7269c3`); the lint ban → RED WP7 |
| N37 | P1 | Three of the 12 display currencies cannot settle on the platform: the account is GB (test mode, 2026-11-12: default `gbp`, a GBP balance only, no payout bank account listed), and Stripe's GB country spec holds settlement bank accounts in 18 currencies that exclude AED, INR and NGN, so ruling M5 (a)'s same-currency payout cannot exist for them | Stripe API, test key: `/v1/balance`, `/v1/account`, `/v1/country_specs/GB` | `00005001`: `settlement_currencies` = GBP USD EUR CAD AUD JPY SGD CHF ZAR; `countries.ts` maps AE, IN and NG to GBP; a human adds the eight non-GBP bank accounts | Fixed (FBP DB9): nothing priced outside `settlement_currencies`; a human adds the eight bank accounts |

### 9. Contradictions register (FDD, 2026-10-29)

| ID | Topic | Source A | Source B | Code (10-29) | Route | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| **X6** | System wallets | `finance-model.md` §6: hidden **Escrow Pool**, **Fee Collection Account**, **Dispute Lockbox**; the §7 worked example puts £50 "to the Fee Collection Account" | `database/finance/Tables.md` admits single-entry; #54 (i) and #187 (b) note the fee account is not materialised | None exist. Escrow is a row; the fee is a column; the lockbox is `escrows.status='disputed'`. | D-5 | Ruled → M2; Open → FBP DB16 (A); B Planned |
| **X15** | Maintenance stages | `finance-model.md` §8: "pre-authorize the next cycle's funds 3 days before" | #210 and `PRODUCT_SPEC.md` §2: "there is **no** pre-authorised budget or wallet reservation" | Nothing: `projects.maintenance_contracts` has no function | D-9 (c) | Ruled → P3 (c): Planned, "pre-authorize" struck |
| **X17** | Settings that never act | `finance-model.md` §13: payout schedules (weekly · monthly · threshold · instant), Income Smoother (~0.5%), pots auto-skim | Root `CLAUDE.md` §3 gate 11: "A control that renders must do something". The smoother has no `PRODUCT_SPEC.md` entry. | Schedules save, never run (A14). The smoother enrols and never disburses (A6). Pots are never allocated (A2). | D-10 | Ruled → M6; Fixed but the smoother (locks: FBP SV3 `fdeb3018`; schedules: FBP DB4 `b61486be`; pots: FBP DB5, UI3 `e8b2ca49`); smoother Planned |

### 11. Remediation map

| ID(s) | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- |
| C5 | FA P1 · FCA P1 | FBP DB17 | Partly fixed (#539, #573); Open → the App ID (human) |
| The rulings, end to end | — | FBP E1, E2 | Open → FBP E1, E2 |
| Docs sweep and status columns | FA P2 · FCA P2 | FBP Z1 | Open → FBP Z1 |
| A9, checkout and invoice tax | — | build-prompts/marketplace.md CK4 | Built #544 (CK4); off pending counsel |
| L6, S5, CO17, the smoother engine, instant payouts, maintenance cycles | FA P2 (L6) | — | Planned |
| L4, S2, A10, C18, M4, R2 (T) | — | — | Open (no prompt) |

## The work order has landed, the finding is not re-checked

The last sweep left these open, waiting on a prompt that has since landed. Check the code before you
rely on either state; the track's docs sweep closes them.

- §1: 4
- §2.1: D-12, CO13
- §2.2: (c), (p), (r)
- §3.3: Platform-wide conservation check, Refund or cancel from an order, including digital products, Automatic Fair Exit thresholds from elapsed duration, Promo code recorded on the order; per-user caps, idempotency_keys retention sweep
- §5.1: L8
- §5.3: E3
- §5.6: H4
- §5.8: V2
- §5.13: CO7, CO13, CO25
- §6: N4, N16, N30
- §9: X2, X7, X9, X11, X16, X21
- §10: finance-model.md §10 / code, F1200
- §11: H3, H4, E3, N30, K4, V4, A16, S4, L9, V2, L8, N30, CO7

## Closed

Fixed, ruled with nothing to build, superseded, or compliant when audited.

- §1: 1, 2, 3, 5, 6, 7, 8
- §2.1: D-1, D-3, D-4, D-5, D-6, D-7, D-11, D-13, FA (f), X20, FA (h), FA (l), C7, X24, X4, N31
- §2.2: (a), (b), (d), (e), (f), (g), (h), (i), (k), (l), (m), (n), (o), (q), (s)
- §3.3: Derived double-entry journal and system accounts, Ghosting auto-approve, Own-wallet currency conversion, /wallet/create
- §5.1: L1, L2, L3, L5, L6, L7, L9
- §5.2: W1, W2, W3, W4
- §5.3: E1, E2, E4
- §5.4: S1, S3, S4
- §5.5: K1, K2, K3, K4
- §5.6: H1, H2, H5, H6
- §5.7: A1, A2, A3, A4, A5, A7, A8, A11, A12, A13, A14, A15, A16, A17, A18, A19
- §5.8: V1, V3, V4, V5, V6
- §5.9: R1, R3, R4, R5, R6, R7, R8, R9, R10, R11, R12
- §5.10: M1 one dialog at a time, M2 focus return without an opener, M3 mobile sheet, M5 enlarge → modal → /inspect
- §5.11: Z1, Z2, Z5, Z6
- §5.12: C1, C2, C3, C4, C6, C7, C8, C9, C10, C11, C12, C13, C14, C15, C16, C19, C20
- §5.13: CO1, CO2, CO3, CO4, CO5, CO6, CO8, CO9, CO10, CO11, CO12, CO14, CO16, CO18, CO19, CO20, CO21, CO22, CO23, CO24, CO26, CO27, CO28, CO29, CO30
- §6: N1, N3, N5, N6, N7, N8, N9, N11, N12, N13, N14, N15, N17, N18, N19, N20, N21, N22, N23, N24, N25, N26, N27, N28, N29, N31, N32, N33, N34, N35, N36
- §7.1: D1, D2, D3, D4, D5, ✅
- §7.2: D6, D7, D8, D9, D10
- §7.3: D11, ✅
- §7.4: D12, D13, D14, D15, ✅
- §7.5: D16, D17, D18, D19, D20, ✅
- §7.6: D21, D22, D23, D24, D25, D26
- §7.7: D27, D28, D29, D30, ✅
- §8.3: Button href mode, Contrast-pair test helper exported for feature grounds
- §9: X1, X3, X4, X5, X8, X10, X12, X13, X14, X18, X19, X20, X22, X23, X24
- §10: finance-model.md §9, PRODUCT_SPEC.md §4, database/finance/Tables.md, PRODUCT_SPEC.md sitemap, SA §Integration Blueprints 1, database/scheduling/Tables.md §3, T17 comment / Tables.md, ROUTING.md checkout, DESIGN_SYSTEM.md, SA
- §11: A12, A4, A13, CO20, N5, N1, CO4, CO6, CO10, CO11, CO18, CO7, Z1, Z2, R3, C15, N7, R5, A7, R7, N20, N21, N22, N25; V6, R10, R11, N3, N19, CO23, Z6, CO8, C8, CO15, N2, N31 / X4, N9, L5, N4, W3, W4, X20, A14, A2, A3, L7, N6, N8, K3, N14; N2's host gate, N12, A19, C14, C10, C17, C1, C16, N37, C4, C13, CO25, D1–D4, D8–D10, D21–D25, FA (k), V6, D12–D15, D20, D26, M5, D30, C13 / C6, N28, N11, N26, N29, D27, D29, N30, N16, the shadow journal
