# Escrow, wallets and finance

How money is held, moved and shown. Every number is in [`finance-model.md`](../finance-model.md).

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Escrow, Wallets & Finance

Projective’s financial layer is built on a **Trust-First** architecture. By utilizing a
multi-layered wallet system and a state-aware escrow engine, we ensure that no work begins without
funding and no payment is released without verification.

### 1. The Wallet Ecosystem

Every entity on Projective has an associated **Vault**, but their behaviors differ based on their
entity kind.

#### Individual Wallets

The base unit of the platform. Every user has a personal wallet to hold earnings from freelance work
or personal funds for hiring.

- **Use Case:** Solo freelancers and individual clients.
- **Access:** Owner-only.

#### Business Wallets (The Pooled Fund)

Designed for companies managing multiple projects and teams.

- **Centralized capital, governed per member:** funds are held at the Business level. Any member
  holding the right to spend from the wallet funds escrow from it (and, with the purchasing
  permission, buys from it), within the limit set for them. Who sets limits, and on which plan, is
  §Clients & Businesses (Shared Capital; One permission per act).
- **Analytics:** Provides a macro-view of company-wide burn-rate across all departments, read
  under the member's own RLS by the wallet surface and summarised on the business console
  (`/businesses/[businessHandle]`). (The former `org.get_business_finance` wrapper and its
  `/dashboard` page are retired — Decision #61.)
- **No minted money.** A Business Wallet starts at zero and its balance is only ever the sum of real
  movements (top-ups, releases, transfers). The former **Opening Platform Credit** — a one-time
  `demo_opening_credit` of 2,500,000 minor units granted to every new business wallet, in whatever
  currency it was opened in — was **removed 2026-09-28** (root `CLAUDE.md` §8 Decision #61): it put
  spendable funds nobody had paid in into every business, in every currency. The development seed
  opens each seeded business with a dated owner top-up instead (`documentation/database/Seed.md`).

#### Team Wallets (The Distribution Hub)

Designed for collaborator groups (Virtual Agencies).

- **Automated Splitting:** When a Stage payout is released to a Team, the Team Wallet instantly
  parses the **Contribution Agreement**.
- **Instant Disbursement:** Funds are automatically routed to the individual members' personal
  wallets based on their % stake, eliminating the "Master-Slave" payment delay common in traditional
  agencies.

#### Automation that does not run yet is locked

The **Income Smoother** is shown with a lock and the reason until its engine runs; payout schedules
and pots run (built), and no control saves a setting nothing acts on. A **pot** is an earmark inside
the wallet, never a separate balance: the wallet may spend its balance minus its pots, a pot's share
of each income credit is set aside as the credit clears, and only a chargeback or refund can reach
earmarked money (`finance-model.md` §13). Its owner sets a pot up, gives it a share of income and a
goal, and moves money into or out of it from the wallet's Pots dialog, and the wallet shows what is
Available and what is Earmarked side by side. The Income Smoother is **Planned** and gets its own
entry here before it is built (Decision #337, ruling M6). A **payout schedule** runs: weekly,
monthly or at a balance threshold, each run withdraws everything Available as the member who set it
up, through the same checks as a manual withdrawal, and three refused runs in a row pause it and
tell that member (`finance-model.md` §13).

### 2. Escrow Lifetimes by Project Type

Escrow is a "Locked" state. While the money is in Escrow, it belongs to neither the Client nor the
Freelancer—it is held by the platform’s secure ledger.

| Project Type | Lock Trigger | Release Trigger |
| :-- | :-- | :-- |
| **One-Off**¹ | **Upfront:** When the project or first stage begins. | **Manual:** Upon Client approval of the final deliverable. |
| **Pipelines** | **Just-In-Time (JIT):** When a freelancer **claims** the ticket at the latest — or earlier, when the client prepays the ticket or its whole stage (Decision #197) (§Escrow Lifecycle for Tickets is the authoritative wording). | **Chain Reaction:** Approving a ticket's stage releases that stage's payout and automatically locks the escrow for the same ticket's **next** required stage (Decision #210 — see below). |
| **Sessions** | **Booking:** When the time slot is confirmed. | **Negative Consent:** at the end of the 24-hour review window after the session ends (assuming no "No-Show" claim), into the 7-day Pending clearing (§5). |

¹ A **Task** is a one-off without milestones (`format = one_off`), so it follows the One-Off row:
its single stage is its first and final deliverable.

**No hold, no work (root CLAUDE.md §8 Decision #165).** A freelancer may claim or start a ticket
only once its escrow is held. When the lock trigger above fires and the hold cannot be made — no
price, no payer wallet in the project's currency, or a payer (individual or business) who cannot
cover it — the claim is **refused**, not waved through, and the ticket moves to **Needs funding**:
it leaves every freelancer's board until the client clears it with a wallet hold or a card Buy Now.
The same rule holds however a ticket is put to work — a self-claim, the owner's manual, round-robin or
parallel assignment, or a drag into In progress — and for the next stage of a One-Off approved in
sequence, which waits as Needs funding rather than starting on unheld money (the approved stage is
still paid). The client is told when a hold is refused, with the reason and the amount; the freelancer
is told "Funded — you can start" the moment the escrow is held. The full per-ticket sequence is in
`PRODUCT_MANAGEMENT.md` §3.6.

**The Chain Reaction (Decision #210).** A Pipeline ticket moves through its required stages in order.
When the client approves its work on one stage — by accepting the submission or approving the stage —
that stage's escrow is released to the payee and the ticket moves to its next required stage. If that
next stage has **Fund on arrival** on (the default; the client may turn it off per stage in the
stage's advanced settings), its escrow is held at once from the paying wallet's **current balance** —
there is no pre-authorised budget or wallet reservation — and work carries on with the payee told
"Funded — you can start". If the hold cannot be made, the approval still stands and the earned stage
is still paid; the ticket waits in the next stage as **Needs funding**, the client is told (and a
business's auto-funding takes it), and the payee is told the next stage is waiting on funding. With
Fund on arrival off, the ticket waits there unfunded (**Draft**) until the client funds it by hand,
and the payee is told the same. The first stage of a run is never "arrived at" by an approval, so the
setting is not offered there; sessions and personal projects have no chained escrow. The next stage is
the next live stage of the ticket's own project on its route, and the work carries on there with the
same freelancer only when they hold a live seat on that stage. Without one, the ticket enters that stage
**unassigned and open to claim** — with Fund on arrival on, its escrow is held as a prepayment for
whoever claims it (Decision #197), else it is Needs funding; off, it waits unfunded — and both the
freelancer and the client are told why (Decision #593, build-prompts/projects.md #9).

**Each stage holds its own price.** A ticket travelling its chain is held, on every stage, at that
stage's own ticket price — each stage is different work for a different payee — and a price set on
the ticket never overrides the stages it passes through (Decision #338, ruling P6): a ticket
carries no price of its own (Decision #598).

**The lowest price is £5** (or its equivalent per currency, `finance-model.md` §1.1; Decision #764). Work
priced lower cannot be funded: the stage, ticket, sitting or paid round says the least it can be priced
at, and nothing is charged. A price that was already held keeps the terms it was held on.

**Column lock (Decision #210).** A board's work columns (In Progress, Review) refuse a claimed ticket
whose escrow is not held: the board shows those columns as locked while the card is dragged and says
why, instead of accepting a drop the platform would refuse. It is the work-start rule above shown
before the drop, not a separate setting. An unclaimed ticket is never locked out: dropping it into
work is the claim, and the claim is what holds its escrow.

### 3. Finance Tracking & Analytics

Projective provides a "Financial Control Center" for both sides of the marketplace to track their
fiscal health.

- **Ledger Transparency:** Every movement of capital (Deposit $\rightarrow$ Lock $\rightarrow$
  Release $\rightarrow$ Withdrawal) is logged with a unique transaction ID and a link to the
  corresponding Stage or Session.
- **Projected Revenue (Freelancer):** Analytics showing "Locked Capital"—money currently in Escrow
  for active work that hasn't been released yet.
- **Burn-Down Charts (Client):** Visual representation of budget consumption over time, especially
  useful for long-running Pipelines.

### 4. Business Invoicing & Intervaled Billing

To bridge the gap between "Marketplace Speed" and "Corporate Accounting," Businesses utilise an
**Intervaled Invoicing** system.

- **Monthly Consolidation:** Instead of triggering a credit card charge for every $50 ticket,
  Projective tracks all Escrow activity within a monthly billing period, which runs from one billing
  day to the next (a calendar month from the 1st when no billing day is chosen).
- **Consolidated Invoice:** Once a month, on the Business's **billing day** (1–28, chosen in
  its invoicing terms; the 1st when it has not chosen), a Business in intervaled invoicing mode
  receives one legally compliant invoice **per currency** it spent in. **Projective is always the
  issuer**; the Business is the party billed. The 28th cap keeps every month's run on a real date.
  The invoice lists every escrow **released** in the period — counted by the date it was released,
  never the date it was funded, and at the share that was released — with its deadline bonus, the
  Business's service fee, the seller's commission and tax as lines. Its
  total is escrow + bonus + service fee + tax: the commission is deducted from the payee at release, so
  the invoice shows it as the part of the total the platform kept and never adds it on top. Payment is
  due a fixed number of days after issue (`finance-model.md` §15); an invoice still unpaid after its
  due date is **Overdue**. A run never bills twice: there is at most one invoice per Business,
  period and currency, and a re-run returns the one already issued. Issuing tells the Business's
  billing members (`invoice.issued`). The wallet **statement** (`finance.statements`) is a separate
  document — each wallet's opening and closing balance, money in, money out and fees for the month,
  as a PDF — and stays on the 1st (root CLAUDE.md §8 Decision #168).
- **What an invoice asks for:** escrow held from the Business wallet was paid when it was held, so
  those lines are already settled. The amount **due** is only what the Business bought **on
  account** in the period (below). An invoice with nothing on account is issued **Paid** — it is the
  month's tax document. A billing member pays an amount due from the Business wallet (**Pay**),
  always after a review of the amount, the wallet it leaves and the balance after; a wallet that
  holds less than is due is topped up first, by card (Decision #125), and the review hands off to
  it (Decision #247). Paying from the wallet is operating it, so
  only a verified (KYB) Business pays (Decision #247 (h)).
- **Paying on account:** a KYB-verified Business in intervaled invoicing mode may choose **Invoice**
  at checkout. The platform credits the Business wallet with the order's amount as an on-account
  credit and the order is paid from the wallet as usual — so every hold still comes from a wallet
  (no hold, no work) — and the amount is added to that period's invoice as due. On-account spend is
  capped per Business (`finance-model.md` §15), and an Overdue invoice withdraws the Invoice option
  until it is paid.
- **Over-Budget Safeguards:** a payment the Business Wallet cannot cover is refused with a
  one-click Add money, and one over a member's limit or at/above the approval threshold needs a
  sign-off. See §5 below ("A short pool is refused…", "A purchase that needs a sign-off…"); the
  on-account cap is `finance-model.md` §15.
- **Auto-funding:** a Business chooses what happens when one of its projects' tickets cannot start
  for want of money — when the ticket enters **Needs funding** (`PRODUCT_MANAGEMENT.md` §3.6):
  - **Off** (the default) — the project owner is told and funds it by hand.
  - **Add to basket** — the ticket is added to the project owner's basket as a single-ticket
    purchase (Decision #166), ready to pay in one step.
  - **From wallet** — the ticket joins the Business's **auto-fund queue** and is funded from the
    Business wallet as soon as the wallet can cover it, oldest first: every credit to the wallet (a
    top-up, a refund, a recurring deposit) retries the queue. A currency conversion's credit does
    not: it already belongs to the purchase it was made for (Decision #435). A card payment made for
    a purchase (a checkout order, or a stage, ticket or revision being funded) reaches that purchase
    first and retries the queue only afterwards, with whatever the purchase left, all of it when the
    purchase was refused (Decision #437). An automatic hold never converts. Funding means the hold when the ticket
    has a payee, or — for an unclaimed Pipeline ticket — returning it to the boards so its next claim
    holds. An automatic hold that would go over the project owner's spending limit, or is at or
    above the wallet's approval threshold, raises a spend approval for that ticket instead and is
    made once approved — the approval funds that one ticket, once. The threshold binds the project
    owner too: an approval is always someone else's sign-off.

  The Business sets the mode for all its projects (the `manage_billing` grant); a project may
  override it in its settings or inherit it. Every automatic action leaves an entry on the ticket's
  activity and tells the project owner. A project paid for by an individual is never auto-funded.
- **Low-balance warning:** a Business may set a **balance floor** on its wallet in its default
  currency. When a payment out of the wallet takes the balance from at-or-above the floor to below
  it, everyone who can add funds to the wallet is told (`wallet.low_balance`) — once per crossing:
  the warning re-arms only when the balance is back at or above the floor. The same warning fires
  when the From-wallet auto-fund queue grows past what the wallet holds. A Business may also keep a
  **floor top-up** — a recurring deposit from a saved card that runs each time the balance crosses
  below the floor (`finance-model.md` §13).

### 5. Funding, Payout Readiness & the "No Forever-Escrow" Guarantee

Money enters and leaves the platform through two deliberately asymmetric paths:

- **Clients pay with zero friction (tap-and-pay).** An individual client needs **no ID verification
  and no wallet to set up** — they pay by card through Stripe (with an optional save-card for reuse).
  Buying should never require onboarding. Behind the scenes a card payment is credited to a wallet the
  platform opens for the payer automatically (the wallet is the ledger of record), and the purchase or
  escrow is paid from it — so a card buyer and a wallet buyer are one ledger, and nothing is asked of
  the buyer to make that true (root `CLAUDE.md` §8 Decision #126). A card payment that arrives is
  always kept: if what it was for can no longer be completed (a price moved, the stage moved on), the
  money stays in the payer's wallet and the payer is told so, never silently dropped (Decision #200).
- **The smallest card charge is £20** (or its equivalent per currency, `finance-model.md` §1.4; Decision
  #764). A cheaper purchase paid by card charges £20: the purchase is paid and the rest stays in the
  payer's wallet, ready to spend. They are told before they pay. A balance that covers the purchase pays
  for it with no card charge at all.
- **A buyer pays in their own currency; the seller is paid in theirs** (Decision #435, superseding
  #153's charge-currency rule). The checkout charges the buyer in their **billing currency**: the
  currency of the billing country on the Details step, when it is one of the nine currencies
  Projective settles in, else GBP. Their display preference never decides it. Projective prices
  the order through a **conversion quote**: the mid-market rate plus a disclosed 2.5% conversion fee
  (`finance-model.md` §11; Decision #764), charged only when Projective converts, locked for 30 minutes
  and used once. The figure is exact, never an
  estimate: `£78.84 charged · Listed at €90.00 EUR at 1 GBP = 1.17 EUR`, with the fee on its own
  line, before the buyer confirms. The conversion happens inside the buyer's own wallets, and the
  order, the escrow and every payout stay in the seller's currency. A refund of converted money
  returns exactly what the buyer paid for that share, in their currency. The buyer may instead
  **pay in the listing's own currency** (`?pay_in=`): Projective then converts nothing and charges no
  conversion fee, and their bank converts the charge on its own terms.
  Funding a stage from the board, or buying a paid revision round straight from the review, follows
  the same rule (Decision #436): the payer is charged in their billing currency through the same
  kind of quote, sees what the stage or round is listed at beside it, and may pay in the project's
  currency instead. A card payment made in their currency whose purchase then fails is still paid
  at the rate it was charged at, when the checkout is retried from the wallet.
- **Until paying in one's own currency is switched on, the order's own currency is charged, and the
  buyer is always told which** (Decisions #153, #433). Paying in one's own currency stays off
  (`fx_checkout_enabled`) until counsel signs it off and a live rate feed exists. Browsing in another
  currency never blocks paying by card. Checkout shows every figure in the buyer's currency only and
  always names the currency charged under the total (`Charged in USD`). The exact amount charged
  (`US$229.00`), the rate it was locked at and the fact that the bank may add its own conversion fee
  are one tap away. The confirmation dialog states the exact charge outright. Apple Pay, Google Pay
  and PayPal are offered as express buttons wherever the device can use them — to individuals only,
  since they are personal instruments.
- **A paid order is never left unplaced.** Once the card or wallet payment has arrived, the order is
  placed even if the buyer closed the page; if it can no longer be placed (a price changed, an item
  was withdrawn), the money stays in the buyer's wallet and they are told why (Decision #153).
- **A business pays only from its wallet or with a card on its own account.** A card that a member
  with billing rights saves to the business is that business's card; a personal card cannot pay for
  a business purchase.
- **A short pool is refused, never made up from a person.** When the Business Wallet holds less than
  a purchase or an escrow funding needs, the payment is refused; members who may add money to the
  wallet are offered a one-click **Add money**, which opens the Business Wallet's top-up and comes
  back to the checkout, and no personal card is charged (Decision #230 (c); at checkout, #243).
- **A purchase that needs a sign-off is asked for at checkout.** Over the member's spending limit,
  or at or above the Business Wallet's approval threshold, the checkout names who can approve it and
  the member asks in place, saying what it is for; nobody is sent elsewhere to ask. The order then
  waits ("Waiting for approval", until the request expires 7 days after it was filed). Once
  approved, the next payment for that basket uses the approval, once — a second order needs a fresh
  one; an order that has since dropped under every limit is not held by a request left waiting. The
  member can take a waiting request back from the business's Spend module (**Withdraw**); the
  checkout then offers Request approval again (Decision #246). If
  nobody else in the business can approve, the member is told to ask the owner to add an approver
  (the owner, to give a member approval rights). An unverified business cannot buy: members with its
  billing right are sent to its verification, everyone else is told to ask the owner
  (`finance-model.md` §14, Decision #243). Away from the checkout — funding a stage, a ticket or a
  paid revision by hand, or a transfer out — a spend over the member's limit or at or above the
  threshold is refused with the reason. Approvals bind to those things too and are spent once
  (`finance-model.md` §14), but no screen asks for one yet (Decision #239 (c)). A ticket the
  auto-fund queue holds asks for its own (§4, Auto-funding).
- **An individual client funds escrow like a business does.** A project with no client business is
  funded by its owner — by card, or from their own wallet — and every release, refund and fair-exit
  split returns money to that person. Only the project's owner may fund it.
- **Money leaves only to a verified payout account.** Whoever withdraws — freelancer, business or a
  client taking a refund balance out — needs a Stripe payout account on file (Settings →
  Verification & payouts). The wallet is debited when the withdrawal starts and credited back if
  Stripe refuses it. A withdrawal has a per-currency minimum (£50 or about that, `finance-model.md` §13)
  and no fee (Decision #764). A person who is closing their account may withdraw their whole balance
  whatever its size, and the account is erased only once the wallet is empty. A withdrawal
  may name one of the owner's own payout methods, and is never left in limbo: one whose confirmation
  is lost is completed, re-sent or returned to the wallet by a sweep within minutes. A withdrawal
  the platform later reverses comes back to the wallet. A bank that refuses the payout leaves the
  money in the owner's Stripe payout account, where it already belongs to them: the owner is told to
  update their bank details (on a team's, business's or enterprise's account, its owner and every
  member who may withdraw are told), and Stripe pays it out again once they do; it is not pulled back
  into the platform wallet (Decision #202; Decision #337, ruling M9, pending counsel). The wallet
  says so to the same people, with a link to the payout details, until a later bank payout re-pays
  it. A bank payout Stripe cancels is told to the same people, and Stripe pays it out again with
  nothing to fix, so the wallet shows no notice. A card payment refunded at Stripe is taken back
  from the wallet it topped up, once per refunded part; what the wallet no longer holds is the
  platform's loss and goes to a human (`finance-model.md` §15).
- **Earned money clears a safety window before it can be used: 7 days, or 5, 4 or 3 days for a Trusted,
  Expert or Elite seller when the client pressed Approve** (root `CLAUDE.md` §8 Decision
  #191; Decision #764). A released escrow (a team's shares and vault cut included), a fair-exit or session
  payout (a session's once its 24-hour review window has passed) and a product sale show as **Pending**
  for that window and then become **Available**. The shorter window is for work the client explicitly
  approved: an automatic approval, a session's timed payout, a ruling, a Fair Exit and a product sale
  always take the full 7 days (`finance-model.md` §7). Until then they can be neither withdrawn
  nor spent on the platform. Money a person or business puts in themselves (a top-up or card
  payment), a refund, a transfer and a returned payout are Available at once, so paying by card is
  never delayed.
- **Money that has cleared is yours; money still clearing can be held while a payment dispute is
  open.** That sentence is the published rule (Decision #337, ruling M3). When a client's bank wins
  a chargeback, the escrow that card payment funded (if still held) is refunded to the client's
  wallet and the disputed amount is then taken back from that wallet (from anything it has still
  clearing first, then from its Available balance); whatever the wallet cannot cover is the
  platform's loss. A won dispute returns the escrow to held. When the disputed payment has already
  been released, the payee's rows it funded that are still **Pending** are frozen (**on hold**) the
  moment the dispute opens. A lost dispute is recovered from those frozen rows first, then from the
  payer's wallet as above, then as the platform's loss; a won dispute returns them to Pending with
  their original release date. Money that has become Available is never clawed back, and nothing
  outside its clearing window is frozen. An escrow the payment still holds covers its own
  part first, so only the rest of the disputed amount is frozen from the payee (FBP DB6; this
  closes the question left open by Decision #126).
- **Freelancers must be _payout-ready before they earn_.** Identity verification (KYC) **and** a
  verified payout account are **onboarding gates**: a freelancer cannot apply for or accept paid
  work, be assigned or claim a ticket, or create or join a team until both are in place (Decision
  #196). The same gate stands where a seller starts to earn without a ticket (Decision #337, ruling
  M4): publishing a product or session listing, taking a session or seat booking, and switching on
  paid calls. A Pipeline, one-off or direct-deliverable service binds no seller (its tickets are
  claimed through the gated doors), so it publishes freely, and drafting is always free. A buyer
  refused because the seller is not ready is told the seller has to act. A team is seated, and a
  team listing published or booked, only
  when everyone with a share of its earnings is payout-ready; a team that already holds a stage
  keeps working on it. A team invite shows each invitee's readiness on the roster, to the people
  who invite or seat the team's members, and accepting is where an unready invitee is refused.
  Earnings that reach a person's own
  wallet or a team vault, by any route (a release, a share, a team distribution, or a transfer from
  a wallet that earned), leave only with a payout-ready withdrawer; a buyer's refund balance never
  needs ID. Whoever is refused is told who has to act, and is linked to Settings → Verification when
  it is them. This is the platform's **No Forever-Escrow Guarantee** — because every earner is
  payable before any work is accepted, funds can never become locked in a permanent, un-releasable
  escrow state.
- **A silent client cannot hold money forever either.** A submission the client neither approves nor
  disputes is approved automatically 14 days after it was sent, through the normal release, with
  reminders at 7 and 13 days to the client and, on a business project, to every member who may
  approve it (`finance-model.md` §8; Decision #337, ruling P3; built, Decision #599). An escrow under
  an open dispute is left to the dispute. Once the last open ticket on a stage is approved this way
  and nothing on that stage is held or reserved, the stage is settled as if its client had approved
  it, so a silent client's engagement completes too, its handover and reviews included (Decision
  #599 (a), owner ruling).
- **Instant payouts are Planned,** with their fee unset until they are priced (Decision #337, ruling
  P3).
- **Business owners verify to operate the pool.** Wallet verification (KYB) is required to _operate_
  a pooled Business Wallet — see §Identity Verification. (Concrete gates: `finance-model.md` §10
  KYC/KYB Gating.)
- **Whoever spends the pool answers for it.** Every way a Business's money moves — a checkout,
  paying on account, a transfer out, funding a stage, a ticket or a paid revision, a card escrow
  lock — checks that the Business is active (published and not archived — Decision #236), KYB, the
  **acting member's** own spending limit and the approval threshold, and
  counts the spend once, against that member (a ticket bought in a basket is not counted again when
  its escrow is held). Only when no person acts — a claim, the Chain Reaction, the auto-fund queue —
  does the spend count against the project owner. (Concrete rules: `finance-model.md` §14.)

### 6. Global Multi-Currency & Localized Money

Projective is currency-global by design.

- **You price and are paid in your own currency.** Every project, service, product, ticket, and
  stage is priced in the creator's local currency, and the creator is paid that exact amount in that
  currency. Stored and settled values never leave their origin currency.
- **You see money in yours.** Prices and balances are _displayed_ in each viewer's preferred
  currency — a purely presentational, read-time conversion that never changes what is stored or
  settled.
- **Settlement is reproducible.** The exchange rate used is captured at the moment money is
  committed, so a settlement figure never drifts with the market afterward.
- **Limits are set per currency.** Thresholds that guard money — the on-account limit and a vault's
  approval threshold — are set per currency, each in that currency's own units (Decision #337,
  ruling M5 (e)).
- **Your currency comes from your country.** An entity's currency is the currency of its owner's
  confirmed country, through one country-to-currency map, and a new project defaults to its owner's
  currency rather than US dollars. Location and browser settings only _suggest_ a country at
  sign-up, for the person to confirm, and choose a guest's display currency; they never set an
  entity's currency (Decision #337, ruling M5 (b)).
- **Money is held per currency.** Money is priced, held and paid out in the nine currencies the
  platform can settle (Decision #423 (B)); the other three display currencies are for viewing only,
  and nothing is priced in them. The platform keeps a separate balance for each of the nine, so money
  settles in the currency it was earned in (ruling M5 (a)). A payout the balance in its currency
  cannot cover is returned to the wallet and alerts an operator. Each balance needs a human to enable
  it, with its bank account, at the processor before live payouts in it.
- **Converting a balance is disclosed.** A wallet holder may convert Available money into their own
  wallet in another of the nine settlement currencies (Decision #423 (B): nothing is held in the other
  three) at the mid-market rate plus a disclosed margin, paid by whoever converts; the rate, its date,
  the margin and the exact amount received are shown before the conversion is confirmed, and a figure
  the rate no longer gives is refused, never silently changed (rulings M5 (c), (d)). Money set aside
  in pots does not convert, and a stale rate refuses. On a shared wallet only a member who may
  distribute converts, and a business must be verified. **Built, switched off** (FBP DB18): it stays
  locked while `fx_checkout_enabled` is off, until counsel answers whether converting held client
  money is a regulated service (Decision #435 (a)).
- **Rates are fresh, and say so.** Rates come from an hourly feed, and every converted figure carries
  a mark when its rate is stale (ruling M5 (f)). A rate's age counts market hours only: the weekly
  closure, Friday 22:00 to Sunday 22:00 UTC, does not count, so Friday's rate is not stale on Monday
  morning (Decision #577, ruling #539 (a) B + C).
- **A total over several currencies says it is an estimate, and drops nothing.** A balance or total
  held in several currencies is summed in each currency and converted once, marked as an estimate
  with the date of the oldest rate it used, and a currency no rate can convert is named beside the
  total, never silently left out (FA C13; ruling M5 (f)). The server carries these marks on every
  wallet total (FBP SV5), and every money surface shows them: `≈` before the figure, the date of its
  rates beneath it ("At stale rates from …" once stale), and "Excludes JPY · KRW" as text (FBP UI5).

"Converting a balance is disclosed" and "Rates are fresh, and say so" are **Not built yet**
(Decision #337, ruling M5): conversion is built only inside a purchase the payer confirms, switched
off (Decision #435), and the hourly feed has no App ID yet, so rates are still the seeded ones
(`finance-model.md` §11). Saying so is built: every converted figure states its rate's date and
marks it stale (FBP UI5). (The base-currency choice, rate-snapshot
mechanics, display-conversion service, the settlement currencies, the country map, the conversion
margin and the staleness rule are in `finance-model.md` §11 Multi-Currency & FX.)

### 7. Subscriptions, Allowances & Entitlements

Projective monetises **three axes, and never the fourth**. The distinction is a platform-level rule,
not a pricing detail:

| Axis | What it governs | Monetised? |
| :-- | :-- | :-- |
| **Execution capacity** | How much work a freelancer may hold concurrently | **Never** — there is no limit (Decision #769) |
| **Distribution** | Outbound proposals and invitations | Yes — a tiered _allowance_ |
| **Marketplace footprint** | Live public projects, published listings, entities owned, seats, promotion | Yes — tiered caps |
| **Reputation (Standing)** | The earned rung a client reads before hiring | **Never** — earned only |

Charging for execution capacity would be the hourly-tracking sin Projective exists to avoid, and a
purchasable rung would make the trust signal worthless. Both are permanently off the table.

#### Governing principles

- **Plenty, then acceleration.** A user must never feel suffocated by their tier; the features they
  hold should feel plentiful, and upgrading should simply make sense. Free limits are set generously
  by intent.
- **Unlimited private drafting.** Drafting a project, service or listing is always free and always
  unlimited. Only going **live and public** consumes a footprint slot — you are never charged to
  think.
- **A freelancer is a superset of a client.** There is one universal free baseline that carries the
  full buyer experience; seller and scale upgrades layer on top. There is no separate client plan.
- **Two payment planes.** A **personal** plan raises what a _user_ may do; an **entity** plan raises
  what a _team/business/enterprise_ may do. Owning more entities never powers them — each pays for
  its own muscle.
- **Joining is never capped.** Owning teams and businesses is metered; joining them is not.

#### Proposal allowances

Outbound proposals are limited per week and in each 10-hour cycle (Decision #772; the figures are in
`finance-model.md` §16.2). This is an **anti-spam** mechanism, not a paywall: when the same handful of top performers
apply to every posting, the average freelancer is less likely to be chosen and the client's shortlist
is worse. A ceiling therefore exists on **every** tier — a paid plan raises it, never removes it, and
proposals are never sold à la carte. Withdrawing a proposal returns its unit.

An entity must be **published** (`active` — a draft or archived team sends nothing) and hold at least
**two members** before it may send proposals as a team, on every application path — a stage, a role
or a posted seat (Decision #228 (E)).

How it reads to the person sending them:

- **Two meters, one spend.** Applying spends one unit of the **weekly** allowance _and_ one
  **token** of the current cycle; either at zero stops an application. The week resets each
  Monday at 00:00 UTC. A cycle starts with its first application and refills 10 hours later, whatever
  day it is; it never holds more than one cycle's worth, so a week can never be spent in one burst.
- **A refusal says which limit, and when.** It names the week or the cycle, and the moment the next
  application opens: the reset, the next cycle, or the later of the two when both are spent.
- **Upgrading helps at once.** A higher limit, from a plan or an earned rung, counts for the week already
  open; a lower one starts on Monday.
- **Always visible.** Anyone who sends proposals sees both figures — the weekly units left and the
  tokens ready — with when the next token arrives, from the account menu, and the cost of an
  application ("1 proposal token") beside every Apply. When the week is nearly spent or the cycle is
  used up, the way to accelerate (a paid plan) is offered; it is never the only way forward.
- **Told before, not after.** The application form checks the allowance before it is sent and says
  plainly what stands in the way — the pacing limit with a live countdown to the next token, the
  spent week with its reset, a team that is not yet published (with a way to its settings), a team
  with fewer than two members, or a member without the authority to commit the team to work. Both
  limits refuse. An operator can switch them back to metering only; the form then still says so but lets a
  metered application through, and the three team rules refuse regardless.
- **Withdrawal returns the week, not the token.** Withdrawing a pending proposal returns its weekly
  unit at once; the cycle's token stays spent, because a token that came back would let a sender
  apply, withdraw and apply again to the same client without limit.
- **Teams.** A team applies through a member who may commit it to work, spends the team's own
  allowance, and is held to the two-member rule above.

#### Entitlement resolution

A subject's effective limit is **plan × earned rung**, then optionally raised by an administrative
grant. A grant may only ever raise a limit, never lower it. Concrete magnitudes, prices, the ladder
table and the fee-flex rules are in `finance-model.md` §16.

#### Public pricing (Decision #252)

Anyone, signed in or not, can compare every plan at **`/pricing`** before they commit to anything.

- **Two planes, three audiences.** The page is organised by who pays: **Individual** (the personal
  plane), **Team / Agency** and **Business / Enterprise** (the entity plane). The plane a visitor
  sees first follows who they are acting as — a team context opens the team plans — and a link may
  name one plan to point at (an upgrade prompt names the next plan up). Pointing at a plan never
  selects, starts or charges anything. The plane switcher sits in the page header; the page has no
  purchase lane (Decision #252, ruling S1).
- **Prices in your currency, charged in ours.** Plans are priced in the platform's base currency.
  Each price is shown in the viewer's display currency beside the base figure that will actually
  be charged (§6), and switching currency re-draws the page in place.
- **The promises are on the page.** Beside the plans the page states what no plan changes: how much
  work a freelancer may hold, the Standing they have earned, the proposal ceiling that exists on
  every tier, and the fees: the stage commission, 12%, then 10%, then 8% as work with the same client
  adds up, the client's 3.5% service fee and the 8% product commission — one sentence saying they are
  the same on every plan (Decision #252 (l); Decision #764). An Agency or Enterprise contract may agree
  its own rate
  through the platform's negotiated rates, but the page never says that a plan buys a lower fee.
- **Honest about gaps.** A plan with no price yet reads "Price coming soon" and offers nothing to
  press; an annual contract (Agency, Enterprise) offers a conversation, not a checkout.
- **How a plan is bought.** Through Stripe Billing Checkout, by card, as a recurring subscription: a
  plan is platform revenue and never comes out of a wallet. On a team or a business the owner buys,
  or an admin they granted the billing right (Decision #618 (5)). A downgrade takes effect at the end of the
  period already paid for (Decision #252, ruling S5). A plan is changed or cancelled in Stripe's
  customer portal, which offers only the plans of the same kind of account; a cancellation keeps
  the plan until the period ends. A plan's VAT is collected only while the platform collects tax
  at checkout (Decision #618). Each priced plan offers **Choose** to
  whoever may buy it for the account they are acting as (a guest signs in first and comes back to
  it); an account already paying switches with **Change plan**, the held plan offers **Manage plan**,
  and someone who cannot buy it there is told where or who can. Back from Stripe, the page says
  whether the payment went through. The Business Pro features (spending caps, an approval
  threshold, monthly invoicing, managers past the free plan's) are Business Pro's again now that it
  can be bought (Decision #472). A paid plan's seats past the ones it
  includes are never capped, only billed: the seats held when it is bought are billed with it, and
  the billed count follows the seats held within minutes (Decision #252, 2026-11-30; #618).
- **Which subscriptions keep a plan.** A trialing or active subscription, and a past-due one for 7
  grace days; a paused subscription falls back to the free plan (Decision #252, ruling S6).
- **Your plan.** A signed-in visitor sees which plan the account or entity they are acting as holds.

#### Agency scale (Decision #252)

A large team (an agency) may pay for **Agency** (`team_agency`), the tier above Pro Team (Decision
#252, ruling S1). Its price is a monthly base with a number of seats included and a price for each
seat beyond them, an annual term by contract; Enterprise, the buyer-side column of the Business /
Enterprise tab, carries the same figures (ruling S2; the figures are `finance-model.md` §16.1). The
plan is in the catalogue; like every plan, it is bought once plan checkout exists (§Public pricing).
What it buys is **footprint and tools**, never an edge over a solo freelancer in winning or doing
work:

- **What scales:** seats (no ceiling past the included ones, each paid for), concurrent public
  projects, stored assets, audit retention, treasury exports and analytics. API access and a
  dedicated account manager are **Planned** (ruling S2).
- **What never scales:** how much work a member may hold, which nothing limits for anyone — and a
  claimed ticket left unstarted returns to the backlog with
  its escrow refunded, so idle seats cannot park work; Standing, which is earned per subject and
  never bought; the discovery ranking, which no plan touches; and the stage commission, which falls with
  what one client has paid the agency and otherwise flexes only by contract, through negotiated rates
  (§Escrow, Wallets & Finance 7, `finance-model.md` §1.1, §16.4).
- **One pool, with a ceiling.** An agency applies from one dedicated proposal pool that is larger
  than Pro Team's but **finite**, and does **not** grow with its seat count — otherwise the largest
  rosters would crowd every shortlist, which is exactly what the allowance exists to stop. Its
  weekly size and its buffer are in `finance-model.md` §16.1 (Decision #252, ruling S3).
- **Every earner is payable.** The payout-ready onboarding gate (Decision #196) applies to every
  member of every roster: nobody unverified can join, hold a seat or take a share, however large
  the team.
- **Treasury and imports.** An agency's treasury is the team's one split rule with a contribution
  agreement per engagement on top — there are no layered vaults feeding department or squad reserves
  (Decision #337, ruling M10 (c)). Importing boards and files from other tools starts with CSV and
  ClickUp, with attachments mounted rather than copied — **Planned** (Decision #252, ruling S8).
- **Single sign-on is Enterprise's.** It is **Planned**: the sign-in panel stays hidden, and the
  roadmap is verified domains, then SAML, then seats granted on first sign-in (Decision #336, ruling
  S7).
