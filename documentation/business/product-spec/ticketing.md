# Resource allocation and ticketing

Tickets, claiming, what a ticket costs, and pipelines.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Resource Allocation & Ticketing

Tickets reach freelancers in two ways: they take them from an open pool (Pull-based work), or the
client gives them out (Push-based work). Nothing limits how much work anyone holds. What a full
workload changes is when they would deliver, which search weighs once a client says when they need the
work (§Reputation & Discovery 2).

### 1. The Claim-and-Commit Protocol (Pipelines)

In Pipeline-based stages, tickets move through a refined state machine to prevent race conditions
and ensure accountability.

- **Ready (The Backlog):** Tickets are visible to all freelancers hired for the stage.
- **Claimed (The Lock):** When a freelancer "Claims" a ticket, it is soft-locked to their ID.
  - **Overdue check:** Someone with overdue, unsent work on a stage claims nothing more on that stage
    until they send it (§3). Their work anywhere else is unaffected.
  - **Escrow Lock:** The ticket-specific escrow is committed to that freelancer.
- **In Progress (The Commitment):** The freelancer moves the ticket to "Doing."
- **Claim Expiry (TTL):** To prevent "Ticket Parking," claimed tickets have a Time-To-Live
  (`claim_ttl_minutes`, default 24h). If no commitment is detected before the TTL expires, the
  `projects.fn_release_expired_claims` sweep, which runs every 15 minutes, releases the ticket back
  to the pool. A parked claim earns nothing: the freelancer is paid $0 — as a removal before work
  starts pays nothing either, while a removal once work is in progress pays the ticket's Fair Exit
  floor (see "Freelancer Removal Mid-Ticket").
  What happens to the money depends on when the client paid it (Decision #516):
  - An escrow **held at the claim** is **refunded to the client in full**, with any later stage
    they prepaid, and the ticket goes back to the backlog (New), unfunded.
  - An escrow the client **prepaid before anyone claimed the ticket** (Decision #428) is not
    refunded: it stays held, bound to nobody again, and the ticket goes back to Ready, still funded,
    for the next freelancer to claim. Its prepaid refund window starts again from the lapse, so if
    nobody claims it in time it comes back to the client as any unclaimed prepaid escrow does; the
    stages they prepaid beyond it stay prepaid.

  A ticket whose work has started is never touched. The lapsed
  claimant is told the claim expired, and the client is told the escrow came back or that the ticket
  is back in Ready, still funded; one ticket-history entry records whose claim lapsed (Decision
  #338, ruling Q0.3).

### 2. One price per ticket (Decision #769)

**Every ticket in a stage costs the same: the stage's ticket price.** The client sees it before they
fund anything, and it is what every path holds in escrow (`projects.fn_ticket_stage_price`). Nothing
about a ticket moves it: there is no difficulty to pick, no Low or High rate, and nothing for the two
sides to argue over afterwards.

- **Who sets it.** On a project the client builds, the client sets each stage's Unit Price. On a stage
  that came from a service it is the seller's: the stage's own price, else the listing's baseline
  ticket (§Productised Services).
- **A bigger piece of work** is more tickets, or a stage with a higher price, never the same ticket at
  a different rate. A freelancer reads the ticket and its price before they claim it, and leaves it in
  the pool if the two do not match. Once they have claimed it, the ways out are the ones §5 already
  gives: agree a change with the client, or a Fair Exit.
- **Money already held keeps its amount.** A new price applies to the stages of a ticket not yet paid
  for.

### 3. No limit on work, and the overdue pause (Decision #769)

**There is no cap on how much work a freelancer or a team takes on,** and nobody is shown one.
Subscriptions do not change that, and a client cannot set a limit on a stage. Someone who takes on more
than they can deliver sees it in two places that already matter to them: their predicted delivery date
moves back, so clients who need work by a date find them lower down, and late work lowers their
Reliability Index (§Reputation & Discovery 1 and 2).

**One pause, and only on a shared stage.** Someone holding **overdue, unsent** work on a stage claims
nothing more **on that stage** until they send it, because the other freelancers hired there can take
the next ticket. Overdue is the Reliability Index's own rule: the due day has passed with nothing sent,
the project is running, the stage is open and no dispute is open. Work waiting on the client never
pauses anyone.

- The board and the ticket show no Claim there and say why: "You have overdue work on this stage. Send
  it, then you can claim more here."
- It covers self-claims and automatic routing. A ticket the client pinned to them is not paused, and
  neither is the next stage of a ticket they are already working on.
- Nothing else is paused: other stages, other projects, invitations and proposals carry on.

Accepting an application or an invitation seats the freelancer on the stage's roster and hands them no
ticket. A seat is still guarded against double-booking at acceptance (one live seat per stage,
`fn_assignee_slot_conflict` for overlapping stages). A cancelled engagement's stages book nobody:
its seats stay as the record, but they never block their holder from other work.

### 4. Assignment Modes

Clients can configure how work is distributed within a stage:

- **Open Pull (Default):** Any hired freelancer can claim any "Ready" ticket, unless they have overdue
  work on the stage (§3).
- **Round Robin — Planned (Decision #338, ruling P3):** The system automatically assigns the next
  ticket to the freelancer holding the fewest open tickets, skipping anyone with overdue work on the
  stage.
- **Manual Assignment (Decision #547):** The Client/Business assigns each Ready ticket to a freelancer
  who holds a live seat on the stage, and that freelancer accepts it before anything binds. The
  assignment (a _pin_) holds no money; it is a reservation that only
  the pinned freelancer may take. They are told (`ticket.assigned`) and either **Accept** it, which
  is their own claim, with the IP Transfer Deed, the escrow hold and the claim
  window a self-claim has, or **Decline** it, which clears the pin and tells the client
  (`ticket.pin_declined`). The client may move the pin to someone else at any time before it is
  accepted. A pin is offered only for someone hired on the stage, and cleared when the ticket leaves
  the stage or the stage leaves Manual. Overdue work does not stop them accepting it: the client chose
  them knowing it. Other freelancers on a Manual stage claim nothing there; they read "Assigned by
  the client". A pin on a ticket that is not yet funded stays off the freelancer's board until it is
  (freelancers never see unpaid tickets), though the notice reaches them at once.
- **Parallel Stream (One-Offs) — Planned (ruling P3):** In one-off projects, all freelancers work on
  the stage objectives simultaneously. Payouts are tied to their individual seat contracts rather
  than specific ticket units.

Only Open Pull and Manual Assignment ship today; the two planned modes' doors stay closed until they
are built.

> **Implementation:** a stage's `assignment_mode` (`projects.assignment_routing_mode` enum:
> `open_pull` | `round_robin` | `manual` | `parallel_stream`, set via
> `projects.set_stage_assignment_mode`, which refuses the two planned modes) governs routing.
> Self-claim (`projects.claim_ticket`) is permitted in `open_pull`, and on a `manual` stage only to
> the freelancer the ticket is pinned to (`tickets.pinned_assignee_id`), whose claim is the
> acceptance. `projects.assign_ticket_manual` pins and binds nothing; `projects.decline_ticket_pin`
> declines. `auto_assign_round_robin` (next ready ticket → the roster member holding the fewest open
> tickets) and `assign_parallel_stream` (fan the stage's ready tickets across the
> roster) stay ungranted until their modes ship. Every claim funnels through
> `projects.fn_assign_ticket_core`, which holds the overdue check (§3). Review
> authority (with `hire` on a business project) selects the mode from the **Routing** control in a
> stage's Operating settings (the ticket view's stage inspector, Stage overview), and pins from a
> ticket's **Assign to…** menu row, a picker of the stage's live-seat holders and the open tickets each
> holds. The
> current mode is surfaced on the board (`BoardStageRef.assignmentMode`) and through
> `projects.get_stage_details`.

### 5. Ticket Lifecycle & Business Rules

#### Creation & Purchasing Gate

- **Minimum Viable Creation:** A ticket requires only a **Title** to be created. Every other field,
  including the description, is optional at creation time.
- **Purchasing Gate:** A ticket cannot be purchased through any channel until a **Description** has
  been added. A title-only ticket is a draft placeholder — it is visible for planning but not yet
  sellable.

#### Due dates, stage by stage

A ticket may carry its own **due date in each stage** it runs through, set in that stage's settings
on the ticket; the ticket is due on the **latest** of them (Decision #414). A one-stage ticket is due
when its stage is; a ticket whose stages carry no dates keeps its own single date. The database
derives the ticket's date from its stages' (`fn_enforce_ticket_due_date`), so the two never
disagree, and the Timeline draws the ticket stage by stage — each stage's work from the step before
it falls due (or the claim) to its own date. A stage date is a due date like the ticket's: it needs
the project's deadline bonus terms (§1 One-Off Projects, Soft Deadline), and once the ticket is
claimed its stage dates are frozen with its other terms (Decision #291).

#### Payment Tracking (Installments)

Ticket payment is not a single lump-sum transaction. The system tracks a running **Amount Paid**
against the ticket's Hard Budget, since clients may fund a ticket in installments (e.g., topping up
a Business Wallet incrementally — see "Escrow, Wallets & Finance" §4 for the intervaled-billing
equivalent at the Business level). Maintenance cycles are **Planned**, and nothing is pre-authorised
for them (Decision #337, ruling P3).

#### Purchase Methods

| Method | Use Case |
| :-- | :-- |
| **Buy Now** | Immediate, single-ticket purchase and escrow lock. |
| **Basket Checkout** | Batch-purchase multiple tickets across one or more stages/projects in a single checkout flow. |
| **Invoicing** | For an active, KYB-verified Business on intervaled invoicing (Business Pro) with on-account headroom — routes through Intervaled Invoicing rather than an immediate charge (§Escrow, Wallets & Finance #4). |
| **Paid revision** | One extra revision round on a ticket once its free rounds are used, at the source listing's extra-revision price. |

- **Buy Now funds one ticket, not its stage (Decision #166).** When the ticket already has a payee
  (it is claimed, or its stage seat is held), the purchase holds escrow for that ticket alone. When
  it has none — an unclaimed Pipeline ticket, where nobody can yet be paid — the money is credited
  to the payer's wallet and the ticket's funding scope is set; the escrow is then held at claim
  under the work-start gate (§Escrow, Wallets & Finance #2). Funding a whole stage remains a
  separate action.
  - **As built (2026-10-10).** One ticket is bought three ways, and every way holds exactly that
    ticket's escrow at its stage's own price (Decision #598) and leaves the stage's status alone — a
    stage with some tickets funded is simply partially funded: **Buy Now by card** (an escrow lock
    naming the ticket), **Basket Checkout** (one basket line per ticket — the board's "Checkout N"
    adds each unfunded ticket — paid from the wallet, or by a card top-up of that wallet that the
    signed webhook then settles, as for any order), and the wallet directly. A ticket line is never
    discounted by a promo code, and only the project's own client (its business, or its owner as an
    individual) can pay for it. The **Purchasing Gate** (§5) is enforced at every one of them.
  - **Superseded by prepaid escrow (Decision #197, the basket line Decision #428).** A ticket with no
    payee is bought prepaid on every path — Buy Now, the basket and the wallet: its escrow is held
    with no payee and the claim names one (§Escrow Lifecycle for Tickets). The basket's last
    "it can be bought once it's claimed" refusal was removed with Decision #428.
  - **Several stages (Decisions #428, #430).** A ticket that runs through more than one stage is
    bought stage by stage: Buy now and Add to basket both list every stage at its price in that
    stage, and the client ticks the stages they want (or all of them). The stage the ticket is in —
    or, for a ticket in New, the first stage it runs through — is held in escrow at once; each later
    stage ticked is **prepaid**: its money leaves the client's wallet now and is held in escrow the
    moment the ticket reaches that stage, with no second charge. A later stage left unticked is held
    by the Chain Reaction on arrival, as before. A basket carries one line per ticket stage. Stages
    already paid for, stages the ticket has moved past and finished stages cannot be bought. A business
    client's selection passes the spend gate as one spend, never stage by stage.
- **Paid revisions (Decision #167).** A client may buy one revision round at a time against an
  open revision request on a ticket, only after the free rounds the listing promised
  (`free_revisions`) are used. The price is the project's source blueprint's
  `extra_revision_price_cents`: `0` makes extra rounds free, and a project with no source listing,
  or a listing that left the price unstated, cannot sell paid revisions. The payment is held as
  escrow on the ticket and released when the revised work is approved, like any other ticket
  escrow.
  - **As built (2026-10-10).** The allotment is a **stage** term: when an engagement is created from
    a blueprint (every creation path — create, add stage, hire, purchase), the stage copies the
    seller's free rounds and extra-round price — the blueprint's, else its published listing's, with
    the listing page's own fallbacks (once either is declared, an undeclared free count reads 0 and
    an undeclared price reads the stage's ticket price) — and the terms are then **frozen**: neither
    the buyer who owns the project nor a later reprice changes them. An owner-authored stage keeps
    the owner's terms and is **unlimited** by default. Each free round the client requests is
    counted (`used of allowed`); past the allotment, "Request revision" becomes **"Buy a revision ·
    {price}"**. Buying raises the round **awaiting payment** at that price and sends nothing back;
    Buy Now (wallet or card) holds the round's escrow on the ticket, and only then is the work
    returned and the freelancer told **"Paid revision, funded, you can start."** The round is
    bought straight from the review (Decision #199) — **Pay from wallet** (the Available balance,
    never money still clearing) or **Pay by card** (a card payment the signed webhook settles into
    the same hold) — or added to the basket as a `paid_revision` line; every way charges the
    round's own snapshotted price, only the project's client may pay, and none opens the round
    before its escrow is held. A bought round
    does not consume the free allotment. A verdict on the submission cancels a round still awaiting
    payment. A stage whose price is unstated after its free rounds cannot be sent back again.
  - **The extra round is capped (Decision #525).** A listing's stated extra-round price is at most
    half the price it revises (a Pipeline's baseline ticket, a One-Off's or a Direct Deliverable's
    fee), floored to the currency's minor unit; the editor lowers it with the price, and
    `catalogue.save_listing` refuses one above it. **Unlimited revisions** is a free extra round
    (`0`): every round costs nothing, so the free count no longer matters. An unstated extra price
    still falls back to the stage's ticket price when an engagement is created (Decision #525 flag
    (c), open).

#### Escrow Lifecycle for Tickets

Funds enter escrow no later than the moment a freelancer **claims** the ticket, and are released upon
completion (client approval) of the relevant stage. This is the same trigger already described under
"Resource Allocation & Ticketing" §1 (Claim-and-Commit Protocol) — the ticket-specific escrow is
committed at the **Claimed** step at the latest, never at the subsequent "In Progress" transition.

**Prepaid escrow (Decision #197).** A client may fund a ticket — or a whole stage, every ticket in it
nobody has paid for yet — before anybody claims it, from the paying wallet or by card, while the stage
is open, assigned or in progress. Individual and business clients alike. The money is held in escrow
at once, with no payee yet; the claim (or the owner's assignment) names the payee without charging
again, and the freelancer is told they can start. Nobody is bound before somebody claims, whatever the
stage's seat: a team hired on a stage, or a team seller's service, is named payee at a member's
claim, not when the money is held (Decision #466). A prepaid escrow nobody claimed is never paid out:
if its ticket is completed, removed or its stage cancelled or approved, it is refunded to the payer in
full — approval never completes a ticket it has nobody to pay (Decision #213). A
stage cannot be funded as a whole while any of its tickets has no price — the card checkout refuses
it before anything is charged, so a card payment can never land in the wallet unheld.

**A prepaid escrow nobody claims comes back (Decision #428).** Prepaid money waits a fixed window for
a claim, then returns whole to the payer's wallet, with no fee, and the client is told: a shorter
window on a productised service — the seller's own engagement, which they are expected to pick up at
once — and a longer one on a client's own project, where hiring takes longer (5 and 7 days today;
`finance-model.md` §8 holds the figures). The
window is the hold's: it runs for the stage the ticket is in, from the moment it is held, and stops
at the claim or assignment, after which an unstarted claim is the Claim Expiry rule's (§Resource
Allocation). A claim that lapses there hands the escrow back to the pool still prepaid, with a fresh
window from the lapse (Decision #516). A later stage's hold, made by the Chain Reaction when the ticket arrives,
starts its own window only if it too has nobody to pay. The client sees the window before paying
("Held in escrow · Auto-refunded to your wallet if unclaimed after 7 days"). The ticket stays where
it is, unpaid, ready to be funded again.

**Prepaid later stages (Decision #430).** A later stage the client prepaid is reserved for the
ticket: it is paid for, but nobody is bound to it and no refund window runs, because the work cannot
start there yet. When the ticket arrives in that stage — by the Chain Reaction, a move or an
approval — the prepayment becomes the stage's held escrow, under the same payee rule as any hold
(the continuing freelancer, through the stage's team seat if it has one, else prepaid until a claim, with the window starting
then), and work carries on even where the stage's Chain Reaction is off, since its money is already
in escrow. A prepaid stage the ticket never reaches comes back to the client whole, with no fee:
when the ticket is completed, cancelled or deleted, when the client takes that stage off the
ticket, when the ticket is sent back to New (nobody is lined up to work its stages any more), and
when the stage it is at is refunded unclaimed by the window above (nothing later can start either).
A ticket in New is funded in the first stage it runs through, which is held, never prepaid, so a
prepaid stage that becomes that first stage (the stages before it taken off) comes back too; the
later stages prepaid beyond it stay. Releasing the stage at work never touches the stages prepaid
after it (Decision #556 (e)).

- **Who sees it (Decision #556 (b)).** Everyone on the project sees which of a ticket's stages are
  prepaid, so the freelancer on it knows the next stages are paid for ahead. Nobody but the paying
  side sees the amounts: the escrow rows stay the payer's (`View escrows`), and the reader the board
  uses answers stage ids only.
- **The price it was bought at (Decision #556 (c)).** A prepaid stage keeps the price it was
  bought at. If the stage's price changes before the ticket
  arrives, the arrival holds the prepaid amount: no top-up, no partial refund. A new price applies
  to the stages not yet paid for, and the stage editor says how many tickets are prepaid there at
  the old rate.
- **Taking one back (Decision #556 (d)).** The payer may take one prepaid stage back while the
  ticket has not reached it, from the ticket's funding line: it comes back to the paying wallet
  whole, with no fee. Once the ticket has reached the stage its money is the stage's held escrow, and
  the refund is refused.
- **By card (Decision #556 (f)).** A card pays the stage at hand. Buy now by card pays into the
  wallet first, and every stage chosen is paid from there, the later ones prepaid; a stage's own card
  escrow lock (Fund a stage) holds that stage's tickets and never prepays a later one.

**Funding from New (Decision #428).** A ticket can be funded straight from the **New** backlog,
before anyone is hired: one sitting in a stage is funded there, and one in the stage-less New lane is
funded in the first stage it runs through and placed in it. Either way a funded New ticket moves to
**Ready** at once, which puts it on the boards of the freelancers hired for that stage.

> **Note on existing terminology:** The "Escrow Lifetimes by Project Type" table (under "Escrow,
> Wallets & Finance" §2) describes the Pipeline lock trigger as "when a freelancer moves a ticket to
> 'In Progress.'" In practice a freelancer claims and begins a ticket in the same action, so these
> describe the same moment — but this section is the precise statement: the lock is tied to the
> **Claim**, not the later status change. Treat this section as the authoritative wording if the two
> ever need to be reconciled in code.

A claim whose escrow cannot be held is refused and the ticket moves to **Needs funding** (Decision
#165, §Escrow, Wallets & Finance #2). The claim never succeeds on an unheld ticket.

#### Ticket Movement, Placement & Default Stage Selection

- **Client-Initiated Movement:** Clients are permitted to move tickets between stages at will
  **until a freelancer has claimed the ticket and is actively working it** (`claimed` /
  `in_progress`). From that moment the client's drag is locked — moving the card would change the
  stage the work was agreed for, and the escrow held against it, under a person mid-way through
  delivering — until the work is handed back for review, or the ticket is reassigned or reset. This
  applies to the Admin/Owner seat whether or not freelancers have been onboarded to the project:
  before a claim the client moves freely, and payment state is a badge for the client, never a
  barrier to a move. (Product-owner ruling, 2026-09-07 — root CLAUDE.md §8 Decision #94.) An
  unclaimed ticket — funded or not — goes to any column, the **New** backlog and **Completed**
  included, but only into the stages it runs through: a stage the ticket does not include is closed
  to it until the stage is added to the ticket (Decision #428; a ticket that lists no stages goes
  anywhere). New is the stage-less backlog, so claimed work never returns there: its hold, its price
  and its delivery are reckoned against the stage it sits in. While a ticket is being dragged, every
  column it may not enter reads locked and says why (Decision #421). On the
  client's side, an unclaimed ticket is moved by the project's review authority and the ticket
  managers it granted (below) — nobody else on the project (Decision #338, ruling P5 (a)). **Not
  built yet:** today any participant can move an unclaimed ticket.
- **Who Moves a Claimed Ticket:** only its client and the freelancer who claimed it. Another
  freelancer on the project never moves someone else's ticket. The freelancer moves their own ticket
  between To do, In progress and In review. The New backlog, Done, another stage and every other move
  are the client's, and the client's are subject to the lock above. No move puts a claimed ticket
  into Claimed or Cancelled. A claim enters Claimed and the stage's cancellation enters
  Cancelled, and each settles or keeps the escrow on its own
  terms. Moving delivered work back to Claimed would restart the claim's time-to-live, and an
  expired claim is refunded to the client in full. All of this holds in the database on every path,
  not only on the board (Decision #293). The board offers a claimed card for dragging only to
  someone who may move it — on the client's side, the project's owner or an admin with explicit
  permission (Decision #338, ruling P5 (b)): a member of the paying business holding Manage projects
  (`manage_projects`), which its Admin and Lead roles carry and any other member can be granted
  (Decision #596). The business's other members read and comment on the ticket, and move it before a
  claim, but not after one. The board offers each card only the moves its viewer may make, and the
  database refuses the rest on every path (PM-WP6). A business's
  project-manager freelancer, granted the same permission, is a persona that is **Planned** and not
  yet specified.
- **Funding Scope & Freelancer Visibility:** A ticket is paid for either **in full** (every stage it
  requires) or **per stage** (a designated set of stages). Freelancers **never** see an unpaid
  ticket: a ticket appears on a freelancer's board only when it is paid for the stage it currently
  sits in AND that stage is one the freelancer has been onboarded to. Moving a per-stage-paid ticket
  into a stage nobody paid for turns it **Unpaid** — visibly, on the card, for the client — and
  removes it from every freelancer's board until that stage is funded; moving it back into a paid
  stage makes it **Paid** and claimable again. A fully paid ticket stays paid wherever it is moved.
  Nothing about the purchase changes on a move; only where the ticket sits does. The filter is
  applied by the read service, not by the client alone.
- **Multi-Stage Initialization:** A ticket may be created within one or multiple stages
  simultaneously, per the client's preference.
- **Default Selection Rules:**
  - If a ticket is created **from within a specific stage**, that stage is selected by default; any
    additional stages must be selected manually.
  - If a ticket is created as a **general ticket** (not initiated from within a specific stage), it
    defaults to having **all available stages** selected, in sequence.

#### Ticket Ordering

- **"New" Stage:** Clients may manually reorder tickets.
- **All Other Stages:** Order is determined automatically by most-recent-update timestamp — no
  manual reordering is available once a ticket has left "New."

#### Editing & Reordering Restrictions

- **Editing:** Clients may only edit a ticket that has **not yet been claimed** by a freelancer.
  Once claimed, ticket details (title, description, budget) are locked — for both parties. The
  freelancer who claimed it cannot reword or reprice it, change the stages it requires, or move it
  to another stage either: those are the terms the client's escrow is held against, and every hold
  is priced from them. A freelancer never writes a ticket; they claim one (Decision #291). The due
  date stays what it was when the ticket was claimed; after the claim it changes only by agreement:
  one side proposes a new date and it takes effect when the other accepts (Decision #338, ruling P5
  (c)). A proposal moves one stage's date, and the ticket's own date stays the latest of its stages'
  (Decision #414); a ticket dated only as a whole moves that date. On the client's side a proposal
  is made and answered only by those who may move the claimed ticket: the project's owner or a
  holder of Manage projects (Decision #596). One proposal waits at a time, on a ticket that is
  claimed work (To do, Claimed, In progress or In review); it lapses when the ticket leaves work or
  changes hands, and an accepted date re-judges a held deadline bonus against itself (PM-WP6).
- **Delegated ticket managers:** A ticket's content is the client's. The one exception is a project
  manager a **Business** client explicitly lets manage tickets on its behalf: a freelancer it made a
  project Admin or Manager, then granted "manage tickets" from the Members tab (the grant takes the
  hiring permission, is recorded, and ends if they leave that seat). Such a manager writes and edits
  tickets as the client would — and only as the client could: never once a ticket is claimed, never
  assigning, settling or deleting it, and never the ticket they are themselves paid for. An
  individual client has no business to delegate for and manages their own tickets (product-owner
  ruling, 2026-10-17; Decision #294).
- **Stage Reordering Post-Claim:** Once a ticket is claimed, clients may only reorder the stages
  that have **not yet been started or claimed** — the claimed ticket's current and completed stages
  are frozen in sequence.

#### Deletion Protocol

A ticket is **deleted** only while nothing has happened to it — never claimed, never funded and
never submitted against. Anything else is **archived**, so its history and the evidence the
Reliability Index and the Evidence Vault rely on are kept; projects and calendar events archive too,
and are never deleted (Decision #338, ruling P2 (b)). The money follows how far the work got (ruling
P2 (a)):

- **Before work starts** (unclaimed, or claimed but not yet In progress): any escrow held is
  refunded to the client in full, exactly as an expired claim is.
- **Once work is in progress:** the escrow is split as a Fair Exit splits it, at ticket level,
  through the ticket's own Fair Exit (§Stage Management 5), at its floor, after the contest window. A
  client who wants to pay more than the floor ends the ticket through its own Fair Exit first, and
  the confirmation says so.

Delete on a ticket asks the database which it is (Decision #605): a ticket with history is archived
— cancelled, kept with its history and submissions, off the board — and the
client's confirmation says which before they accept. Nothing but that door removes a ticket.

#### Freelancer Removal Mid-Ticket

If a freelancer is removed from a stage or project while actively holding a claimed ticket (Decision
#338, ruling P2 (a)):

1. Escrowed funds for that ticket follow the Deletion Protocol above: refunded to the client in full
   if work had not started, split under the ticket's Fair Exit at its floor once it was in progress
   (Decision #605). The confirmation lists each ticket's outcome before the client accepts.
2. The ticket's status is reset to **"New,"** returning it to the backlog. Once it is Ready
   again (funding it moves it there), another freelancer can claim it (Decision #744).


