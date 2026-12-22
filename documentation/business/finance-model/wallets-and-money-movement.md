# Wallets, currencies and money movement

The wallets, their states, FX, payment methods, movement rules and the vault's permissions.

Part of [`finance-model.md`](../finance-model.md). Section numbers never change, so cite `finance-model.md §<n>`.

## 6. The Multi-Wallet Architecture

Projective uses a tiered ledger, not a single monolithic wallet:

- **Personal Wallets:** individual freelancer/client accounts. Owner-only visibility.
- **Team Vaults:** shared treasury for a Team profile; receives the "vault" portion of a stage split
  (e.g. a 10% internal overhead cut) for shared software/branding/marketing costs, managed by Team
  Owner/Admins.
- **Business Wallets:** corporate budgeting container — e.g. a company deposits £50,000 and
  allocates it across 20 projects without repeated card charges.
- **Hidden system wallets** (invisible to users): the **Escrow Pool** (transient stage-lock holding
  area), the **Fee Collection Account** (the stage commission, the client's service fee and the product
  commission), and the **Dispute Lockbox** (holds contested funds).

> **The ledger model is ruled** (Decision #337, ruling M2: A now, B before scale) **and both halves
> are built.** Balances stay a per-wallet single-entry ledger with materialised balances (§7); the
> system wallets are not wallets but accounts of the journal below. **A**, the per-currency
> **conservation-identity view** (`finance.v_conservation_identity`: Σ external in − Σ external out =
> Σ held + Σ fees retained − Σ platform losses, the external terms read from the event tables), is
> checked nightly after `finance.fn_reconcile_wallets` by `finance.fn_check_conservation` and read by
> operators on `/admin/ledger` (FBP DB16). A new money flow adds its terms to the view in the same
> change. **B**, the **shadow double-entry journal** (`finance.journal_accounts` /
> `journal_entries` / `journal_lines`), is built before PROD because a public launch is "live money
> past a pilot" (Decision #463; FBP MR8a, MR8b, Decision #607). Every movement is posted twice, as one
> entry whose debits equal its credits per currency, in the transaction that moves it: the
> primitives post their wallet leg and its counterpart (`finance.fn_journal_contra` places every
> ledger reason), and every door that moves money without a wallet leg posts that leg itself (an
> escrow's fees, a transfer leaving the platform's Stripe balance, a lost chargeback, a refund's
> uncovered part, an order's commission and tax). An entry that does not balance is refused at
> commit. Nothing reads a balance from the journal: `finance.v_journal_ties` ties it to the books
> every night (`finance.fn_check_journal`, scope `finance.journal`) and on `/admin/ledger`'s Journal
> section. A new money flow posts its entry in the same change, and a door that cannot be placed in
> the chart is a finding, never a new account.
>
> **The chart**, per currency (the account's normal side in brackets):
>
> | Account | Kind | What it holds |
> | :-- | :-- | :-- |
> | `stripe_platform_cash` | asset (Dr) | card money in the platform's Stripe balance: top-ups in, card refunds and lost chargebacks out, transfers out |
> | `receivable_on_account` | asset (Dr) | what a business owes on account: an on-account credit until its invoice is paid |
> | `connected_in_transit` | liability (Cr)| a withdrawal debited from its wallet whose transfer has not yet left the platform's balance |
> | `wallet_liability` | liability (Cr)| what the platform owes each wallet; its subledger by wallet equals every `balance_cents` |
> | `escrow_liability` | liability (Cr)| the Escrow Pool: every escrow held, reserved or disputed, with the client's service fee and any deadline bonus still held |
> | `pending_liability` | liability (Cr)| earned money in the pending window, subledger by wallet; the Dispute Lockbox is its `on_hold` rows (a state, not an account) |
> | `tax_payable` | liability (Cr)| tax checkout collected for the platform to remit (Decision #490) |
> | `fee_revenue` | revenue (Cr) | the Fee Collection Account: the stage commission, the earned part of each client service fee, and the product commission |
> | `fx_spread_revenue` | revenue (Cr) | the disclosed FX margin (Decision #435) |
> | `subscription_revenue` | revenue (Cr) | a plan's paid subscription invoices: the platform's own revenue (SBP S4, Decision #618 (2)) |
> | `promotion_revenue` | revenue (Cr) | what bought promotions' clicks cost their sellers (Decision #770) |
> | `stripe_fees` | expense (Dr) | Stripe's own fees: in the chart, posted by nothing, because the ledger never holds them (MR5 reads them) |
> | `platform_loss` | expense (Dr) | unrecovered chargebacks and refunds, and the promo share the platform funds |
> | `fx_position` | clearing (Dr) | each conversion's two sides: per currency, what conversions brought in less what they took out |
>
> Two kinds of money have no account and are reported, not posted (Decision #607 flag (c)): money
> Stripe settled that the ledger never credited (a payment held for reconciliation) and the developer
> simulator's `simulated_*` rows, which mint what they credit (#423 (A)).

## 7. Wallet States & the Financial State Machine

**Four** fund states, plus a state-machine trace of a stage's full lifecycle. The canonical enum is
`finance.fund_state` (`documentation/database/finance/Tables.md`):

1. **Escrowed / Locked** (`locked`): held by the platform until a trigger/approval is met
   (`finance.escrows.status ∈ {held, funded}`).
2. **Pending — the safety window** (`pending`): released from escrow but held for final review.
   Window length = `security.platform_params.pending_release_days` (**7 days**), or fewer days for a
   Trusted, Expert or Elite seller when the client pressed Approve (the table below). Modelled by
   `finance.pending_releases` (`available_at = released_at` + the window). A session sitting reaches it
   after its 24 h review window (§4).
3. **Available** (`available`): withdrawable to the user's bank via Stripe Connect — the
   materialised `finance.wallets.balance_cents`.
4. **On hold — Dispute Lockbox** (`on_hold`): contested funds frozen while a dispute is open
   (`finance.escrows.status = 'disputed'`; `finance-model.md` §6 Dispute Lockbox).

```text
[Stage Funded] -> [Escrowed/Locked] -> [Trigger/Approval] -> [Pending Window, 7 days] -> [Available Balance]
                        │                                              │
                        └──────────────► [On hold / Dispute Lockbox] ◄─┘   (dispute raised)
```

**How long money clears** (Decision #764). A stage the client **explicitly approves** clears in the days
the seller's Standing has earned (`org.standing_levels.clearing_days`, read by `finance.fn_clearing_days`):

| Standing rung | L1 New | L2 Established | L3 Trusted | L4 Expert | L5 Elite |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Days to clear after the client's Approve | 7 | 7 | 5 | 4 | 3 |
| Days to clear after anything else | 7 | 7 | 7 | 7 | 7 |

- **An explicit Approve** is the client side pressing it: approving a stage (`projects.approve_stage`),
  accepting a submission (`projects.review_submission`), completing a ticket's current stage
  (`projects.force_complete_stage`) or completing a ticket (`projects.complete_ticket`).
- **Everything else stays at 7 days**, whatever the rung: the 14-day automatic approval, a session's timed
  payout, every sweep, a dispute ruling or an agreed offer, a Fair Exit, and a product sale.
- A rung never lengthens the window: the days are capped at `pending_release_days`. A team's release uses
  the team's own Standing, and every member's share of it clears on the same day.

> **What the shorter window costs.** Money that has cleared is never clawed back, so a dispute or a
> chargeback that lands after it clears is the platform's loss. Clearing in 5, 4 or 3 days adds about
> **£341 a month** of chargeback exposure at the Large scenario. If the owner wants no extra exposure, the
> fallback is to drop the clearing reduction (every rung at 7) and keep the earned placements (§16.3).
>
> ⚖️ **Open:** the payments solicitor must check whether clearing days that vary by Standing affect the
> FCA / escrow boundary (§9) before this is relied on in production.

> **Balances are a projection, not a stored total.** The three/four-state figure is derived from the
> ledger + `finance.escrows` + `finance.pending_releases`. ⚠️ **Implementation reality:** the
> wallet's **Available** balance is currently _materialised_ (`finance.wallets.balance_cents`,
> maintained alongside `finance.transactions.balance_after_cents`) — a per-wallet single-entry
> running ledger, not derived double-entry, and the 7-day `pending` window + `on_hold` state are
> additive (`20260723094000`). **The pending window is enforced (Decision #191):** an escrow release —
> and each team share, finder fee and vault cut of one — a fair-exit or seat payout, and a **product
> sale** write a `finance.pending_releases` row instead of crediting the wallet; an hourly sweep
> (`finance.fn_mature_pending_releases`) credits Available, with its ledger line, once the row's window
> has passed. `balance_cents` is therefore Available only, and pending money
> can be **neither withdrawn nor spent** on the platform until it clears. **Top-ups are not held**:
> a card payment is the payer's own money and is spent from the wallet the moment it settles
> (PRODUCT_SPEC §5); refunds, transfers and returned payouts are immediate too.
>
> **Disputes inside the window** (Decision #337, ruling M3; it closes #126's flag; FBP DB6). A
> payment dispute freezes the payee's still-pending rows that the disputed payment funded (the
> escrows it locked, with every team share, finder fee and vault cut of their releases, and the
> order it placed: its product sales and the escrows bought on its lines): `pending` → `on_hold`,
> oldest first, until they cover the disputed amount that
> the escrows it still holds do not. A lost dispute refunds those escrows to the payer, recovers
> the rest from the frozen rows first (`recovered_cents`; no ledger line, because the money never
> cleared), then from the payer's wallet (its pending money first, then Available), and only what
> is left is a platform loss (`unrecovered_cents`). A frozen row the recovery does not empty clears
> again at its own date. A won dispute returns each row to `pending` with its original
> `available_at`, and a row whose date has passed matures on the next sweep. It reaches only money
> still inside its window — money that has cleared is never clawed back. Only rows in the
> dispute's currency freeze, so a payment converted at checkout is recovered from the payer as
> before. The published line: _"Money that has cleared is yours; money still clearing can be held
> while a payment dispute is open."_ Each person whose money freezes, clears again or is taken back
> is told.
>
> **A ticket dispute inside the window** (PROJECTS EX2, Decision #548 ruling 1). Either side may also
> dispute a stage's released money while it still clears: the dispute freezes every clearing row the
> release wrote (the freelancer's, or each team share, finder fee and vault cut) until it settles. A
> release ruling returns them to clearing at their own dates. A refund or a split recomputes the
> freelancer's due with Fair Exit's arithmetic (§3: the share floored, the commission worked out again on
> that share from where the release started in the brackets, never above what was charged;
> `finance.fn_return_released_share`) and takes the rest back from the frozen rows in proportion to what
> each still holds, floored, the remainder from the rows taken last (no ledger line: that money never
> cleared). The client gets back what was taken plus the commission on the share no longer earned
> (`escrow_refund`; the dispute's `settlement.fee_returned_minor`, netted from the escrow fees in the
> conservation identity), and their own service fee on it (`service_fee_refund`). The pair's released
> total comes down by the share taken back. An
> agreed offer settles the same way. Money that has cleared is still never clawed back.

**Worked example — £1,000 stage approval with a 10% team vault cut, the team's first stage with this
client:**

```json
{
	"ledger_entry": {
		"amount": 100000,
		"currency": "gbp",
		"metadata": {
			"type": "stage_escrow_release",
			"stage_id": "uuid",
			"split_ratio": { "vault": 0.10, "member_a": 0.90 }
		}
	}
}
```

Breakdown: the stage commission (12%) → £120.00 to the Fee Collection Account, which leaves £880.00; the
Team Vault (10%) → £88.00; member A (90%) → £792.00 to their Personal Wallet. The client paid £1,035.00:
the £1,000.00 price and a £35.00 service fee, which the Fee Collection Account keeps on this full
release. The same stage after £4,000 already released would pay 8%, £80.00.

## 8. Financial Edge Cases

- **Unclaimed prepaid escrow (Decision #428):** a ticket escrow held with nobody to pay waits
  **120 hours (5 days)** on a productised service and **168 hours (7 days)** on a client project for a
  claim, then returns whole to the payer's wallet, service fee included (the refund is a wallet credit,
  so the money stays on the platform). Tunable as `prepaid_service_ttl_hours` / `prepaid_project_ttl_hours`
  (`security.platform_params`); swept every 15 minutes. The rule is PRODUCT_SPEC §Escrow Lifecycle for
  Tickets.
- **Prepaid later stages (Decision #430):** a later ticket stage bought ahead is debited from the
  payer's wallet at purchase into a `reserved` escrow at that stage's own price, which it keeps if
  the price changes before the ticket arrives (Decision #556 (c)), with **no refund
  window** while it waits. The service fee is held with it, as for any hold, and the stage commission is
  taken at release only, so prepaying changes neither fee nor when it is earned. Its window (above)
  starts only when the ticket reaches the stage and nobody is there to pay. Every refund of a
  reservation is whole, service fee included, to the payer's wallet. A business selection counts once against
  the member's envelope and the approval threshold, as one spend. The rule is PRODUCT_SPEC §Escrow
  Lifecycle for Tickets.
- **Stale Project (Ghosting):** if the client never approves or disputes a submission, a 14-day
  auto-approve timer triggers the standard payout flow automatically, with notices to the client at
  7 and 13 days (Decision #337, ruling P3; built, Decision #599). The clock starts when the
  submission is sent (`submission_auto_approve_days` 14, `submission_reminder_days` [7, 13]); the
  release takes the stage commission and always opens the full 7-day pending window, because nobody
  pressed Approve (§7), and a deadline
  bonus is judged by when the submission was sent (Decision #468). An escrow under an open dispute
  waits for the dispute.
- **Insufficient Funds (Maintenance stages)** — **Planned** (Decision #337, ruling P3): 3 days
  before the current cycle ends, the system checks that the client's wallet can cover the next cycle
  — a check, never a pre-authorisation or reservation (Decision #210). If it can't, the stage is
  auto-paused and the freelancer is notified to stop work.
- **Failed Withdrawal** (Decision #337, ruling M9; ⚖️ pending counsel): if the bank of a payout
  account rejects a payout (Connect `payout.failed`), the money stays in the connected account's
  Stripe balance, where it is legally the account holder's, and Stripe pays it out again once the
  bank details are fixed. Whoever can act on it is told, with a link to the payout details: a
  person's own account tells its owner; a team's, business's or enterprise's tells the entity's owner
  and every member who may withdraw from its vault, each once. Until a later bank payout re-pays
  it, the wallet's overview (and a team's or business's console Finance tab) says so to the same
  people, with the same link (FBP SV8). It never returns to the platform wallet, which would leave
  Projective holding client money. A bank payout Stripe cancels (Connect `payout.canceled`)
  is treated the same way: the money is back in the connected account's balance, Stripe pays it out
  again, the same people are told, and nothing moves in the ledger; with nothing to fix, the wallet
  shows no notice. Money
  returns to the wallet only when the transfer itself is refused, never made (`fail_payout`), or
  reversed by the platform (`transfer.reversed`). This is how it is built (Decision #202 (a)).

## 11. Multi-Currency & FX

The abstract intent ("price and be paid in your own currency; see prices in yours") is in
`PRODUCT_SPEC.md` §Escrow, Wallets & Finance #6. The **mechanics**:

- **Store-in-origin.** Every amount is `(amount_minor, currency)`, stored and **settled** in the
  currency it was entered in. No priced entity is currency-less (all already carry `currency`).
- **Settlement is per currency** (Decision #337, ruling M5 (a), narrowed by #423 (B)). Money is
  priced, held and paid out in the nine **settlement currencies** (`settlement_currencies`: GBP USD
  EUR CAD AUD JPY SGD CHF ZAR); AED, INR and NGN are display-only. Nothing is priced outside the nine:
  a project, listing, product or service blueprint in another currency is refused
  (`org.trg_settlement_currency`, 22023). A payout transfers in the wallet's own currency, from the
  platform's Stripe balance in that currency, and is never converted at payout. A Transfer Stripe
  refuses because that balance is short (`balance_insufficient`) returns the money to the wallet
  (`finance.fail_payout`) and raises a money alert (`finance.settlement_balance`, §13). The Stripe
  side is a human's: each non-GBP currency must be enabled as a settlement currency, with its bank
  account, in the Dashboard (§9).
- **An entity's currency comes from its owner's country** (ruling M5 (b)). One map,
  `org.fn_currency_for_country` (mirrored by `currencyForCountry` in `packages/types/finance/fx.ts`):
  the country's currency when it is a settlement currency, else GBP. It sets a team's and a
  business's wallet currency from the owner's **confirmed** country (`org.user_preferences.country`),
  an enterprise's from its registered country, and is the default for a new project or listing
  (`org.fn_entity_currency`: the owning team's, business's or enterprise's currency, else the
  person's), never the display preference and never USD. Browser signals (time zone, then the
  language's region) only **suggest** the country at sign-up, for the person to confirm, and choose a
  guest's display currency; they never set an entity's currency. Changing one's country later
  re-prices nothing that exists.
- **Base currency = GBP** (`security.platform_params.base_currency`) for system accounts, fees, and
  cross-currency bridging. `PLATFORM_BASE_CURRENCY` (`packages/types/finance/fx.ts`) mirrors it, pinned
  by a contract test (FA C16).
- **Every stored currency is an ISO-4217 code**: each currency column carries a `^[A-Z]{3}$` CHECK,
  and an amount in a sentence is printed with its code's ISO decimals (`finance.fn_currency_exponent`:
  JPY and ISK none, KWD three), never a hard-coded list (FA C10, C14; FINANCE DB8). That one list is
  `currencyExponent` in TypeScript, mirrored by the UI's currency store, the three pinned to each
  other for every three-letter code (`currency.contract.test.ts`, FBP SV5). An amount sent to Stripe
  follows Stripe's currency rules in one place (`toStripeAmount`): ISK and UGX ×100, a three-decimal
  currency floored to a multiple of 10, the nine settlement currencies unchanged (FA C11).
- **Snapshot-at-commit, on a conversion.** A row moved through a conversion captures the rate it used
  (`fx_rate`, `fx_base`, `fx_as_of` on `finance.transactions`/`escrows`), sourced from
  `finance.fx_rates`, so a statement reprints the rate applied, never today's. Every leg of a
  conversion (below) writes them, and so does every escrow a converted purchase funds, together with
  `fx_conversion_id` and `fx_source_minor`, what the escrow cost the payer in their own currency
  (Decision #435). The escrow columns are therefore written, no longer reserved (Decision #337, ruling
  Q0.2 (d), FA C7). A row in its own currency carries no rate.
- **Display conversion is read-time only.** Balances/prices are shown in the viewer's
  `org.user_preferences.preferred_display_currency` using the latest `finance.fx_rates` row; this
  **never** mutates stored amounts or affects settlement. Rates come from an **hourly FX feed** (ruling
  M5 (f); Decision #471; hourly since Decision #577): the `finance-fx-hourly` job records the 12 display
  currencies against GBP all or none, and a refused or failed feed records nothing, so the last rates stand. The provider is Open
  Exchange Rates (Decision #573; its paid plan is still the owner's to name); until its key is
  configured (`FX_FEED_URL`, `FX_FEED_API_KEY`), every converted figure uses the seed rate dated
  2026-08-01. Every converted figure carries a **staleness mark** naming its rate's date
  once that rate is older than `fx_rate_max_age_hours` (24) **market hours**, the age at which a
  conversion quote refuses it (ruling M5 (f)). A rate ages only while the market is open: the weekly
  closure, Friday 22:00 to Sunday 22:00 UTC, does not count (Decision #577, ruling #539 (a) B + C;
  `finance.fn_fx_market_hours`, mirrored by `fxMarketAgeMs`). The quote door and FxService age a rate
  this way now. Each quote ages on its own: a rate is read newest per currency, and a figure converted
  through two quotes is as old as the older. Every converted figure carries the mark from the server
  (its origin's `asOf`, `stale` and `provider`; FBP SV5), and every money surface renders it: the figure
  opens with `≈`, and its rate's date follows, "At stale rates from 1 Aug 2026" once stale (`MoneyView`,
  Decision #337, ruling M5 (f); FBP UI5).
- **Which display currency a page is drawn in: GBP-first** (Decision #674; `resolveDisplayPreferences`,
  `apps/web/utils/currency-resolution.ts`). Resolved on the server before the first figure, in this
  order, the first that answers winning:
  1. the signed-in viewer's `preferred_display_currency` (the JWT claim);
  2. a choice made on this device, the `pj.currency` cookie (the footer's currency control, the
     checkout band, Settings);
  3. the country the edge says the request comes from (`x-vercel-ip-country`, `cf-ipcountry`,
     `x-country-code`), mapped to that country's display currency;
  4. the country this browser's time zone, then languages, suggested on an earlier visit (the
     `pj.region` cookie, written by the client on a visit the order answered from step 5 or 6, which
     also re-draws that visit's figures once);
  5. the first `Accept-Language` tag that names a region (a bare language never picks a currency,
     Decision #207);
  6. **GBP**, never USD.

  The locale follows the account's, then `pj.locale`, then `en-GB`; a guest's `Accept-Language`
  never picks it. A reader shown pounds sees a plan's price alone; any other reader sees the converted
  estimate with the GBP charge beneath it. None of this moves a stored amount, a settlement currency
  or what Stripe bills.
- **A total over several currencies is an estimate that says so** (FA C13; ruling M5 (f); FBP SV5).
  A balance, the "All accounts" hero, a month's spend or a window's totals sums each currency exactly
  where it is held and converts that sum once, never each line. It carries `estimated` (anything was
  converted), `asOf` (the oldest rate used), `stale` (any rate used is stale) and `excluded`: a
  currency no rate converts is never added to the figure and never silently dropped from it, but
  named. A checkout states every origin currency's rate, at four significant figures (`1 NGN =
  0.0005051 GBP`, FA C9), and every figure is written in the viewer's locale (FA C12).
- **Paying in one's own currency** (rulings M5 (c), (d); Decision #435) — **built, switched off**
  (`fx_checkout_enabled` = false until counsel and a live feed). A purchase priced in another
  currency (a checkout, or since Decision #436 funding a stage or a paid revision round from its
  dialog) is converted between the payer's OWN wallets: their billing-currency wallet pays the
  quote's `from_minor` (`fx_conversion` principal + `fx_spread` margin), their wallet in the order's
  currency is credited exactly the order's figure (`fx_conversion`), and the order, the escrow and
  every payout then run in the seller's currency, unchanged.
  - **The conversion fee is 2.5%, and only a conversion is charged it** (Decision #764). A buyer may
    always pay in the currency the work is priced in instead, from a card or a wallet in that currency:
    nothing converts and there is no conversion fee. The choice is shown before the payer confirms.

  The numbers:
  - **Billing currency** = the billing country's currency (`currencyForCountry`), when it is one of
    the nine settlement currencies (`settlement_currencies`, Decision #423), else GBP. Never the
    display preference (ruling M5 (b)).
  - **Quote** (`finance.quote_fx_conversion`): the newest GBP-pivot rates, refused when older than
    `fx_rate_max_age_hours` (24); usable for `fx_quote_ttl_minutes` (30) and only once, for the one
    purchase it names (`checkout` · `escrow_lock` · `funding`). A page shows the figure as a preview
    (`finance.preview_fx_conversion`, which records nothing); the payer's press locks the quote at
    exactly the figure shown, in the same request as the charge, or refuses `price_changed` with the
    new figure for a second press (Decision #730). Money moves exactly as before.
  - **Margin** (the conversion fee) = `fx_spread_bp`, a per-currency map (`{"default": 250}`, 2.5%); a
    quote takes the higher of its two currencies' values, and the margin is disclosed before the payer
    confirms.
  - **Rounding** (Decision #187): principal = ⌊delivered × r_from × 10^e_from ÷ (r_to × 10^e_to)⌋ on
    the rates' ten decimal places; margin = ⌊principal × bp ÷ 10 000⌋; charge = principal + margin.
    `quoteConversionMinor` mirrors it exactly (pinned to the database's vectors).
  - **Refund** of converted escrow: its pro-rata share of what it cost the payer, ⌈refund × source ÷
    hold⌉, where the hold is the price, its deadline bonus and the service fee (`hold_total_cents`),
    never above what was paid — a whole refund returns exactly the charge, margin included —
    credited to the wallet that paid, in the payer's currency (an `unwind` conversion). The platform
    carries any rate drift.
  - **Never converts**: an automatic hold (a claim, the Chain Reaction, the auto-fund queue) or a
    payout. A balance converts only when its holder asks, below.
- **Converting between one's own wallets** (rulings M5 (c), (d); FBP DB18) — **built, switched off**
  behind the same `fx_checkout_enabled` until counsel answers #435 (a). A wallet holder sends an
  amount of Available money (the balance less active pots) and receives the other currency in their
  own wallet. The numbers:
  - **Pairs**: the nine settlement currencies only (`settlement_currencies`, Decision #423).
  - **Rate**: the newest GBP-pivot rates, refused when older than `fx_rate_max_age_hours` (24) market
    hours: never on a stale rate. No quote is locked: the figure is priced as the conversion runs and
    must still equal the amount received the holder was shown, else it is refused (`rate_changed`).
  - **Margin** = `fx_spread_bp` (the higher of the two currencies', `{"default": 250}`), paid by whoever
    converts, out of the amount sent: margin = ⌊sent × bp ÷ (10 000 + bp)⌋, so it is never more than bp
    of what is converted (Decision #187).
  - **Received** = ⌊(sent − margin) × r_to × 10^e_to ÷ (r_from × 10^e_from)⌋, floored in the target's
    minor units; `ownConversionMinor` mirrors it exactly. Example: £100.00 at 1 GBP = 1.17 EUR sends
    £2.43 margin and £97.57 at mid-market, and €114.15 arrives.
  - **Who**: the owner of a personal wallet; on a shared wallet a member who may `distribute`; a
    business passes the spend gate (active, KYB-verified, its envelope and approval threshold).
  - **Treasury**: money in each currency moves between the platform's Stripe balances only by an ops
    act; `finance.v_fx_own_conversion_net` is its per-currency read, shown on `/admin/ledger`'s
    Conversions section.

---

## 12. Payment Methods (spend vs earn)

Schema: `finance.payment_methods` (`method_role ∈ funding | payout | both`). Card data is **never**
stored — only an opaque Stripe reference + safe display fragments (`brand`, `last4`).

- **Funding** methods back a Stripe **PaymentMethod** (the client tap-and-pay / business top-up).
- **Payout** methods back a Stripe **Connect external account** (the freelancer/team withdrawal
  destination) — complements the pre-existing `finance.payout_accounts`.
- One default per role (`is_default_funding` / `is_default_payout`).

---

## 13. Money-Movement Rules

- **Recurring deposits** (`finance.deposit_rules`): standing top-ups (weekly/monthly, or `below_floor` — a
  business **floor top-up** that runs each time its default-currency wallet crosses below
  `low_balance_floor_cents`, Decision #172) from a funding
  method; consecutive failures increment `failure_count` (drives dunning / auto-pause).
- **Withdrawals** (`finance.begin_payout`, Decision #202): the wallet is debited, then a Stripe
  Transfer leaves for the owner's verified Connect account, which pays their bank on Stripe's schedule.
  - **Minimum: £50** (`security.platform_params.min_withdrawal_minor`, per currency in its minor units,
    roughly £50 each, Decision #764): GBP 50.00; USD 65.00; EUR · CHF 60.00; CAD · SGD 90.00; AUD
    100.00; JPY ¥10,000; INR ₹5,500; ZAR R1,200; NGN ₦100,000; AED 240.00; any other currency 5000 minor
    units.
  - **No withdrawal fee**, at any size or frequency (Decision #764).
  - **No minimum when a person's account is closing** (Decision #764). Once a person has scheduled their
    account's deletion (or their freelancer side's, for a freelancer wallet), that wallet may withdraw
    its **whole** balance whatever its size (`finance.fn_wallet_closing`). A balance below the minimum
    does not stop the closure being scheduled, but the erasure itself waits until the wallet is empty. It
    covers **person wallets only**: a team's or a business's vault is never closed by a person, and its
    last balance moves by a transfer (`finance.transfer_funds`).
  - **Destination:** a named payout method must be the owner's own and active; it is recorded on the
    payout. The Transfer always goes to the Connect account.
  - **Reversal** (`transfer.reversed`): the reversed part returns to the wallet (`payout_reversal`);
    a full reversal makes the payout `reversed`.
  - **Bank outcome** (Connect `payout.paid` / `payout.failed`): recorded beside the payout, and
    the people §8 names are told; nothing moves in the ledger (§8, Failed Withdrawal).
  - **Stuck payouts:** one still `pending` after `payout_stale_minutes` (**15**) is reconciled by a
    sweep every 10 minutes: completed from its Stripe transfer, re-sent under the same idempotency key
    within 23 hours, or returned to the wallet after that.
- **Payout schedules** (`finance.payout_schedules`, Decision #337, ruling M6): a standing withdrawal
  per owner and currency — `manual` · `scheduled_weekly` (each Monday, 00:00 UTC) ·
  `scheduled_monthly` (the 1st, 00:00 UTC) · `threshold` (whenever Available ≥ `threshold_cents`,
  which must be at least the currency's minimum). Saving one takes a withdrawal's authority (the
  owner, or `withdraw` on that currency's vault), and the saver becomes its **author**. Each due run
  pays out the **whole of Available** as a withdrawal by the author — the same gates, minimum and
  debit as a manual one, re-checked at the run — and a run below the minimum is skipped. A missed
  slot is skipped, never paid in a burst. A run that is refused (the author can no longer withdraw,
  is not payout-ready, the business is not verified, Stripe refused the transfer) moves nothing;
  **three in a row pause the schedule** and tell the author, and it runs again once somebody saves
  it. No retry loop. **Instant Payout** (`instant = true`) would charge
  `security.platform_params.instant_payout_fee_bp` to bypass the standard Stripe clearing window
  (§1.4) — **Planned** (ruling P3): the fee is unset (`null`) until priced, and a schedule cannot
  opt in.
- **The fee and minimum dials** (Decision #764; §1). Each is a `security.platform_params` row, per
  currency in its minor units, with a `default` for any currency it does not list. The table gives major
  units, each about the GBP figure at the seeded reference rates, to two significant figures. INR, NGN
  and AED are display-only (§11) and are listed for completeness.

  | Currency | 12% up to (`platform_fee_tiers`) | 10% up to (`platform_fee_tiers`) | Smallest commission (`min_platform_fee_minor`) | Service fee cap (`client_fee_cap_minor`) | Lowest stage price (`min_stage_price_minor`) | Smallest card charge (`min_card_payment_minor`) |
  | :-- | --: | --: | --: | --: | --: | --: |
  | GBP | 1,000 | 4,000 | 1.00 | 50.00 | 5.00 | 20.00 |
  | USD | 1,300 | 5,200 | 1.30 | 64.00 | 6.40 | 25.00 |
  | EUR | 1,200 | 4,800 | 1.20 | 59.00 | 5.90 | 23.00 |
  | CHF | 1,100 | 4,400 | 1.10 | 56.00 | 5.60 | 22.00 |
  | CAD | 1,700 | 6,800 | 1.70 | 87.00 | 8.70 | 35.00 |
  | AUD | 1,900 | 7,600 | 1.90 | 97.00 | 9.70 | 39.00 |
  | SGD | 1,700 | 6,800 | 1.70 | 85.00 | 8.50 | 34.00 |
  | JPY | 190,000 | 760,000 | 190 | 9,600 | 960 | 3,800 |
  | ZAR | 23,000 | 92,000 | 23.00 | 1,200.00 | 120.00 | 460.00 |
  | INR | 110,000 | 440,000 | 110.00 | 5,300.00 | 530.00 | 2,100.00 |
  | NGN | 2,000,000 | 8,000,000 | 2,000.00 | 99,000.00 | 9,900.00 | 40,000.00 |
  | AED | 4,700 | 18,800 | 4.70 | 230.00 | 23.00 | 93.00 |
  | `default` (minor units) | — | — | 100 | 5,000 | 500 | 2,000 |

  The dials that are one figure, or not per currency:

  | Dial | Value | What it sets |
  | :-- | :-- | :-- |
  | `platform_fee_tiers` | 12% · 10% · 8% | The commission brackets above. Above the second bound the rate is 8% |
  | `platform_fee_bp` | `1200` (12%) | The first bracket's rate: what a surface quotes before it knows the client, and the flat rate in a currency `platform_fee_tiers` does not list |
  | `client_fee_bp` | `350` (3.5%) | The client's service fee |
  | `bank_first_minor` | GBP 250.00 · EUR 290.00 | The payment from which Pay by Bank is offered first (§1.4). No `default` |

- **Income Smoother** (`finance.income_smoothing`): buffers earning peaks and tops up troughs into a
  salary-like monthly figure. **Fee ~0.5%** (`income_smoother_fee_bp = 50`). **Eligibility gate:**
  `income_smoother_min_months = 3` months of earnings history **and** ≥
  `income_smoother_min_volume_cents` lifetime volume (the volume floor defaults to `0` pending
  pricing sign-off — set a concrete figure when the economics land). **Planned** (ruling M6): it
  needs a `PRODUCT_SPEC.md` entry and a disbursement design before its engine is built, and
  enrolment is locked meanwhile.
- **Pots** (`finance.wallet_pots`) are **earmarks inside the wallet**, never a separate balance
  (Decision #337, ruling M6): named (`tax` / `savings` / `goal` / `general`, with an optional goal
  amount), each labels part of the wallet's own money, so the wallet's balance stays the total and
  **Available to spend = balance − Σ active pots**. A pot with `auto_allocate_bp > 0` earmarks that
  share, floored, of each income credit as it matures (an escrow release, a team share or finder
  fee, a vault cut, a fair-exit payout, a product sale; never a top-up, refund or transfer), and the
  dust stays Available — the **tax-pot auto-set-aside** (a new tax pot's suggested share is
  `tax_pot_default_bp`, opt-in, `0` by default). A wallet's active pots together earmark at most 100%
  (Σ bp ≤ 10000). The owner of a personal wallet, or a `distribute` holder on a shared one, saves
  pots and moves Available money into or out of them; a pot is archived only when empty, never
  deleted. A spend, payout, transfer or distribution never reaches earmarked money; a chargeback or
  refund recovery can, and then shrinks the pots newest first. An earmark moves no money, so the
  conservation identity is unchanged. The wallet's Pots dialog (FBP UI3) saves pots and moves money
  into and out of them, and the wallet states **Available** (balance − Σ active pots) and
  **Earmarked** (Σ active pots) side by side; its total balance still sums every state. Clients read
  pots and write them only through the doors. A bought promotion's budget is a pot of its own purpose
  (`promotion`, §16.10): only the promotion doors open, draw on and close it, so its owner can neither move
  money in nor out, and stopping the promotion is what releases it.
- **Deadline bonus** (Decision #337, ruling M7 (A); Decisions #468 (A), #572; FBP DB13): a client
  may offer a bonus for delivery by a stage's due date, on one-off and pipeline projects alike, of
  **+10%** of the ticket's price in that stage, floored to the minor unit (`deadline_bonus_bp =
  1000`, the starting dial; `DEADLINE_BONUS_RATE = 0.1` is pinned to it). A ticket on a project with
  the bonus terms on, whose stage (else the ticket) has a due date, holds **price + bonus + service fee
  in one hold**: one debit, one escrow row recording all three, and every quote (stage funding, a ticket
  line, a card lock, a conversion) and the payer's spend gate and approval count the whole hold. The
  bonus carries no service fee and no commission (§1.1).
  - **Met** ⇔ the submission the release settles (the one approved, or the one still awaiting review
    when the whole stage is approved) was **sent before 00:00 UTC on the day after the due date**
    the escrow is judged against: that stage's own date, else the ticket's (#572 (a), (b)). The
    client's review time never counts. The date is fixed when the escrow is bound to its payee at
    the claim (#572 (c)); a ticket date cleared before the claim gives the bonus back at once.
  - **Paid:** the payee is credited `amount + bonus − commission`, the commission on the amount alone.
  - **A dispute settled for the freelancer in full**, by a ruling or an accepted offer, is a release: it
    pays a bonus that was met, and leaves one already paid (Decision #795 (b)).
  - **Missed**, or **any other exit** (Fair Exit, a dispute settled by a refund or a split, a refund of
    the escrow — removal before work, the claim TTL, the prepaid sweep, a cancelled project): the payee
    gets what that exit pays on the amount, and the bonus goes back to the payer at once, whole, as a
    `deadline_bonus_refund` credit. A bonus already paid and still Pending goes back inside the
    dispute's `escrow_refund`.
  - A held bonus counts in the conservation identity's `held_escrows` until it is paid or refunded.
  - **A bought One-Off or Task** (Decision #468 (B), #582): the buyer may add the bonus at checkout
    beside a target date; each funded milestone's escrow holds its own floored bonus and the line
    charges exactly the holds (`marketplace.fn_scoped_service_bonus`). A target date alone holds none.
    An accepted quote offer takes the same choice on accepting (#582 (a), ruled A): the offer's one
    milestone holds `fn_deadline_bonus_minor` of its price, judged against its delivery date.

### 13.1 AML monitoring and the Safety Hold (Decision #529; #336 ruling I1 ⚖️, pending counsel)

The rules are `PRODUCT_SPEC.md` §Identity, Taxes & Compliance 3; these are the owner's starting dials,
each a `security.platform_params` row.

| Dial | Starting value | What it decides |
| :-- | :-- | :-- |
| `aml_churn_min_minor` | roughly £1,000 per currency: GBP · USD · EUR · CHF 1,000.00; CAD · SGD 1,500.00; AUD 2,000.00; JPY ¥200,000; INR ₹100,000; ZAR R20,000; NGN ₦2,000,000; AED 4,500.00; any other currency 100,000 minor units | A withdrawal of at least this, after at least this much settled card money (top-ups and card-funded escrow) the person put in, or that came into the wallet, inside the window, is rapid churn |
| `aml_churn_window_hours` | **72** | How far back that card money is counted |
| `aml_new_account_days` | **30** | An account younger than this is new |
| `aml_safety_hold_hours` | **72** | How long each trigger holds, from its own event |
| `aml_safety_hold_triggers` | `sign_in_change`, `rapid_churn`, `round_trip`, `new_account` | Which events start a hold |
| `aml_safety_hold_enabled` | **false** ⚖️ | The switch. Off, nothing about money changes and only the signals are recorded. The owner turns it on, per environment, after counsel |

**The hold** (`finance.begin_payout`): with the switch on, a withdrawal is refused until the latest
end among its triggers. A sign-in change holds for 72 hours from the change; rapid churn from the
newest card payment behind it; a round trip from the signal; a new account from its newest card
payment, whatever its size. A held withdrawal moves nothing: no payout, no debit, no attempt key. The
person is told when they can withdraw, and retrying after then withdraws. A held scheduled run is
skipped, never counted against the schedule. The hold never touches `pending_release_days` or a
release's clock, so it neither shortens nor lengthens the escrow holding period (PRD-F15). Released
earnings already wait at least 3 days before they are Available (§7), as long as the hold itself, so in
practice the hold bites only money that is Available at once: top-ups, refunds and transfers in.

**The two-step reset hold** (Decision #612 (B); PRODUCT_SPEC §Authentication, a lost authenticator).
After an operator resets a person's two-step verification, their withdrawals wait
`mfa_reset_hold_hours` (**72**) from the reset's `user.mfa_reset` audit row, **whatever
`aml_safety_hold_enabled` says**. It is an account-takeover guard, not AML, so it is not ⚖️ and has
its own dial. A held withdrawal behaves as above, and its `safety_hold` signal names the trigger
`mfa_reset`. `finance.fn_safety_hold` applies it before it reads the switch (IDENTITY MFA3).

---

## 14. Vault Permissions, Caps & Approvals

Governs shared wallets (Business / Team / Enterprise).

- **Capability grants** (`finance.vault_permissions`, not a single role): `view` · `add_funds` ·
  `spend` · `distribute` · `withdraw` · `manage_members` · `manage_billing` · `approve_spend`.
  Enforced in-DB by `finance.fn_has_vault_capability`. **Reconciled 2026-09-28 (Decision #61):** the
  grants are a PROJECTION of the workspace capabilities (`org.workspace_capability` — contribute →
  `add_funds`, spend → `spend`, manage finances → `distribute`, withdraw → `withdraw`, approve spend →
  `approve_spend`, the owner → `manage_members` + `manage_billing`, and on a business a named
  admin's owner-granted `manage_billing` → `manage_billing`, Decision #238), rewritten on every membership
  change and on every change of owner; the per-kind `org.business_permission` / `org.team_permission` enums are retired. Deciding an
  over-limit spend needs `approve_spend`, not `manage_members` (which also carries `withdraw`). Moving
  your own money into a shared wallet (`finance.transfer_funds`) needs `add_funds`; belonging to it is
  not enough (audits/finance.md V4).
- **Spending caps** (`finance.spending_limits`, existing): per-member `cap_cents` per `weekly` /
  `monthly` / `total` period and an optional per-transaction ceiling; `spent_cents` tracked,
  `fn_check_spending_limit` enforced in the transaction that moves the money. A cap row, and a spend
  request, is read by the member it binds and by holders of `distribute` or `approve_spend` (the owner
  included) — `finance.fn_reads_wallet_envelopes`, Decision #238. **Changing a member's period**
  (Decision #246) carries over what the current window counted — `spent_cents` is never reset by a
  period change, unless that window had already lapsed, when there is nothing to carry — and the new
  window ends at the next weekly or monthly boundary (`total` never resets). Setting it on a row with
  a ceiling is Business Pro's, like the ceiling itself (§16.1).
- **One spend gate for business money** (`finance.fn_assert_business_spend`, BUSINESSES_AUDIT BF19 /
  BF21 / BF22): every door that moves a business's pooled money — the basket, paying on account, a
  transfer out, funding a stage, ticket or paid revision, the card escrow lock, and the escrow holds —
  requires an **active** business (`org.fn_assert_business_active`, `55000 business_not_active`,
  Decision #236) that is **KYB-verified**, counts the spend against the envelope of the **member who
  acts** (never the project owner's, unless no person acts: a claim, the Chain Reaction or the
  auto-fund drain spends as the project owner) **once** per spend (a basket's ticket line, and its
  One-Off or Task line (Decision #751), counts against the buyer at the basket, not again at its
  hold), and applies the approval threshold. The
  threshold is the wallet's own `approval_threshold_cents`, else the platform's
  `vault_approval_threshold_cents` in the wallet's currency — one resolver, `fn_business_threshold`,
  for every reader. The platform default is a **per-currency map** in each currency's minor units,
  like `min_withdrawal_minor` (§13), with a `default` for any currency it does not list (Decision
  #337, ruling M5 (e)); it is seeded `{"default": 0}`, no threshold in any currency. Team and
  personal spending are not governed by this gate.
- **Approval thresholds** (`finance.spend_approvals`): a spend at/above the threshold above (or
  over a member's cap) is refused (`PA403 needs_approval` / `over_limit`) until a request for that
  same thing is approved by a member holding `approve_spend` who is not the requester — the owner's
  own spend included (#239 (e)). The member files it at checkout, and the auto-fund drain files one
  for a ticket. A request is bound to the one thing it approves — a basket at checkout, a ticket,
  stage or paid revision to fund, a transfer's destination (an invoice ref is accepted but never
  needed: paying an invoice settles debt and reads no envelope or threshold) — at the amount it was
  filed for, and is **spent exactly once**: the charge for that same thing, at or under that
  amount, by the member who asked (any spender for a ticket's automatic hold), redeems it in the
  same transaction as the money movement. A charge above the approved amount needs a new approval. A request lives
  **7 days** from filing, deciding and spending included; there is one open request per thing. An
  hourly sweep expires every request still waiting past its 7 days (`finance.fn_expire_spend_approvals`).
  The member who asked may **withdraw** it while it waits (`finance.withdraw_spend_approval`,
  Decision #246): it becomes `withdrawn` — never decided, never spent, nothing moves — and the thing
  it named is free for a new request.
  **Business wallets only** — a team has nobody holding `approve_spend` to decide one. The request's
  states — pending → approved → consumed · rejected · expired · withdrawn — are
  `PRODUCT_MANAGEMENT.md` §3.5 (Spend approval).
- **Audit** (`finance.ledger_audit`): immutable who/when/amount for every
  add/spend/distribute/withdraw.
- **Team smart-splits** (`finance.split_rules` template → `finance.contribution_agreements`
  per-member, §5): **Co-op** `(100% − Vault%) / N` · **Finder's Fee** (fixed % to originator,
  remainder split) · **Benevolent Dictator** (100% to Team Vault); Finder's Fee and Benevolent
  Dictator are Pro Team templates (§5). **Deterministic remainder
  rounding:** after integer division, any leftover minor unit(s) go to the **Team Vault**, so a
  split always sums back to the released total (the ledger nets to zero).
- **Agency treasury** (Decision #337, ruling M10 (c)): an agency runs **per-engagement contribution
  agreements** on its one split rule. There are no squads or nested treasuries (master vault →
  department → squad) and no `nested_split_rules` key.
- **Two remainder rules — money and stake — kept apart on purpose:**
  - **Money dust → the Team Vault.** A release divides minor units: every cut is floored, and the
    leftover (under one minor unit per staked member) is credited to the vault with its cut
    (`finance.fn_team_split_plan`). The same inputs always give the same ledger, and member credits +
    finder's fee + vault = the release less the stage commission, exactly.
  - **Stake remainder → the largest absorber.** When a member leaves, their basis points are
    redistributed across the remaining (unheld) stakes by the team's split rule (confirmed by
    Decision #337, ruling M10 (b)) and the rounding remainder goes to the member absorbing the most
    (`org.fn_rebalance_departed_stake`). It cannot go to the vault: stakes must total 10000 bp and
    the vault holds no stake — its share is the rule's `vault_bp`, taken off the top before stakes
    divide the rest.
