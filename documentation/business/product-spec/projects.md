# Projects and stages

Stage-based projects, the CREATE framework, project creation and stage management.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Stage-Based Projects

Projects on Projective are not monolithic. They are decomposed into atomic, actionable **Stages**.
This modularity ensures that payment (Escrow) is only released upon verified progress. Every stage
is categorized by the **CREATE** framework to define its objective:

#### The CREATE Framework

- **Create:** Asset generation and production (e.g., UI Design, Code Implementation, Copywriting).
- **Run:** Operational and maintenance activities (e.g., Server Management, Social Media Posting, Ad
  Monitoring).
- **Educate:** Structured knowledge transfer (e.g., Programming Tutoring, Language Lessons).
- **Advise:** Strategic consulting and high-level guidance (e.g., Architecture Review, Business
  Strategy).
- **Test:** Validation and quality assurance (e.g., Bug Hunting, Security Audits, User Testing).
- **Empower:** Final handover and client enablement (e.g., Team Onboarding, Documentation Delivery).

### Stage Formats

To accommodate everything from software development to live consulting, Stages exist in two distinct
functional formats.

#### 1. Deliverable-Based (Pipelines & One-Offs)

This format is used for tangible work outcomes. It merges traditional "File-based" delivery with
"Task-based" activities.

- **Activity Logic:** The Freelancer completes a predefined checklist of tasks.
- **Evidence:** While some stages require **Artifacts** (Files), others may only require **Proof of
  Action** (e.g., a screenshot or a simple "Task Complete" confirmation).
- **Workflow:**
  1. **Initiation:** Escrow is held before work starts — when the Client funds the ticket or its whole
     stage (prepaid, Decision #197), or at the latest when the Freelancer claims it. A ticket cannot
     move to "In Progress" without it (§Escrow Lifecycle for Tickets), nor without somebody holding
     it: a funded ticket nobody has claimed starts only when someone claims it (Decision #466).
  2. **Submission:** Freelancer checks off completed tasks and attaches any relevant files. Until it
     is sent, a draft is the freelancer's own and their team's: the client sees it only once it is
     submitted (Decision #338, ruling P5 (d)). A submission is filed only on its ticket's own stage,
     by the ticket's assignee or their team on that stage, and is numbered within the stage when it
     is filed; its address is the stage, the freelancer's handle and that number (ruling P7).
     When the stage lists the file types it accepts, every file sent must be one of them: the
     freelancer is shown the list where they choose their files, and work with any other file is
     refused as it is sent. A stage with no list accepts any file (Decision #799).
  3. **Review:** Client reviews the submission against the checklist.
  4. **Resolution:** Client Accepts the submission (the ticket completes and its escrow is released
     to the payee) or Requests Revision (Moves back to In Progress). Accepting asks for one
     confirmation first, since it releases money for good. Approving the stage pays out any escrow
     still held and closes the stage (Decision #194). A stage nobody was ever hired on cannot be
     approved — there is no one to pay — and a prepaid ticket still unclaimed when a hired stage is
     approved is refunded to the Client and left open, not completed (Decision #213).

#### 2. Session-Based (Services)

This format is used for time-bound, synchronous interactions. It relies on real-time presence and
verified attendance rather than asynchronous file uploads. It is the primary engine for Advisors,
Tutors, and Consultants.

##### A. Scheduling & The "Proactive" Calendar

Unlike static booking pages, Projective uses a dynamic negotiation flow to ensure all parties are
aligned on time and location.

- **Availability Windows:** Freelancers/Teams define "Work Windows" in their local time zone. The
  system performs real-time conversion to the Client’s local time.
- **The Proposal Flow:** 1. **Initiation:** The Freelancer proposes a specific Date, Time, and
  "Location" (integrated Zoom, Google Meet, or MS Teams link). 2. **Notification:** Attendees
  receive multi-channel alerts (Email, SMS, and Push) via the `NotificationService`. 3. **The
  Handshake:** Attendees can **Approve** the slot or **Counter-Propose** a new time. 4. **The
  Majority Rule:** For sessions involving multiple attendees (Group Sessions), any proposed change
  to an established time requires a **Majority Consensus** ($>50\%$) to be finalized. The majority
  is counted over every attendee except the host, optional attendees included (Decision #343, ruling
  C6 D5).
- **The meeting is made for you.** Choosing a provider location (Zoom, Google Meet, MS Teams)
  creates the meeting on the host's connected account when the event is created, and every attendee
  gets their own join link (one per registrant where the provider supports it); nobody pastes a link
  by hand. A host with no connected account is offered **Connect** or a manual https link; there is
  no platform-hosted room (Decision #383, ruling R2). A manual link stays allowed on a paid sitting,
  with a warning that anyone holding it can join, and that a room which reports no attendance has its
  payout held for review (ruling R7; Decision #392).
  Teams rooms need a work or school account, and a personal Microsoft account is told so in the
  picker (ruling R4). A link reaches only the event's parties, through Projective, inside the join
  window: the host, a funded seat, the two sides of a confirmed call, or an invitee who has accepted
  (Decision #343, ruling C4). Everyone joins through one address, `/meet/rom-…`. An attendee's own
  link is made the first time they join, on a licensed Zoom host; Meet and Teams have one shared link
  behind the same address. **Not yet run on live provider accounts.**
- **`/meet` is the meeting's lobby, and pressing Join is the attendance** (Decision #703). The address
  opens a page of its own, outside the app's frame, which shows a party the whole meeting before it
  starts: a live status with a countdown ("Starts in 14m 20s", "Room open · Live now", "Meeting
  ended"), what it belongs to, when it is and how long, the room's details, the agenda and its pack,
  the host and every invitee with their answer (Going · Maybe · Declined · Awaiting reply), and who
  has joined and when. Opening the page records nothing, so a link preview, a mail scanner or another
  site that loads the address marks no one present. Join opens with the join window (10 minutes
  before the start, a platform setting) and stays open until the meeting ends. The host of an entry
  or a call may open the room early; a sitting's room opens in its window for everyone. Only pressing
  Join records a person's attendance and hands them their own link, which is why a calendar or email
  entry no longer joins in one press (Decision #478 (a) is superseded). An invitee who has not
  accepted, or who declined, is asked to accept first and can answer from the lobby; a stranger, and
  an address that was replaced, are told only why. The parties see each other's check-ins.
- **A copied link opens no paid sitting, on any provider.** Projective's own address decides who may
  join a paid room, and the provider's settings stop a link copied out of it from undoing that
  (Decision #392, which amends ruling R5 for paid sittings; every other room stays open). On a
  licensed Zoom host the room takes registration that Projective approves at the moment a person
  joins, so the room's own link leads nowhere and an approved attendee still enters without the host.
  Where registration is not available, a Zoom Basic host or a connection without the approval scope,
  a waiting room stands guard instead. On Google Meet everyone knocks, and on Microsoft Teams everyone
  but the organizer waits in the lobby, dial-in included, so the host admits each person; on a team's
  sitting only the account that made the room can do that. A person's own Zoom link is still theirs:
  passed on, it gives up that one seat, on one device at a time, and it names them. A manual link can
  do none of this, which is why its host is warned. Each room records whether its provider confirmed
  the setting, and an operator reading a case sees that and how many people in the room matched no
  seat. **Not yet run on live provider accounts.**
- **Today only in-app notices are delivered**, apart from the email a guest with no account gets
  (Decision #391). The dispatcher that carries email, push and SMS to people on Projective is built
  and switched off (Decision #344 (a)). It sends a notice's title and a link back into Projective,
  never its contents, and does not send a notice more than a day old. Until a provider is connected
  for a channel, that channel's notices wait. Email is built (COMMS NT3, through the email provider)
  and sends once the provider key and the dispatcher are switched on. Push to a browser is built too
  (COMMS NT4). A person turns alerts on for each browser in Settings → Notifications → This device,
  and is asked for permission only then, never on page load. A browser gets one person's alerts:
  signing out stops them there, and turning alerts on in a browser someone else used stops theirs.
  Projective turns alerts off on a browser when the push service says it is gone, when sends to it
  have failed five times in a row over at least a day, or when nothing has reached it for 180 days;
  a short outage never does. Settings then says "This browser stopped receiving notifications" with
  Turn on again (PROJECTS NO3, Decision #567).
  On an iPhone or iPad, alerts need
  Projective added to the Home Screen first, and Settings says so. A notification click opens only
  a page inside Projective. The SMS setting shows only once the SMS provider (Twilio) is configured.
  A person who chose a daily or weekly digest gets one email at their local digest hour: how many
  notices arrived in each category, then each one's title and a link into Projective, and never what
  a notice says. It leaves out whatever they have since dismissed, turned off or muted for email.
  Nothing goes to an address that bounced, and nothing while they are snoozed. Quiet hours do not
  hold it back, because quiet hours withhold push and SMS only. A digest that cannot be sent within a
  day is dropped; the inbox still has every notice (PROJECTS NO2).
  **Not built yet:** SMS (Decision #339, ruling P3).
- **Counter-proposals are bounded.** An attendee may hold at most three unapproved time proposals at
  once (the host's own are not counted), and a replacement slot keeps the original event's length: a
  move is a move, never an extension. No replacement runs longer than 24 hours, so an event longer
  than a day is not moved by proposing a time (Decision #343, ruling C6 D8).

##### B. Verification: The Digital Handshake

To prevent "he-said-she-said" disputes, Projective uses passive API verification to confirm
attendance.

- **Presence Logs:** The `SessionService` listens for Webhooks from the conferencing provider (e.g.,
  Zoom `participant_joined`), and reads the provider's own records after the meeting, which is the
  only source for Google Meet and Microsoft Teams (Decision #383 (c)). Once that record has been read
  it is the whole story for that room.
- **Proof of Presence:** Both the Freelancer and the Client must be logged in the room within the
  first 15 minutes for the session to be marked as "Successful."
- **Who joined is matched by their own link.** The platform mints each attendee's join link, and
  presence is matched on it; the email a provider reports is only a fallback, marked as weaker
  evidence (Decision #343, ruling C4 (b)). The host is matched by their account at the provider,
  because whether the host came is the fact money turns on (Decision #383). A join with no "left"
  event is not counted as presence for the rest of the sitting (ruling C5 (c)).
- **Time in the room is time in the room.** Every join and leave is kept, so a host who leaves and
  comes back is not counted for the gap, and reconnects are visible (Decision #383 (b)).
- **Failure to Attend:** If the system detects a Freelancer no-show, the Escrow is flagged for an
  immediate refund. A no-show is the provider's own record showing no host, plus evidence the
  attendee came: a record of them in the room, or their join through Projective. A free room lets an
  attendee in without the host, so that record can exist. In a paid room they may never get past a
  knock, a lobby or a waiting room, and their join through Projective is that evidence (Decision
  #392). Silence alone is never enough, and a failed read of the provider's records holds the sitting
  for review (Decision #383, ruling R5). Zoom gives a Basic host no such record to read, so a no-show
  there holds and asks the attendee rather than refunding on its own (Decision #392).
- **No evidence, no automatic release.** A sitting with no presence data at all is held for review
  instead of paying out on negative consent (Decision #343, ruling C5 (a)). So is a room the host lets
  people into, when the host was in it and an attendee who pressed join in time was not: they may have
  been left outside, so a host cannot collect on it as an attendee no-show (Decision #392). When the
  review window ends the attendee is asked whether the session happened: a yes releases, a no is a
  no-show claim, and silence opens an operator case. A host's own attestation is not evidence
  (Decision #383, ruling R6). A claim dismissed on a group sitting settles that sitting for that seat:
  the attendee is not asked again, and the seat pays out with the rest of the group.

##### C. Financial Integrity & The 24-Hour Rule

The financial lifecycle of a session is governed by strict "Time-to-Event" (TTE) windows to protect
both the freelancer’s time and the client’s capital.

| Event | Timeline | Financial Outcome |
| :-- | :-- | :-- |
| **Booking** | At Checkout | **Escrow Locked:** Funds are held by Projective. |
| **Cancellation (Standard)** | $>24\text{h}$ before | **Full Refund:** Escrow returned to Client. |
| **Cancellation (Late)** | $<24\text{h}$ before | **Forfeit:** Escrow released to Freelancer (Time Protection). |
| **Freelancer Cancel** | Before the sitting, or a group's first sitting | **Auto-Refund:** Full Escrow returned to Client immediately. |
| **Freelancer Cancel (started group)** | After the group's first sitting | **Part refund:** the sittings not yet held are refunded to the Client; the Freelancer is paid for those already held. |
| **Reschedule** | Decided $>24\text{h}$ before | **Moves only outside the cancellation window:** a move must be decided before the cancellation-notice window opens, so every attendee can still cancel against either time. A provider-proposed move carried inside the window counts as a provider cancellation for anyone who did not vote for it. |
| **Booked inside the window** | Within 60 min of booking | **Grace:** a booking made inside the cancellation window may be cancelled for a full refund within an hour, while the sitting has not started. |
| **Session Complete** | T + 0 | **Review Window:** 24-hour countdown begins. |
| **Payout Release** | T + 24h | **Automatic Release:** Payment sent to Freelancer wallet (Negative Consent) as **Pending**; it becomes Available after the 7-day clearing window (§Escrow, Wallets & Finance 5). |

The Reschedule and Booked-inside-the-window rows hold for every money-bearing event, a sitting or a
paid call (Decision #343, ruling C2 (b)): nothing moves inside the cancellation-notice window, and a
vote is decided at least that long before both the old time and every option, so a dissenter can
still cancel against either. The grace runs from when the money was held: a group seat is judged
against its cohort's first sitting, a 1-1 sitting against its own start. A seat's Cancel says which
of these applies before it is pressed. Events with no money behind them (a sync, a milestone, a
courtesy call) keep a 12-hour reschedule lockout and vote lead. A group session's sittings move by
its cohort's majority vote. Once a cohort has held its first sitting its seats can no longer be
cancelled against it, so a seat-holder who did not vote for a carried host-proposed move may leave
until its new start, refunded the share of the sittings not yet held; the provider keeps what was
delivered (the dissent exit, Decision #344 (f), Option A). A provider who cancels one seat in a started
cohort splits it the same way (the provider exit, Decision #795 (c)), but their own cancel never
shortens the attendee's protection: every sitting so far must have ended, passed its 24-hour review and
be confirmed by an attendance record, the attendee or a ruling; an open claim is left to its ruling; and
a sitting the provider missed refunds the whole seat. The cohort itself can be cancelled only before its
first sitting. A late cancellation
forfeits 100% (Decision #343, ruling C2 (a)); a provider may refund a forfeit voluntarily, in full
(Decision #337, ruling M8; FBP DB21). The first 24 hours are the **review window**, distinct from
the 7-day **Pending** clearing that follows (Decision #343, ruling C2 (c)); the windows' values are
in `finance-model.md` §4.

**Every sitting is its own transaction (Decision #211).** A 1-on-1 booking holds one escrow **per
sitting**, so each row above is applied to each sitting against its own start and end: a block's
first session pays out 24 hours after it ends, not after the last one, and an open No-Show claim
holds only the sitting it is about. A cancellation never reaches back into a sitting that has already
started — that one settles on its own window or its claim. A client cancelling a block can therefore
come out **partly refunded**: the sittings more than 24 hours away are refunded, those inside it are
forfeited. A group seat is one transaction for the whole cohort, timed from its first sitting and
released after its last.

##### D. The Session Workflow

1. **Booking:** Client selects/purchases session(s). Escrow is locked. A 1-on-1 Session listing is
   either a **fixed number of sessions** (one purchase holds them all, and the Freelancer may give
   each a title and description — the session plan the listing shows) or **ongoing** (each booking is
   one session, and the Client books again whenever they need the next; no cap and no plan)
   (Decision #411). A session is booked in the same dialog wherever it is bought — its listing page
   or the seller's profile — and the Client answers the seller's own intake questions for every
   session format, a group seat included; the answers travel with the booking onto its order line,
   where the receipt keeps them. The seller reads them in the session's sidebar, each booking under its buyer's name, with contact and payment details hidden as in any message while the engagement is protected. A seat claimed through a link is covered by its buyer's answers, and the answers of an account under 18 are not shown (Decision #752). Checkout names a block by how much of it is timed ("2 of 6 sittings
   scheduled") and lists each chosen time, never the first sitting alone (Decision #453). A
   listing sold by the hour prices each sitting at its own length, and checkout, the booking dialog
   and the card show the hourly rate with each sitting's price ([§Why Sessions are
   Fixed](hiring.md#why-sessions-are-fixed), Decision #642).
   **Session files** (MARKETPLACE SC12, Decision #638): each session on a plan may hand its Client up
   to eight files from the Freelancer's library, each with a reveal policy — **On booking**, **At
   session start**, **After session** or **Manual reveal** (the Freelancer's Reveal now, which tells
   the Client). The files are frozen when the listing is published, and a booking keeps the copy
   current when it was placed; a later publish reaches later bookings only. The Client reads them
   through the platform, never a public link, once the policy allows. Access follows the money: a
   session refunded in full (cancelled in time, a provider no-show, a forfeit given back) closes its
   files, revealed or not, while a session the Client kept (attended, forfeited, partly refunded)
   keeps them. An On booking file can be downloaded before a cancellation in time.
2. **Coordination:** Parties finalize time/location via the Calendar Proposal interface. A
   **set-session block** needs ONE chosen time — session 1 — and the Client may also choose times
   for any of the later sessions when booking; every chosen sitting is confirmed. The sessions left
   to book later are pencilled in a week apart after the last chosen one, and the Freelancer then
   proposes the times that suit both parties, and the Client approves or counter-proposes. Each
   pencilled-in time must be agreed within **72 hours** of payment (never later than 24 hours before
   it). The Freelancer is reminded a day before that deadline; past it, the pencilled-in time stands
   (Decisions #211, #411).
3. **Execution:** Session occurs via the platform-generated link.
4. **Validation:** System logs presence via Webhooks.
5. **Resolution:** - **Success:** Client approves or stays silent for 24 hours $\rightarrow$ Payout.
   - **Dispute:** Client claims "No Show" $\rightarrow$ `DisputeService` audits the API Presence
     Logs to verify the claim.

### Logic Summary Table

| Feature | Deliverable-Based | Session-Based |
| :-- | :-- | :-- |
| **Primary Project Type** | Tasks / One-Offs / Pipelines | Session Services |
| **Success Metric** | Completed Checklist / Files | Time Spent / Attendance |
| **Escrow Trigger** | Starting the Ticket | Booking the Slot |
| **UI Representation** | Kanban / Timeline | Calendar |

---

## Project Creation

Creating a project is **two stages, deliberately** — "quick to onboard, slow to set up", the same
principle §Individual onboarding applies to accounts. There is no create PAGE: `/projects/create` is
retired to a `308` to `/projects?create=1`, which opens the modal.

### 1. Quick-Init

A modal, opened over whichever page the client is on (Decision #788), collects the **smallest payload that can mint a coherent draft**, and nothing
more:

| Field | Notes |
| :-- | :-- |
| **Title** | Required, at least 3 characters. Long enough to be a name, short enough not to be a brief. |
| **Project type** (labelled "Delivery model") | **Task**, **One-Off** or **Pipeline** — three types, stored as two formats (see below). |
| **Currency** | Not asked (Decision #778): the account's own currency (its country's), or the linked pipeline's when the modal opens from one, stated in one line under the baseline, then **fixed to the project**. |
| **Baseline** | ONE price: a pipeline's default ticket rate, or a one-off's escrow budget. Optional. |

On submit the backend mints the row as `status = 'draft'`, `visibility = 'unlisted'` and provisions
**one root stage** (and its rooms) so tickets, submissions and escrow have somewhere to hang — all in
one transaction, so a draft never exists without its stage (Decision #195). The client stays on the page
they were on (Decision #792): the lists there show the new draft, and a toast links to its configuration
workspace at the project's `prj-` address.

**Why a modal and not a page.** A creation form that collects a stage architecture has to be closed
before the client can look anything up, and a half-filled one loses everything on dismiss. A draft
row loses nothing. So the modal's only job is to mint a URL, and the URL is where the work happens.

**Why three project types, stored as two formats (owner ruling, Decision #275 (c)).** A client
creates exactly three project types: **Task**, **One-Off** and **Pipeline**. A Task is the
stage-less One-Off (Decision #86): the modal sends `format: one_off` with `hasStages: false`, which
`createFormatToColumns` stores as the `single_task` structure, so the `format` column keeps two
values and no third vocabulary exists. `session` is excluded because a session is a **service a
freelancer sells**, not a project a client posts — it is created provider-side from the catalogue
composer, and a project only ever receives one by instantiation. Offering it here would let a buyer
mint an engagement with no seller and no schedule. The retired word **Direct Deliverable** is not
offered either: the stage-less structure it named is what a Task now is, so an existing Direct
Deliverable stays fully editable as a Task.

**Currency is a stored origin, not a presentation choice** — it prices escrow. A viewer later
switching how they prefer to READ money must never move what a project is priced in.

### 2. Configuration

Everything else is collected on `/projects/[project id]/details`, the engagement's configuration (while
the project is a draft its root forwards the owner there; once it is published the root is the
engagement's Overview, and the configuration stays one link away — the lane footer's Edit project).
The client side configures: the owner **or an active member of the paying client business** may
open it, edit the brief and stages, attach reference files and change the status, while who owns
the project and which business pays for it remain the owner's alone (Decision #163). It is laid out
as **one continuous scrolling flow with a sticky section navigator — not a stepper**: the brief, IP ownership, visibility, deadline bonuses,
reference attachments, the NDA (the platform standard or the client's own document), language and
location requirements, and the stage architecture — per stage its scope, tasks, required skills
(max 10), delivery time, dependency, seat capacity, roles (which never take more seats than the stage
has), accepted file types and NDA override.

**A dependency drives the run.** A stage that depends on another opens when that stage completes,
after its stated delay, and — when the run uses the Chain Reaction — its escrow is held on arrival
from the stage's own price (§Escrow, Wallets & Finance 2). Dependencies never loop: a dependency
that would make a cycle, or that names another project's stage, is refused (Decision #338, ruling
P3). A delay of 0 or more counts from the predecessor's completion; a negative delay opens the stage
that many days before the predecessor's deadline once that stage has started, and at its completion
when it has no deadline. A predecessor that never completes (ended under a Fair Exit, or archived)
leaves the stages after it waiting: the client opens one by hand, which is also how any waiting stage
is opened early, and its freelancers are told (Decision #608). Until it opens, a waiting stage can be
staffed and prepaid, but no work on it can be claimed, assigned or started; its header and the Timeline
say "Starts when <stage> completes", then "Opens <date>" once the day is known.

A stepper would impose an order on decisions that have none, and would hide from the client how
much is left. The setup ladder measures progress instead, and its **required** subset (title, type,
pricing, one staffing answer, and a scope on every stage) is the narrower gate that opens Publish — so a project can read well
short of 100% and still be published. Preview is never gated: the client may see the brief as
freelancers will at any point of the draft, and the preview names the required steps still open,
without blocking (Decision #777).

**A one-off without milestones relaxes the staffing answer** (2026-09-21). A one-off that does not
break into stages — a Direct Deliverable staffed by roles, or a flat one-off priced on its single
stage — is one fixed piece of work, and a client may hire a single freelancer against the brief
with no team assembled at all. So its **Team roles are optional**: the ladder keeps the row (its
length does not change with the shape) but no longer gates Publish on it, and the section says so
rather than implying an omission. The project-level **Timeline preset** is absent on that shape for
the same reason — it describes how stages run against one another, and there is no run. A pipeline
that merely has one stage so far is not this: it is a run that has not been built yet, and the form
keeps asking (`teamRolesRequired` / `timelinePresetApplies`, `packages/types/projects/setup.ts`).

**The live preview** (Decisions #671, #777, #781, #793, #794). Beside the configuration, a panel shows the project
as it stands, redrawn from the draft on every edit before anything is saved. It is a picture of the
work, not a second form: it holds no field and no checklist. In order:

- **Identity**: the title, the type and the currency, then the state and who can see it ("Draft ·
  Unlisted", "Draft · Public on Explore once published").
- **When it runs**, on one line: the due date or the range of them, "Ongoing" with how the stages run on
  a pipeline that has none, or "No fixed date".
- **The work**, in the shape of the type. A **Task** is one deliverable with its price and whether it
  could go into escrow (ready, priced too low to fund, or needing a price), and its checklist when it
  has one. A **One-off** is one total, with its milestones under it once there are two. A **Pipeline**
  is its stages in order, each with its price and at most one line on its duration or order. A personal
  stage (Decision #779) keeps its place, says it takes no payment, and shows no figure.
- **Invoices**, below.

Every price is the one the client typed, so it matches the form; Invoices, directly beneath, states the
service fee and the total with the fee in it (`finance-model.md` §1.1, Decision #793); an unpriced row reads "Not priced yet". From 1280px the panel is docked in
the frame's right panel, whose toggle in the header collapses it (the frame remembers the choice); below
that the same toggle opens it as a drawer. A personal project, having no money, has no panel.

**Invoices** (Decisions #793, #794) stands in the live preview under the work, so only the client side sees
it, and never on a personal project. It says what one bill covers, then the rate the client set, when it
is billed, the first payment, the service fee (3.5% of each stage, at most £50), card processing and the
total. **See breakdown** opens the estimated fee breakdown: each stage's price, what the seller receives,
the client's fees, and at the foot the total the client pays and the first payment with the stage it is
for. Two fees are not added to the price:

- **The freelancer's commission.** The payee is released each price less the stage commission (12%, 10%,
  then 8% as work with the same client adds up, at least £1 a stage), truncated to the minor unit. The
  breakdown offers one aid, not a choice of who pays it: **Cover seller commission**, a switch. On, it
  raises each stage to the lowest price at which a freelancer new to this client still receives the amount
  quoted, and writes those prices into the form at once; off, it puts the quoted prices back. The
  commission is still taken from the payee at release; the aid only raises the price. A price typed after
  that is a new quote, and no price is raised twice; the quoted amounts are remembered on the client's own
  device. A stage whose price is frozen by an onboarded seat (§Stage Management 4) keeps it. The brackets
  are always the published ones for a freelancer new to the client: how much a client and a seller have
  already released between them is never shown here. A team is paid as one payee and divides its net by its
  own split rule, which the client's form never sets.
- **Card processing**, stated as covered by Projective: it is never passed to the client or the
  freelancer, so it offers no choice.

**What you pay** is itemised with the terms, where the client reads what they agree to: **Pay now**, held
in escrow before any work starts; **Pay later**, held as each later stage opens under the Chain Reaction
or when the client funds it; the **base price**; the **service fees**; and the total. **Protections**
that always apply (the agreement in force, No hold no work, and Fair Exit) stand in the Contract section.

**Publish** (Decision #781) always answers. While a required step is open it lists every step, done or
not, and takes the client to the field that settles an open one; a section holding an open step also
carries a mark in the form's navigation. Once nothing required is open it is a confirmation: who will be
able to see the project, the protections and terms it runs under, and what freezes when the first
freelancer joins.

**Pricing the stages** (Decision #779, replacing #671's one-press structures). Each stage carries
one fixed price per ticket, in the project's own currency, which is set when the project is created
and never switched in the editor. The client prices the stages one by one, or types a **Total per
ticket** and divides it across the priced stages with one slider whose handles mark each stage's
share; the client may also mix the two, pricing some stages by hand and splitting the rest. Typing one
stage's amount or percentage beside its name keeps the total and lets the other stages take up the
difference in proportion, except the ones the client holds at their price (Decision #796). Whatever
the route, each stage stores its own amount, never a percentage, so the total is only a way to set
them. A split truncates each part and gives the remainder to the last stage that has a share, so the
parts always add back to the total and a stage at nothing stays at nothing. A price frozen by an onboarded seat (§Stage Management 4) is never rewritten. **Every
stage needs a scope** to publish, and every stage but a personal one a price.

**Personal stages** (Decision #779, owner ruling "Client-worked, no money"). A stage may be marked
**Personal**: work the client side does itself inside a hired project (gathering material, an
internal review, a sign-off). It carries no price, no escrow, no service fee and no commission; only
the client person or a member of the paying business claims or is given its tickets, and no
freelancer is hired, invited or seated on it. It settles by itself once its tickets are done and
counts as settled when the engagement completes. Whether a stage is personal is fixed once anything
has happened on it. A personal **project** (Decision #192) stays what it is: one person, no money.

**Templates** (Decision #779). Whole-project templates, applied to the whole project and then edited
per instance, are planned; the setup has the place for them but ships none.

**Screening questions** (Decision #779, owner ruling "Whole loop"). The client may ask freelancers
questions before they apply, built with the same question builder as a listing's buyer questions
(text, choices, yes/no, numbers, dates, files; follow-ups asked only when an earlier answer calls for
them), on the project's own Screening questions page. An applicant answers them in the apply dialog;
a required question must be answered to apply. The answers ride the application, beside the
questions as they were asked, so a later edit never changes what an applicant answered. The client
reads them on the application in Members → Requests. A file an applicant attaches is shared with the
client while the application is open and withdrawn if it is declined or withdrawn. The questions are
public brief copy and are screened as the brief is.

**The agreement the work is offered under** (Decision #671). A **Contract** section chooses which
agreement governs the engagement:

- **Standard Projective Agreement** (the default). The engagement runs on Projective's published
  Terms of Service, Escrow Terms and IP Transfer Deed. Its **Preview** summarises this
  configuration: the parties, each stage and its price, when money is held and released, ownership,
  the portfolio right, the NDA and Fair Exit. Its first line says it is a summary and not the
  agreement, and its last part names the binding documents by the version in force, each linked.
  Projective writes no new legal text for it.
- **Upload custom PDF**. The client's own contract, a PDF of at most 10 MB, picked from their
  library or uploaded. **A project on a custom contract cannot be published until its PDF is
  attached.** Whatever the contract says, escrow holds, payouts and Fair Exit always run on
  Projective's Escrow Terms, and every surface that shows a custom contract states this as a fact.
  Whether the Terms should also carry an express precedence clause is a question for counsel
  (Decision #671).
- **The custom-terms statement** (Decision #778). Before a custom contract is attached, the client
  is shown what it cannot override: the law that applies to both sides (including rights neither can
  sign away), Projective's Terms of Service and Escrow Terms, human rights, and working-time,
  minimum-pay and other labour standards. The statement says that Projective does not review,
  approve or certify the contract and gives no legal advice. Confirming it attaches the file, and
  Projective records **who confirmed it and when**, against that document: replacing the file asks
  again, and removing it or returning to the standard agreement clears the record. **A project on a
  custom contract cannot be published until its statement is confirmed**, which also covers a
  contract attached before the statement existed. The wording is counsel's to approve.

The agreements are one list of full-width rows, the chosen one ticked, so another kind of agreement
can join it as one more row once counsel has approved its wording.

Either may carry **additional terms** in the client's own words (at most 4,000 characters), shown in
the preview and flagged on the panel as "+ Custom addendum". The panel's footer names the agreement
in force ("Standard Projective Agreement" or "Custom PDF + Escrow Protection"), and its **View
terms** opens the same preview. The choice is never on the public project page: the client side, the
engagement's members and a freelancer with a pending application can read it.

**Direct Client Proposal** — a freelancer or team configuring an engagement for a named client to
accept — is planned, not built. Its open questions (who owns the draft, how the client accepts, how
the addressee is stored, and whether it counts against the proposal allowance) are logged with
Decision #671.

### 3. Linked projects

A pipeline often turns up work that is bigger than a ticket: a logo request that needs its own
brief, team and budget. The client may spin that work off as a **standalone project linked to the
pipeline**, and optionally to the ticket it came from (Decision #678).

**Where it starts.**

- From a ticket: the ticket's menu offers **Create project from ticket…**, on a pipeline, to its
  client side. It opens the same Quick-Init modal with the link already set, the name and a
  **Brief** pre-filled from the ticket, and the pipeline's currency.
- From the ordinary create: the modal carries an optional **Link to an existing pipeline**
  section, shown only when the client manages at least one linkable pipeline. Choosing a pipeline
  offers its tickets, defaulting to **Project level (no specific ticket)**. **Use the ticket's
  title and brief** fills only the fields still empty; nothing typed is overwritten.

Any of the three types may be linked: a Task, a One-Off or a Pipeline.

**A peer, never a child.** A linked project is a full project of its own: its own status, stages,
escrow, handover, rooms and roster. Nothing on the pipeline changes when one is created. The
pipeline's escrow, its stage opening and its completion never wait on, release with or settle with
a linked project, and the reverse holds too. The link is two facts stored on the new project: which
pipeline, and which ticket. It is written once, at creation, and no one re-points it afterwards.

**Who may link.** Only someone who reviews the pipeline (its owner, or a member of the paying
business with review authority) may link a project to it. A cancelled or archived pipeline takes
no new links; a completed one still can, so follow-up work keeps its origin. The ticket must be one of that pipeline's own, and
not archived. A freelancer seated on the pipeline cannot link to it, and nobody can link across to
another client's pipeline. An under-18 creator's linked project is personal, like any project they
create. A personal pipeline may spawn a paid linked project: the personal box starts unticked.

**The two teams stay apart.** Each project's roster sees only what that project shows them:

- A freelancer on the pipeline does not see its linked projects, on the board or in the ticket.
- A freelancer on a linked project does not see the pipeline or the ticket it came from.

The client, who reads both, sees:

- on the ticket, a **Linked projects** list (each with its type and status, and a link that opens
  it);
- on the ticket's board card, one quiet line, `{Title} · {Status}`;
- on the linked project's Overview header, a back-link: **Spawned from {Pipeline} · {Ticket}**,
  or **Linked to {Pipeline}**.

The ticket's history records **created a linked project**, by id and type, never by name, so
a reader who cannot open the project learns only that one exists.

**Nothing cascades.** Archiving the ticket, or the pipeline, leaves every linked project as it is.
A ticket deleted outright (only a pristine one can be) takes its pointer with it, and the project
stands, still linked to the pipeline.

**Files move only when the client moves them** (Decision #679). A ticket holds its own files: the
briefs, references and source files its client attaches in the ticket's **Attachments** tab, up to 50.
A freelancer's files never go there; they go through Submissions, where they are versioned and
reviewed. Files are shared by reference, never copied: removing one from a ticket removes the link,
and the file stays in its owner's library.

- **Into the new project.** When the client links a ticket in the create modal, a **Files to share**
  list offers that ticket's files, none ticked. Only the files the client ticks (up to 10) start the
  new project, as its reference files, and the new team can open those and nothing else of the
  pipeline's. A file the client can no longer open, or that has left the ticket, stops the create with
  a message under the list.
- **Back onto the ticket.** Once a linked project's submission is approved, its client may press
  **Copy to ticket** on that submission. The deliverable's files join the source ticket, marked as
  copied from a linked project, and the ticket's history says so. It is never automatic: approving a
  stage copies nothing, and copying releases, holds and opens nothing. Pressing it twice copies
  nothing new. Only someone who reviews both projects may press it, and only for a project spun off
  from a ticket.

Who reads a ticket's files: its assignee, its client side, and anyone on the project. A stranger reading a public listing never sees them.

### 4. Duplicating and deleting a project

**Duplicate project** (Decision #779). Anyone who may edit a project may copy it into a new draft of
their own, from the project's card or its menu. The copy carries the brief, the terms, every live
stage with its scope, price, roles and dependencies, the reference files the client attached and the
screening questions. It carries nobody: no client, member, hire, application, ticket or message. It
is a draft, not listed, titled "… (copy)"; a personal project's copy stays personal. A bought service
is not copied.

**Delete project** (Decision #779, owner ruling "Delete all of it"). A project nobody else has been
part of may be deleted for good: a personal project, a draft, or a project with no money, no hire,
no applicant and no review on it. The owner types the project's name to confirm, and the project
goes with its stages, tickets, their history and its messages; nothing can bring it back. Files stay
in their owners' own libraries. A project with any money, hire, applicant or review, or a bought
service, is never deleted: the same dialog says why and offers **Cancel** (when money or work must
settle, §Escrow) or **Archive** in its place. This is the one exception to "nothing is hard-deleted"
(PRODUCT_MANAGEMENT §5.4).

---

## Stage Management

Stages are the client's primary structural unit within a project, and clients retain full CRUD
control over them, subject to the protections described below once tickets are actively claimed.

### 1. Client Capabilities

Clients are authorized to **create, rename, edit, reorder, and delete** stages at any point in a
project's lifecycle — a delete archives the stage once anything has happened on it (§3).

### 2. Stage Reordering

Reordering the stages themselves does **not** alter the existing sequence or order of the tickets
assigned within those stages — ticket order (per "Resource Allocation & Ticketing" §5, Ticket
Ordering) is preserved independently of where the stage sits in the overall project sequence.

### 3. Stage Deletion

- **Only an untouched stage is deleted.** A stage that was never claimed, funded or submitted
  against is deleted outright, and it stays gone (Decision #553); any other stage is **archived**
  (Decision #338, ruling P2 (b); Decision #605): the setup form's Remove asks the client to confirm,
  and the stage leaves the project with its tickets, submissions and history kept. Stages that waited
  for it wait for what it waited for, as for a deleted stage.
- **Active Tickets:** each held escrow on an archived stage settles as a deleted ticket's does
  (§Resource Allocation & Ticketing 5, Deletion Protocol): refunded to the client before work
  starts, split under the ticket's Fair Exit at its floor once it is in progress, and every ticket on
  it is archived with it, so no ticket is left in work on a stage that is gone.
- **Dangling Requirements:** If the deleted stage was listed as a required stage on any other
  tickets (per the Multi-Stage Initialization rule above), it is automatically removed from those
  tickets' stage requirements rather than leaving a broken reference.

### 4. Post-Onboarding Immutability

Two terms stop being the client's to change once a provider has been onboarded, because they are the
terms that provider accepted. A freelancer agrees to a stage at a stated **ticket price** and on a
stated **engagement shape**; if either can be edited afterwards, the work is being done under terms
nobody agreed to and nothing on the surface says so.

- **Project type is frozen project-wide** the moment the first freelancer is onboarded anywhere on
  the engagement. This covers both halves of the shape decision — the delivery format, and whether
  the work is broken into stages at all — because turning a staffed pipeline flat would strand every
  provider hired onto its later stages.
- **Ticket price is frozen per stage**, as each stage is staffed. A run whose second milestone has
  been filled can still be priced at its fourth; staffing one stage never freezes the commercials of
  the rest.
- **A flat engagement freezes its single price on the first onboarding anywhere on the project.** Its
  root stage IS the engagement, so anybody hired against the project was hired against that figure.
  The same holds for a Direct Deliverable, whose price lives on the project rather than on a stage.

Everything else about a staffed stage remains editable, and deliberately so: scope, checklist, skills
and delivery notes are clarifications a provider benefits from, not terms they are owed protection
from. What is frozen is the money and the shape.

**An onboarding is any seat that was genuinely taken.** It survives the person leaving — a released,
cancelled or completed assignment keeps the lock, because the agreement existed and escrow may
already have moved against it. Only two states never onboarded anybody: an invitation that was
**declined**, and a blueprint-instantiated seat still **awaiting funding**, where nobody is committed
to anything and no escrow exists. A seat a freelancer accepted while the project was still a **draft**
is staged, not yet taken: publishing takes it, and from that moment it locks like any other
(Decision #139). Both locks are enforced in the database as well as the form and the service (the
price since Decision #338), so no write path can change the type of a staffed project or the price a
provider was hired against.

The client is told this **before** it happens: publishing a project opens a confirmation naming
exactly what will lock and when, so the constraint is something they accepted rather than something
they discover.

### 5. Ending a Stage Early (Fair Exit)

A client who ends a stage before it is done pays for the work under way at a tier the platform
derives, never at their own discretion alone (Decision #338, ruling P1):

- **The derived tier is a floor.** The server derives the payout tier from the stage's progress
  (`finance-model.md` §3). The client may raise it, never lower it, and the payee may contest it
  through the Evidence Vault (§Dispute Resolution 1). Once stage deadlines are reliable, the derived
  tier becomes the payout itself and the client only confirms it.
- **The money waits 48 hours for a contest** (Decision #594). The work stops at once, but each escrow
  stays held for 48 hours after the exit. Inside that window the payee may contest, which opens a
  dispute on that escrow; otherwise it settles at the tier when the window closes, which is when the
  client's refund arrives. Cancelling the whole project opens the same windows, so a contest cannot
  be avoided by ending everything at once.
- **A stage with no deadline** has no elapsed share to measure, so its submissions decide: one on
  file earns the 50% tier, an accepted one the 100% tier.
- **Who is told:** the project's owner and the acting reviewer.
- **A ticket that needs several stages** is cancelled when the stage it sits on is ended, so its
  later stages never run.
- **One ticket can be ended on its own.** A ticket-level Fair Exit settles a single ticket the same
  way, which is what removing a freelancer or deleting a ticket mid-work uses (§Resource Allocation
  & Ticketing 5).

**Built (PM-WP4a, Decisions #594 and #602).** Removing a freelancer or deleting a ticket mid-work
ends it through the ticket-level Fair Exit at its floor (§Resource Allocation & Ticketing 5; PM-WP4b,
Decision #605).
