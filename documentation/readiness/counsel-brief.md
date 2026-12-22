# Counsel briefs

Two briefs for the lawyer who advises Projective, and the owner's runbook for what they approve. They rule
nothing and draw no legal conclusion. **Part D** (Decision #473) covers users' money; **Part E**
(Decision #528) covers the legal library and every other open ⚖️ question. Both keep the part letters and
numbers other documents cite (for example "Part E2.14"). The rulings they build on are in
[`audits/rulings.md`](../audits/rulings.md).

## PART D — COUNSEL BRIEF: HOW LONG MONEY MAY SIT IN THE PLATFORM BALANCE (2026-11-18)

> **Status: WRITTEN 2026-11-18 (Decision #473); awaiting counsel.** It rules nothing and draws no
> legal conclusion. It puts three ⚖️ items in front of counsel as one brief, because they turn on
> the same fact: where Projective's users' money sits, and for how long.
>
> | Item | Ruling so far | Readiness row |
> | :-- | :-- | :-- |
> | **Q1.** How long escrow may sit in the platform balance | Ruling M2 (`audits/rulings.md`): open, pending Stripe and counsel, with no owner position | PRD-F15 |
> | **Q2.** A failed bank payout left in Stripe | Ruling M9: "Most widely acceptable in law"; built as "stays in Stripe" (#202 (a)) | PRD-F11 |
> | **Q3.** Whether converting a buyer's money is regulated | #435 flag (a) and #586: built, switched off until counsel answers | PRD-F18 |
>
> **Sources.** The flows (D.1) and timers (D.2) were read from the code at `b7280787`. The Stripe
> facts (D.3) were read from Stripe's own documentation with the Stripe CLI on 2026-11-18, read-only
> and with no account access. The ages (D.4) are measured by `finance.read_escrow_age()` on a seeded
> local database, so they are **synthetic**: they show the reader works, not how real money behaves.

### D.1 How the money moves today

1. **Every card payment is charged on the platform's Stripe account.** Projective is a GB platform
   on Stripe Connect, using Separate Charges & Transfers with Express connected accounts on Accounts
   v2 (Decision #125). A charge carries no `on_behalf_of`, no `transfer_data` and no application fee
   (`stripe-rails.ts`, `paymentIntentParams`), so Projective is the business of record for the
   charge. Settled money is credited to the payer's ledger wallet (`finance.settle_card_payment`).
   The platform is ruled to settle in nine currencies (GBP USD EUR CAD AUD JPY SGD CHF ZAR, Decision
   #423).
2. **Escrow is held from that wallet**, as a row in `finance.escrows`. It is a ledger record inside
   the platform balance, not a separate account at Stripe or a bank.
3. **On release, the payee's share waits 7 days** as a `finance.pending_releases` row (Decision
   #191), then becomes the payee's **Available** wallet balance.
4. **Money leaves the platform balance only when someone withdraws.** `begin_payout` debits the
   wallet, then a Stripe Transfer moves the amount from the platform balance to the payee's
   connected account (no `source_transaction`), and Stripe pays their bank on its own schedule. A
   payee may automate this with a weekly, monthly or threshold payout schedule (ruling M6). Without
   one, an Available balance stays put until the payee asks.
5. **So four kinds of users' money sit in the platform balance:** client top-ups not yet spent,
   escrow (held, reserved or disputed), releases still inside their 7 days, and payees' Available
   balances not yet withdrawn. Escrow is only part of it.
6. **The platform carries the losses.** Connected accounts are created with
   `losses_collector: "application"` and the recipient configuration (`stripe-rails.ts`), so the
   platform owns refunds, chargebacks and negative balances. The ledger is single-entry with
   materialised balances (ruling M2 A; the shadow journal is Decision #463). `finance-model.md` §9
   says the funds are "legally segregated", but nothing in the code can show that.

### D.2 The timers the platform enforces today

| Money | Timer | Source | Status |
| :-- | :-- | :-- | :-- |
| Unclaimed prepaid ticket escrow | **120 h** (a productised service) or **168 h** (a client project), then refunded whole to the payer's wallet | Decision #428; `prepaid_service_ttl_hours` / `prepaid_project_ttl_hours`; `fn_sweep_expired_prepaid_escrows`, every 15 min | Built and running |
| A claimed ticket nobody works on | **1,440 min** idle, then back to the backlog, with its escrow refunded to the client | #338 D1; `claim_ttl_minutes`; `projects.fn_release_expired_claims` | Built, but its job is registered **paused** (`enabled = false`) until PM-WP1 hardens it |
| A submission the client never reviews | **14 days** (notices at 7 and 13), then auto-approve and the standard payout | Ruling P3; PM-GH1 | **Built** (PM-GH1, #599): the hourly `projects-auto-approve-submissions` sweep and the reminders queued at send (`finance-model.md` §8) |
| A session seat | **24 h** after its sitting ends, then released (a cohort seat waits for the cohort's last sitting) | #171, #211; `session_payout_hours`; `auto_release_session_escrow`, every 15 min | Built and running |
| A later stage paid for ahead (`reserved`) | **None of its own.** Held when the ticket reaches its stage; refunded only by an event on its ticket (completed, cancelled, deleted, the stage removed, a service cancel, the prepaid TTL) | #430; `fn_refund_ticket_reservations` | Built |
| A disputed escrow | Respondent **48 h**, then escalated; the review target is **72 h**. Past it the case stays held, and the operators are alerted daily | #212; `dispute_response_hours`, `dispute_review_hours`; `sweep_disputes` | Built. **No maximum:** the money waits for a ruling |
| A release inside its clearing window | **7 days**, then Available | #191; `pending_release_days`; `fn_mature_pending_releases`, hourly | Built and running |
| A payment dispute on clearing money | Freezes the payee's pending rows (`on_hold`) until the card dispute is decided | Ruling M3; FBP DB6 | Built (FBP DB6, #532) |
| A payee's Available balance | **None.** It stays until the payee withdraws or their payout schedule runs | Ruling M6; `finance-payout-schedules`, every 15 min | Built |
| A client's top-up | **None.** Spent, or withdrawn, at the client's pace | PRODUCT_SPEC §Escrow, Wallets & Finance | Built |

### D.3 What Stripe documents

Read 2026-11-18 from docs.stripe.com. The bullets paraphrase Stripe; they are not legal advice and
not Projective's reading of the law.

- **When charged money can move.** A transfer is paid from the platform's available balance, and one
  that exceeds it fails and is not retried. A transfer that names its charge (`source_transaction`)
  succeeds at once, but waits for that charge's funds to become available. In GB, a new account's
  first payment settles after 7 days and later ones after 3 business days by default
  ([SCT](https://docs.stripe.com/connect/separate-charges-and-transfers),
  [balances](https://docs.stripe.com/payments/balances)).
- **Holding money.** Stripe recommends holding money only for a clear purpose, with a commitment to
  transfer it when an event happens or a condition is met. It advises against holding money
  arbitrarily, says platforms should pay connected accounts as soon as they are identified (usually
  at the charge), and tells a platform that is unsure to ask its legal advisor
  ([account balances, "Holding funds"](https://docs.stripe.com/connect/account-balances)).
- **The 90-day figure.** The same section says Stripe may, for compliance reasons, hold funds in
  reserve for a period set by the business's country: 10 days in Thailand, 2 years in the United
  States, **90 days everywhere else**. The page does not say whether the period runs on the
  platform's balance or the connected account's. The manual-payouts page applies the same table as a
  hard deadline for paying out money held in a connected account's balance
  ([manual payouts](https://docs.stripe.com/connect/manual-payouts)). We found no documented
  deadline for creating an SCT transfer after a charge.
- **Escrow, by name.** Stripe says, on the manual-payouts page, that "Escrow has a precise legal
  definition, and Stripe doesn't provide escrow services". Projective's product, code and public
  copy call the held money "escrow".
- **Funds segregation exists, as a private preview available in GB.** Allocated money sits outside
  the platform balance, can only be transferred to a connected account, and is protected from
  platform payouts, unrelated refunds and chargebacks, and Stripe fees. It requires the platform to
  carry negative balances (Projective does), a `source_transaction` on every transfer (Projective
  sets none), and no `on_behalf_of`. Only Visa, Mastercard, Discover, American Express and Swish
  payments made without `automatic_payment_methods` qualify (Projective's express-wallet path uses
  them), and recipient accounts cannot take cross-border payouts. It is requested through a Stripe
  account manager ([funds segregation](https://docs.stripe.com/connect/funds-segregation)).
- **Cross-border.** Transfers on the payments balance work between the US, Canada, the UK, the EEA
  and Switzerland. Outside those, the platform and the account must be in the same region. Accounts
  on the recipient service agreement cannot receive cross-border payouts without Global Payouts, and
  their transfers take an extra 24 hours to become available. Projective creates its connected
  accounts with the recipient configuration
  ([SCT](https://docs.stripe.com/connect/separate-charges-and-transfers),
  [cross-border payouts](https://docs.stripe.com/connect/connect-cross-border-payouts),
  [service agreements](https://docs.stripe.com/connect/service-agreement-types)).
- **Who answers for what.** Without `on_behalf_of` the platform is the business of record, and its
  balance pays refunds, chargebacks and Stripe fees. Stripe recommends SCT only where the platform
  also carries connected accounts' negative balances. Merchant of record is judged from the
  customer's point of view, and Stripe suggests legal advice where that is unclear
  ([charges](https://docs.stripe.com/connect/charges),
  [merchant of record](https://docs.stripe.com/connect/merchant-of-record),
  [risk management](https://docs.stripe.com/connect/risk-management)).
- **A failed bank payout (Q2).** The bank returns the money, the payout's
  `failure_balance_transaction` puts it back in the account's Stripe balance, and the bank account
  is disabled until it is updated. A payout can read `paid` and turn `failed` up to 5 business days
  later. Stripe's general payouts page says it reattempts at the next scheduled payout once the
  details are corrected. The Connect pages we read do not say so for connected accounts
  ([payouts](https://docs.stripe.com/payouts),
  [payout object](https://docs.stripe.com/api/payouts/object),
  [connected-account payouts](https://docs.stripe.com/connect/manage-connected-account-payouts)).
- **Currency conversion (Q3).** Under SCT without `on_behalf_of`, Stripe converts a charge into the
  platform's currency, and converts again at transfer if the connected account's currency differs
  ([Connect currencies](https://docs.stripe.com/connect/currencies),
  [FX Quotes](https://docs.stripe.com/connect/currencies/fx-quotes-api)). The pages we read say
  nothing about a platform converting money in its own ledger.
- **Not documented on the pages read:** money transmission, licensing, safeguarding (outside
  stablecoin custody) or e-money.

### D.4 The ages, measured

`finance.read_escrow_age()` (00001200, operators only) reads seven kinds of held money, one per
clock in D.2: `held_bound`, `held_prepaid`, `held_seat`, `reserved`, `disputed`, `pending` and
`on_hold`. For each kind and currency it gives the count, the total, the oldest, the p50, p90 and
maximum age in days, and the count and total older than 30, 60 and 90 days. Age runs from when the
money entered that state, so a release starts a second clock, and the total time in the platform
balance is the two added together. The probe `supabase/probes/escrow_age.sql` proves the figures on
a fixture. The reader moves nothing.

**Seeded local database, read as the seeded operator at 2026-11-18 19:41 UTC** (synthetic: the seed
dates its rows relative to the last reset):

| Kind | Currency | Count | Total | Oldest | p50 | p90 | Max | Over 30 / 60 / 90 days |
| :-- | :-- | --: | --: | :-- | --: | --: | --: | :-- |
| `held_bound` | USD | 5 | US$107,000.00 | 2026-11-06 | 9.0 | 11.6 | 12.0 | 0 · 0 · 0 |

The seed holds no prepaid, seat, reserved or disputed escrow and no pending release, so those kinds
have no row. The probe covers every kind on its own fixture.

Payees' and clients' Available wallet balances are outside the reader, because a wallet balance has
no single age. On the same database they came to US$54,799.75 across 15 wallets: freelancers
US$25,515.32, businesses US$18,897.00, users US$7,500.00 and teams US$2,887.43. All of it sits in
the platform balance until it is withdrawn or spent.

On production, the operator reads the same figures from `/admin/ledger`'s Escrow age section. That
page is FBP DB16's and has **not landed yet**, so until it does, the read is
`select finance.read_escrow_age()` as an operator.

### D.5 The questions for counsel

**Q1 (ruling M2, PRD-F15).** A GB platform holds users' money in its own Stripe balance under
Separate Charges & Transfers, as D.1 describes. It holds escrow until approval, 7 days of clearing,
payees' released balances until they withdraw, and clients' top-ups.

- (a) May it hold each of these four in its own balance at all, and if so for how long?
- (b) Does any of them make it a payment institution or e-money issuer, or bring a safeguarding
  duty? Does calling it "escrow" carry a legal meaning it cannot meet?
- (c) Is "legally segregated" (`finance-model.md` §9) a claim it can make? Would Stripe's funds
  segregation, or transferring to the payee's connected account at release instead of at withdrawal,
  change the answer?

**Q2 (ruling M9, PRD-F11).** When a payee's bank rejects a payout, the money is already in the
payee's connected account and stays in its Stripe balance until Stripe pays it again (#202 (a)). Is
leaving it there the most widely acceptable option in law, or must it return to the platform wallet?
Is there a limit on how long it may stay there?

**Q3 (#435 flag (a), #586, PRD-F18).** At checkout, Projective converts a buyer's
billing-currency money into the seller's currency inside its own ledger. It uses a locked 30-minute
quote with a disclosed margin of 150 basis points (seeded, switched off), and holds the converted
amount until payout, possibly for weeks (#435, #436 (C)).

- (a) Is that a regulated currency-exchange or dynamic-currency-conversion service?
- (b) What markup disclosure is owed?
- (c) A refund returns the exact amount paid, margin included. Does that meet UK cancellation rules?

### D.6 What the answers decide

| If counsel says | Then the platform must decide | Where it lands |
| :-- | :-- | :-- |
| A maximum hold, for some or all of the four kinds | Per kind, what happens at the maximum: **refund** the payer, **release** to the payee, or **escalate** to an operator. Plus the alert thresholds (`read_escrow_age`'s 30 / 60 / 90 days) | A sweep per kind; MR4's money alerts; D.2's "None" and "No maximum" rows |
| Transfer at release, not at withdrawal | Move the Transfer from `begin_payout` to the release. This puts the 90-day figure in D.3 on the connected account's balance | `PaymentBackendService`, `fn_mature_pending_releases`; the journal (#463) |
| Funds segregation | Ask Stripe for the preview (a human act), and set `source_transaction` on every transfer | `stripe-rails.ts` `transferParams`; Decision #125 |
| "Escrow" is the wrong word | Rename it in the public copy and the legal documents | PRD-M1; PRODUCT_SPEC; the legal content |
| Q2: return the money to the wallet | Reverse the transfer on `payout.failed` | FBP SV8; `finance-model.md` §8 |
| Q3: conversion may run, with a stated disclosure | Switch on `fx_checkout_enabled`, keep or change `fx_spread_bp`, and write the disclosure copy | #435 (C); FBP DB17; PRD-F18 |

**Counsel's answer:** Q1 ______ · Q2 ______ · Q3 ______ (by, date)

---

## PART E — COUNSEL BRIEF: THE LEGAL LIBRARY AND THE OPEN COMPLIANCE QUESTIONS (2026-11-23)

> **Status: WRITTEN 2026-11-23 (Decision #528); awaiting counsel.** It rules nothing and draws no
> legal conclusion. It puts three things in front of counsel as one brief: the six legal documents
> (E.1), every open ⚖️ item that Part D does not hold (E.2), and the regimes to rule in or out
> (E.3). E.4 is the owner's runbook for each document counsel approves, and E.5 lists what counsel
> needs before starting. Part D (#473) keeps the money questions: how long users' money may sit in
> the platform balance and whether "escrow" is the right word (Q1), a failed bank payout (Q2), and
> checkout currency conversion (Q3). They are not repeated here.
>
> **Sources.** The library, the code and the decision log were read at `3ec3592c`. Every clause of
> every document names its source in the code (`content.test.ts` pins a citation on each). LEGAL LG1
> brought the drafts in line with the product (#531, #540; the monitoring signals with LG7, #529),
> and E.1.7 is its drift table.

### E.1 The library

**How it works today** (Decision #270). Each document is a versioned TypeScript content module in
`apps/web/features/legal/core/content/`, compared clause by clause (`?compare=`) and downloadable
per version as a PDF. Versions are append-only once published. Every version carries
`reviewedAt: null`, so every page shows "Draft — pending legal review", is `noindex`, and is left
out of `/sitemap.xml` (`core/view.ts`, `core/sitemap.ts`). Sign-up records three of the six (#446):
the Terms and the Acceptable Use Policy as `accepted`, the Privacy Policy as `shown`, at versions
the database re-checks. The Terms link the Escrow Terms and the IP Transfer Deed, and on the owner's
choice of A (E2.16) a payer's first funding records the one and a maker's first paid claim the other,
once per version (LG3, #534). Checkout and an owner's assignment are not asked yet (PRD-M10).

#### E.1.1 Terms of Service (`terms`)

- **Newest version:** 2.0, effective 2026-10-17. Version 1.0 (2026-08-01) is a reconstructed
  baseline that was never published, kept so Compare has something to compare with. The owner ruled
  it is removed before launch (#270 (b), E.4).
- **Governs:** the agreement between a user and Projective: accounts, age, roles, verification,
  hiring, payments and fees, conduct, content and IP, closing an account, the platform's role and
  its limits, and changes.
- **Rules it states:** no hiring yourself through a second account (PRODUCT_SPEC §Identity, Taxes &
  Compliance 3); the age bands, with 13–17 restricted and under-13 refused (#190, #192, #208);
  payout-ready verification before earning (#196); the invitation cooldown and proposal allowances
  (#228 (E)); a flat 5% stage-completion fee (`platform_fee_bp` 500; `finance-model.md` §1.1); the
  deletion windows (#156); the platform as system of record, not a party to the work (PRODUCT_SPEC
  §Dispute Resolution 5).
- **Open clause-level questions:** whether accepting these Terms at sign-up is the assignor's signed
  writing for a copyright assignment (E2.16); where the sellers' tax duties are stated (LG1 stop (a)
  puts them here; E2.24).

#### E.1.2 Escrow Terms (`escrow-terms`)

- **Newest version:** 2.0, effective 2026-10-17, its draft last corrected 2026-12-22 (#795). Version 1.0
  (2026-08-01) is a reconstructed baseline, removed before launch (#270 (b)).
- **Governs:** how money for work is held, released, refunded and split.
- **Rules it states:** no hold, no work (#165); when money locks, including prepaying (#197);
  release, the pipeline Chain Reaction (#210) and automatic approval 14 days after work is sent (#599); the
  deadline bonus (#468, #572); each session sitting its own transaction (#211), with the 24-hour rule, the
  late-booking grace, group seats and paid calls (#343, #344); the client's 3.5% service fee and the seller's
  12%, 10% and 8% commission (#764); the 7-day pending window (#191) and when Pending money can be held (#532);
  Fair Exit at 0 to 100%, never less than the work has earned, with 48 hours to contest it (#594, #602);
  removal, deletion and cancelling a project (#605, #467); disputes about a no-show (#212), a ticket (#548)
  and a digital product (#470); refunds, card disputes (#200, #126, #532) and the 24-hour claim expiry
  (#516); business wallets (#230 (c), #240); withdrawals only to a verified payout account (#202). The figures
  are the seeded `security.platform_params`.
- **Open clause-level questions:** whether a payer accepts these terms at funding (E2.16); the word "escrow"
  (Part D Q1 (b)); and, from #795:
  1. `release`: is approval by 14 days' silence fair and prominent enough for a consumer, and must it also be
     said at the point of payment?
  2. `release`: does it leave a consumer's remedies for work that is not as agreed untouched, and should the
     clause say so? The Terms already say nothing in them limits a right that cannot be limited.
  3. `release`: may the next stage's money be held after an automatic approval without a fresh instruction from
     the payer?
  4. `fair-exit`: is 48 hours long enough for a freelancer to contest, given that silence settles the payment?
  5. `sessions`: can the whole price of a group seat be kept once its first sitting has started, or of a sitting
     cancelled late, when the client is a consumer? How does that sit with a right to cancel (E2.12)? And when
     it is the freelancer who cancels a seat in a started group, may the client still pay for the sittings held?
  6. `refunds-and-chargebacks`: may a freelancer's Pending money be taken when a payer wins a card dispute the
     freelancer has no part in?

#### E.1.3 Privacy Policy (`privacy`)

- **Newest version:** 1.4, effective 2026-12-16 (promoted listings counted, never shown to under-18s,
  #770). 1.3 (the legal hold and backups) and 1.2 (the erasure windows, IDENTITY ERA2, #620) are
  effective 2026-11-30. 1.1 is
  effective 2026-11-18 (the self-serve data copy, #450) and 1.0 2026-10-17.
- **Governs:** what personal data Projective stores, why, who processes it, how long it is kept, and
  the rights over it.
- **Rules it states:** the data categories the schema stores; the uses (leakage screening, identity
  checks, the AML monitoring signals on legitimate interest from 1.1 (#529), reputation,
  notifications, the newsletter and marketing email only with a yes); young people (high-privacy
  defaults for 13–17 under the Children's Code; nothing kept for an under-13 attempt); the
  processors the server talks to (Supabase, Stripe, Google Web Risk, Voyage AI, sign-in providers,
  S3-compatible storage, calendar providers, Zoom), some only "when switched on" (#270 (h));
  identity documents through Stripe
  Identity, with personal data encrypted in Supabase Vault; retention "typically 7 years", a 30-day
  erasure and a 90-day freelancer removal; a self-serve copy of your data (#450); security.
- **Open clause-level questions:** the data controller's identity is absent (#270 (h); E.5); the
  owner's per-class retention table (E2.2) and the backup statement (E2.3) are not stated yet; the
  explicit ≤ 30-day erasure path is in the 1.2 draft, with security logs at 12 months and searches
  at 90 days (IDENTITY ERA2, #620).

#### E.1.4 Cookie Policy (`cookies`)

- **Newest version:** 1.0, effective 2026-10-17.
- **Governs:** every cookie and browser-storage key the site sets.
- **Rules it states:** the sign-in cookies (`sb-access-token`, `sb-refresh-token`,
  `pj_session_transient`, `pj_pending_verification`, the sign-in code verifier, `pj_join_age_lock`);
  two preference cookies (`pj.a11y`, `pj.currency`); Stripe's cookies on the payment steps only;
  `pj.dev.*` in development builds only; local and session storage, the `pj-offline` IndexedDB queue
  and the `pj-shell-v1` service-worker cache; no third-party analytics or advertising tags.
- **Open clause-level questions:** keys declared in code but never set (#270 (g)), which LG1 step 5
  reconciles against the setters; which items are strictly necessary and which need consent (E.3,
  PECR); no non-essential cookie under 16 (#336 I4; IDENTITY MIN1).

#### E.1.5 Acceptable Use Policy (`acceptable-use`)

- **Newest version:** 1.0, effective 2026-10-17.
- **Governs:** what users may and may not do: keeping payments on the platform, what public pages
  may contain, the creative safe harbor for private work, what is never allowed, reporting, and the
  consequences.
- **Rules it states:** the Protected Phase and contact masking (#147); public pages never carry
  contact or payment details; the two-zone content model (#148); AML, round-tripping and sanctions
  (PRODUCT_SPEC §Identity, Taxes & Compliance 3); reports kept as an immutable snapshot, the
  reporter never revealed; penalties that feed the Reliability Index and Standing.
- **Open clause-level questions:** it states rules whose automated enforcement is planned (#270
  (e)): public-copy refusal and image screening; the report button is built (T&S R1–R3 and R2, #635,
  PRD-D9); the
  `/contact` link.

#### E.1.6 IP Transfer Deed (`ip-transfer-deed`)

- **Newest version:** 1.0, effective 2026-10-17.
- **Governs:** who owns the work delivered through a project, when ownership passes, and the record
  Projective keeps.
- **Rules it states:** the project's IP setting (`projects.projects.ip_ownership_mode`:
  `exclusive_transfer`, `licensed_use`, `shared_ownership`, `projective_partner`; and
  `portfolio_display_rights`); ownership passes on final escrow release; the maker's portfolio
  right; Request to Sell (#493); work made outside a project; the record of transfer (built: LG4,
  #643); IP disputes; only an adult account transfers ownership (PRODUCT_SPEC §Age guardrails).
- **Open clause-level questions:** the assignor's signature (finding 2; E2.16); the word "deed"
  (finding 3; E2.17); "finally released" against escrow that releases per ticket and matures 7 days
  later (finding 5; LG4 stop (a)); a Fair Exit's partial release (E2.18); `projective_partner` has
  no terms (#270 (f); E2.19); the licence `licensed_use` gives the client, and the licence a Request
  to Sell grant creates (E2.14); PRODUCT_SPEC §Digital Marketplace 1 says a grant changes the IP
  status to Shared Ownership, which a partial grant cannot do (#493 (c)).

**Two more documents** (LG1 stop (a), ruled 2026-11-23, #540): the **Copyright & Notice Policy**
(`copyright` 1.0: how to report a copy through the contact form until SC8's notice form opens, staff
review, takedown, a review on request; the notice fields, counter-notice and repeat-infringer rule are
E2.10) and the **Marketplace Licence Terms** (`marketplace-licence` 1.0: the licence the listing shows,
delivery, the download notice, refunds through the contact form, price and tax; the licence wording
and a Request to Sell grant are E2.14). Both are drafts for counsel with the rest. A Data Processing
Addendum with a sub-processor list waits until the first business client asks for one.

#### E.1.7 Drift found by LG1

LG1 (#531) checked every clause of every newest version against its cited source and the code, and
corrected the drafts in place (the drafts are unpublished, so no version was added). Where a fixed
clause differs from E.1.1–E.1.6 above, the draft is right and #531 (B) lists the change. #270 (c),
(d), (e), (g) and (o) are settled (#531 (C)). These rows stay open, because the rule itself is
unsettled or only counsel or the owner can answer:

| Document · clause | What it says now | What is true / unsettled | Source | For |
| :-- | :-- | :-- | :-- | :-- |
| Terms `payments` | No tax collected at checkout today; services and sessions: the seller | Who answers for tax on a digital product while `tax_collection_enabled` is off, and whether "the price shown" may stay tax-exclusive for consumers | #490 (c); E2.24; LG8 | Counsel |
| Privacy `who-we-are` | "Projective is responsible…", with no legal identity | The controller's legal name, company number, registered address, ICO number and data-protection contact | #270 (h); E.5 item 1 | Owner |
| Privacy `retention` | No period for newsletter, contact-request, acceptance or push data | `ops.contact_requests` is never deleted; newsletter subscriptions, `org.legal_acceptances` and push subscriptions have no stated period | `00000013`, `00000025`, `00000011`; E2.2 | Owner, counsel |
| Privacy `sharing` | No hosting provider named | The host that serves the app and sees every request is not in `.env.example`; only a hosted environment can name it | SYSTEM_ARCHITECTURE §Environment Variable Contract | Owner |
| Cookie Policy `local-storage` | The tab's discovery key and the device's recent views and searches are disclosed | Set for every reader, guests and 13–17 accounts included, with no consent: strictly necessary, or consent first (PECR reg. 6)? | `discovery-beacon.ts`; `storage-keys.ts`; PRD-M8; E2.25 | Counsel |
| Cookie Policy `other-services` | Turnstile, the YouTube embed (on play) and the preview viewers may set their own cookies | Whether loading a provider's frame on the reader's own click is consent enough, and whether Turnstile's processing needs its own notice | `utils/csp.ts`; #401; #447; E2.25 | Counsel |
| AUP `consequences` | Removal, suspension or closure | The penalty ladder of PRODUCT_SPEC §Messaging 1.C (penalties into the Reliability Index and Standing) has no writer for a policy breach, and no suspension mechanism exists | `security.penalties`; audits/trust-safety.md | Owner (T&S) |
| AUP `keep-payments-on-projective` | Masks emails, phone numbers and payment or messaging links | Bank numbers and IBANs are forbidden but not masked: `comms.mask_pii` has no pattern for them | `00001300` `comms.mask_pii` | Owner (T&S) |
| IP Transfer Deed `shared-ip` | Ask; the Client agrees, wholly or in part; no sale without it | What a grant gives the maker (#493: a right to sell at a royalty; the licence wording counsel's) and PRODUCT_SPEC §1's "changes to Shared Ownership"; Request to Sell is not built | #493 (c); E2.14 | Counsel |
| IP Transfer Deed `the-projects-setting` | | `projective_partner`: "set out separately for each partner" | The mode has no terms | #270 (f); E2.19 | Counsel, owner |

Product observations, no text change: every money door refuses a 13–17 account but
`finance.fn_ensure_wallet` does not (PRODUCTION_READINESS §C); the 10-invitations-in-10-minutes cap
is an in-memory limiter per server instance; an erased account's handle is not held.

### E.2 Every open ⚖️ item not in Part D

"Owner's position" is the ruling or recommendation on record; "—" means none. The last column is
what waits on counsel's answer. Every switch named there ships off, and no agent switches one on.

#### Privacy and data

| # | Question | Source | Owner's position | What waits |
| :-- | :-- | :-- | :-- | :-- |
| E2.1 | Does holding users' money in platform wallets make Projective AML-obliged under MLR 2017? | #336 ruling I1 | **No**, but AML-ready: the data half (CDD and KYC references, the monitoring signals, retention long enough for the AML period) runs from day one; the programme half (MLRO, review queue, registration, exports) stays dormant | LEGAL LG7 (the signals; the Safety Hold, off) · IDENTITY X2 (the programme flags) · PRD-M6, MW-58 |
| E2.2 | The retention period for each record class: ledger and invoices (7 years after the financial year; DE and FR 10), the legal-hold identity set (5 years after the relationship ends), seller tax-reporting data (6 years UK, 10 EU), dispute records and evidence (6 years after closing), consent records (account life + 6 years), security logs (12 months), search logs (90 days) | #336 ruling I1; `finance-model.md` §17 | The table at the end of this file: the longest period any obligation could need, each a `security.platform_params` dial with a per-country override | IDENTITY ERA2 (every dial built and seeded with this table, #620; `retention_search_query_log_days` since OPS4 #515) · ERA4's purge reads the hold, ledger, tax and dispute periods (#631) · E.1.3's retention clause |
| E2.3 | May the erasure statement say erased data persists only in encrypted backups for at most 30 days (the PITR window plus rotation), is never used for normal access, and is erased again on any restore? | #336 ruling I1; IDENTITY ERA4 | Yes, as stated, with a personal-data-free tombstone log the restore runbook replays (ICO "beyond use"). The erasure sweep also copies each tombstone to an external write-only bucket (#610 (B)); counsel confirms that provider as a processor, and whether a bare subject id is personal data | IDENTITY ERA4, built (#631: the vault, the tombstone and its bucket copy, the replay and its runbook; Privacy Policy 1.3 DRAFT states it) · OPERATIONS OPS6 stop (e) (PITR on production, its window ≤ 30 days) |
| E2.4 | (a) May minors (13–17) hold workspace seats through an adult-proxy model, and on what terms? (b) Is one global rule for EU/EEA users aged 13–15, on a basis other than consent, with no marketing email and no non-essential cookies under 16, enough? | #336 ruling I4 (h) | (a) Build the proxy behind a flag that stays off (today a trigger refuses every minor seat), business seats only (#611). (b) Yes, one global rule | IDENTITY MIN2's flag · USER_FLOWS ID-30 (⏸) · MIN1 |
| E2.5 | How long is a dispute's Evidence Vault snapshot kept (stage rooms, ticket history, submitted file versions, the terms at raise), including against an erasure request? | PROJECTS EX3 (#558) | 6 years after the dispute closes (the table in E2.2); EX3 builds with no purge | PROJECTS EX3's purge · USER_FLOWS PJ-43 |
| E2.6 | May the original of a message deleted "for everyone" be kept, unseen by the parties, as evidence? | PROJECTS CH1 (#562) | Recommended: keep originals for evidence, the period left open | PROJECTS CH1's retention period (built with no purge, #562) |
| E2.7 | May a project invitation be emailed to an address with no account (one transactional message naming the inviter, no reminders)? On what lawful basis? | PROJECTS NO1 (#753) | Recommended: yes, behind a switch. **Ruled by the owner 2026-12-11 (#753):** yes, each mail saying why it came, with a stop and a wrong-recipient report; the switch is on | PROJECTS NO1's platform-param switch · USER_FLOWS PJ-17 |
| E2.8 | Is the idle-basket reminder lawful on the person's Marketing opt-in alone, or may a signed-in buyer's own basket rely on a soft opt-in? | #492 ruling (1), flag (a) | It is Marketing: sent only with the category on, one-step opt-out, never to a 13–17 account | `comms.basket_nudge` (`security.feature_flags`) · USER_FLOWS MK-18 |
| E2.25 | Two browser-storage entries are set for every reader, a guest or a 13–17 account included, with no consent: the tab's discovery key, sent with the events that measure and rank search, and the device's list of recently opened items and recent searches. Are they strictly necessary under PECR reg. 6, or does each need consent first? And is a third-party frame loaded on the reader's own click (an article's video, a file preview's provider viewer) consent enough for the cookies that provider sets? | LG1 (#531 (D)); E.1.7 | The Cookie Policy discloses both; no consent surface exists | PRD-M8; the Cookie Policy's `local-storage` and `other-services` clauses |
| E2.26 | May a signed-in adult's own viewing and search history choose the promoted listings on their Explore home, with a label saying so and an off control in Settings, or does it need consent first (UK GDPR Arts 6 and 21(2), direct marketing)? | Decision #770, flag (c) | Legitimate interest with an opt-out; never a 13–17 account, never on a typed search | `promo_personal_enabled` (off); the Explore home has no promoted slot until then |
| E2.27 | Before sellers may buy clicks or pay more on a promoted sale: are the terms of sale, the label "Promoted" and the ranking disclosure enough under the DMCC Act 2024 and P2B Regulation Art. 5? Does the 20% rate need its own acceptance? | Decision #770, flag (c) | The label and reason on every slot; the price shown and confirmed before starting; organic rank never sold | `promo_paid_enabled`, `promo_sale_share_enabled` (off) |

#### Safety and moderation

| # | Question | Source | Owner's position | What waits |
| :-- | :-- | :-- | :-- | :-- |
| E2.9 | Known illegal imagery: which hash list or provider (PhotoDNA Cloud Service or an equivalent), which reporting body per jurisdiction (NCMEC, IWF / NCA, …), how long matched material is preserved and who may access it, and whether the provider becomes a sub-processor | #340 ruling T5 (g); TRUST_SAFETY H1 | Yes, hash-match in both zones | `HASH_MATCH_LIVE` (default `false`) · PRD-D14 |
| E2.10 | The inbound copyright notice regime: the fields a valid notice needs, the counter-notice and its waiting period, the repeat-infringer rule and its threshold (and whether a strike counts against the person, the owning workspace or both), the designated agent, the public copy, how much of a notice the seller sees, and how long a non-user's notice data is kept | #496 (C), flags (b), (c); #393 B8 | The mechanism is ruled: a `notice` report source that needs no account, and a takedown hold only an operator lifts | MARKETPLACE SC8's public-form switch · USER_FLOWS MK-47, PRD-D9 · the planned Copyright & Notice Policy |

#### Consumers and the marketplace

| # | Question | Source | Owner's position | What waits |
| :-- | :-- | :-- | :-- | :-- |
| E2.11 | Before Pay, a basket that delivers files shows "Digital files are non-refundable once downloaded" and an unticked box: "I want the files now, and I understand I lose the right to a refund once one has downloaded in full" (PRODUCT_SPEC §Digital Marketplace 6). Are these words enough for the digital-content waiver, and may a refund then be refused? | #393 ruling A8 (#488) | "Downloaded" means delivered in full; the tick is recorded with each product line | `finance.delivered_refund_refusal` (off) · USER_FLOWS MK-29, MK-31 |
| E2.12 | Nothing tells a consumer about a statutory right to cancel, for services, sessions or products. Which purchases carry one, what must be said before and after the contract, and does a service or session that starts inside the cancellation period need the buyer's express request? | —| — | No work order yet: a candidate gap, not a readiness row |
| E2.13 | May a buyer-started refund of a card-paid line land in the buyer's wallet, or must it go back to the card unless the buyer agrees otherwise? | [`marketplace.md`](../build-prompts/marketplace.md), "For counsel" | —. As built and planned: FBP DB21 credits the wallet; MR3 keeps card refunds operator-only | FBP DB21's refund destination · MR3 · PRD-F12, USER_FLOWS MK-31 |
| E2.14 | The licence a Request to Sell grant creates; and whether the `licensed_use` licence a client gets is exclusive (a resale may breach an exclusive licence). Is stopping the royalty when the client's account is erased enough? | #493 (A), (C), (F) | Agreed per request, 0–50% of the seller's net after commission; the client grants it whole or in part; it stops on erasure | MARKETPLACE SC7's grant switch (`security.platform_params`) · USER_FLOWS MK-46 · the planned Marketplace Licence Terms |
| E2.15 | The anti-piracy and delivery specs (unbuilt) assume these answers: originals screened by the content classifier only if the owner rules so (A10); originals kept while any entitlement lives, with a stated re-download window (A11); an opaque watermark token, not literal buyer ids (B1); a creator never learns a traced buyer's identity except through legal process (B3); the creator, not Projective, sends a takedown notice (B6); a client co-owner is notified of a takedown, not asked (B7); buyers are told before payment that files carry a traceable mark, likely with a DPIA; whether health or research scans may be listed at all | #393; `architecture/asset-delivery.md` §13; `architecture/anti-piracy.md` §13 | The specs' recommendations | ASSET_DELIVERY phases 1+ and the anti-piracy engine (no work order yet) |

#### Intellectual property

| # | Question | Source | Owner's position | What waits |
| :-- | :-- | :-- | :-- | :-- |
| E2.16 | An assignment of copyright needs a writing signed by or on behalf of the assignor (CDPA 1988 s.90(3); 17 U.S.C. §204(a)). Is the maker's click acceptance a signature? Is acceptance at sign-up enough, or must the maker accept the deed, and the payer the Escrow Terms, when each first commits? Who signs: PRODUCT_SPEC §Identity, Taxes & Compliance 4 has Projective sign, while §Age guardrails has the adult party "sign IP transfer deeds" | stop 4 | **A**: each accepts once per version, at the first paid claim or the first funding (LG3, being built). B (the Terms' links) only if counsel says so | LEGAL LG3 (the acceptance rows) · LG4 (the record carries the platform's signature and the assignor's acceptance by reference) · PRD-M4, MW-56 |
| E2.17 | In English law a deed has execution formalities (LP(MP)A 1989 s.1) that a click cannot meet. May the document keep the name "IP Transfer Deed", and what should the record of transfer be called? | LG4 stop (d) | Ruled (#530, LG4 stop (d)): "deed" stays in the code; the UI says "Transfer record" until counsel rules | LG4's label · the document's title |
| E2.18 | A Fair Exit releases part of a held escrow. What happens to the IP in the work delivered so far? | LEGAL LG4 stop (b) | Ruled (#530, LG4 stop (b)): no transfer record; counsel words what the deed says happens | LG4 · the deed's `when-ownership-passes` clause |
| E2.19 | The `projective_partner` IP mode is a value of `ip_ownership_mode`, labelled "Projective partner terms" in project setup (`setup-format.ts`), but its terms are "set out separately for each partner" and none exist. Define it, or retire it? | #270 (f) | — | The deed's `the-projects-setting` clause · the mode's place in the project IP setting |

#### Tax

| # | Question | Source | Owner's position | What waits |
| :-- | :-- | :-- | :-- | :-- |
| E2.20 | Who is liable for tax on a marketplace sale, where, and on what? The platform charges every card payment on its own Stripe account (Part D, D.1). | #490 (A) | **A, split by kind**: the platform collects through Stripe Tax on digital products only; on services and sessions the seller is named as responsible. Widening `tax_collected_kinds` needs no rebuild | `tax_collection_enabled` (off) · MARKETPLACE CK4 · PRD-M5, USER_FLOWS MK-20, MW-57 |
| E2.21 | Prices exclude tax and tax is added at checkout. Does that display meet the UK drip-pricing rules (DMCC Act 2024) and the price-indication rules for consumers? | #490 ruling (2), flag (c) | Tax-exclusive, added at checkout | CK4's price display |
| E2.22 | Stripe warns that `txcd_10000000` (General - Electronically Supplied Services) is too broad for US state taxability, and the `course` code assumes delivery that both streams and downloads. Are the seven product tax codes right? | #490 (C), flag (d) | The codes tabled in #490 (C) | CK4's tax-code map |
| E2.23 | Tax on Projective's own fees (the seller's stage commission, the client's 3.5% service fee, the marketplace commission, `finance-model.md` §1, Decision #764): the place of supply, the registrations, and whether a business payer's reverse charge applies. And is a fee tax-inclusive or is tax added on top? | #490 (a); LEGAL LG8 stop; PRD-M7 | **Inclusive** (#626): a fee stays the figure it is and any tax sits inside it; the client's service fee asks for no tax until this is answered (#764); the rest is counsel's and an accountant's, with the Stripe product tax code the fees take (`platform_fee_tax_code`, unset; #649) | `platform_fee_tax_enabled` (off) · `platform_fee_tax_code` (unset) · LEGAL LG8 (built, #649) · PRD-M7 |
| E2.24 | PRODUCT_SPEC §Identity, Taxes & Compliance 2 promises 1099-K / 1099-NEC and W-9 collection, a US framing, for a GB platform on Connect Express. What must Projective report about its sellers under the UK platform-operator rules (2023) and EU DAC7, and what does Stripe file for it? | #527 (LG6) | The owner ruled Stripe first (#527 (D)), built (#527 (E)). Stripe issues no 1099 for this set-up, and its W-9 collection is a US-business preview whose API is not on Accounts v2; UK and DAC7 reporting runs through its Platform tax reporting preview on the totals the operator CSV gives | LEGAL LG6 (landed) · PRD-M5, USER_FLOWS MW-57 · E2.2's tax-reporting period |

### E.3 Regimes for counsel to rule in or out

Each regime below is a candidate only. The middle column says where the product touches it, and
draws no conclusion about whether it applies.

| Regime | Where the product touches it | Questions |
| :-- | :-- | :-- |
| UK GDPR and DPA 2018 | Accounts and profiles, messages, files, identity checks through Stripe Identity, leakage screening, search logs and embeddings, erasure and the legal-hold vault (#336), the 13–17 high-privacy defaults, the processors in E.1.3, a self-serve data copy (#450), the anti-piracy watermark (#393) | E2.1–E2.7, E2.10, E2.15; E.5 |
| PECR | The cookies and browser storage in E.1.4; the newsletter's double opt-in and per-topic consent (#480); Marketing opt-in at the root and the idle-basket reminder (#492); invitation emails to non-users | E2.7, E2.8; E.1.4 |
| Consumer Contracts Regulations 2013 and the EU Consumer Rights Directive | Consumers buy digital products, services and sessions at checkout. The only acknowledgement before Pay is the files notice (#488); nothing names a right to cancel | E2.11, E2.12, E2.13; Part D Q3 (c) |
| DMCC Act 2024 | Subscription plans (#252; nothing is buyable yet, #472); reviews, double-blind and allowed only after a completed engagement, and the Client Trust Score (#486); tax added at checkout (#490 (c)) | E2.21 |
| Online Safety Act 2023 | User-to-user messaging (rooms, direct messages, inquiries); public profiles, listings and portfolios; reports and penalties (T&S R1–R3, PRD-D9); 13–17 accounts; known-image hash matching | E2.9; E.1.5 |
| EU Digital Services Act | Notice and action (#496); a marketplace where sellers sell to consumers, settling in EUR among nine currencies (#423), with seller identity verified through Stripe Connect onboarding; we found no trader information shown to buyers on a listing page | E2.10 |
| UK platform-operator reporting regulations (2023) and EU DAC7 | Sellers paid through the platform for services, sessions and products; the seller tax-reporting retention row | E2.24, E2.2 |
| CDPA 1988 s.90(3) and s.91; 17 U.S.C. §204(a) | IP passes from maker to client on final release (E.1.6); future work assigned in advance; the record of transfer (LG4) | E2.16–E2.19 |
| MLR 2017 | Platform wallets, top-ups, escrow and withdrawals; KYC through Stripe; the AML-ready signals (LG7) and the dormant programme (X2) | E2.1 |
| E-money and safeguarding | Users' money held in the platform's Stripe balance | Part D Q1 |

### E.4 The sign-off runbook (for a human, once counsel approves a document)

No agent sets `reviewedAt`. Do these in order, one change per approved document.

1. **Record the approval** on the answer line below: the document, the version, counsel's name and
   the date.
2. **Make the approved text the version.** If counsel changed words, they go into the draft first,
   following #270's versioning: a published version is never rewritten.
3. **Set `reviewedAt`** to the approval date in the document's content module
   (`apps/web/features/legal/core/content/<slug>.ts`). A review never pre-dates the text it reviews,
   so the date is on or after the version's `updatedAt`.
4. **Confirm the effective date** with counsel, and set `effectiveDate` and `updatedAt` to match.
   `define.ts` refuses a version dated before an older one.
5. **Remove the reconstructed 1.0 baselines** of the Terms and the Escrow Terms once their first
   real version is approved (#270 (b)): from the content module, from `LEGAL_VERSIONS`
   (`packages/types/legal/manifest.ts`, the Terms only) and from the `org.legal_document_versions`
   seed (`00005050`, edited in place). On a database that holds data, check first that no
   `org.legal_acceptances` row names the baseline: the foreign key refuses the delete if one does.
6. **For an accepted document** (the Terms, the Acceptable Use Policy and the Privacy Policy at
   sign-up; the IP Transfer Deed and the Escrow Terms at a first claim or funding, #534): list the
   version newest first in `LEGAL_VERSIONS` and in the `00005050` seed, with `material` set as
   counsel says. A material sign-up version makes `org.fn_needs_reacceptance` ask everyone who
   accepted an older one to accept again (`/join?complete=terms`); every new version of a commit
   document, material or not, is asked for at the next claim or funding.
   `manifest.contract.test.ts` and `features/legal/core/manifest.test.ts`
   hold the three copies together. A hosted database gets the seed row through the release process
   (OPERATIONS OPS6; a seed edit reaches a database that holds data as an upsert in the release's
   delta, #512 (c), ruled 2026-12-11).
7. **Check the page.** The "Draft — pending legal review" disclosure is gone; the page is no longer
   `noindex` (`core/view.ts`); `/sitemap.xml` lists the document and `/legal` (`core/sitemap.ts`);
   the PDF carries the approved version. Run `npm run check` and `npm run test:unit`.
8. **Update the tracker.** Name the document and the approval in PRD-M1's evidence. When the last
   current version is reviewed and both baselines are gone, flip PRD-M1 ✅, and with it USER_FLOWS
   ID-11 (and MW-56 once the IP Transfer Deed's text is reviewed), recompute both scoreboards and

### E.5 What counsel needs before starting

Only the owner can supply these:

1. **The data controller's identity** (#270 (h), LG1 stop (b)): the legal name, company number,
   registered address, ICO registration number and a data-protection contact. Until then the Privacy
   Policy carries no placeholder text.
2. **The launch markets.** Whether the platform sells to consumers and sellers in the UK only, or in
   the EU and the US too, decides which of E.3's regimes counsel must read (the DSA, DAC7, 17 U.S.C.
   §204(a), US state taxability in E2.22).
3. **The VAT position:** whether the company is registered, and where, for E2.20–E2.23.

**Counsel's answer:** E.1 documents approved ______ · E2.1–E2.24 ______ · E.3 regimes in / out
______ (by, date)

## The owner's retention table (ruling I1, for E2.2)

Every period is a `security.platform_params` dial with a per-jurisdiction override. The dials as built are in
[`finance-model.md`](../business/finance-model.md) §17.

| Record class | Retain for | Basis |
| :-- | :-- | :-- |
| Ledger, escrow, payouts, invoices, orders, fees | 7 years after the end of the financial year | UK statutory 6 years, plus a buffer; override where stricter (DE/FR: 10 years) |
| Legal-hold identity set (legal name, DoB, country, Stripe/KYC refs) | 5 years after the relationship ends, or the ledger period if longer | MLR 2017 reg. 40 (AML-ready) |
| Seller tax-reporting data (platform reporting) | 6 years (UK), 10 years (EU sellers, DAC7) | Digital-platform reporting rules |
| Dispute record and its evidence (Evidence Vault, the messages attached to it, presence data) | 6 years after the dispute closes | UK limitation period for contract claims |
| Consent and terms-acceptance records | Life of the account, plus 6 years | Proof of lawful basis |
| Security and auth logs | 12 months | Incident investigation |
| Messages, files and profiles not under a hold | Erased with the account | No obligation |
| Search query logs and embeddings | 90 days, and erased with the account | Minimisation |

**PITR backups (E2.3).** The published statement says erased data persists only in encrypted backups until they
expire (the PITR window plus the rotation, at most 30 days), is never used for normal access, and is erased again
on any restore before the system goes live.
