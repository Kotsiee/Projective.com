# The hiring process

Briefs, proposals, invitations, quotes and the handshake.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## The Hiring Process

Hiring on Projective is a two-way discovery engine. Whether a client seeks out a specific expert or
a freelancer applies to an open project, the final engagement is cemented through a modular
negotiation process at the **Stage** level

### 1. Discovery Paths

There are two primary ways an engagement begins:

- **The Inbound Request (Freelancer-Led):** A freelancer or team browses the "Explore" page, finds
  an open project, and submits a **Proposal**. This may include a portfolio highlight or a brief
  cover note.

  > **An application is a request, too.** Applying records an **application** against one stage —
  > and one staffing role, where the stage lists them — that waits for the client (`pending`,
  > shown as _Awaiting approval_); a freelancer holds at most one pending application per seat, and
  > cannot apply to their own project or to one that is not taking applications. The client is
  > notified (`application.received`, in the app, by push and by email: in their daily or weekly digest
  > when they take one, otherwise one email per application, Decision #566), and a cover note becomes
  > the opening message of the pair's
  > DM, filed in the client's **Requests** (see §E. Direct & Group Conversations). The client
  > answers by confirming the seat, which takes them to fund the stage, or by **declining** it,
  > which tells the applicant and changes nothing else; filling a seat marks its other pending
  > applicants _Not selected_. Both answers are given from the project's Members page, whose
  > **Requests** section lists every open application (a stage's page lists only those addressed to
  > that stage) with **Accept** and **Reject** on each.
- **The Outbound Invitation (Client-Led):** A client uses the "Explore" page to find a freelancer or
  team that matches their needs and sends a direct **Invitation** to join a specific project or
  stage.

  > **An invitation is not a doorbell.** A provider who **declines** an invitation cannot be
  > re-invited to the SAME project by that client for **48 days** from the decline — the control
  > that would send it is rendered locked with the date it reopens, and the server refuses the send
  > on the same rule — naming the exact moment the project reopens to that freelancer. A client's outbound invitations are further capped at **10 per 10 minutes**
  > across every project and provider; past the cap the send is refused with a plain sentence
  > ("You've sent too many requests recently. Please wait a bit before sending more."). Both
  > guards exist so that saying no once is enough.

  > **The invitation IS the message — and the intro the client wrote opens the conversation.**
  > Sending one notifies the invitee through the notification engine (`stage.invite` — in-app, push
  > and email by default, intersected with THEIR channel, quiet-hours, mute and digest preferences);
  > the client's intro text rides the invitation itself and is quoted in that notice. When the client
  > wrote an intro, it is also posted — as the client's own words, masked while the project is
  > protected — into the pair's DM, filed in the invitee's **Requests** unless the two follow each
  > other (see §E. Direct & Group Conversations); without an intro no conversation is opened. Nothing
  > the client did not write is ever posted on their behalf (Decision #128 refines #116 here). The
  > invitee's answer notifies the client the same way (`invitation.accepted` /
  > `invitation.declined`).

  > **Managing what you sent.** The project's Members page has three sections — **Members** (the
  > roster), **Requests** (open applications) and **Invitations** — each addressable
  > (`?view=requests` · `?view=invitations`) and offered only to whoever staffs the project: its
  > owner, a member of the client business who holds the hiring permission (§Clients & Businesses,
  > Decision #237), or an **admin** or **manager** they appointed (Decision #145).
  > Its Invitations section — and each stage's, which lists only the
  > invitations addressed to THAT stage — shows every invitation with its state (`Pending` ·
  > `Accepted` · `Declined` · `Expired`) and the one thing the client may do about it: **cancel** an
  > open offer; **dismiss** a declined or expired record (the decline still counts toward the
  > cooldown — acknowledging a refusal does not shorten it); and, for an accepted one, **remove** the
  > freelancer it brought in — from that stage, or from the whole project — behind a confirmation
  > that states the consequences before they happen: every ticket they hold that is claimed, in
  > progress or submitted for review follows the work and returns to New (see §Freelancer Removal
  > Mid-Ticket: refunded to the client in full if its work had not started, split at its Fair Exit
  > floor once it had, each ticket's outcome read from the server before the client confirms), a seat
  > on a stage already under way opens up again, and a person with no work under way is removed at no
  > financial consequence — which the confirmation says too.

  > **Stages are offered one at a time, and each is accepted.** Joining a project never seats a
  > freelancer on every stage: they hold exactly the stages they were invited to and accepted. A
  > whole-project invitation on a single-stage engagement (a Task, a flat one-off) takes that one
  > seat; on a multi-stage run it seats them on none. A client offers a member further stages from
  > the Members page — the member's **"Invite to stage ›"** menu, or the **Stages** section of their
  > preview — one pending invitation per stage at that stage's configured price, which the freelancer
  > accepts or declines like any other. The member's card shows each open stage invitation as
  > _Invited to {stage} · Pending_ with **Cancel** beside it; the preview lists the stages they hold,
  > each with **Remove** behind the removal confirmation. A stage is never assigned without the
  > freelancer's acceptance (Decision #139).

  > **A stage's roster is the people who can act on it.** Being on a project lets a person view its
  > stages; it does not make them a member of each. A stage's Members section lists only the people
  > assigned to that stage (_Contributors_) and the people who oversee every stage — the owner, the
  > client side, admins and managers (_Observers_). An unassigned freelancer, team member or guest
  > stays on the project's roster and off the stage's. The stage's Invitations and Requests list only
  > what is addressed to that stage, and nobody appears in any of the three lists without a seat, an
  > open invitation or an open request there (Decision #145).

  > **Staffing can be delegated.** An admin or manager the owner appointed may invite people, answer
  > requests, cancel or dismiss invitations and share a stage's invite link. Appointing another admin
  > or manager — by invitation or by a role change — stays with the owner's side, as do removals
  > (Decision #145).

  > **A stage invite link asks; it never seats.** Whoever staffs the project can create one link per
  > stage, copy it, share it to WhatsApp, LinkedIn, X or email, **reset** it (the old link stops
  > working at once) or **turn it off**. Opening the link asks the person to sign in, shows the
  > project, the stage and who shared it, and offers **Ask to join** with an optional note. Asking
  > files an ordinary request on that stage — it appears in the stage's **Requests**, marked as
  > arriving by link, and the owner is notified (`application.received`) — which is accepted or
  > declined like any other. A link never seats anyone, never moves money, and is refused to a
  > person already on the stage, already invited to it, already asking, or without a freelancer
  > profile; a link to a finished stage or a closed project does not work (Decision #145).

  > **Inviting is one row.** The Invite modal is the same one a Team or a Business uses: one field
  > for `@handles` and emails (the text decides which; a pasted list is read whole), with the people
  > the viewer already works with suggested as they type, beside the role and Invite; one Invite
  > issues up to ten invitations at that role to the chosen scope (the whole project or one stage),
  > and a refusal — a cooldown, a duplicate, the outbound ceiling — stays in the field with its
  > reason without unsending the rest. People already on the roster cannot be invited again, and
  > anyone holding an open invitation to the chosen scope reads _Already invited_. The stage's
  > invite link is a Link access row with an on/off switch, copied from the footer, and People with
  > access lists the roster, a role changed or a member removed where the viewer may. Opening or
  > sending never leaves the page (Decisions #318, #405).

  > **An email invitation is answered by its own link, by whoever holds that address.** An
  > invitation sent to an email address stays addressed to the address: the inviter never learns
  > whose account it belongs to. Its link (`/invite/…`) opens it. Someone with a verified account at
  > that address is told in the app (`stage.invite`), and the notice is the link. An address with no
  > verified account is **emailed the link once**, naming who invited them, to what and as which
  > role, and when it expires. It is never reminded, never sent to an address that has bounced, and
  > never sent twice to the same address for the same project within the invitation's 14 days; each
  > send is one of the inviter's capped invitations. The link answers only for an account holding
  > the invited address **verified**: a stranger who has the link, or an account made with another
  > address, is told which address it was sent to (masked) and offered nothing to accept. A
  > newcomer signs up from the link with that address and lands back on it to **Accept** or
  > **Decline**, under the same rules as any invitation (payout setup for paid work, the client's
  > trust score when the client is warned). Accepting puts them on the project. **The email to an
  > address with no account goes out** (`project_invite_mail_enabled`, on by the owner's ruling in
  > place of counsel's, Decision #753, amending #566), and it explains itself: it says who entered
  > the address and what they invited it to, and that Projective has made no account for the
  > reader. It ends with two links that work signed out. **Stop these emails** stops every
  > invitation email to that address, from anyone, without declining the invitation. **Not meant
  > for me** does the same, withdraws the invitation and tells whoever sent it that it reached the
  > wrong person; their Invitations list shows it as **Wrong address** until they dismiss it. A mail
  > client offers the stop as its own one-click Unsubscribe. A link that was altered, or that no
  > mail carried, only says it isn't valid.

#### Discovery & Courtesy Calls (the third path)

Before either party commits to a negotiation, they may simply **talk**. A discovery call is a
short, scheduled conversation booked directly from a provider's availability page — the
lowest-friction way for a client to establish fit and for a provider to qualify a lead.

> **A discovery call is a conversion tool, not a deliverable.** It creates **no** Project, Stage, or
> Ticket; it never enters the delivery state-machine in
> [`PRODUCT_MANAGEMENT.md`](../../PRODUCT_MANAGEMENT.md) §3.1; and it does **not** count toward
> Workload Intensity. This is the distinction that keeps a fifteen-minute chat from being
> administratively identical to a paid engagement.

**Two flavours.**

| | **Courtesy Call** (free) | **Paid Consultation** |
| :-- | :-- | :-- |
| Purpose | Establish fit, qualify a lead | Sell expertise directly |
| Money | None | Provider-set price |
| Escrow | **No** | Held at request on the provider's hidden Consultations engagement (below) |
| KYC gate | **No** | The provider must be payout-ready to switch paid calls on |
| Flow | Request → Confirm → auto-generated meeting link (the **Calendar Handshake**) | Pay at checkout (held) → Confirm → as a 1-on-1 Session sitting |

**A paid consultation is paid for when it is requested** (Decision #343, ruling C1, Option C). The
client picks a time and pays at checkout, from their wallet (topped up by card where it must be);
only then is the request sent. The fee is held on the provider's hidden **Consultations**
engagement, one per provider and never shown as a project, so the host decides on a request that is
already funded. A decline, a request nobody answered in time, or one the client withdraws before it
is accepted is refunded in full. Once accepted it settles exactly as a 1-on-1 Session sitting does:
released 24 hours after the call, cancelled under the session's own terms (the money window, the
late-booking grace), and refunded when the host never joins a tracked room. It creates no project
either party manages, takes no public-project slot and counts nothing toward Workload Intensity. A
provider offers paid calls only while payout-ready, a team's every shareholder (Decision #337, ruling
M4): switching them on needs it, wherever the setting is saved, and a provider whose set-up lapses
keeps the setting but is offered to no client until it is restored. A paid call can never be booked
outside checkout, so none exists with nothing held behind it.

**Who may move a call, and when** (Decision #343, ruling C3). The host confirms or declines a
request (a decline refunds a paid one). Either side may propose a new time outside the reschedule
lockout, or cancel at any time, the lateness of a cancel being derived from the time left. Either
side may mark a no-show from 15 minutes after the start, backed by presence evidence where the call
is tracked. A paid call's no-show is its session's, because the money is: the client reports a host
who never came, which opens the session's no-show claim on the payment, decided by the room's own
record; a client who never joins does not stop the host being paid. A request nobody answered expires, checked every 15 minutes: once it has waited 72 hours
(a platform parameter) or its start time has come, it stops holding the time and both people are
told. A courtesy call past its end time is completed by the platform. When a new time is proposed,
the other person is the one who confirms it (Decision #383).

The courtesy call is the common case and is deliberately frictionless: no payment surface, no
verification wall, no negotiation. It must remain bookable even by a provider who has connected no
third-party tools at all — the platform falls back to a manually supplied link.

**Pricing.** A paid consultation is priced by the provider and is **not negotiable**, for exactly
the reason given in [§Why Sessions are Fixed](#why-sessions-are-fixed): consultation time is the
provider's product, and haggling over it reintroduces the friction the fixed-price rule exists to
remove. The provider may price some of their hours differently — a rule of their availability
template can carry its own price, an evening or a weekend dearer than a weekday — and a call costs
the price of the hours it starts in, the call settings' fee wherever no rule names one (Decision
#408). That is still the provider's fixed price for a time, never a negotiation, and it is the price
checkout charges for the time picked.

**Availability is one layer** (Decision #408, replacing the earlier two). A provider's **working
hours** are the hours they can be booked in, for a call as for a session: a call is booked anywhere
inside them, and there is no separate, narrower call window to keep. Providers keep their time their
own with **buffers** either side of a call (so bookings cannot be stacked back-to-back), a **minimum
notice** period, a **booking horizon**, and — for free calls only — a **weekly cap** and a
**per-requester cooldown**. These are burnout and abuse guards, and they belong to the provider, not
the platform. Hours they want kept clear of calls are hours they leave out, or an entry they mark as
holding its time.

**Cancellation, lateness and no-shows.**

- A **courtesy** call carries **no financial consequence**, because there is no money in it. A late
  cancel (inside the platform cancellation window) or a no-show is recorded as a **reliability
  signal only**. A no-show feeds Standing at a low weight, two points that lapse after 90 days
  (`finance-model.md` §16.3; Decision #419), and only when it is **presence-verified**: the room
  recorded the person who marked it there inside the presence window, and the absent person not. A
  self-reported mark never does, and neither does a late cancel. At most one mark per counterparty
  every 30 days counts, so it cannot be used for retaliation (Decision #343, ruling C6 D7). The
  absent person is told the mark costs them Standing.
- A **paid** consultation follows the Session cancellation rules: a late cancellation forfeits 100%
  (Decision #343, ruling C2 (a), which settles the old conflict with `finance-model.md` §4), and the
  reschedule lockout and the late-booking grace of §Stage Formats 2C apply through the session rail.

**Attendance is evidence.** When a call runs on a connected conferencing provider, participant
join/leave callbacks are logged as a **Digital Handshake** — the same evidence trail a delivered
Session Service produces, and the basis on which a no-show can be asserted rather than alleged.

**Where it is configured.** The public booking surface is the provider's availability page
(`/[handle]/availability`). The working hours, and any price a rule of them carries, are edited on
the calendar (`/calendar?view=availability`); durations, fees, buffers, caps and connected
conferencing tools live on the profile's Availability page and under Settings. While a template is
being edited, **Preview slots** draws on its grid the times a booker would be offered once it is
saved: the free and paid call for the default template, and each service that follows it. The same
slot engine the booking page runs computes them, and nothing is written (Decision #702). See
[`SYSTEM_ARCHITECTURE.md`](../../architecture/SYSTEM_ARCHITECTURE.md) §Conferencing for the technical
contract and `documentation/database/scheduling/` for the schema.

### 2. The Negotiation Logic

Projective distinguishes between "Intent" and "Agreement" through **Soft** and **Hard** budgets.

#### Soft Budget (The Anchor)

When a client creates a project, they set a **Soft Budget** for each stage. This acts as a public
signal of their price range and expectations. It is non-binding.

#### Hard Budget (The Contract)

The **Hard Budget** is the final, negotiated price that governs the Escrow lock.

- **The Client Proposal:** If hiring, the client proposes a specific rate for the stage.
- **The Freelancer Counter:** The freelancer can **Accept**, **Reject**, or **Counter-Offer** with a
  different rate.
- **The Iteration:** This "Counter-Offer" cycle continues until both parties agree. Once accepted,
  the Hard Budget is locked into the Stage's financial ledger.

> **Note:** A freelancer can be hired for multiple stages within the same project, each with its own
> independent Hard Budget and negotiation history.

### 3. Budgeting by Project Type

The financial structure of a hire adapts to the workflow of the project type.

| Project Type | Budget Basis | Negotiation Type |
| :-- | :-- | :-- |
| **One-Off** | **Per Stage** | Full negotiation (Counter-offers allowed). |
| **Pipelines** | **Per Ticket** | Negotiation on the "Unit Price" for all tickets in that stage. |
| **Sessions** | **Per Session** | **Fixed Price:** Set by the Freelancer/Service. No negotiation. |

#### A Pipeline ticket's price follows its intensity

A Pipeline stage's Unit Price is its **Standard** per-ticket price. A ticket's price in each stage is
that Unit Price at the intensity the ticket runs at there — **Low 0.75× · Standard 1.0× · High
1.5×** (§The Weighting Engine, Intensity pricing). A stage instantiated from a service follows the
service's terms instead: one fixed intensity and price, or tiered prices the seller may set
themselves (§Productised Services). The price that funds and escrows a ticket is the same figure
the composer quotes, computed by the database (`projects.fn_ticket_stage_price`, Decision #414).

#### Why Sessions are Fixed

Since Session-Based projects are defined as **Services** (the freelancer’s product), the price is
set by the provider. This ensures that advisors and tutors can maintain a consistent "Market Rate"
without the administrative friction of haggling over hourly time slots.

**Per session or per hour (SC10, Decision #642).** The provider prices a Session or Group
Session one of two ways. **Per session**, every sitting of a Session costs the listed price, and a
Group Session seat costs it once, every sitting of its cohort included (Decision #171; #642 (a)).
**Per hour**, the price is an hourly rate and each sitting costs it for its own length, rounded down to the minor unit
per sitting ([finance-model.md §4](../finance-model/fees-and-exits.md#session-based-educateadvise)). Per hour is still
a fixed price, not metered time: every sitting's length is on the listing before anyone books, the
buyer pays for that length, and a sitting that runs long or short changes nothing. Only a per-hour
listing may give its sittings lengths of their own (a 90-minute kickoff, then 45-minute check-ins).
A per-session listing has one length, so one flat price never covers a 30-minute and a two-hour
sitting alike. A block costs the sum of its sittings and holds each one's own price in escrow. A
Group Session seat sold per hour costs the sum over the listing's sittings, held as one escrow per
seat, as every seat is.

### 4. Participation & Onboarding

Once the Hard Budget is accepted:

1. **Escrow Lock:** The system attempts to lock the first stage's budget from the Client/Business
   Wallet.
2. **Channel Access:** The freelancer is automatically granted access to the **General** and
   **Stage-Specific** messaging channels.
3. **Internal Board:** The freelancer can begin populating their internal **Board** (Kanban) for
   that stage to track their individual progress.

### Individualized Hiring & Stage Roles

In many projects, a single Stage requires a diverse squad rather than a single individual.
Projective handles this through **Individualized Approvals**, allowing clients to build tailored
teams where each participant is compensated based on their specific experience and role.

#### 1. Stage Roles & Open Seats

When a client architects a Stage, they can define multiple **Seats**, each assigned a specific
**Role**.

- **Example Stage:** "Frontend Implementation"
  - **Seat 1 (Role: Architecture):** Targeted at senior freelancers or teams.
  - **Seat 2 (Role: Implementation):** Targeted at mid-level contributors.
  - **Seat 3 (Role: QA/Testing):** Targeted at specialised testers.

#### 2. The Granular Negotiation Flow

Because every freelancer brings a different level of expertise, negotiation does not happen at the
Stage level—it happens at the **Assignment level**.

- **Per-Seat Negotiation:** If a Stage has three open seats, the client initiates three separate
  negotiations.
- **Tailored Pay:** Freelancer A (Senior) may negotiate a Hard Budget of $2,000 for the
  'Architecture' seat, while Freelancer B (Junior) accepts $800 for the 'Implementation' seat.
- **Privacy of Rate:** Negotiation history and final Hard Budgets are private between the Client and
  the specific Freelancer/Team. Other participants in the same stage do not see each other's
  financial agreements.

### 3. Approval & Onboarding Logic

To ensure the stage is properly funded, the system follows a **Cumulative Escrow** model:

1. **Individual Approval:** The client clicks "Hire" for a specific freelancer for a specific seat.
2. **Sub-Escrow Lock:** The system locks the Hard Budget for _that specific freelancer_ from the
   Business/Client Wallet.
3. **Stage Activation:** A stage can move to "In Progress" as soon as the first seat is filled and
   funded. Additional seats can be filled and funded while the stage is active. (A stage flips from
   **Open → Assigned** automatically when its first seat is filled.)
4. **No Double-Booking (Atomic Assignment):** Accepting an application is atomic and
   conflict-guarded: the same freelancer or team may not hold two live assignments on the same
   stage, nor be booked on two different stages whose scheduled windows overlap. Concurrent accepts
   of the same candidate are serialised (per-candidate advisory lock) so a race cannot slip a
   double-booking past the guard. Accepting an invitation onto a stage is held to the same guard,
   and an open seat fills once: of two candidates accepted for it at once, one is seated and the
   other refused. (Enforced by `projects.assign_from_application` and
   `projects.fn_apply_invitation_decision` — the shared advisory lock, an active-assignee unique
   index, `projects.fn_assignee_slot_conflict`, and a seat-row lock with an `open`-only fill.)
5. **Resolution:** Payouts are released individually. If the "Junior" finishes their tasks and the
   client approves their contribution, their specific Escrow is released even if the "Senior" is
   still working on their part of the stage.

### 4. Why This Matters for "Open Seats"

This model allows for **Elastic Squads**:

- **Scalability:** A client can post a stage with 10 "Task-Based" seats and hire 10 different
  freelancers at 10 different rates simultaneously.
- **Incentive Alignment:** You can hire a "Lead" on a high-fixed fee and "Reviewers" on smaller,
  per-ticket bonuses within the same stage.
- **Team Participation:** A "Team" can claim multiple seats within a stage, or a single seat if they
  are acting as a single unit (with internal payment splitting handled by their Team Wallet).
- **Team-Lead Application Authority:** Only a member holding the team's **`bind_seat`** capability
  may submit an application on behalf of a team — the owner, admin and lead presets carry it, and a
  custom role or a per-member grant may — so an ordinary member cannot bind the team to a seat. An
  individual freelancer may only apply as themselves. (Enforced by `org.is_team_lead`, which since
  2026-09-28 asks the workspace permission engine for `bind_seat` rather than a role-name list,
  inside `projects.fn_assert_team_can_apply` — the one team gate both `projects.apply_to_seat` and
  `projects.apply_to_project` run, which also refuses an unpublished or sub-two-member team.)
