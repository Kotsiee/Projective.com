# Stripe, tax, verification, invoicing and retention

The rails, checkout tax, KYC, invoices, refunds and how long records are kept.

Part of [`finance-model.md`](../finance-model.md). Section numbers never change, so cite `finance-model.md §<n>`.

## 9. Stripe Integration & Tax Handling

- **Architecture:** Stripe Connect — Express accounts on Accounts v2 (Decision #125). Projective
  owns the **ledger** (who is owed what, stored in Supabase `wallets`/`transactions` tables); Stripe
  owns the **fiat rails** (KYC, AML, banking).
- **Fiduciary safety:** funds sit in a Stripe Platform Account, legally segregated from Projective's
  own operational accounts — it is never "Projective's money." ⚖️ **Open, pending Stripe and
  counsel** (Decision #337, ruling M2): how long escrow may sit in the platform balance under
  Separate Charges & Transfers, and what safeguarding posture follows. The code cannot prove the
  segregation this line states.
- **Contract structure:** the contract is between Client and Freelancer/Team; Projective's ledger
  reflects a "right to payment," not a resale of services.
- **Settlement currencies** (Decision #337, ruling M5 (a); #423 (B)): a charge presented in a currency
  the platform account has enabled for settlement, with a bank account in it, settles into a balance
  in that currency without conversion; any other converts into the default (GBP) (Stripe, "Receive
  payouts", multiple bank accounts for different settlement currencies). So a payout in each of the
  nine needs its currency enabled and its bank account added in the Dashboard: a human act, done
  before live payouts in it (MR6's runbook, Decision #476). Until then a Transfer in that currency
  can fail `balance_insufficient`, which returns the money and alerts (§11).
- **Tax reporting** (Decision #527, ruling A: Stripe first): Stripe issues no 1099-K for these
  accounts, because the platform collects the fees (`fees_collector: application`). Any US 1099 duty
  would be Projective's, filed through Stripe's 1099 tool. W-9 / W-8 collection is a US-business
  preview that is not on Accounts v2. UK and EU DAC7 reporting is Stripe's Platform tax reporting, a
  private preview: Stripe collects and verifies the seller's tax number at onboarding and generates
  the filing, but it takes the money totals from the platform, which files. Projective's half is the
  operator export over the ledger (`finance.read_seller_tax_report`, PRODUCT_SPEC §Identity, Taxes &
  Compliance 2). ⚖️ Which duties apply is counsel's (#527 (A)).

### 9.1 Tax at checkout (Decision #490; CK4) — built, **not switched on**

⚖️ **Off until the owner and counsel rule.** `security.platform_params.tax_collection_enabled` is
seeded `false`, nothing in the code switches it on, and while it is off every order is placed exactly
as before (no tax, no note, no Stripe call). Counsel confirms who is liable, where and on what before
it goes on in any environment; the head-office address and the registrations are the owner's, set in
the Stripe Dashboard (on the test account they were set by API for CK4's acceptance, #641: head
office GB; registrations GB, IE OSS non-Union and US WA).

- **What is taxed (#490 (A)).** The platform collects only where it is the supplier: the kinds
  `tax_collected_kinds` names, `["digital_product"]` as seeded. A service engagement or a session is a
  contract between the client and the seller (§9), so it carries no platform tax and the checkout says
  so on one line ("Sellers are responsible for any tax on their own work."). Widening the param gives
  the platform-wide option with no rebuild, once counsel rules it.
- **Tax-exclusive (#490 (B)).** The tax is added on top of the price at checkout. The seller's price,
  the commission base and the seller's net never move; a promo shares over the lines before the tax.
- **How it is calculated.** Stripe Tax's custom flow, the platform the liable party, at the order and
  never at a top-up (a top-up is stored value, not a supply), card and wallet alike. `/checkout/payment`'s
  preview sends each taxed line at what the buyer pays for it, with its product tax code (#490 (C):
  `txcd_10000000` for a download, template, preset, font or bundle; `txcd_10202003` source code;
  `txcd_10302000` an ebook; `txcd_20060258` a course) and the billing address; a business buyer's
  VAT ID from `/checkout/details` goes as `gb_vat` / `eu_vat` for reverse charge. The answer is
  recorded server-side (`finance.tax_calculations`), reused for the same basket, lines and address for
  a day, and shown as the summary's tax line with its jurisdiction and rate (`taxNote`). Saving the
  details returns a fresh session, so the tax is recomputed when they change.
- **At commit.** `finance.place_wallet_order` takes the tax from the recorded calculation, never from
  its caller: the order and each taxed line carry it (`tax_minor`), with the jurisdiction, the
  calculation and the buyer's VAT ID on the order; the buyer is debited net + service fee + tax; no seller is
  credited any of it. A line paid a different amount than it was calculated on, a used or foreign
  calculation, or none, refuses the order (`price_changed`) before it commits. On account, the credit
  and the invoice include the tax.
- **Where it sits.** The platform holds it to remit: the `tax_payable` term of
  `finance.v_conservation_identity`, computed from the orders (less refunded lines), as the commission
  is. Shortcut against #490 (B)'s "a tax-payable wallet per currency": no platform-owned wallet exists
  (`finance.wallets.owner_type` has no platform owner, and the commission wallet is not materialised
  either, #54 (i)), so the term is the named sink; a materialised wallet replaces it when the fee
  wallet lands.
- **At Stripe.** After commit, a tax transaction is made from the calculation (`reference` = the
  order's reference, idempotent on the order) and recorded once (`finance.record_tax_transaction`,
  claimed in `finance.idempotency_keys`); a calculation can be used for 90 days. A refunded line gives
  its tax back with its price (`finance.fn_refund_product_line`, the cancel and the dispute win, FBP
  DB21) and is reversed at Stripe (`create_reversal`, partial, per line). The checkout makes the
  transaction inline; the `finance-tax-records` job (`POST /api/finance/cron/tax`, every 10 min) makes
  whatever it missed. A card refund (an operator's from `/admin/ledger`, or one made at Stripe, MR3)
  refunds a top-up, not an order, so it has no tax to reverse.
- **Invoices.** `finance.fn_generate_consolidated_invoice` sums the period's stored order tax
  (`tax_cents`), one `tax` line per order, which the PDF prints.
- **One calculation.** `calculateTax` (`checkout-tax.ts`) is the platform's one Stripe Tax call;
  LEGAL LG8 calls it tax-inclusive for each of the platform's own fees (§9.2).
- **Open (#490 FLAGS).** (a) tax on the platform's own fees: built, not switched on (§9.2); (b) a VAT-registered seller
  cannot charge their own VAT; (c) ⚖️ the tax-exclusive display against UK drip-pricing rules; (d)
  `txcd_10000000` for US buyers; (e) a session kind needs its Educate / Advise category before it can be
  taxed.

### 9.2 The tax inside the platform's own fees (Decisions #626, #649; LEGAL LG8) — built, **not switched on**

⚖️ `platform_fee_tax_enabled` stays off until counsel and an accountant confirm the place of supply,
the registrations and whether a business payer's reverse charge applies (readiness/counsel-brief.md E2.23),
and the Stripe product tax code the fees take (`platform_fee_tax_code`) is theirs to choose: it is
seeded unset, and while it is unset nothing is calculated.

- **Tax-inclusive (#626 (A)).** The stage commission and a product line's commission are the
  figures §1.1 and §1.2 give. Where Projective must charge tax on one, the tax is a part of it, so no
  payout, payout preview, checkout line or landing claim changes, and Projective keeps less (at a 20%
  rate a £5 fee holds £0.83 of tax and nets £4.17).
- **Whose fee.** The customer of a stage commission is the payee (the person, or the team), of a product
  commission the product's seller. `buyer_added` is declared on `finance.orders.platform_fee_mode` but no
  door writes it: the client's service fee is its own figure (`client_fee_minor`), not a fee mode.
- **The client's service fee is not in this yet** (Decision #764). It is a supply Projective makes to the
  client, and its VAT treatment is the accountant's open question, so no door requests tax on it.
- **How it is recorded.** the money doors that earn a fee (`fn_release_ticket_escrow`, `fn_fair_exit_release`,
`fn_release_seat_escrow`, `fn_split_seat_escrow`, `place_wallet_order` for each product line) call
`finance.fn_request_fee_tax` once, and the three that give a fee back (`fn_settle_ticket_dispute`,
`fn_refund_product_line`, `refund_session_forfeit`) call `finance.fn_reverse_fee_tax`; each is a no-op while the switch is off. The `finance-fee-tax`
  job (`POST /api/finance/cron/fee-tax`, every 10 min) claims each requested charge, locates its
  customer at their own billing record (`finance.buyer_details`, a business identity first, which
  carries the VAT ID a reverse charge needs; else the profile's country), asks Stripe Tax through
  `calculateTax` with `tax_behavior: inclusive`, and writes the tax inside the fee
  (`finance.record_fee_tax`). That moves the tax from `fee_revenue` to `tax_payable` in the journal;
  a fee given back moves its tax back, pro rata. A customer with no billing country is `unlocated`
  (nothing calculated); Stripe returning no tax (no registration, zero rated, a reverse charge) is
  `not_due`. The conservation identity counts a recorded fee's tax as held to remit, not as fee
  retained, so neither it nor the journal ties move.
- **The statement.** A personal or team wallet's "Invoices & statements" page lists a monthly fee
  statement (PDF, `/api/finance/fee-statements/{month}/pdf`) while the switch is on: each fee with the
  tax inside it, Projective as the supplier. Its legal name and VAT number wait for LG1 (b), so it says
  they are pending and is not a VAT invoice.
- **Not yet.** The fee taxes are not reported to Stripe Tax as transactions (CK4's `syncTaxRecords` does
  that for orders); that is due before the switch is turned on.

---

## 10. KYC / KYB Gating

The abstract rule lives in `PRODUCT_SPEC.md` §Identity, Taxes & Compliance #1 (KYC & KYB); this is
the **concrete gate**. Schema: `finance.verification_cases` + the `org.freelancer_profiles.kyc_*` /
`org.business_profiles.kyb_*` caches (migration `20260723091000`).

| Actor | Gate | Enforced before |
| :-- | :-- | :-- |
| **Freelancer (earner)** | Government-ID verification (Stripe Identity) **AND** a payout-ready wallet (Connect account set). | Applying, being seated or assigned, claiming, creating or joining a team (`fn_assert_payout_ready`, Decision #196). A team payee: every shareholder. Publishing a product or session listing (`catalogue.trg_listings_publish_payout_gate`; a Pipeline, one-off or direct-deliverable service binds no seller), taking a session or cohort-seat booking (`fn_assert_seller_payout_ready`, HINT `seller`) and switching on paid calls (`scheduling.trg_call_settings_paid_gate`), Decision #337, ruling M4. Withdrawing from a `user`/`team` wallet that has received earned money by any route (`fn_wallet_holds_earnings`: a pending-window or 0-day earned credit, a team distribution, a transfer from a wallet that earned; FCA N14). A team's roster shows each member's and each pending invitee's readiness (`payout_ready` on `org.get_workspace_detail`: `fn_freelancer_payout_ready` and nothing else about their verification) to a viewer who invites or seats its members (`invite_members` · `bind_seat`, the people `fn_assert_payout_ready` names unready shareholders to), and everybody else their own row (FBP SV7); the refusal stays at accept. A refusal says who has to act: a buyer booking from an unready seller reads `seller_unavailable` at checkout, never their own verification, and a seller refused at publish is linked to Settings → Verification (FBP SV7, FCA N12). |
| **Client (individual buyer)** | **None.** Tap-and-pay via Stripe (optional save-card for reuse). No ID, no wallet required. | — |
| **Business** (verified by a holder of its billing right — the owner, or an admin they named) | KYB (corporate registration + UBO). `fn_business_kyb_verified`. | Spending the pooled Business Wallet — every door through `finance.fn_assert_business_spend` (§14) — paying an invoice (`finance.pay_invoice`, Decision #247 (h)) and withdrawing (`finance.begin_payout`). Never adding money: top-ups, deposits and transfers in need no KYB (an archived Business takes none, Decision #248 (k)). |
| **Enterprise** | KYB, as for a Business (`org.enterprises.verification_level = 'verified'`). | Paying from its wallet at checkout (`finance.place_wallet_order`), the spend gate (`finance.fn_assert_business_spend`), transfers out (`finance.transfer_funds`) and withdrawals (`finance.begin_payout`) — every door asks one predicate, `finance.fn_kyb_missing`, for a business and an enterprise alike (audits/finance.md K4). Never adding money. |

- **Why the freelancer gate is at _onboarding_, not payout-time:** it guarantees no funds ever land
  in a **permanent-escrow / unpayable** state — a freelancer cannot accept work they can't be paid
  for.
- **Tier ladder** (mirrors `PRODUCT_SPEC.md`): `1` Basic (email/phone) · `2` Verified (gov ID + liveness) ·
  `3` Business (KYB/UBO). Stored as `finance.verification_cases.tier`.
- **No PII in domain tables:** only opaque provider references (Stripe Identity session / Connect
  account id) are stored; documents/PII live at Stripe / Supabase Vault (`PRODUCT_SPEC.md`
  §Identity, Taxes & Compliance #5 (Data Privacy & The "Vault")).
- ⚠️ **Distinct from email verification** (`org.user_emails.verified_at`).
- **Enforced in the database:** the earner gate on every apply, seat, assign, claim and team door
  (`fn_assert_payout_ready`, Decision #196), and KYB on every business spend door through
  `finance.fn_assert_business_spend` (§14, Decision #240, closing #54 (e)), on `finance.pay_invoice`
  (Decision #247 (h)) and on `finance.begin_payout`.
- **The status is pulled as well as pushed (Decision #691).** Stripe's webhooks remain the authority,
  but a person landing back from the hosted identity flow (`?identity=returned`) and every
  "Refresh status" on Settings → Verification (`GET /api/finance/verify/status?sync=1`) re-read the
  open Identity session and the Connect account from Stripe and apply what they find through the same
  service-role doors (`finance.apply_identity_event`, `sync_payout_account`). A pulled identity
  decision is claimed under a deterministic event id (`evt_pull_<session>_<outcome>[_<code>]`), so a
  repeat read replays, and the webhook for the same decision later finds the case already decided; a
  session still `requires_input` with no error (the person left without submitting) is not a
  decision. So a local machine with no webhook listener sees the same outcome production does, and
  the Discovery Score trigger fires either way. After a return, the page re-asks every 5s for a minute
  while the check is pending.
- **Development sandbox.** Only under `DENO_ENV=development`, and only when Stripe is not usable
  (`STRIPE_MOCK_MODE=true`, the finance backend off, or no usable key), Settings → Verification offers
  "Complete mock verification" and "Complete mock payout setup" (`POST /api/finance/verify/force`,
  `step` `identity` · `payouts` · `both`). They mark the gate met through the dev door without
  touching Stripe. A development stand-in account (the sandbox's `acct_DEV…`, a seed persona's
  `acct_seed_…`) is never re-read from Stripe, and payout onboarding refuses it (409) instead of
  opening Stripe-hosted forms for an account Stripe has never seen. Outside development the
  door answers 404. In development, a Stripe refusal's message also carries Stripe's own code and
  sentence, so a misconfigured test account is diagnosable from the toast.

---

## 15. Invoicing, Statements, Refunds, Reconciliation & Idempotency

- **Intervaled invoicing** (`finance.invoices`, existing) — see `PRODUCT_SPEC.md` §Escrow, Wallets &
  Finance #4 (Business Invoicing & Intervaled Billing): per-payout lines consolidated into a
  `consolidated_monthly` invoice, issued on the business's `org.business_profiles.billing_day`
  (1–28, set through `finance.set_invoicing_terms`; the 1st when NULL) — Decision #168. One invoice
  per currency, Projective as issuer, escrows selected by `released_at`; total = escrow (the share
  released, after anything a ruling took back) + bonus + service fee (the part earned) +
  tax (the seller's commission is shown, already inside; the tax is the period's stored order tax, §9.1); **due 14 days after issue** (`invoice_due_days`);
  idempotent per business, period and currency. Run daily by `finance.fn_run_billing_cycle` (pg_cron
  02:20 UTC), which also marks overdue invoices — Decision #172.
- **Paying on account** (Decision #172): `finance.place_on_account_order` credits the business
  wallet (`on_account_credit`) and pays the order from it; the period's credit is the invoice's
  amount due, settled by `finance.pay_invoice` (`invoice_payment`); an overdue invoice withdraws the
  route. **Limit per currency** (`on_account_limit_cents`, a per-currency map in each currency's
  minor units, Decision #337, ruling M5 (e)): **GBP 25,000.00** owed (product owner 2026-10-10), and
  about £25,000 in each other display currency — £25,000 at the seeded reference rates, rounded to
  two significant figures, pending product sign-off: USD 32,000.00; EUR 29,000.00; CHF 28,000.00;
  CAD · SGD 43,000.00; AUD 48,000.00; JPY ¥4,800,000; INR ₹2,700,000; ZAR R580,000; NGN ₦50,000,000;
  AED 120,000.00. The map has no default: a currency it does not list cannot be bought on account
  (`PF402 limit_not_configured`) rather than be judged by one flat figure.
- **Auto-funding & low balance** (Decision #172): `auto_fund_mode` (`off` · `add_to_basket` ·
  `from_wallet`) per business, `projects.auto_fund_override` per project; `low_balance_floor_cents`
  warns once per crossing (`wallet.low_balance`).
- **Statements** (`finance.statements`): a monthly consolidated statement over the calendar month,
  issued on the **1st** for every wallet by `finance.fn_generate_statement`, PDF-ready
  (`opening`/`closing`/`total_in`/`total_out`/`total_fees`).
- **Refunds & chargebacks:** recorded as **negative** `finance.transactions` lines
  (`reason ∈ refund | chargeback | escrow_refund | fair_exit_refund | service_fee_refund`); the chargeback
  **case** (Stripe dispute) is tracked in `finance.chargebacks`.
  - **A card refund made at Stripe** (the Dashboard or the API, `charge.refunded`) is taken back from
    the wallet the card payment credited, by the newly refunded amount only (Stripe reports a running
    total, so a partial refund twice debits each part once). What that wallet can no longer cover —
    the payer spent it, or an escrow now holds it — is recorded on the payment as unrecovered, the
    platform's loss, and sent to ops; the balance never goes negative and no escrow is unwound
    automatically.
  - **An operator's card refund** (FBP MR3; Decision #464 (A)): only a platform operator starts one,
    from `/admin/ledger`, after a sign-in in the last 10 minutes, for (i) a payment on
    `finance.v_ops_unledgered_payments` or (ii) a top-up support agrees to return while its wallet
    still holds it (never more than the balance now). `finance.begin_card_refund` records who, why and
    how much (`finance.card_refunds`) BEFORE Stripe is asked, and refuses an amount above what is
    refundable (what Stripe received, less what is refunded, less what is already asked), a payment
    with an open chargeback and one from the other Stripe mode. Stripe's `refunds.create` runs under
    the row's own idempotency key and the `re_…` is bound once. **The money still moves only in the
    webhook**: `charge.refunded` takes the newly refunded part back as above and attributes it to the
    refund it belongs to (`applied_minor`: what the wallet gave back, what the platform carried). A
    payment the ledger never credited (a settlement held for reconciliation) is refunded with nothing
    debited and no loss, and once all that arrived is refunded it leaves the ops list. A refund that
    fails or is canceled (`refund.failed`) gives exactly what it took back, once: the wallet is
    credited `card_refund_reversal` and the platform's loss lifted, and ops is told to return the money
    another way. A converted payment (#435) was charged and credited in the payer's own currency, so it
    is refunded in it and the debit is the payer's pinned share, from the wallet it was paid into. A
    refund made in the Stripe Dashboard is recorded from its `refund.*` event (`origin = 'stripe'`,
    no operator). Payers withdraw to their bank; there is no self-serve refund to card (ruling B was
    rejected: Stripe keeps the processing fee, so each would be a platform loss).
  - **A digital product** (Decision #337, ruling M8) is not refunded after its first download,
    except for non-delivery or a defective file, through a dispute; recovery comes from the seller's
    pending row first (§7). **While the sale clears** the buyer may cancel the line instead (FBP DB21,
    `finance.cancel_order_line`): what they paid comes back to the wallet that paid, at once
    (`order_refund`); the seller's still-clearing credit is taken back in full; the line's fee, and a
    promo share the platform funded, stop counting; and the purchase stops downloading. ⚖️ A
    delivered line is refused only once `finance.delivered_refund_refusal` is on. **After a download,**
    still inside the window, a missing or faulty file is a dispute (FBP DB21,
    `finance.open_order_line_dispute`): the seller's clearing credit is frozen (`on_hold`) and an
    operator rules. Upheld, the buyer is refunded from that credit as a cancel would; dismissed, it
    clears to the seller. Never split; one report per line; once the sale has cleared, support
    handles it.
  - **An escrow refund** is recorded on the order line it bought (ruling M8; Decision #469): partial
    refunds accumulate on the line, its service fee included, and refunded in full it is `cancelled` when
    no delivery had begun and `refunded` when it had. The order is `cancelled` when every line is, and `refunded`
    when every line is refunded or cancelled with at least one refunded. A refund of an escrow no
    order paid for touches no order. **Built** (FBP DB19; `PRODUCT_MANAGEMENT.md` §3.5, Checkout
    order).
- **Promo codes** (ruling M8): the code is recorded on the order, and by default an account redeems
  a code once, configurable per code (`max_redemptions_per_account`; none means no limit). Every
  order of the account counts, refunded or not, so a refund gives no redemption back; the basket
  refuses the code before checkout does. **Built** (FBP DB19).
- **Who issues a code, and who pays for it** (Decision #485): a **seller's** code (`promo_codes.issuer_*`:
  a person, or a team through a `publish_listings` holder) discounts only that seller's product lines,
  narrowed to the listings it names (`listing_ids`), and the seller funds it: the line's commission
  base is what the buyer paid (§1.2). A **platform** code (no issuer; operator-only, no door yet)
  discounts every product line and the platform funds it: each seller is credited and charged
  commission as if it had not applied, and the share, recorded on the line
  (`order_lines.promo_funded_by = 'platform'`), is the platform's cost, a `losses_promos` term of
  `finance.v_conservation_identity`. That cost may exceed the line's commission. No code discounts an
  escrow line. **Built** (MARKETPLACE CK2, Decision #536).
- **Reconciliation:** internal self-consistency via `finance.v_wallet_reconciliation` (materialised
  balance vs ledger sum → `drift_cents` must be 0), checked nightly with the running balance by
  `finance.fn_reconcile_wallets`, which reports drift to ops and never corrects it; the ledger
  itself is append-only (Decision #186). After it runs the per-currency
  conservation identity (§6; Decision #337, ruling M2 (A); `finance.fn_check_conservation`, one
  `ops.log_entries` row per currency per night, `error` for any imbalance), which also never
  corrects; operators read both, and the escrow-age figures (MR7), on `/admin/ledger`. An `error`
  row from either, or a night with no row at all, alerts a person by webhook and email within minutes
  (MR4, Decision #461). **The external reconciliation** (FBP MR5, Decisions #460, #600) runs once a
  day after both, because both compare the ledger with itself and cannot see a lost or misapplied
  webhook. It reads the platform's Stripe balance and every balance transaction since its last run
  through a port with no write method, matches each line to its ledger fact by id (a charge to its
  payment, a refund to `finance.card_refunds`, a dispute to its chargeback, a transfer to its payout)
  and checks, per balance currency: (a) the last run's balance plus the window's activity is
  Stripe's balance at the window's end, so the list is whole; (b) Stripe's balance now is
  `finance.v_stripe_expected_balance` (card money in, less refunds, lost chargebacks and transfers;
  a withdrawal not yet sent still counts, the funds of an open dispute do not), a ledger currency
  carried at the rate Stripe settled it at, plus Stripe's fees, the platform's own bank payouts and
  its adjustments, none of which is ledgered. A gap writes one `finance.stripe_reconciliation`
  error, which MR4 routes; a line it cannot account for is an item an operator resolves with a note
  on `/admin/ledger`. Nothing is corrected. A conversion
  (§11, Decision #435) is reconciled on its own too: `finance.v_fx_conversion_reconciliation` sets
  each `finance.fx_conversions` row against its ledger legs (principal, margin and credit; every
  drift must be 0), and `finance.v_fx_exposure` totals the platform's net position per currency
  pair.
- **Converted refunds and invoices** (Decision #435): a refund of converted escrow returns the
  payer's pinned share in their own currency (§11). An on-account order paid through a quote is
  credited, limited and invoiced in the business's billing currency, so a business sees one
  invoice currency however its sellers price.
- **Idempotency** (`finance.idempotency_keys`): every money-mutating request presents a key; a retry
  replays the stored response rather than re-executing — retries **never double-move money**.
- **Tax docs:** any form Stripe makes available stays in the seller's Stripe Express dashboard, which
  Settings → Verification & payouts → Tax documents points to (§9). Projective stores no tax number,
  only the payout-account reference to Stripe's record, and the residence certificate a seller
  chooses to upload and show to one client (Decision #527).
- **Notifications:** finance events route through `comms.fn_notify` — low balance, escrow funded,
  payout cleared, deposit failed, invoice due, cap exceeded, approval requested.

---

## 17. Record Retention & Erasure Windows

Ruled with the erasure model (Decision #336, rulings I1 (a), (b)); ⚖️ **pending counsel**, who
confirm the periods and Projective's AML posture. Projective operates as not AML-obliged, but every
AML record must exist and be deployable, so each record class is kept for the longest period any
obligation could require. Every period is a `security.platform_params` dial with a per-jurisdiction
override, never a constant. **Built (IDENTITY ERA2, Decision #620):** each dial is
`{"default": n, "by_country": {"XX": n}}` in the unit its key ends in, seeded in `00005001`
`[erasure_retention]` with the values below, and `security.fn_retention_period(class, country)` reads
it; the values stay ⚖️ until counsel confirms them. The keys: `retention_ledger_years` (DE and FR
10), `retention_legal_hold_years`, `retention_tax_reporting_years` (the 27 EU member states 10),
`retention_dispute_years`, `retention_consent_years`, `retention_security_log_months` and
`retention_search_query_log_days`. **Built (IDENTITY ERA4, Decision #631):** the legal-hold purge
reads the ledger, hold, tax and dispute periods with the hold's jurisdiction. A hold is captured at
the account erasure for a person with money or verification records, and `security-legal-hold-purge`
destroys it daily once the latest period that applies has passed: 5 years after the relationship ends;
the ledger period from the end of the last ledger row's financial year (a calendar year until counsel
says otherwise, #631 flag (a)); for a seller, the tax-reporting period; and the dispute period from the
last close. An unusable dial keeps the hold.

| Record class | Retain for | Basis |
| :-- | :-- | :-- |
| Ledger, escrow, payouts, invoices, orders, fees | 7 years after the end of the financial year | UK statutory 6 years, plus a buffer; stricter where required (DE/FR: 10 years) |
| Legal-hold identity set (legal name, DoB, country, Stripe/KYC references) | 5 years after the relationship ends, or the ledger period if longer. Built: one Vault secret per hold, destroyed by `security-legal-hold-purge` (ERA4, #631) | MLR 2017 reg. 40 (AML-ready) |
| AML monitoring signals (`finance.aml_signals`, Decision #529; append-only, HOLD under erasure) | 5 years after the relationship ends, or the ledger period if longer. Recorded; no deletion job yet | MLR 2017 reg. 40 (AML-ready): the monitoring half of the transaction record |
| Seller tax-reporting data (platform reporting) | 6 years (UK), 10 years (EU sellers, DAC7) | Digital-platform reporting rules |
| Dispute record and its evidence (Evidence Vault, the messages attached to it, presence data) | 6 years after the dispute closes | UK limitation period for contract claims |
| Presence with no dispute (a room's join and leave records) | 13 months, `presence_retention_days` (Decision #383, ruling R8). Built: `scheduling-presence-retention` | Proof of attendance if a payment is disputed late |
| Unmatched room participants (no Projective account behind them) | 30 days, `presence_unmatched_retention_days`. Built, same job | Minimisation |
| Webhook delivery ledger | 90 days | Replay protection only |
| Consent and terms-acceptance records (sign-up acceptances, and the IP Transfer Deed and Escrow Terms accepted at a first claim or funding: `org.legal_acceptances`, Decisions #446, #534; append-only, never cascaded with the person) | Life of the account, plus 6 years | Proof of lawful basis |
| Security and auth logs | 12 months, `retention_security_log_months`. Built: `security-log-retention` blanks the IP and device on older `security.audit_logs` rows (a consent or lifecycle record stays) and deletes older `auth.audit_log_entries` (ERA2, #620), deletes older `ops.log_entries`, `integrations.connection_audit` and `integrations.plugin_audit` rows and blanks the person on older `scheduling.call_audit` rows (PRD-C41, #741) | Incident investigation |
| Messages, files and profiles not under a hold | Erased with the account, a message's earlier versions included (owner ruling, Decision #616). Built: `org.fn_erase_account` (ERA1), the files' bytes by the erasure sweep | No obligation |
| Search query logs and embeddings | 90 days, and erased with the account. Query logs: `retention_search_query_log_days`. Built: `search-query-log-retention` (OPS4); the erasure (ERA1, #616) | Minimisation |
| A person's data-export archive (Decision #450; the request row is kept as the record) | 7 days after it is ready, or until the account is erased. Built: `account-data-exports`, a constant for now | Minimisation: a full copy of one person's data, held only to be downloaded |

**Erasure windows** (ruling I1 (b)): giving up a freelancer profile ("switch to client") waits **90
days**, `erasure_freelancer_profile_days`, and an explicit erasure request (an account deletion, or an
explicit erasure of the freelancer data) waits **30 days**, `erasure_account_days`, never longer.
Both are `security.platform_params` dials with the person's confirmed country as the override key;
a missing or invalid one gives 30 days (IDENTITY ERA2, Decision #620; `PRODUCT_MANAGEMENT.md` §3.5,
Scheduled removal). The legal-hold
vault that keeps the identity set above is `PRODUCT_SPEC.md` §Identity, Taxes & Compliance's (built,
ERA4, Decision #631).

**Data export windows** (Decision #450; `PRODUCT_SPEC.md` §Settings — Downloading your data): an
archive downloads for **7 days**; a person asks at most **once per 24 hours** (a failed copy does not
count); the session must have signed in within **10 minutes**; one download link works for **60
seconds**. Constants in `00001061` mirrored by `DATA_EXPORT_POLICY`, not yet `security.platform_params`
dials.
