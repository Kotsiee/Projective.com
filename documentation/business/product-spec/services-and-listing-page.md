# Services and the entity view

What a listing is, and the public page that evaluates and sells it.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Projects & Services

Projective offers three distinct "Work Flows" to accommodate various professional engagements. While
every engagement requires a **Start Date**, an **End Date** is never mandatory, allowing for
open-ended collaborations and retainers.

**A client-architected project is one of exactly three types** (Decision #117, re-confirmed by
Decision #143): **Task** — one deliverable, one price, a single stage holding a single ticket, with
no Timeline and no Calendar; **One-off** — a finite scope whose one master ticket is carried through
a run of milestones (stages), visualised on the Timeline; and **Pipeline** — the multi-stage Kanban
engine for continuous work. Sessions (below) are a provider-side work flow, not a fourth project
type. The three types are the Zod SSOT's `ProjectTypeChoice` (`task | one_off | pipeline`), stored
as the `format` + `structure_variation` pair.

**A seller offers one of exactly four service types** (owner ruling, Decision #275 (c)):
**Deliverable**, **One-Off**, **Pipeline** and **Session** — a Session is either one-to-one or a
group cohort, which is a kind of Session rather than a fifth type.

### The Three Work Flows

#### 1. One-Off Projects (The "Sprint")

One-off projects are essentially single-ticket Pipelines designed for a specific, finite objective.

- **Structure:** Defined by a single "Master Ticket" outlined in the project description, carried
  through a run of milestone stages (the database holds a one-off to exactly one ticket,
  `fn_enforce_structure_variation`). A **Task** (below) is the same single ticket with **one** stage
  and no milestones to run.
- **Deadlines:** - **Soft Deadline:** A target date set by the client. Freelancers can be
  incentivised via a **Deadline Bonus**—a financial top-up on a stage's escrow, paid only if the
  work was delivered by that stage's due date. One-offs and Pipelines both offer it (Decision #337,
  ruling M7) once the client turns on the project's deadline bonus terms. The client funds the bonus
  in the same hold as the escrow it rides on, so the money exists before it is promised. It is
  judged per escrow (Decision #468 (A)): against that stage's own due date, else the ticket's, and
  **met when the submission that is later approved was SENT by the end of that day (00:00 UTC the
  day after)**, so the client's review time never costs the freelancer the bonus (Decision #572 (a),
  (b)). The date is fixed for the bonus when the ticket is claimed (#572 (c)); after the claim it
  moves only by both sides' agreement (#338 P5 (c)). Met, the bonus is paid with the stage's release,
  a dispute settled for the freelancer in full included (#795 (b)); missed, or on any other exit (a
  Fair Exit, a dispute settled by a refund or a split, a refund of the escrow, a removal before the
  work is approved), it goes back to the client at once with no fee taken. Its rate is in
  `finance-model.md` §13.
  - **Hard Deadline:** Defined simply by the completion and approval of all internal stages.
- **Visualization:** **Timeline View (Gantt Chart).** Focuses on the linear progression of stages
  toward a single delivery point.

[Image of a Gantt chart timeline for project management]

**A Task is the one-off with no milestones** (2026-09-23). One deliverable for one price, held to
exactly one stage and one ticket (`fn_enforce_structure_variation`), so it has **no Timeline and no
Calendar**: a Gantt of it would be a single bar, and a calendar of it would be its due date. Its
navigation is simplified to match:

- **One conversation.** A Task's discussion lives in its stage's room, reached from the lane's
  **Discussion** link at `/projects/[project id]/discussion` — the same address every engagement's
  discussion has (a one-off's, a pipeline's and a session's open their project-wide room instead).
  There is no channel tree to switch between, and the room is headed as the Task's discussion rather
  than as a stage. A Task or a Session is presented as exactly one shared room named "Discussion" on
  every surface (the file explorer, the Overview's Messages, the files index); the stored rooms are
  unchanged (Decision #163).
- **A project lane that is only its top tier.** Discussion · Files · Submissions · Members, with no
  Board, Timeline or Calendar; its Discussion is a Chat view alone (Decision #134); the
  configuration is the lane footer's Edit project control, as on every type (Decision #163). There
  is **no lane body** — no channel tree and no Task overview or task lists (Decision #164, which
  removed the body #121 gave it): the Task's status and parties are on its Overview. The roster is
  the top tier's Members view (Decision #133). The Overview does not
  speak of stages for a Task — its one stage IS the Task, so the hero states no stage count and
  draws no stage meter.
- **The absent views answer, they do not 404.** A request for a Task's `timeline` or `calendar`
  (project- or channel-level) is sent to the page it would have been a view of — the project, or the
  room — so an old link still lands somewhere useful.

#### 2. Pipelines (The "Engine")

Pipelines are designed for high-volume, recurring, or complex multi-part work.

- **Structure:** Multiple "Tickets" moving through various columns/stages.
- **Dynamics:** Ideal for ongoing maintenance, content production, or software development where
  work is fed into the system continuously.
- **Deadline Bonus:** the same funded bonus as a One-Off (above; Decision #337, ruling M7), held
  per ticket and stage and judged the same way.
- **Visualization:** **Kanban Board.** Focuses on throughput, bottlenecks, and the current status of
  various work units.

#### 3. Session Services (The "Sync")

Sessions are time-bound, synchronous engagements for knowledge transfer or consultation.

- **Group Logic:** Can be configured as "Solo" or "Group" sessions. Group sessions allow for
  multiple attendees with optional seat caps.
- **Tutoring vs. Advisory:**
  - **Tutoring:** Freelancers can import a structured **Lesson Plan**. Each session corresponds to a
    specific curriculum module.
  - **Advisory:** No fixed plan; functions as recurring "Check-ins" (e.g., weekly consulting, health
    coaching).
- **Visualization:** **Calendar View.** Focuses on time-slots, availability, and upcoming
  synchronous events.
- **One conversation.** Like a Task, a Session is presented as exactly one shared room named
  "Discussion" on every surface — its project-wide room; its sessions are never given rooms of their
  own. The stored rooms are unchanged (Decision #163).

### Services vs. Projects

The distinction between a "Project" and a "Service" lies in **Who Architects the Stages.**

| Attribute | Project | Service |
| :-- | :-- | :-- |
| **Originator** | Client | Freelancer / Team |
| **Definition** | Client posts a Request. | Freelancer lists a "Productized Service." |
| **Architecture** | Client & Freelancer negotiate stages. | Freelancer pre-determines the stages/lesson plans. |
| **Flow Type** | Usually One-off or Pipeline. | Can be One-off, Pipeline, or Session-based. |

#### Productised Services

Services allow freelancers to act as the "Lead Architect." A client may initiate a request (e.g., "I
need a 4-week SEO Audit"), but the freelancer provides the template. The client purchases the
service, and the corresponding Kanban, Timeline, or Calendar is automatically instantiated based on
the freelancer’s pre-set workflow.

**The seller owns the engagement; the buyer is its client (Decision #427).** Instantiating a service
makes the freelancer (or their team) the project's owner and records the buyer as its client — the
same shape a session engagement has always had. The seller is seated on every stage, edits the
project's details, adds stages and staffs it. A seat is not a claim: a ticket the client funds is held
with nobody to pay until the seller, or a member of the seller's team, claims it, so
unclaimed money comes back on the prepaid window (Decision #466). The
client reads those details and never edits them,
and keeps every commercial act: creating every ticket (the project's details the seller edits never include its tickets: Decision #427 (a), confirmed 2026-11-24), funding them from their own wallet or card,
reviewing and approving the work, paying for revisions, and completing, cancelling or archiving the
engagement. The workspace opens on its **Overview** for both sides — for the client, the service's
scope, its provider, its status and each stage's deliverables — and names the other party from the
viewer's side: the client sees who provides it, the provider who it is delivered for.

**Each stage of a Pipeline service sells at one price a ticket (Decision #769).** The seller sets it on
the stage, or leaves the stage at the listing's baseline ticket. Every ticket the client funds there
costs that, and the client reads it before they add the service. Where the stages cost different
amounts, the card and the page say "From" the cheapest, and the page prices every stage. A stage can also
say how many days one ticket takes; together they are the delivery time search dates the service on
(§Reputation & Discovery 2). Once the service is instantiated the price is the seller's commitment: like
the revision allotment, it is frozen on the engagement, for its seller as much as its client.

**A bought stage keeps the listing's CREATE category (SC2, #417 (c)).** The seller picks one CREATE
category for the listing (§The CREATE Framework). Every stage the listing becomes in a client's
engagement carries it, whether the service was added to projects, bought at checkout or bought on a
quote's terms. An untyped listing gives untyped stages. It labels the work only and never changes a
price (Decision #338, ruling P4).

**A One-Off or a Task is paid for at checkout, and the payment starts it (Decision #457).** A
Pipeline is added to the client's projects and funded ticket by ticket. A One-Off or a Task is
scoped in the configure dialog instead: the brief, the seller's questions, what to fund now and an
optional target date. Then it is bought. Payment creates the engagement in the same transaction as
the order. The seller owns it and the buyer is its client, as above. Its stages are the listing's
milestones (a Task has one), and its one master ticket carries the brief. Milestone 1's escrow is
held at payment, or every milestone's when the buyer chose to fund the whole project, each later one
held as the work reaches it. Otherwise each later milestone locks when it begins, after the previous
one is approved (the Chain Reaction), or waits as Needs funding. The charge is the funded
milestones' own prices, the figure the dialog totalled; a Task is charged the listing's price. The
target date is the soft deadline on the final milestone. Beside it the buyer may add a **deadline
bonus** (Decision #468 (B)): each funded milestone then holds 10% of its price with its escrow,
judged as above, and the charge includes it; later milestones hold theirs as they are funded. A target
date without it carries no bonus. An accepted quote offer, bought as a One-Off on the seller's terms,
takes the same choice when the buyer accepts it (Decision #582 (a)): its delivery date is the target. The seller starts the work by claiming the ticket. A payment that fails leaves
no engagement behind, and an engagement that cannot be funded takes no payment: a card payment
refused after it was captured stays in the buyer's wallet (Decision #200). The order's confirmation
links the new engagement.

**A business buys a One-Off or a Task for itself (Decision #751).** A member who may purchase for
the business buys it from the business's account. The business wallet pays under the business spend
gate, the one that funding a stage uses: the business is verified (KYB), and the charge counts
against the buying member's own spending limit and the approval threshold. A charge over either
waits until another member approves it, then pays. The business becomes the engagement's client and
the member its client person, who reviews the work. Every member of the business can read the
engagement, and its funders fund the later milestones. The whole-project prepay, the target date and
the deadline bonus work as for a person. A team or an enterprise does not buy one, and a custom offer
is bought from the personal account it was made to.

**A team's service is worked by its team (Decision #456).** When a team sells a service, the team
holds every stage's seat, so every active member of that team sees the funded tickets on those stages
and may claim them, the member who listed it included.

**A bought service has no Publish, and its client may cancel it once funded (Decision #456).** A
bought service is a private engagement between its client and its seller, so it is never published.
Its seller configures it but never sets its status: it becomes active when its first escrow is held.
The client may cancel it at any time before it ends, and cancelling settles first. Every ticket nobody
has claimed, and every later stage the client prepaid, comes back to the client's wallet whole. Work
the seller has claimed, in progress or in review, is settled under Fair Exit: each ticket at the
higher of the share the client says was delivered and the floor its work has earned (§Stage
Management 5), once its 48-hour contest window closes. Then the service is Cancelled and its open
tickets and stages close. Nothing is deleted, both sides keep
the record, and a cancelled service takes no more money.

**Every engagement settles its money before it ends (Decision #467).** The rule above holds for every
project kind: a client's own brief, a bought service, a One-Off or a Task. Cancelling one returns
unclaimed money whole and settles claimed work under Fair Exit, at least at each ticket's floor
(§Stage Management 5), then the project is Cancelled. Archiving puts a settled engagement away, so it is refused
while any escrow is still held or reserved, and the client is offered Cancel instead. Cancelled and
Archived therefore always mean "settled", or held only inside a Fair Exit's 48-hour contest window,
which settles on its own (Decision #594): no state leaves money stranded. An open dispute on money the
project holds stops the cancellation; the dispute's ruling settles that money, and the client cancels
after. A session's booked sittings settle sitting by sitting, so an engagement holding them is
cancelled once they are settled. The client cancels from the project's menu or from its card in the
projects list, so it works on a phone too.

**Who adds a stage (Decision #421).** On a project the client architected, the client adds stages to
it. Once the client has added a freelancer's service, its stages are the seller's template, so only a
freelancer working the engagement — one holding a seat on one of its stages — adds a stage, and the
client does not; every Add stage control is withheld from the client there. The freelancer prices
the stage they add, and the client still decides whether to fund any ticket in it. Adding a stage
gives its author no seat on it: a seat still comes only from an accepted invitation or application —
except that the service's seller, who owns the engagement, is seated on every stage of it (Decision
#427).

#### Extension Logic

For both Projects and Services, the "End" is non-binding. If a client and freelancer agree to
continue, new tickets (for Pipelines) or new sessions (for Services) can be added to the existing
engagement, maintaining the historical data and communication thread.

An engagement **completes** on its own when its last stage settles: every stage paid or cancelled,
every ticket ended, nothing held or reserved. Its client may also complete it while it holds no
money, which closes the work nobody funded. Completing it opens its reviews and tells the other side.
A completed engagement takes no new money, so continuing it starts with the client's **Reopen**,
which returns it to active with its history and its thread intact (Decision #546).

---

## The Entity View — the public evaluation & purchase surface

`/view/[entity]` (and its profile-scoped twin `/[handle]/view/[item]`) is where a buyer decides. It
is the destination of every Explore card, every profile tab item and every search result, and it is
the last surface before money moves — so its job is to make an offer **legible, comparable and
honest**, not to decorate it.

**One page, six bodies.** The listing's own delivery model decides which body renders; the buyer
never chooses a "view mode". A **Pipeline** is progressive multi-stage delivery, funded and
released stage by stage. A **One-Off** is a single deliverable against a fixed scope. A **1-on-1
Session** is time booked in the provider's real availability. A **Group Session (cohort)** is a
seated, scheduled cohort. A **Digital Product** is an instant-delivery artefact (templates, 3D
assets, audio stems, video presets, code kits). A **Project** is a brief being staffed — applied to,
never bought — and renders through the same frame with the same containers and registers, so a
brief and a service read as one design system. Pricing is resolved from the same source as the card
that linked here, so a listing can never quote two different prices in two places.

**A brief carries its client's context (Decision #142).** Beneath a project's body: **More by
[client]** (the client's other public briefs, with the stage each is on), **Similar & recommended**
(other clients' briefs hiring for the same skills) and the **client's reviews** — what freelancers
said about the owner _as a client_ (reciprocal feedback feeding the Client Trust Score), never the
owner's reviews as a seller. A review names the engagement it was left on **only when that project
is public**; an unlisted or private engagement is never named. The project owner previews the brief
at `/projects/[slug]/preview` — the same page without the recommendation rails, without reviews, and
with the applicant's actions described rather than offered.

**The page reads as one editorial column beside one purchase card (Decision #424).** The column, at
a reading width, leads with the category and format as one quiet line, the title, and the byline —
the only place the creator is named — then the full-width media, then what the buyer gets, the
stages and scope, the reviews and related work. The purchase card sits beside it and stays in view as
the reader scrolls: the price, the stage or seat summary, the key terms (delivery, revisions, escrow
protection) and the actions, in that order, never cut off and never behind a scrollbar of its own.

**The transaction has exactly one home.** The purchase card carries the price, the actions and the
key terms; the editorial column carries only evaluation material. This is a product rule and not
merely a layout preference: an offer stated twice on one screen is an offer that can disagree with
itself, and a buyer who sees two prices has been given a reason to distrust both. Below the desktop
breakpoint the card is not rendered at all and the transaction is re-homed into the body — moved,
never duplicated. The card holds **one** filled commit — the listing's own verb (Buy now · Book
session · Reserve seat · Continue) — with Add to basket as a quieter outlined alternative and one
quiet route to ask the seller a question. The full render contract is
[`DESIGN_SYSTEM.md`](../../design-system/DESIGN_SYSTEM.md) §D.7–§D.8.

**Configuring an order happens in one two-column dialog (Decision #424).** Scoping a One-Off,
writing a brief, booking a session and reserving cohort seats all open the same dialog the public
profile uses for a listing (§The Public Profile): the buyer's inputs on the left in a fixed order —
the commitment (what to fund now and an optional target date, the date and time, or the seats), what
they need, then the seller's own questions — and, on the right, the order as it stands: the
listing's cover, title and seller, a line per stage, time or seat, and the total the buyer will be
charged, updating as they choose. The footer states the order in words and offers Cancel beside one
commit, **Continue to checkout**; nothing is charged until checkout. A failure says what went wrong
with a Try again beside it, and a provider with no open times says so and offers the next fortnight
— the picker is never silently absent. On a phone the dialog is a bottom sheet with the order
summary and the commit pinned.

**A cohort is never a dead end.** When a group session has no cohort enrolling, or the open one is
full, the buyer can **join its waitlist** in one press — recorded against the listing so the seller
can see the demand. A disabled "No cohort open" button tells a motivated buyer nothing; a waitlist
keeps them. A group session takes **no custom quote**, a private cohort included: it is booked by the
seat at the seller's price, and every buyer in a cohort buys the same thing (Decision #521).

**A buyer can book seats for other people and hand them out (Decision #522).** The seats a buyer may
pick stop at the cohort's real remaining seats, and checkout refuses more. A buyer who paid for
several seats keeps one and can share the rest through **one link**: anyone signed in who opens it
claims one seat, first come first served, until the buyer is down to their own or the cohort's first
session starts. A claimed seat is already paid for, so the claimer pays nothing and joins the cohort
in their own name. The buyer sees who claimed each seat and can turn the link off, which stops new
claims and leaves claimed seats seated. The seats a buyer gave away end with the buyer's own: if
they cancel, or their seat completes, so do the seats they shared; a claimer who gives a seat up
returns it to the buyer, who may share it again. The buyer can also send the link to an email address from the same place, ten addresses a link. Someone who already has a verified account with that address is told in the app instead, nobody is sent the same cohort's link twice in 14 days, and the buyer is never told which of these happened. Like every invitation email, it says why it came and carries a link to stop such email and a link to say it reached the wrong person; a report turns the link off and tells the buyer, who can share a new one, and seats already claimed stay claimed. ⚖️ It goes out under the owner's ruling on invitation email (PJ-17, Decision #753), on the same switch (Decision #752).

**A waitlist is served in order, and an invite holds a seat (Decision #455).** When a cohort opens or
a seat frees, the people waiting are invited first in, first out — one invite per free seat — and
each invite holds its seat for the invited buyer for 48 hours (a platform dial). Nobody else can take
a held seat, and a seat that frees is the queue's before anyone outside it may book it: the queue is
the reason that seat exists. A buyer who buys a seat leaves the queue as converted. An invite left
unused expires, the seat goes to the next person, and the expired buyer may join again at the back.
Invites are in-app until email is wired. The listing tells a waiting buyer their place in the queue,
and an invited one that the seat is theirs and until when. The seller sees the queue on the listing's
Clients tab: how many are waiting, who holds an invite and until when, who bought and whose invite
lapsed. Notifying everyone at once and letting the first payer win was considered and refused: most
buyers would be told of a seat already gone, which teaches them to ignore the notice.

**A seller opens each cohort, and may cancel one that under-fills (Decision #498).** A group session
sells seats only on a cohort that is taking bookings, so the seller opens one from the listing's
Availability section. They set its seats (the listing's cohort size unless they change it), its first
session, how the listing's other sessions follow (weekly, every two weeks, or dates they choose), when
enrolment closes, and, if they want one, a minimum it runs with. Enrolment closes no later than the
first session, and before it when there is a minimum, so there is time to decide. A listing has one
cohort taking bookings at a time; the next may open once that one's enrolment closes or it is cancelled.
Opening a cohort is what invites the waitlist. Every one of these terms — the start and the cadence,
the close, the minimum and what happens below it — is shown to the buyer before they pay. Once enrolment
closes nobody new can take a seat, and the seller is told if the cohort closed below its minimum. The
seller may cancel a cohort any time before its first session, whatever its size: every seat is refunded
in full (the provider-cancel rule above), the sessions leave everyone's calendar, and the seat-holders and
the people waiting are told. The waitlist keeps its order: an invite on a cancelled cohort goes back to
its place, and a refunded buyer who came through the waitlist is put back where they stood, first for
the next cohort. A seller who leaves an under-filled cohort alone runs it. A cohort is over, and reads completed, once at least one of its sessions has been held and none is still to come: a session in progress or moved later keeps it running, a cancelled one counts for nothing, and a seat still being paid out or disputed settles on its own (Decision #752). The listing's "let people join
a cohort that has started" setting has no effect yet: every cohort's enrolment closes by its first
session.

**Or a group session runs on rolling weekly times (SC11).** Instead of opening cohorts by hand, a
seller may give each session of the plan a weekday and a start time in their own zone. Every week's
session 1 then starts a new run: session 2 is the next time of session 2's slot after session 1 ends,
and so on, so runs never share a session, and a clock change keeps the seller's local time. The
platform keeps four weeks of runs open (`rolling_horizon_weeks`). Each run is an ordinary cohort of the
listing's cohort size, with its seats, holds, escrow, refunds and cancellation exactly as above, and its
enrolment closes as its session 1 starts. A buyer is offered the earliest run with a seat left and may
pick a later start; the waitlist opens only when every open run is full. A run that closes with nobody
booked holds no money and no one, so it is cancelled quietly and leaves the seller's calendar; a run with
a seat goes ahead. The two ways sit side by side per listing: a rolling listing has no Open cohort, and
times that overlap within the week are refused, because one run's later session would land on the next
run's first.

**What every archetype must disclose before purchase.** These are business requirements, not
presentation:

- **The total the buyer will be charged, in their own currency**, with the creator's original
  currency and the rate disclosed beside it — never a converted figure passed off as the price it
  was set at (§Internationalization; `MoneyView` is the only component permitted to render money).
  At checkout the currency charged is named beside the total and the exact charge and rate are one
  tap away (Decision #433). When Projective converts the charge into the buyer's own currency, the
  exact charge, what the order is listed at, the locked rate and the conversion fee are all
  stated before the buyer confirms (Decision #435).
- **The service fee, inside that total.** Work priced by the stage, the ticket or the sitting carries the
  client's service fee: 3.5%, at most £50 a stage (`finance-model.md` §1.1; Decision #764). The price a
  buyer is shown always includes it, and the purchase breaks it out on its own line. It is never a charge
  that first appears at the end. A digital product carries none.
- **The delivery commitment** — a turnaround window for a One-Off, the stage sequence and current
  stage for a Pipeline, the actual bookable slot for a Session, the cohort start and cadence for a
  Group Session, the file manifest for a Product.
- **What is included and what is not** — the scope checklist, the revision count, and for a Digital
  Product the **licence permissions in full**. A licence abbreviated to a label is not disclosed: a
  buyer who cannot tell whether commercial use is included has not been told what they are buying.
- **Where the money sits** — for every archetype that escrows, the escrow notice is part of the
  offer — on the purchase card and in the order dialog — because "funds held in escrow" is the
  protection the platform charges for. It is never shown for a format that does not escrow at
  checkout: a protection claim the platform has not made is not a disclosure.
- **Remaining capacity, where capacity is finite** — open seats on a cohort, open seats or roles on
  a Pipeline stage. Stated as a number in words, so it survives being read aloud.

**Trust signals are earned claims and are shown as such.** A seller's rating, response speed and
availability render inline beside their identity with an explanation available on demand. They are
never given the same visual weight as a lifecycle status, because a status is a fact about the
listing and a trust signal is a summary of history — conflating them lets a promotional badge borrow
the authority of a state.

**Asking a question is not commissioning work.** Every listing offers a direct, top-of-funnel route
to its seller — a first-contact inquiry that opens a conversation and creates **nothing else: no
project, no stage, no ticket, no escrow hold**. A buyer asking "can you deliver this in French?" has
not hired anyone, and a surface that turns that question into a project record is one that punishes
people for asking. The conversation is a normal `messages` thread from the first word, so if the
inquiry does convert, the history is already in the right place.

Two rules follow, and both exist because the near-miss is easy:

- **The composed message survives the trip.** Whatever the buyer typed is preserved across the
  navigation into the inbox, and across a failed send. A composer that silently discards a message
  loses precisely the thing the buyer produced, and it is the top of the funnel — the moment they
  were most willing to engage.
- **A signed-out visitor is asked to sign in BEFORE composing, not after.** Messaging is
  authenticated, so letting a guest write a paragraph and then bouncing them to sign-in throws that
  paragraph away. Bounce first, with a return path back to the listing.

**A custom quote is answered with a priced offer the buyer can accept (Decision #458).** When a
listing's fixed scope does not fit, the buyer requests a custom quote: their scope in their own
words, the seller's own questions for the listing (Decision #522), an optional soft budget and a
timeline in a sentence. Requesting it commissions nothing, and a buyer holds one open request per
listing, so one ask cannot flood a seller's pipeline. A group session is never quoted (above,
Decision #521).

- **A seller's questions stay theirs to change (Decision #780).** A seller may add, reword, retype,
  reorder or remove a listing's questions at any time, published or not. Nothing a buyer already
  answered is rewritten: the seller reads every answer under the questions as they were when it was
  given. An option, a Yes or each unit of a number may move the guide a quote request shows; it never
  changes a fixed price, and the price the seller sends is the one charged.
- **A seller can send a quote first (Decision #522).** From a conversation the buyer started (or the
  buyer's row in the seller's client pipeline), the seller picks one of their published services and
  sends an offer on it. A seller can never quote someone who has not written to them, so a quote is
  an answer, never a cold pitch. If the buyer already has an open request on that service, the quote
  answers it.
- **Both parties hold the same record (Decision #522).** Every move (asked, quoted, revised,
  withdrawn, declined, accepted, paid) is recorded once, permanently, with who made it and the terms
  as they stood, and appears in the conversation as a quote card the buyer can accept, decline or pay
  from. An offer's terms never change once sent: a revision is a new offer. Each set of terms carries
  a short **terms reference** (from a fingerprint of the terms) that both parties see on the card and
  in the request's history; checkout re-checks it before charging, the receipt links the engagement
  to the exact offer, and a dispute on that engagement shows the agreed terms and whether they are
  still the ones agreed.

- **The seller answers with an offer, or declines.** An offer states the scope, its deliverables as
  a checklist, **one price** in the listing's own currency, a turnaround in days and how long it
  stays open — the seller picks 3 to 30 days, 14 by default. The deliverables are a checklist inside
  **one escrow**, never separately funded stages. The price is the seller's; the buyer accepts it or
  declines it, and never counters, so a quote never becomes a haggle the platform does not model. A
  seller who declines can say why, and the buyer reads it.
- **A revision replaces the open offer.** Sending a new offer withdraws the one the buyer holds, so
  they only ever hold one, and every earlier offer stays on record. The seller can also withdraw an
  open offer and send another later.
- **Accepting is not paying.** The buyer accepts an open offer before it expires; an expired offer can
  be neither accepted nor declined, and the seller sends a new one. Accepting puts exactly one line in
  the buyer's basket, and nothing is charged until checkout. There the offer — never the line — is
  the price, and it is bought as a One-Off: one stage at the offer's price, its deliverables that
  stage's checklist, held in escrow and released on approval like any One-Off, with the listing's
  revision allotment and a due date of the turnaround from the day it is paid. Once accepted, the
  seller can no longer withdraw or reprice it; the buyer can still withdraw the request until they
  have paid, which takes the line out of their basket.
- **The offer's expiry bounds payment too (Decision #491).** An accepted offer is paid for before
  the date the seller set when they sent it; the card says "Pay by" that date. Past it, the offer
  reads expired, checkout refuses its line and the basket says why. The buyer withdraws the request,
  which takes the line out of their basket, and may ask again; the seller prices it afresh. There is
  no separate platform payment window, so a buyer never holds a seller to a price longer than the
  seller offered it. Any service the seller sells but a group session may be quoted — a Pipeline's
  custom scope included — and a paid offer is always bought as that one-milestone One-Off.
- **Each move tells the other party.** The seller is told of a request, an accepted or declined offer
  and a withdrawn request, from their client pipeline; the buyer of an offer, a revision, a withdrawn
  offer and a declined request, beside their conversation with the seller, where the offer and its
  actions sit. Money never moves on a notice.
